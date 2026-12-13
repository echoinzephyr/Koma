//! Windows hardware acceleration. All GPU requests have a deterministic CPU path.
//! Offscreen work runs on workers. Only the live swapchain is presented on the window thread.
mod compose;
mod compute;
pub(crate) mod surface;
use image::RgbImage;
use rayon::prelude::*;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex, OnceLock,
};
use wgpu::{util::DeviceExt, *};

pub(super) use compose::{base, Live};
pub(super) use compute::{adjust, blur};

static DEVICE: OnceLock<Result<Gpu, String>> = OnceLock::new();
static FAILED: AtomicBool = AtomicBool::new(false);
static READBACK: Mutex<()> = Mutex::new(());
struct Gpu {
    instance: Instance,
    adapter: Adapter,
    device: Device,
    queue: Queue,
    inspect: ComputePipeline,
    blur: ComputePipeline,
    compose: RenderPipeline,
    name: String,
}
fn fault(reason: impl std::fmt::Display) {
    if !FAILED.swap(true, Ordering::AcqRel) {
        eprintln!("Koma GPU disabled: {reason}");
    }
}
pub(crate) fn warm_up() {
    if DEVICE.get().is_none() {
        std::thread::spawn(|| {
            let _ = attempt(|_| Some(()));
        });
    }
}
fn attempt<T>(f: impl FnOnce(&Gpu) -> Option<T>) -> Option<T> {
    if FAILED.load(Ordering::Acquire) {
        return None;
    }
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let gpu = DEVICE.get_or_init(Gpu::new).as_ref().ok()?;
        if FAILED.load(Ordering::Acquire) {
            return None;
        }
        let result = f(gpu)?;
        (!FAILED.load(Ordering::Acquire)).then_some(result)
    }))
    .unwrap_or_else(|_| {
        fault("driver or validation failure");
        None
    })
}
impl Gpu {
    fn new() -> Result<Self, String> {
        if std::env::var_os("KOMA_FORCE_CPU").is_some() {
            return Err("KOMA_FORCE_CPU".into());
        }
        let instance = Instance::new(&InstanceDescriptor {
            backends: Backends::DX12,
            ..Default::default()
        });
        let adapter = pollster::block_on(instance.request_adapter(&RequestAdapterOptions {
            power_preference: PowerPreference::HighPerformance,
            ..Default::default()
        }))
        .ok_or("No D3D12 adapter")?;
        let info = adapter.get_info();
        if matches!(info.device_type, DeviceType::Cpu | DeviceType::Other) {
            return Err("No hardware GPU".into());
        }
        let (device, queue) =
            pollster::block_on(adapter.request_device(&DeviceDescriptor::default(), None))
                .map_err(|e| e.to_string())?;
        device.on_uncaptured_error(Box::new(|e| fault(e)));
        device.set_device_lost_callback(|_, reason| fault(reason));
        let shader = device.create_shader_module(ShaderModuleDescriptor {
            label: Some("Koma adjustments"),
            source: ShaderSource::Wgsl(include_str!("compute.wgsl").into()),
        });
        let pipeline = |entry| {
            device.create_compute_pipeline(&ComputePipelineDescriptor {
                label: Some(entry),
                layout: None,
                module: &shader,
                entry_point: Some(entry),
                compilation_options: Default::default(),
                cache: None,
            })
        };
        let inspect = pipeline("inspect");
        let blur = pipeline("blur");
        let compose = compose::pipeline(&device);
        Ok(Self {
            instance,
            adapter,
            device,
            queue,
            inspect,
            blur,
            compose,
            name: info.name,
        })
    }
    fn upload(&self, img: &RgbImage) -> Option<Texture> {
        let (w, h) = img.dimensions();
        if !valid(w, h) {
            return None;
        }
        let tex = self.texture(
            w,
            h,
            TextureFormat::Rgba8Unorm,
            TextureUsages::TEXTURE_BINDING | TextureUsages::COPY_DST,
        );
        let mut buf = vec![0u8; (w * h * 4) as usize];
        buf.par_chunks_mut(w as usize * 4)
            .zip(img.as_raw().par_chunks(w as usize * 3))
            .for_each(|(dst, src)| {
                for (d, s) in dst.chunks_exact_mut(4).zip(src.chunks_exact(3)) {
                    d[..3].copy_from_slice(s);
                    d[3] = 255;
                }
            });
        self.queue.write_texture(
            tex.as_image_copy(),
            &buf,
            TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(w * 4),
                rows_per_image: None,
            },
            tex.size(),
        );
        Some(tex)
    }
    fn texture(&self, w: u32, h: u32, format: TextureFormat, usage: TextureUsages) -> Texture {
        self.device.create_texture(&TextureDescriptor {
            label: None,
            size: Extent3d {
                width: w,
                height: h,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: TextureDimension::D2,
            format,
            usage,
            view_formats: &[],
        })
    }
    fn uniform(&self, params: &[[f32; 4]]) -> Buffer {
        self.device.create_buffer_init(&util::BufferInitDescriptor {
            label: None,
            contents: bytemuck::cast_slice(params),
            usage: BufferUsages::UNIFORM,
        })
    }
    fn buffer(&self, size: u64, usage: BufferUsages) -> Buffer {
        self.device.create_buffer(&BufferDescriptor {
            label: None,
            size,
            usage,
            mapped_at_creation: false,
        })
    }
    fn staging(&self, size: u64) -> Buffer {
        self.buffer(size, BufferUsages::MAP_READ | BufferUsages::COPY_DST)
    }
    fn read<T>(
        &self,
        encoder: CommandEncoder,
        buf: &Buffer,
        read: impl FnOnce(&[u8]) -> T,
    ) -> Option<T> {
        let submission = self.queue.submit(Some(encoder.finish()));
        let (tx, rx) = std::sync::mpsc::channel();
        buf.slice(..).map_async(MapMode::Read, move |r| {
            let _ = tx.send(r);
        });
        self.device
            .poll(Maintain::WaitForSubmissionIndex(submission));
        rx.recv_timeout(std::time::Duration::from_secs(2))
            .ok()?
            .ok()?;
        let result = read(&buf.slice(..).get_mapped_range());
        buf.unmap();
        Some(result)
    }
}
#[test]
fn dimensions_fit_device_budget() {
    assert!(valid(6000, 4000));
    assert!(!valid(8192, 8192));
    assert!(!valid(8193, 1));
    assert!(!valid(0, 1));
}
fn valid(w: u32, h: u32) -> bool {
    w > 0 && h > 0 && w.max(h) <= 8192 && w * h <= 32_000_000
}
fn pixels(bytes: &[u8], stride: usize, w: u32, h: u32, bgra: bool) -> RgbImage {
    let mut out = RgbImage::new(w, h);
    out.as_mut()
        .par_chunks_mut(w as usize * 3)
        .zip(bytes.par_chunks(stride))
        .for_each(|(dst, src)| {
            for (d, p) in dst.chunks_exact_mut(3).zip(src.chunks_exact(4)) {
                if bgra {
                    d.copy_from_slice(&[p[2], p[1], p[0]])
                } else {
                    d.copy_from_slice(&p[..3])
                }
            }
        });
    out
}

#[cfg(test)]
mod tests {
    use super::super::{
        assets::Body, built_in_camera_models, document::Document, render::Scene, session::presets,
        tests::source_asset,
    };
    use super::*;
    use crate::models::EditRecipe;
    use std::path::Path;
    fn diff(a: &RgbImage, b: &RgbImage) -> (u8, f64) {
        assert_eq!(a.dimensions(), b.dimensions());
        let mut max = 0;
        let mut sum = 0u64;
        for (x, y) in a.as_raw().iter().zip(b.as_raw()) {
            let d = x.abs_diff(*y);
            max = max.max(d);
            sum += d as u64;
        }
        (max, sum as f64 / a.as_raw().len() as f64)
    }
    #[test]
    #[ignore = "requires a hardware D3D12 device"]
    fn native_gpu_parity() {
        let g = DEVICE.get_or_init(Gpu::new).as_ref().unwrap();
        println!("GPU {}", g.name);
        let photo = RgbImage::from_fn(937, 613, |x, y| {
            image::Rgb([(x / 4) as u8, (y / 3) as u8, ((x + y) / 5) as u8])
        });
        let r = EditRecipe {
            temperature: -25.,
            tint: 4.,
            saturation: 16.,
            highlights: -23.,
            shadows: 50.,
            contrast: 24.,
            exposure: 0.45,
            ..Default::default()
        };
        let cpu = crate::editor_export::apply_edit_recipe(
            image::DynamicImage::ImageRgb8(photo.clone()),
            &r,
        )
        .into_rgb8();
        let (pixels, hist) = adjust(&photo, Some(&r), true, false, None).expect("GPU tone");
        let (max, avg) = diff(&cpu, &pixels);
        println!("tone {max} {avg}");
        assert!(max <= 1 && avg < 0.01);
        assert_eq!(hist.unwrap(), super::super::inspect::histogram(&pixels));
        let mut marks = photo.clone();
        let peak = Some([0., 1., 0.]);
        super::super::inspect::overlays(&mut marks, true, peak);
        let (pixels, hist) = adjust(&photo, None, true, true, peak).unwrap();
        assert_eq!(hist.unwrap(), super::super::inspect::histogram(&photo));
        assert!(diff(&marks, &pixels).0 <= 1);
        let small = image::imageops::thumbnail(&photo, 191, 124);
        let blurred = blur(&small, 3.5).unwrap();
        let (max, avg) = diff(&blurred, &image::imageops::blur(&small, 3.5));
        println!("blur {max} {avg}");
        assert!(avg < 1. && max <= 2);
        let asset = source_asset(Some(Path::new("gpu-fixture.jpg")), None);
        let models = built_in_camera_models();
        for id in [
            "sony-a6700",
            "sony-a6000",
            "sony-fx30",
            "sony-a7m5",
            "sony-zv-e10m2",
        ] {
            let model = models.iter().find(|c| c.id == id).unwrap();
            let body = Body::bundled(&model.id, &model.colorways[0].id);
            for preset in presets() {
                let d = Document {
                    camera_id: id.into(),
                    colorway_id: model.colorways[0].id.clone(),
                    template_id: preset.id,
                    photo_flip_h: true,
                    photo_zoom: 1.2,
                    photo_offset_x: 0.3,
                    ..Default::default()
                };
                let scene = Scene {
                    source: &photo,
                    document: &d,
                    asset: &asset,
                    camera: Some(model),
                    body: body.as_deref(),
                    palette: &[],
                };
                let (cpu, plan) = scene.render(1200, true).unwrap();
                let live = Live::prepare(&scene, 1200).unwrap();
                let snapshot = live.snapshot(&d).unwrap();
                let (max, avg) = diff(&snapshot, &cpu);
                println!("{id} {:?} preview {max} {avg}", d.template_id);
                assert!(avg < 1.0);
                let labels = super::super::labels::Labels::new(&asset, &d, Some(model));
                let mut export = base(&scene, &plan, labels.light).unwrap();
                scene
                    .finish(&mut export, &plan, scene.body, &labels)
                    .unwrap();
                let reference = scene.render(1200, false).unwrap().0;
                let (max, avg) = diff(&export, &reference);
                if max > 3 {
                    let (x, y, c) = export
                        .enumerate_pixels()
                        .find(|(x, y, c)| {
                            c.0.iter()
                                .zip(reference.get_pixel(*x, *y).0)
                                .any(|(a, b)| a.abs_diff(b) == max)
                        })
                        .unwrap();
                    println!(
                        "diff at {x} {y} gpu {:?} cpu {:?} area {:?}",
                        c,
                        reference.get_pixel(x, y),
                        plan.photo
                    );
                }
                println!("export {max} {avg}");
                assert!(avg < 0.1 && max <= 3);
            }
        }
    }
}
