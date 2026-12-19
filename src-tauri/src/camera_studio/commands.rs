use super::{
    jobs::{Batch, Item, Job, Options, Status},
    preview::{Cache, Input},
    session::{presets, Edit, Session, View},
    *,
};
use crate::commands::AppState;
use std::sync::{atomic::Ordering, Arc, Mutex};
use tauri::State;
struct Active {
    calibration: Option<Arc<Calibration>>,
    seen: BTreeMap<String, (source::Stamp, Option<crate::models::EditRecipe>)>,
    session: Session,
    cache: Arc<Mutex<Cache>>,
    models: Arc<Vec<CameraModelSpec>>,
}
impl Drop for Active {
    fn drop(&mut self) {
        self.session.ticket.fetch_add(1, Ordering::Release);
    }
}
#[derive(Default)]
pub struct Service {
    active: Mutex<Option<Active>>,
    job: Mutex<Option<Arc<Job>>>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    session_id: String,
    revision: u64,
}
impl Service {
    pub(crate) fn exporting(&self) -> bool {
        self.job.lock().map_or(true, |job| {
            job.as_ref().is_some_and(|job| job.status.lock().map_or(true, |s| !s.done))
        })
    }

    fn with<T>(
        &self,
        v: &Version,
        f: impl FnOnce(&mut Active) -> Result<T, String>,
    ) -> Result<T, String> {
        let mut guard = self.active.lock().map_err(|e| e.to_string())?;
        let a = guard
            .as_mut()
            .filter(|a| a.session.id == v.session_id && a.session.revision == v.revision)
            .ok_or("作品已更新或关闭，请重试")?;
        f(a)
    }
}

#[tauri::command]
pub async fn studio_open_session(
    ids: Vec<String>,
    active: String,
    state: State<'_, AppState>,
    service: State<'_, Service>,
) -> Result<serde_json::Value, String> {
    #[cfg(windows)]
    gpu::warm_up();
    let session = Session::new(&state.registry, ids, active)?;
    let models = list_camera_models(&state.db)?;
    let result = serde_json::json!({"view":session.view(),"templates":presets(),"cameras":models});
    *service.active.lock().map_err(|e| e.to_string())? = Some(Active {
        calibration: None,
        seen: BTreeMap::new(),
        session,
        cache: Default::default(),
        models: Arc::new(models),
    });
    Ok(result)
}

#[tauri::command]
pub fn studio_apply_edit(
    version: Version,
    edit: Edit,
    refresh: bool,
    state: State<'_, AppState>,
    service: State<'_, Service>,
) -> Result<View, String> {
    let drafts = if matches!(edit, Edit::Draft { .. }) {
        state.db.list_studio_drafts()?
    } else {
        vec![]
    };
    service.with(&version, |a| {
        if a.session.epoch != state.registry.epoch() {
            return Err("图库已切换，请重新打开工坊".into());
        }
        if refresh {
            a.models = Arc::new(list_camera_models(&state.db)?);
            a.cache = Default::default()
        }
        a.session.apply(&state.registry, edit, &drafts)
    })
}

#[tauri::command]
pub fn studio_write_draft(
    version: Version,
    state: State<'_, AppState>,
    service: State<'_, Service>,
) -> Result<StudioDraft, String> {
    let (asset, d) = service.with(&version, |a| {
        a.session.snapshot(&state.registry, &a.session.active)
    })?;
    let preset = presets()
        .into_iter()
        .find(|p| p.id == d.template_id)
        .unwrap();
    state.db.save_studio_draft(&StudioDraft {
        id: format!("draft-{}", Uuid::new_v4()),
        name: format!("{} {}", preset.name, asset.stem),
        asset_id: asset.id,
        template_id: serde_json::to_value(d.template_id)
            .unwrap()
            .as_str()
            .unwrap()
            .to_owned(),
        camera_id: d.camera_id.clone(),
        state_json: serde_json::to_string(&d).map_err(|e| e.to_string())?,
        updated_at: Utc::now().timestamp_millis(),
    })
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    #[serde(default)]
    prepare_surface: bool,
    edge: u32,
    export_edge: u32,
    fast: bool,
    proof: bool,
}
#[tauri::command]
pub async fn studio_preview(
    version: Version,
    options: Preview,
    state: State<'_, AppState>,
    service: State<'_, Service>,
) -> Result<tauri::ipc::Response, String> {
    let input = service.with(&version, |a| {
        let s = &a.session;
        let (asset, document) = s.snapshot(&state.registry, &s.active)?;
        Ok(Input {
            registry: state.registry.clone(),
            epoch: s.epoch,
            ticket: s.ticket.clone(),
            request: s.ticket.fetch_add(1, Ordering::AcqRel) + 1,
            cache: a.cache.clone(),
            models: a.models.clone(),
            root: state.paths.data_root.clone(),
            db: state.db.clone(),
            asset,
            document,
            fast: options.fast,
            proof: options.proof,
            edge: options.edge,
            prepare_surface: options.prepare_surface,
            export_edge: options.export_edge,
        })
    })?;
    let ticket = input.request;
    let recipe = input.asset.edit_recipe.clone();
    let (bytes, geometry, stamp) = tokio::task::spawn_blocking(move || input.render())
        .await
        .map_err(|e| e.to_string())??;
    service.with(&version, |a| {
        if a.session.ticket.load(Ordering::Acquire) != ticket {
            return Err("预览已过期".into());
        }
        a.seen.insert(a.session.active.clone(), (stamp, recipe));
        a.session.geometry = Some(geometry);
        Ok(bytes)
    })
}

#[tauri::command]
pub async fn studio_start_export(
    version: Version,
    options: Options,
    state: State<'_, AppState>,
    service: State<'_, Service>,
) -> Result<Status, String> {
    if options.ids.is_empty()
        || !(320..=4800).contains(&options.edge)
        || !(50..=100).contains(&options.quality)
    {
        return Err("请选择照片并检查导出尺寸和质量".into());
    }
    let mut slot = service.job.lock().map_err(|e| e.to_string())?;
    if slot
        .as_ref()
        .is_some_and(|j| !j.status.lock().unwrap().done)
    {
        return Err("已有导出任务正在进行".into());
    }
    let dir = state.paths.frame_output_dir(
        &state.db.get_settings()?,
        options.output_dir_override.as_deref(),
    );
    let batch = service.with(&version, |a| {
        let mut ids: HashSet<_> = options.ids.iter().cloned().collect();
        let mut items = Vec::new();
        for id in &a.session.ids {
            if ids.remove(id) {
                let (asset, doc) = a.session.snapshot(&state.registry, id)?;
                items.push(Item {
                    stamp: source::stamp(&asset).and_then(|stamp| {
                        if a.seen.get(id).is_some_and(|(seen, recipe)| {
                            *seen != stamp || *recipe != asset.edit_recipe
                        }) {
                            return Err("照片或调色已变更，请重新预览".into());
                        }
                        Ok(stamp)
                    }),
                    asset,
                    doc,
                });
            }
        }
        if !ids.is_empty() {
            return Err("导出列表含未知照片".into());
        }
        Ok(Batch {
            items,
            options,
            dir,
            registry: state.registry.clone(),
            epoch: a.session.epoch,
            root: state.paths.data_root.clone(),
            db: state.db.clone(),
            models: a.models.clone(),
        })
    })?;
    let job = Arc::new(Job::new(batch.items.len()));
    let status = job.status.lock().unwrap().clone();
    *slot = Some(job.clone());
    tauri::async_runtime::spawn_blocking(move || job.run(&batch));
    Ok(status)
}
#[tauri::command]
pub fn studio_job_status(service: State<'_, Service>) -> Result<Option<Status>, String> {
    let guard = service.job.lock().map_err(|e| e.to_string())?;
    Ok(guard.as_ref().map(|job| job.status.lock().unwrap().clone()))
}
#[tauri::command]
pub fn studio_cancel_job(id: String, service: State<'_, Service>) -> Result<(), String> {
    let guard = service.job.lock().map_err(|e| e.to_string())?;
    let job = guard
        .as_ref()
        .filter(|j| j.status.lock().unwrap().id == id)
        .ok_or("任务不存在")?;
    job.cancel.store(true, Ordering::Release);
    Ok(())
}
#[tauri::command]
pub fn studio_close_session(
    window: tauri::WebviewWindow,
    session_id: String,
    service: State<'_, Service>,
) {
    #[cfg(windows)]
    studio_hide_surface(window, session_id.clone(), u64::MAX, true);
    if let Ok(mut slot) = service.active.lock() {
        if slot.as_ref().is_some_and(|a| a.session.id == session_id) {
            *slot = None
        }
    }
}

#[tauri::command]
pub async fn studio_camera_thumbnail(
    camera_id: String,
    colorway_id: String,
    state: State<'_, AppState>,
) -> Result<tauri::ipc::Response, String> {
    let root = state.paths.data_root.clone();
    let db = state.db.clone();
    tokio::task::spawn_blocking(move || {
        // An import can update the card before the current session refreshes.
        let model = list_camera_models(&db)?
            .into_iter()
            .find(|c| c.id == camera_id)
            .ok_or("机身已移除")?;
        let mut doc = document::Document {
            manual_camera: true,
            camera_id,
            colorway_id,
            show_lcd_hud: false,
            ..Default::default()
        };
        let camera = preview::Camera::load(&root, &db, Some(model), &doc);
        camera.normalize(&mut doc);
        let spec = camera.spec.as_ref().ok_or("机身不可用")?;
        let body = camera.body.as_deref();
        let aspect = body.map_or(spec.aspect_ratio, |b| b.aspect);
        let mut image = image::RgbImage::from_pixel(248, 164, image::Rgb([52, 56, 65]));
        let area = document::Rect::new(8., 6., 232., 152.).fit(aspect);
        // A neutral display sample avoids exposing the open photo in the library.
        let sample = image::RgbImage::from_fn(150, 100, |x, y| {
            let v = ((x + 2 * y) / 5) as u8;
            image::Rgb([111 - v, 145 - v, 162 - v])
        });
        screen::draw(&mut image, area, &sample, &doc, spec, body, "")?;
        let kind = match body {
            Some(b) if b.bundled => "photo",
            Some(_) => "custom",
            None if spec.brand == "SONY" && !spec.is_custom => "detailed",
            None => "illustration",
        };
        preview::packet(
            serde_json::json!({"kind":kind}),
            render::encode(image, ExifFrameFormat::Jpg, 92)?,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

struct Calibration {
    image: image::RgbImage,
    sample: Option<image::RgbImage>,
    hud: String,
}
#[tauri::command]
pub async fn studio_prepare_camera_photo(
    source_path: String,
    auto_remove_bg: bool,
    state: State<'_, AppState>,
    service: State<'_, Service>,
) -> Result<PreparedCameraPhotoMeta, String> {
    let (cache, asset, version) = {
        let guard = service.active.lock().map_err(|e| e.to_string())?;
        let a = guard.as_ref().ok_or("会话已关闭")?;
        let (asset, _) = a.session.snapshot(&state.registry, &a.session.active)?;
        (
            a.cache.clone(),
            asset,
            Version {
                session_id: a.session.id.clone(),
                revision: a.session.revision,
            },
        )
    };
    let (calibration, meta) = tokio::task::spawn_blocking(move || -> Result<_, String> {
        let (png, meta) = process_camera_photo(Path::new(&source_path), auto_remove_bg)?;
        let body = image::load_from_memory(&png)
            .map_err(|e| e.to_string())?
            .resize(900, 600, image::imageops::FilterType::Triangle)
            .into_rgba8();
        let mut image = image::RgbImage::from_fn(body.width(), body.height(), |x, y| {
            if (x / 12 + y / 12) % 2 == 0 {
                image::Rgb([27, 31, 42])
            } else {
                image::Rgb([38, 43, 55])
            }
        });
        let r = document::Rect::new(0., 0., image.width() as f32, image.height() as f32);
        screen::composite(&mut image, &body, r)?;
        let sample = cache.lock().map_err(|e| e.to_string())?.sample(&asset.id);
        let hud = labels::Labels::new(&asset, &Default::default(), None).hud;
        Ok((Calibration { image, sample, hud }, meta))
    })
    .await
    .map_err(|e| e.to_string())??;
    service.with(&version, |a| {
        a.calibration = Some(Arc::new(calibration));
        Ok(meta)
    })
}
#[tauri::command]
pub async fn studio_calibrate(
    mut quad: assets::Quad,
    straighten: bool,
    service: State<'_, Service>,
) -> Result<tauri::ipc::Response, String> {
    let data = service
        .active
        .lock()
        .map_err(|e| e.to_string())?
        .as_ref()
        .and_then(|a| a.calibration.clone())
        .ok_or("请先选择机身图片")?;
    tokio::task::spawn_blocking(move || {
        for x in quad.iter_mut().flatten() {
            *x = x.clamp(0.01, 0.99)
        }
        if straighten {
            quad = [
                quad[0],
                [quad[2][0], quad[0][1]],
                quad[2],
                [quad[0][0], quad[2][1]],
            ]
        }
        let valid = valid_screen_quad(&quad);
        let mut out = data.image.clone();
        let r = document::Rect::new(0., 0., out.width() as f32, out.height() as f32);
        if let Some(sample) = data.sample.as_ref().filter(|_| valid) {
            screen::project(&mut out, r, quad, sample, &Default::default(), &data.hud)?;
        }
        preview::packet(
            serde_json::json!({"quad":quad,"valid":valid}),
            render::encode(out, ExifFrameFormat::Jpg, 94)?,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(windows)]
#[tauri::command]
pub async fn studio_present(
    window: tauri::WebviewWindow,
    version: Version,
    viewport: gpu::surface::Viewport,
    state: State<'_, AppState>,
    service: State<'_, Service>,
) -> Result<Option<String>, String> {
    let (ticket, request, live, doc) = service.with(&version, |a| {
        let s = &a.session;
        let (_, _, edge) = s.geometry.ok_or("尚无画布")?;
        let (asset, mut doc) = s.snapshot(&state.registry, &s.active)?;
        let live = a
            .cache
            .try_lock()
            .ok()
            .and_then(|cache| cache.live(&asset, &mut doc, edge));
        Ok((
            s.ticket.clone(),
            s.ticket.load(Ordering::Acquire),
            live,
            doc,
        ))
    })?;
    let Some(live) = live else { return Ok(None) };
    let (tx, rx) = tokio::sync::oneshot::channel();
    let owner = window.clone();
    window
        .run_on_main_thread(move || {
            if ticket.load(Ordering::Acquire) == request {
                let _ = tx.send(gpu::surface::present(
                    &owner,
                    &version.session_id,
                    version.revision,
                    viewport,
                    &live,
                    &doc,
                ));
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(rx.await.ok().flatten())
}

#[cfg(windows)]
#[tauri::command]
pub fn studio_hide_surface(
    window: tauri::WebviewWindow,
    session_id: String,
    through: u64,
    release: bool,
) {
    let _ = window.run_on_main_thread(move || gpu::surface::hide(&session_id, through, release));
}
