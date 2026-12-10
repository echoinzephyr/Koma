pub mod desktop;
#[cfg(test)]
mod tests;
pub mod workspace;

use base64::{engine::general_purpose::STANDARD, Engine};
use rmcp::{
    handler::server::{router::tool::ToolRouter, wrapper::Parameters},
    model::{CallToolResult, ContentBlock, ServerCapabilities, ServerConfig},
    schemars, tool, tool_handler, tool_router, ServerHandler, ServiceExt,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, VecDeque},
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use uuid::Uuid;

use crate::io_scheduler::{Priority, Request};
use workspace::{display_path, photo, photo_paths_json, Snapshot, Workspace};

#[derive(Clone)]
pub struct PhotoServer {
    workspace: Arc<Workspace>,
    disconnected: Arc<AtomicBool>,
    pages: Arc<Mutex<VecDeque<Page>>>,
    tool_router: ToolRouter<Self>,
}

struct Page {
    id: Uuid,
    revision: String,
    rows: Vec<Value>,
}

impl PhotoServer {
    pub fn new(workspace: Arc<Workspace>) -> Self {
        Self {
            workspace,
            disconnected: Arc::default(),
            pages: Arc::default(),
            tool_router: Self::tool_router(),
        }
    }

    pub fn disconnect(&self) {
        self.disconnected.store(true, Ordering::Release);
        crate::io_scheduler::scheduler().wake_all();
    }

    async fn snapshot(&self) -> Result<Arc<Snapshot>, String> {
        self.workspace.snapshot(self.disconnected.clone()).await
    }
}

fn ok(value: Value) -> CallToolResult {
    CallToolResult::structured(value)
}
fn failure(message: String) -> CallToolResult {
    CallToolResult::structured_error(json!({"message": message}))
}
fn response(r: Result<Value, String>) -> CallToolResult {
    r.map_or_else(failure, ok)
}

#[derive(Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
struct PhotoId {
    asset_id: String,
}

#[derive(Deserialize, schemars::JsonSchema, Default)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
#[schemars(crate = "rmcp::schemars")]
struct Search {
    date_from: Option<String>,
    date_to: Option<String>,
    camera: Option<String>,
    lens: Option<String>,
    min_rating: Option<u8>,
    flag: Option<String>,
    format: Option<String>,
    keyword: Option<String>,
    sort: Option<String>,
    limit: Option<usize>,
    cursor: Option<String>,
}

#[tool_router]
impl PhotoServer {
    #[tool(
        description = "Describe the connected Koma (PhotoView) photo source, root path, and camera/lens summary. Read-only."
    )]
    async fn get_workspace_info(&self) -> CallToolResult {
        let enabled = self.workspace.gallery_enabled().unwrap_or(false);
        let mut info = json!({
            "mode": self.workspace.mode(),
            "galleryLinked": enabled,
            "readOnly": true,
        });
        match self.snapshot().await {
            Ok(snapshot) => {
                let mut dates = BTreeMap::new();
                let mut cameras = BTreeMap::new();
                let mut lenses = BTreeMap::new();
                for a in snapshot.assets.values() {
                    *dates.entry(a.date_group.as_str()).or_insert(0u32) += 1;
                    if let Some(v) = &a.exif.camera_model {
                        *cameras.entry(v).or_insert(0u32) += 1;
                    }
                    if let Some(v) = &a.exif.lens_model {
                        *lenses.entry(v).or_insert(0u32) += 1;
                    }
                }
                let range = (
                    dates.first_key_value().map(|(k, _)| *k),
                    dates.last_key_value().map(|(k, _)| *k),
                );
                info["source"] = json!({
                    "name": snapshot.root.file_name().unwrap_or(snapshot.root.as_os_str()).to_string_lossy(),
                    "rootPath": display_path(&snapshot.root),
                    "count": snapshot.assets.len(),
                    "dateRange": range,
                    "cameras": cameras,
                    "lenses": lenses,
                });
            }
            Err(message) => info["message"] = json!(message),
        }
        ok(info)
    }

    #[tool(
        description = "Search Koma (PhotoView) indexed photos and return asset IDs, metadata, and canonical file paths for downstream editors such as PhotoCraft. Formats: pairedRawJpg, pairedRawHif, rawOnly, jpgOnly, hifOnly, video. Sort: dateDesc, dateAsc, nameAsc, nameDesc, ratingDesc. Pass the returned cursor alone to continue."
    )]
    async fn search_photos(&self, Parameters(query): Parameters<Search>) -> CallToolResult {
        response(self.search(query).await)
    }

    #[tool(
        description = "Read capture metadata, EXIF, non-destructive edit recipe, and local file paths (raw/jpg/hif/video/sidecarXml) for a photo asset ID."
    )]
    async fn get_photo_details(&self, Parameters(input): Parameters<PhotoId>) -> CallToolResult {
        response(
            async {
                let snapshot = self.snapshot().await?;
                let mut asset = [snapshot
                    .get(&input.asset_id)
                    .cloned()
                    .ok_or("素材 ID 已失效，请重新查询")?];
                self.workspace.edits(&mut asset)?;
                let prefer_jpg = self.workspace.prefer_jpg_for_editor();
                let mut value = photo(&snapshot, &asset[0], prefer_jpg);
                value["exif"] = json!(asset[0].exif);
                value["paths"] = photo_paths_json(&asset[0]);
                value["editRecipe"] = json!(asset[0].edit_recipe);
                Ok(value)
            }
            .await,
        )
    }

    #[tool(
        description = "Return a JPEG preview up to 640px long edge with the current non-destructive edit recipe applied."
    )]
    async fn get_photo_preview(&self, Parameters(input): Parameters<PhotoId>) -> CallToolResult {
        let result = async {
            let snapshot = self.snapshot().await?;
            let mut asset = [snapshot
                .get(&input.asset_id)
                .cloned()
                .ok_or("素材 ID 已失效，请重新查询")?];
            let workspace = self.workspace.clone();
            let stopped = self.disconnected.clone();
            tokio::task::spawn_blocking(move || {
                workspace.edits(&mut asset)?;
                let asset = &asset[0];
                if matches!(asset.kind, crate::models::AssetKind::Video) {
                    return Err("视频素材没有照片预览".into());
                }
                if !workspace.snapshot_valid(snapshot.epoch)
                    || !workspace::asset_paths(asset).all(|path| {
                        std::fs::canonicalize(path).is_ok_and(|p| p.starts_with(&snapshot.root))
                    })
                {
                    return Err("素材已失效，请重新查询".into());
                }
                let cancelled =
                    || stopped.load(Ordering::Acquire) || !workspace.snapshot_valid(snapshot.epoch);
                let io = Request::new(Priority::Visible, &cancelled);
                let (jpeg, _) = crate::exif_frame::render_preview_jpeg(
                    asset,
                    &workspace.registry.cache,
                    Some(640),
                    &io,
                )?;
                io.check().map_err(|e| e.to_string())?;
                Ok::<_, String>(STANDARD.encode(jpeg))
            })
            .await
            .map_err(|e| e.to_string())?
        }
        .await;
        result.map_or_else(failure, |jpeg| {
            CallToolResult::success(vec![ContentBlock::image(jpeg, "image/jpeg")])
        })
    }

    #[tool(
        description = "Return the Koma desktop gallery's ordered current selection with local file paths ready to pass to external editors such as PhotoCraft MCP."
    )]
    async fn get_gallery_selection(&self) -> CallToolResult {
        response(
            async {
                let snapshot = self.snapshot().await?;
                Ok(json!({ "photos": self.workspace.selected(&snapshot)? }))
            }
            .await,
        )
    }
}

impl PhotoServer {
    async fn search(&self, query: Search) -> Result<Value, String> {
        let snapshot = self.snapshot().await?;
        let page_size = query.limit.unwrap_or(50).clamp(1, 100);
        let mut pages = self.pages.lock().unwrap();
        if let Some(cursor) = query.cursor {
            let (id, offset) = cursor.split_once(':').ok_or("分页标识无效")?;
            let id = Uuid::parse_str(id).map_err(|_| "分页标识无效")?;
            let offset: usize = offset.parse().map_err(|_| "分页标识无效")?;
            let page = pages
                .iter()
                .find(|p| p.id == id && p.revision == snapshot.revision)
                .ok_or("查询快照已失效，请重新搜索")?;
            return page_result(page, offset, page_size);
        }
        for date in [&query.date_from, &query.date_to].into_iter().flatten() {
            chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d")
                .map_err(|_| "日期必须是 YYYY-MM-DD")?;
        }
        if query.min_rating.is_some_and(|value| value > 5) {
            return Err("评分应为 0–5".into());
        }
        let matches = |value: Option<&str>, query: &Option<String>| {
            query
                .as_ref()
                .is_none_or(|q| value.is_some_and(|v| v.to_lowercase().contains(&q.to_lowercase())))
        };
        let mut items: Vec<_> = snapshot
            .assets
            .values()
            .filter(|a| {
                let format = serde_json::to_value(&a.kind).unwrap_or_default();
                let flag = serde_json::to_value(a.flag).unwrap_or_default();
                query.date_from.as_ref().is_none_or(|v| &a.date_group >= v)
                    && query.date_to.as_ref().is_none_or(|v| &a.date_group <= v)
                    && query.min_rating.is_none_or(|v| a.rating >= v)
                    && query.flag.as_ref().is_none_or(|v| flag.as_str() == Some(v))
                    && query
                        .format
                        .as_ref()
                        .is_none_or(|v| format.as_str() == Some(v))
                    && matches(a.exif.camera_model.as_deref(), &query.camera)
                    && matches(a.exif.lens_model.as_deref(), &query.lens)
                    && (matches(Some(&a.stem), &query.keyword)
                        || workspace::asset_paths(a).any(|path| {
                            matches(
                                path.file_name().and_then(|name| name.to_str()),
                                &query.keyword,
                            )
                        }))
            })
            .collect();
        let sort = query.sort.as_deref().unwrap_or("dateDesc");
        if !["dateDesc", "dateAsc", "nameAsc", "nameDesc", "ratingDesc"].contains(&sort) {
            return Err("不支持该排序".into());
        }
        items.sort_by(|a, b| {
            (match sort {
                "dateAsc" => a.captured_at.cmp(&b.captured_at),
                "nameAsc" => a.stem.cmp(&b.stem),
                "nameDesc" => b.stem.cmp(&a.stem),
                "ratingDesc" => b
                    .rating
                    .cmp(&a.rating)
                    .then_with(|| b.captured_at.cmp(&a.captured_at)),
                _ => b.captured_at.cmp(&a.captured_at),
            })
            .then_with(|| a.id.cmp(&b.id))
        });
        let prefer_jpg = self.workspace.prefer_jpg_for_editor();
        let page = Page {
            id: Uuid::new_v4(),
            revision: snapshot.revision.clone(),
            rows: items
                .iter()
                .map(|a| photo(&snapshot, a, prefer_jpg))
                .collect(),
        };
        let result = page_result(&page, 0, page_size)?;
        if pages.len() == 8 {
            pages.pop_front();
        }
        pages.push_back(page);
        Ok(result)
    }
}

fn page_result(page: &Page, start: usize, limit: usize) -> Result<Value, String> {
    if start > page.rows.len() {
        return Err("分页标识超出范围".into());
    }
    let end = start.saturating_add(limit).min(page.rows.len());
    Ok(json!({
        "photos": &page.rows[start..end],
        "total": page.rows.len(),
        "nextCursor": (end < page.rows.len()).then(|| format!("{}:{end}", page.id)),
    }))
}

#[tool_handler(router = self.tool_router)]
impl ServerHandler for PhotoServer {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(rmcp::model::Implementation::new(
                "Koma",
                env!("CARGO_PKG_VERSION"),
            ))
            .with_instructions(
                "Read-only Koma (PhotoView) photo library and desktop gallery selection provider. Use it to browse, filter, inspect EXIF/previews, and retrieve local file paths to hand off to external editing tools such as PhotoCraft MCP.",
            )
    }
}

pub async fn run_stdio(args: impl IntoIterator<Item = std::ffi::OsString>) -> Result<(), String> {
    let mut args = args.into_iter();
    let (mut mode, mut root, mut data) = (None, None, None);
    while let Some(flag) = args.next() {
        let value = args
            .next()
            .ok_or_else(|| format!("缺少 {:?} 的参数", flag))?;
        match flag.to_str() {
            Some("--mode") => mode = value.into_string().ok(),
            Some("--root") => root = Some(PathBuf::from(value)),
            Some("--data-dir") => data = Some(PathBuf::from(value)),
            _ => return Err(format!("不支持的参数 {flag:?}")),
        }
    }
    let paths = workspace::data_paths(data)?;
    match mode.as_deref().unwrap_or("directory") {
        "gallery" => desktop::proxy_stdio(paths).await,
        "directory" => {
            let workspace = Workspace::directory(paths, root.ok_or("指定目录模式需要 --root")?)?;
            serve_stdio(workspace).await
        }
        _ => Err("--mode 必须是 directory 或 gallery".into()),
    }
}

pub async fn serve_stdio(workspace: Arc<Workspace>) -> Result<(), String> {
    let server = PhotoServer::new(workspace);
    let state = server.clone();
    let service = server
        .serve(rmcp::transport::stdio())
        .await
        .map_err(|e| e.to_string())?;
    let result = service.waiting().await.map_err(|e| e.to_string());
    state.disconnect();
    result.map(|_| ())
}
