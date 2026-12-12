use super::*;
use crate::models::EditRecipe;

impl Gpu {
    fn dispatch(
        &self,
        encoder: &mut CommandEncoder,
        tex: &Texture,
        params: &[[f32; 4]],
        out: &Buffer,
        hist: Option<&Buffer>,
    ) {
        let pipeline = if hist.is_some() {
            &self.inspect
        } else {
            &self.blur
        };
        let view = tex.create_view(&Default::default());
        let args = self.uniform(params);
        let mut entries = vec![
            BindGroupEntry {
                binding: 0,
                resource: BindingResource::TextureView(&view),
            },
            BindGroupEntry {
                binding: 1,
                resource: args.as_entire_binding(),
            },
            BindGroupEntry {
                binding: 2,
                resource: out.as_entire_binding(),
            },
        ];
        if let Some(hist) = hist {
            entries.push(BindGroupEntry {
                binding: 3,
                resource: hist.as_entire_binding(),
            });
        }
        let group = self.device.create_bind_group(&BindGroupDescriptor {
            label: None,
            layout: &pipeline.get_bind_group_layout(0),
            entries: &entries,
        });
        let mut pass = encoder.begin_compute_pass(&Default::default());
        pass.set_pipeline(pipeline);
        pass.set_bind_group(0, &group, &[]);
        pass.dispatch_workgroups(tex.width().div_ceil(16), tex.height().div_ceil(16), 1);
    }
}
pub(crate) fn adjust(
    src: &RgbImage,
    recipe: Option<&EditRecipe>,
    histogram: bool,
    clip: bool,
    peak: Option<[f32; 3]>,
) -> Option<(RgbImage, Option<serde_json::Value>)> {
    let (w, h) = src.dimensions();
    if !valid(w, h) {
        return None;
    }
    let _permit = READBACK.try_lock().ok()?;
    attempt(|g| {
        let tex = g.upload(src)?;
        let mut params = [[0.; 4]; 4];
        params[3] = [u8::from(histogram) as f32, u8::from(clip) as f32, 0., 0.];
        if let Some([r, b, c]) = peak {
            params[2] = [r, b, c, 1.];
        }
        if let Some(r) = recipe.filter(|r| crate::editor_export::needs_tone(r)) {
            let t = r.temperature / 100.;
            let tint = r.tint / 100.;
            let exp = 2f32.powf(r.exposure);
            params[0] = [
                (1. + t * 0.22 + tint * 0.08) * exp,
                (1. - tint * 0.14) * exp,
                (1. - t * 0.22 + tint * 0.08) * exp,
                0.,
            ];
            params[1] = [
                r.highlights / 100. * 0.35,
                r.shadows / 100. * 0.35,
                1. + r.contrast / 100. * 0.6,
                1. + r.saturation / 100.,
            ];
            params[3][2] = 1.;
        }
        let mut enc = g.device.create_command_encoder(&Default::default());
        let size = u64::from(w * h * 4);
        let out = g.buffer(size, BufferUsages::STORAGE | BufferUsages::COPY_SRC);
        let hist = g.buffer(3072, BufferUsages::STORAGE | BufferUsages::COPY_SRC);
        let read = g.staging(size + 3072);
        g.dispatch(&mut enc, &tex, &params, &out, Some(&hist));
        enc.copy_buffer_to_buffer(&out, 0, &read, 0, size);
        if histogram {
            enc.copy_buffer_to_buffer(&hist, 0, &read, size, 3072);
        }
        g.read(enc,&read,|bytes|{
            let bins=histogram.then(||{
                let counts:&[u32]=bytemuck::cast_slice(&bytes[size as usize..]);
                serde_json::json!({"r":&counts[..256],"g":&counts[256..512],"b":&counts[512..],"max":counts.iter().max()})
            });
            (pixels(bytes,w as usize*4,w,h,false),bins)
        })
    })
}

pub(crate) fn blur(src: &RgbImage, sigma: f32) -> Option<RgbImage> {
    let (w, h) = src.dimensions();
    let stride = w.div_ceil(64) * 256;
    if !(0.05..=32.).contains(&sigma)
        || !valid(w, h)
        || stride as u64 * h as u64 > 128 * 1024 * 1024
    {
        return None;
    }
    let _permit = READBACK.try_lock().ok()?;
    attempt(|g| {
        let mut enc = g.device.create_command_encoder(&Default::default());
        let tex = g.upload(src)?;
        let size = u64::from(stride * h);
        let out = g.buffer(size, BufferUsages::STORAGE | BufferUsages::COPY_SRC);
        let rd = g.staging(size);
        let mut args = [[0.; 4]; 4];
        args[0] = [0., 1., 0., sigma];
        args[1][0] = (stride / 4) as f32;
        g.dispatch(&mut enc, &tex, &args, &out, None);
        enc.copy_buffer_to_texture(
            TexelCopyBufferInfo {
                buffer: &out,
                layout: TexelCopyBufferLayout {
                    bytes_per_row: Some(stride),
                    ..Default::default()
                },
            },
            tex.as_image_copy(),
            tex.size(),
        );
        args[0] = [1., 0., 0., sigma];
        g.dispatch(&mut enc, &tex, &args, &out, None);
        enc.copy_buffer_to_buffer(&out, 0, &rd, 0, size);
        g.read(enc, &rd, |bytes| {
            pixels(bytes, stride as usize, w, h, false)
        })
    })
}
