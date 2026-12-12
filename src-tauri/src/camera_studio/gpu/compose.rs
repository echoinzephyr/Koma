use super::super::{
    document::{Document, Rect, Template},
    labels::Labels,
    layout::{layout, Layout},
    render::{resize_crop, Scene},
    text::hex,
};
use super::*;
const FORMAT: TextureFormat = TextureFormat::Bgra8Unorm;
pub(super) fn pipeline(device: &Device) -> RenderPipeline {
    let module = device.create_shader_module(ShaderModuleDescriptor {
        label: Some("Koma studio"),
        source: ShaderSource::Wgsl(include_str!("compose.wgsl").into()),
    });
    device.create_render_pipeline(&RenderPipelineDescriptor {
        label: Some("Koma studio"),
        layout: None,
        vertex: VertexState {
            module: &module,
            entry_point: Some("vs"),
            compilation_options: Default::default(),
            buffers: &[],
        },
        fragment: Some(FragmentState {
            module: &module,
            entry_point: Some("fs"),
            compilation_options: Default::default(),
            targets: &[Some(FORMAT.into())],
        }),
        primitive: Default::default(),
        depth_stencil: None,
        multisample: Default::default(),
        multiview: None,
        cache: None,
    })
}
fn area(r: Rect) -> [f32; 4] {
    [
        r.x.round(),
        r.y.round(),
        ((r.x + r.w).round() - r.x.round()).max(1.),
        ((r.y + r.h).round() - r.y.round()).max(1.),
    ]
}
fn crop(r: Rect, dim: (u32, u32), d: &Document) -> [f32; 4] {
    let c = r.crop(dim, d);
    let (w, h) = (dim.0 as f32, dim.1 as f32);
    [c.x / w, c.y / h, c.w / w, c.h / h]
}
fn params(d: &Document, plan: &Layout, light: bool) -> [[f32; 4]; 9] {
    let mut p = [[0.; 4]; 9];
    let (w, h) = (plan.width as f32, plan.height as f32);
    p[0] = [w, h, w, h];
    p[1] = area(plan.photo);
    p[2] = [0., 0., 1., 1.];
    let [r, g, b] = hex(&d.canvas_bg).map(|x| x as f32 / 255.);
    p[4] = [r, g, b, 28. / 255. * (d.paper_grain * 0.0055).min(0.65)];
    if d.template_id != Template::EditorialSpread {
        if d.photo_fit != "contain" {
            p[5][0] = (d.photo_radius * 0.0008 * w.min(h))
                .round()
                .min(p[1][2].min(p[1][3]) * 0.5);
        }
        p[5][1] = d.photo_shadow;
    }
    p[5][2] = u8::from(light) as f32;
    p[8] = [
        u8::from(d.photo_flip_h) as f32,
        u8::from(d.photo_flip_v) as f32,
        0.,
        0.,
    ];
    p
}
struct Material {
    group: BindGroup,
    args: Buffer,
}
impl Material {
    fn new(g: &Gpu, photo: &Texture, black: &Texture, white: &Texture) -> Self {
        let sampler = g.device.create_sampler(&SamplerDescriptor {
            mag_filter: FilterMode::Linear,
            min_filter: FilterMode::Linear,
            ..Default::default()
        });
        let args = g.buffer(9 * 16, BufferUsages::UNIFORM | BufferUsages::COPY_DST);
        let views = [photo, black, white].map(|t| t.create_view(&Default::default()));
        let group = g.device.create_bind_group(&BindGroupDescriptor {
            label: None,
            layout: &g.compose.get_bind_group_layout(0),
            entries: &[
                BindGroupEntry {
                    binding: 0,
                    resource: BindingResource::TextureView(&views[0]),
                },
                BindGroupEntry {
                    binding: 1,
                    resource: BindingResource::TextureView(&views[1]),
                },
                BindGroupEntry {
                    binding: 2,
                    resource: BindingResource::TextureView(&views[2]),
                },
                BindGroupEntry {
                    binding: 3,
                    resource: BindingResource::Sampler(&sampler),
                },
                BindGroupEntry {
                    binding: 4,
                    resource: args.as_entire_binding(),
                },
            ],
        });
        Self { group, args }
    }
    fn draw(&self, g: &Gpu, out: &Texture, mut p: [[f32; 4]; 9]) -> CommandEncoder {
        p[0][2] = out.width() as f32;
        p[0][3] = out.height() as f32;
        g.queue
            .write_buffer(&self.args, 0, bytemuck::cast_slice(&p));
        let mut enc = g.device.create_command_encoder(&Default::default());
        let view = out.create_view(&Default::default());
        {
            let mut pass = enc.begin_render_pass(&RenderPassDescriptor {
                color_attachments: &[Some(RenderPassColorAttachment {
                    view: &view,
                    resolve_target: None,
                    ops: Operations {
                        load: LoadOp::Clear(Color::BLACK),
                        store: StoreOp::Store,
                    },
                })],
                ..Default::default()
            });
            pass.set_pipeline(&g.compose);
            pass.set_bind_group(0, &self.group, &[]);
            pass.draw(0..3, 0..1);
        }
        enc
    }
    fn read(&self, g: &Gpu, p: [[f32; 4]; 9]) -> Option<RgbImage> {
        let (w, h) = (p[0][0] as u32, p[0][1] as u32);
        if !valid(w, h) {
            return None;
        }
        let out = g.texture(
            w,
            h,
            FORMAT,
            TextureUsages::RENDER_ATTACHMENT | TextureUsages::COPY_SRC,
        );
        let mut enc = self.draw(g, &out, p);
        let stride = w.div_ceil(64) * 256;
        let buf = g.staging(u64::from(stride * h));
        enc.copy_texture_to_buffer(
            out.as_image_copy(),
            TexelCopyBufferInfo {
                buffer: &buf,
                layout: TexelCopyBufferLayout {
                    bytes_per_row: Some(stride),
                    ..Default::default()
                },
            },
            out.size(),
        );
        g.read(enc, &buf, |b| pixels(b, stride as usize, w, h, true))
    }
}
// Preserve the export Lanczos kernel and the exact typography and LCD overlay.
// Read back only the final RGB base. The CPU encoder consumes it in Rust.
pub(crate) fn base(scene: &Scene<'_>, plan: &Layout, light: bool) -> Option<RgbImage> {
    let _permit = READBACK.try_lock().ok()?;
    attempt(|g| {
        let p = params(scene.document, plan, light);
        let (w, h) = scene.source.dimensions();
        let rect = if scene.document.photo_fit == "contain" {
            Rect::new(0., 0., w as f32, h as f32)
        } else {
            plan.photo.crop((w, h), scene.document)
        };
        let scaled = resize_crop(scene.source, rect, p[1][2] as u32, p[1][3] as u32, false).ok()?;
        let texture = g.upload(&scaled)?;
        drop(scaled);
        Material::new(g, &texture, &texture, &texture).read(g, p)
    })
}

// Each fixed layer is affine in the underlying photo. Rendering it over black
// and white preserves coverage, antialiasing, text and the LCD glass exactly.
pub(crate) struct Live {
    key: Document,
    edge: u32,
    shape: (u32, u32),
    plan: Layout,
    light: bool,
    quad: Option<[[f32; 2]; 4]>,
    material: Material,
}
impl Live {
    pub(crate) fn matches(&self, d: &Document, edge: u32) -> bool {
        let mut k = d.clone();
        k.photo_offset_x = self.key.photo_offset_x;
        k.photo_offset_y = self.key.photo_offset_y;
        k.photo_zoom = self.key.photo_zoom;
        k.photo_flip_h = self.key.photo_flip_h;
        k.photo_flip_v = self.key.photo_flip_v;
        k.paper_grain = self.key.paper_grain;
        k.photo_shadow = self.key.photo_shadow;
        k.photo_radius = self.key.photo_radius;
        &k == &self.key && self.edge == edge
    }
    pub(crate) fn prepare(scene: &Scene<'_>, edge: u32) -> Option<Self> {
        attempt(|g| {
            let d = scene.document;
            let aspect = scene.body.map_or_else(
                || scene.camera.map_or(1.5, |c| c.aspect_ratio),
                |b| b.aspect,
            );
            let shape = scene.source.dimensions();
            let mut plan = layout(d, shape, aspect, edge);
            if scene.camera.is_none() {
                plan.camera = None;
            }
            let labels = Labels::new(scene.asset, d, scene.camera);
            let quad = plan.camera.zip(scene.camera).map(|(r, c)| {
                scene
                    .body
                    .map_or(c.screen_quad, |b| b.quad)
                    .map(|[x, y]| [r.x + x * r.w, r.y + y * r.h])
            });
            let layer = |v| {
                let source = RgbImage::from_pixel(32, 32, image::Rgb([v; 3]));
                let mut img = RgbImage::from_pixel(plan.width, plan.height, image::Rgb([v; 3]));
                let flat = Scene {
                    source: &source,
                    ..*scene
                };
                flat.finish(&mut img, &plan, scene.body, &labels).ok()?;
                Some(img)
            };
            let black = layer(0)?;
            let white = layer(255)?;
            let material = Material::new(
                g,
                &g.upload(scene.source)?,
                &g.upload(&black)?,
                &g.upload(&white)?,
            );
            // write_texture retains staging memory until the next submission.
            // Browsing many layouts may never produce a single drag frame.
            g.queue.submit([]);
            g.device.poll(Maintain::Poll);
            Some(Self {
                key: d.clone(),
                edge,
                shape,
                plan,
                light: labels.light,
                quad,
                material,
            })
        })
    }
    fn args(&self, d: &Document) -> [[f32; 4]; 9] {
        let mut p = params(d, &self.plan, self.light);
        if d.photo_fit != "contain" {
            p[2] = crop(self.plan.photo, self.shape, d);
        }
        p[8][2] = 1.;
        if let Some([a, b, c, e]) = self.quad {
            let length = |s: [f32; 2], t: [f32; 2]| (s[0] - t[0]).hypot(s[1] - t[1]);
            let w = (length(a, b) + length(e, c)) * 0.5;
            let h = (length(a, e) + length(b, c)) * 0.5;
            p[3] = crop(Rect::new(0., 0., w, h), self.shape, d);
            p[6] = [a[0], a[1], b[0], b[1]];
            p[7] = [c[0], c[1], e[0], e[1]];
            p[8][3] = 1.;
        }
        p
    }
    pub(super) fn present(&self, g: &Gpu, d: &Document, texture: &Texture) {
        g.queue
            .submit(Some(self.material.draw(g, texture, self.args(d)).finish()));
    }
    #[cfg(test)]
    pub(crate) fn snapshot(&self, d: &Document) -> Option<RgbImage> {
        attempt(|g| self.material.read(g, self.args(d)))
    }
}
