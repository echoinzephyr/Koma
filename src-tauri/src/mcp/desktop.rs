use std::{fs, sync::Arc};
use tauri::State;

use super::{
    workspace::{Gallery, Mode, Workspace},
    PhotoServer,
};
use crate::{db::Database, media_registry::MediaRegistry, paths::AppPaths};

pub struct DesktopMcp {
    pub gallery: Arc<Gallery>,
}

impl DesktopMcp {
    pub fn new(paths: Arc<AppPaths>, db: Arc<Database>, registry: Arc<MediaRegistry>) -> Self {
        let state = Self {
            gallery: Arc::default(),
        };
        state.gallery.set_online();
        state.gallery.set_enabled(
            db.get_settings()
                .is_ok_and(|settings| settings.mcp_gallery_enabled),
        );
        let workspace = Arc::new(Workspace {
            paths,
            db,
            registry,
            mode: Mode::Gallery {
                view: state.gallery.clone(),
            },
        });
        #[cfg(windows)]
        tauri::async_runtime::spawn(async move {
            if let Err(error) = serve_pipe(workspace).await {
                eprintln!("MCP 画廊: {error}");
            }
        });
        #[cfg(unix)]
        tauri::async_runtime::spawn(async move {
            if let Err(error) = serve_unix_socket(workspace).await {
                eprintln!("MCP gallery socket: {error}");
            }
        });
        #[cfg(not(any(windows, unix)))]
        drop(workspace);
        state
    }
}

#[cfg(windows)]
pub(crate) fn pipe_name(paths: &AppPaths) -> String {
    let path = fs::canonicalize(&paths.data_root).unwrap_or_else(|_| paths.data_root.clone());
    let hash = blake3::hash(path.to_string_lossy().to_ascii_lowercase().as_bytes()).to_hex();
    format!(r"\\.\pipe\PhotoView-MCP-{}", &hash[..24])
}

#[cfg(unix)]
pub(crate) fn pipe_name(paths: &AppPaths) -> String {
    paths
        .data_root
        .join("koma-mcp.sock")
        .to_string_lossy()
        .to_string()
}

#[cfg(not(any(windows, unix)))]
pub(crate) fn pipe_name(_paths: &AppPaths) -> String {
    String::new()
}

#[cfg(windows)]
async fn serve_pipe(workspace: Arc<Workspace>) -> Result<(), String> {
    use rmcp::ServiceExt;
    use tokio::net::windows::named_pipe::ServerOptions;
    let pipe_name = pipe_name(&workspace.paths);
    let create = |first: bool| {
        crate::storage_device::with_user_security(|security| {
            let mut options = ServerOptions::new();
            options
                .first_pipe_instance(first)
                .reject_remote_clients(true);
            // The descriptor is valid for the duration of the CreateNamedPipeW call.
            unsafe {
                options.create_with_security_attributes_raw(
                    &pipe_name,
                    (security as *const windows_sys::Win32::Security::SECURITY_ATTRIBUTES)
                        .cast_mut()
                        .cast(),
                )
            }
        })
    };
    let mut listener = create(true).map_err(|e| e.to_string())?;
    loop {
        listener.connect().await.map_err(|e| e.to_string())?;
        let new = create(false).map_err(|e| e.to_string())?;
        let connection = std::mem::replace(&mut listener, new);
        let server = PhotoServer::new(workspace.clone());
        tokio::spawn(async move {
            let state = server.clone();
            if let Ok(service) = server.serve(tokio::io::split(connection)).await {
                let _ = service.waiting().await;
            }
            state.disconnect();
        });
    }
}

#[cfg(windows)]
pub async fn proxy_stdio(paths: Arc<AppPaths>) -> Result<(), String> {
    use tokio::{io::AsyncWriteExt, net::windows::named_pipe::ClientOptions};
    let pipe_name = pipe_name(&paths);
    let stream = match ClientOptions::new().open(&pipe_name) {
        Ok(stream) => stream,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            let db = Arc::new(Database::open(&paths.db_path)?);
            let cache = Arc::new(crate::cache::ImageCache::new(paths.clone(), 64));
            let registry = Arc::new(MediaRegistry::new(cache));
            let workspace = Arc::new(Workspace {
                paths,
                db,
                registry,
                mode: Mode::Gallery {
                    view: Arc::default(),
                },
            });
            return super::serve_stdio(workspace).await;
        }
        Err(error) => {
            return Err(format!(
                "无法连接 PhotoView 画廊，请重新启动客户端: {error}"
            ))
        }
    };
    let (mut from_app, mut to_app) = tokio::io::split(stream);
    let mut input = tokio::io::stdin();
    let mut output = tokio::io::stdout();
    let result = tokio::select! {
        result = tokio::io::copy(&mut input, &mut to_app) => result,
        result = tokio::io::copy(&mut from_app, &mut output) => result,
    };
    let _ = output.flush().await;
    result.map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(unix)]
async fn serve_unix_socket(workspace: Arc<Workspace>) -> Result<(), String> {
    use rmcp::ServiceExt;
    use std::os::unix::fs::PermissionsExt;
    use tokio::net::UnixListener;

    let sock_path = workspace.paths.data_root.join("koma-mcp.sock");
    let _ = fs::remove_file(&sock_path);
    let listener = UnixListener::bind(&sock_path).map_err(|e| e.to_string())?;
    let _ = fs::set_permissions(&sock_path, fs::Permissions::from_mode(0o600));
    loop {
        let (stream, _) = listener.accept().await.map_err(|e| e.to_string())?;
        let server = PhotoServer::new(workspace.clone());
        tokio::spawn(async move {
            let state = server.clone();
            if let Ok(service) = server.serve(tokio::io::split(stream)).await {
                let _ = service.waiting().await;
            }
            state.disconnect();
        });
    }
}

#[cfg(unix)]
pub async fn proxy_stdio(paths: Arc<AppPaths>) -> Result<(), String> {
    use tokio::{io::AsyncWriteExt, net::UnixStream};
    let sock_path = paths.data_root.join("koma-mcp.sock");
    let stream = match UnixStream::connect(&sock_path).await {
        Ok(stream) => stream,
        Err(error)
            if matches!(
                error.kind(),
                std::io::ErrorKind::NotFound | std::io::ErrorKind::ConnectionRefused
            ) =>
        {
            let db = Arc::new(Database::open(&paths.db_path)?);
            let cache = Arc::new(crate::cache::ImageCache::new(paths.clone(), 64));
            let registry = Arc::new(MediaRegistry::new(cache));
            let workspace = Arc::new(Workspace {
                paths,
                db,
                registry,
                mode: Mode::Gallery {
                    view: Arc::default(),
                },
            });
            return super::serve_stdio(workspace).await;
        }
        Err(error) => return Err(format!("Failed to connect to Koma gallery socket: {error}")),
    };
    let (mut from_app, mut to_app) = tokio::io::split(stream);
    let mut input = tokio::io::stdin();
    let mut output = tokio::io::stdout();
    let result = tokio::select! {
        result = tokio::io::copy(&mut input, &mut to_app) => result,
        result = tokio::io::copy(&mut from_app, &mut output) => result,
    };
    let _ = output.flush().await;
    result.map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(not(any(windows, unix)))]
pub async fn proxy_stdio(_paths: Arc<AppPaths>) -> Result<(), String> {
    Err("Gallery MCP mode requires Windows or Unix".into())
}

#[tauri::command]
pub fn set_mcp_gallery_selection(
    root: Option<String>,
    ids: Vec<String>,
    state: State<'_, DesktopMcp>,
) {
    state.gallery.select(root.as_deref(), ids);
}
