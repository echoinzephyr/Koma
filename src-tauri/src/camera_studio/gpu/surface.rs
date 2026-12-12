//! Short-lived native preview above the WebView only during a captured drag.
//! Creation, presentation and destruction are confined to the main HWND thread.
use super::{super::document::Document, *};
use std::{cell::RefCell, num::NonZeroIsize, ptr::null_mut};
use wgpu::rwh::{RawDisplayHandle, RawWindowHandle, Win32WindowHandle, WindowsDisplayHandle};
use windows_sys::Win32::{
    Foundation::{HWND, RECT},
    UI::WindowsAndMessaging::*,
};

#[derive(serde::Deserialize, Clone, Copy)]
pub(crate) struct Viewport {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}
impl Viewport {
    fn fits(self, w: i32, h: i32) -> bool {
        self.x >= 0
            && self.y >= 0
            && self.width >= 16
            && self.height >= 16
            && valid(self.width, self.height)
            && self.x <= w - self.width as i32
            && self.y <= h - self.height as i32
    }
}
struct Child(HWND);
impl Drop for Child {
    fn drop(&mut self) {
        // SAFETY: the child is private and only used on its owner thread.
        unsafe {
            DestroyWindow(self.0);
        }
    }
}
struct Host {
    // Field drop order releases the swapchain before destroying its HWND.
    chain: Surface<'static>,
    child: Child,
    session: String,
    revision: u64,
    size: (u32, u32),
}
thread_local! {static HOST:RefCell<Option<Host>>=const{RefCell::new(None)};}
impl Host {
    fn new(g: &Gpu, parent: HWND, session: &str, v: Viewport) -> Option<Self> {
        // SAFETY: STATIC is a predefined Win32 class. Only a child of the
        // calling Tauri window is created; no client-supplied HWND is used.
        let hwnd = unsafe {
            CreateWindowExW(
                WS_EX_NOACTIVATE | WS_EX_TRANSPARENT,
                windows_sys::w!("STATIC"),
                std::ptr::null(),
                WS_CHILD | WS_DISABLED | WS_CLIPSIBLINGS,
                v.x,
                v.y,
                v.width as i32,
                v.height as i32,
                parent,
                null_mut(),
                null_mut(),
                std::ptr::null(),
            )
        };
        let raw = Win32WindowHandle::new(NonZeroIsize::new(hwnd as isize)?);
        let child = Child(hwnd);
        // SAFETY: Host owns the HWND and drops the surface first. Window
        // shutdown and resizing also release HOST on the owner thread.
        let chain = unsafe {
            g.instance
                .create_surface_unsafe(SurfaceTargetUnsafe::RawHandle {
                    raw_display_handle: RawDisplayHandle::Windows(WindowsDisplayHandle::new()),
                    raw_window_handle: RawWindowHandle::Win32(raw),
                })
                .ok()?
        };
        let mut config = chain.get_default_config(&g.adapter, v.width, v.height)?;
        let caps = chain.get_capabilities(&g.adapter);
        if !caps.formats.contains(&TextureFormat::Bgra8Unorm) {
            return None;
        }
        config.format = TextureFormat::Bgra8Unorm;
        config.present_mode = PresentMode::AutoVsync;
        config.desired_maximum_frame_latency = 2;
        chain.configure(&g.device, &config);
        Some(Self {
            chain,
            child,
            session: session.to_string(),
            revision: 0,
            size: (v.width, v.height),
        })
    }
}

pub(crate) fn clear() {
    HOST.with(|h| {
        if let Ok(mut slot) = h.try_borrow_mut() {
            *slot = None;
        }
    });
}
pub(crate) fn hide(session: &str, through: u64, release: bool) {
    HOST.with(|h| {
        let mut slot = h.borrow_mut();
        if let Some(host) = slot
            .as_ref()
            .filter(|s| s.session == session && s.revision <= through)
        {
            if release {
                *slot = None;
            } else {
                unsafe {
                    ShowWindow(host.child.0, SW_HIDE);
                }
            }
        }
    });
}

pub(crate) fn present(
    window: &tauri::WebviewWindow,
    session: &str,
    rev: u64,
    v: Viewport,
    live: &Live,
    d: &Document,
) -> Option<String> {
    let parent = window.hwnd().ok()?.0 as HWND;
    // SAFETY: called by run_on_main_thread with a live window and stack RECT.
    let mut rect: RECT = unsafe { std::mem::zeroed() };
    if unsafe { GetClientRect(parent, &mut rect) } == 0 || !v.fits(rect.right, rect.bottom) {
        return None;
    }
    let result = attempt(|g| {
        HOST.with(|h| {
            let mut slot = h.borrow_mut();
            if slot
                .as_ref()
                .is_none_or(|s| s.session != session || s.size != (v.width, v.height))
            {
                *slot = None;
                *slot = Some(Host::new(g, parent, session, v)?);
            }
            let host = slot.as_mut()?;
            let frame = host.chain.get_current_texture().ok()?;
            live.present(g, d, &frame.texture);
            frame.present();
            // SAFETY: the child belongs to this Host. Leave focus and pointer capture on the WebView.
            if unsafe {
                SetWindowPos(
                    host.child.0,
                    HWND_TOP,
                    v.x,
                    v.y,
                    v.width as i32,
                    v.height as i32,
                    SWP_SHOWWINDOW | SWP_NOACTIVATE,
                )
            } == 0
            {
                return None;
            }
            host.revision = rev;
            Some(g.name.clone())
        })
    });
    if result.is_none() {
        clear();
    }
    result
}
#[test]
fn reject_unbounded_viewports() {
    let rect = Viewport {
        x: 1,
        y: 4,
        width: 300,
        height: 240,
    };
    assert!(rect.fits(301, 244));
    assert!(!rect.fits(300, 244));
    assert!(!Viewport {
        x: i32::MAX,
        ..rect
    }
    .fits(400, 300));
    assert!(!Viewport {
        height: u32::MAX,
        ..rect
    }
    .fits(400, 300));
}
