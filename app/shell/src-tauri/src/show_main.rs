// The main window comes to the front: for the tray, for a second launch, and for a page that
// navigates to REQUEST_PATH (one-window spec D7, tab-and-domain-proxy spec 2.10). The page can add
// ?token=, the xdg_activation_v1 token of the click in the browser. Wayland brings a window to the
// front only with such a token. Where the desktop refuses the raise, the window asks for attention.

use std::time::Duration;

use tauri::{AppHandle, Manager, Url, UserAttentionType};

pub const REQUEST_PATH: &str = "/__antidetect-shell/show-main";
const TOKEN_KEY: &str = "token";
// Time for the desktop to move the focus before a check reads it.
const FOCUS_WAIT: Duration = Duration::from_millis(600);

pub fn is_request(url: &Url, core: &Url) -> bool {
    url.origin() == core.origin() && url.path() == REQUEST_PATH
}

pub fn token_of(url: &Url) -> Option<String> {
    url.query_pairs()
        .find(|(key, _)| key == TOKEN_KEY)
        .map(|(_, value)| value.into_owned())
        .filter(|token| !token.is_empty())
}

// Off the navigation callback, as fullscreen::toggle explains.
pub fn raise(app: &AppHandle, token: Option<String>) {
    let app = app.clone();
    std::thread::spawn(move || {
        front(&app, token);
        if let Err(error) = settle_focus(&app) {
            eprintln!("antidetect-lw-shell: cannot settle the focus of the main window: {error}");
        }
    });
}

// With a token, call it off the main thread only: the token waits for the main thread.
pub fn front(app: &AppHandle, token: Option<String>) {
    if let Err(error) = try_front(app, token) {
        eprintln!("antidetect-lw-shell: cannot bring the main window to the front: {error}");
    }
}

fn try_front(app: &AppHandle, token: Option<String>) -> tauri::Result<()> {
    let Some(window) = app.get_webview_window("main") else {
        return Ok(());
    };
    window.show()?;
    window.unminimize()?;
    if let Some(token) = token {
        // GTK ends the startup notification at the first show and drops its id, so the token goes in
        // after the show. A getter waits for the event loop, so the show is done.
        window.is_visible()?;
        if let Err(error) = use_token(app, token) {
            eprintln!("antidetect-lw-shell: the main window comes up with no activation token: {error}");
        }
    }
    window.set_focus()
}

// tao drops a focus request while the window is still hidden or minimized, so a second one follows.
// The attention mark ends when the window gets the focus (lib.rs).
fn settle_focus(app: &AppHandle) -> tauri::Result<()> {
    let Some(window) = app.get_webview_window("main") else {
        return Ok(());
    };
    std::thread::sleep(FOCUS_WAIT);
    if window.is_focused()? {
        return Ok(());
    }
    window.set_focus()?;
    std::thread::sleep(FOCUS_WAIT);
    if window.is_focused()? {
        return Ok(());
    }
    window.request_user_attention(Some(UserAttentionType::Informational))
}

// GDK spends the startup id of the display in its next xdg_activation_v1 activate request.
#[cfg(target_os = "linux")]
fn set_startup_id(token: &str) -> Result<(), String> {
    use gdk::glib::prelude::ObjectExt;
    use gdk::glib::translate::ToGlibPtr;

    let display = gdk::Display::default().ok_or("GDK has no default display")?;
    if display.type_().name() != "GdkWaylandDisplay" {
        return Ok(());
    }
    let id = std::ffi::CString::new(token).map_err(|error| format!("the token holds a NUL byte: {error}"))?;
    let raw: *mut gdk::ffi::GdkDisplay = display.to_glib_none().0;
    // SAFETY: the type check above proves a GdkWaylandDisplay, this runs on the GTK thread, and GDK
    // copies the string.
    unsafe { gdk_wayland_sys::gdk_wayland_display_set_startup_notification_id(raw.cast(), id.as_ptr()) };
    Ok(())
}

#[cfg(target_os = "linux")]
fn use_token(app: &AppHandle, token: String) -> Result<(), String> {
    let (send, receive) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        if send.send(set_startup_id(&token)).is_err() {
            eprintln!("antidetect-lw-shell: the raise thread ended before GTK took the token");
        }
    })
    .map_err(|error| format!("cannot reach the main thread: {error}"))?;
    receive.recv().map_err(|_| "the main thread sent no answer".to_string())?
}

#[cfg(not(target_os = "linux"))]
fn use_token(_app: &AppHandle, _token: String) -> Result<(), String> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn url(raw: &str) -> Url {
        Url::parse(raw).expect("a test URL parses")
    }

    #[test]
    fn the_reserved_path_on_the_core_origin_is_a_request() {
        let core = url("http://127.0.0.1:4765/");
        assert!(is_request(&url("http://127.0.0.1:4765/__antidetect-shell/show-main"), &core));
        assert!(is_request(&url("http://127.0.0.1:4765/__antidetect-shell/show-main?token=abc"), &core));
    }

    #[test]
    fn another_page_or_origin_is_not_a_request() {
        let core = url("http://127.0.0.1:4765/");
        assert!(!is_request(&url("http://127.0.0.1:4765/"), &core));
        assert!(!is_request(&url("http://127.0.0.1:4766/__antidetect-shell/show-main"), &core));
        assert!(!is_request(&url("https://example.com/__antidetect-shell/show-main"), &core));
    }

    #[test]
    fn the_token_comes_decoded_from_the_query() {
        let base = "http://127.0.0.1:4765/__antidetect-shell/show-main";
        assert_eq!(token_of(&url(&format!("{base}?token=kwin-1%2Fa%26b"))), Some("kwin-1/a&b".to_string()));
        assert_eq!(token_of(&url(&format!("{base}?token="))), None);
        assert_eq!(token_of(&url(base)), None);
    }
}
