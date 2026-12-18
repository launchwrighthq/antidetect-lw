// The activation token of a person input on the home screen (one-window-in-engine spec 2.4, A2).
// GNOME Wayland brings a window to the front only with an xdg_activation_v1 token of a recent
// input. The home page navigates to TOKEN_PATH just before it asks the core to show a profile, and
// the shell posts a token to the core. On X11, Windows and macOS the shell does nothing.
// GTK 3.24.38 (Debian bookworm) makes the token in the startup notify id of its Wayland launch
// context. It asks with the last key, button or touch serial of the seat and the surface that has
// the keyboard focus, as a launcher does for an app it starts.
#![cfg_attr(not(target_os = "linux"), allow(dead_code))]

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tauri::{AppHandle, Url};

pub const TOKEN_PATH: &str = "/__antidetect-shell/activation-token";
const CORE_PATH: &str = "/api/profile-bar/activation-token";
const REQUEST_TIMEOUT: Duration = Duration::from_millis(1000);

// True after a failure, until the next success, so a failure that repeats gives one stderr line.
static FAILING: AtomicBool = AtomicBool::new(false);

pub fn is_request(url: &Url, core: &Url) -> bool {
    url.origin() == core.origin() && url.path() == TOKEN_PATH
}

pub fn body(token: &str) -> String {
    serde_json::json!({ "token": token }).to_string()
}

fn report(result: Result<(), String>) {
    match result {
        Ok(()) => FAILING.store(false, Ordering::Relaxed),
        Err(error) => {
            if !FAILING.swap(true, Ordering::Relaxed) {
                eprintln!("antidetect-lw-shell: the activation token of the home screen failed: {error}");
            }
        }
    }
}

fn post(endpoint: &Url, token: &str) -> Result<(), String> {
    ureq::post(endpoint.as_str())
        .timeout(REQUEST_TIMEOUT)
        .set("content-type", "application/json")
        .send_string(&body(token))
        .map(|_| ())
        .map_err(|error| format!("POST {endpoint} failed: {error}"))
}

// None on a display that is not Wayland.
#[cfg(target_os = "linux")]
fn wayland_token() -> Result<Option<String>, String> {
    use gdk::gio::prelude::AppLaunchContextExt;
    use gdk::glib::prelude::ObjectExt;

    let display = gdk::Display::default().ok_or("GDK has no default display")?;
    if display.type_().name() != "GdkWaylandDisplay" {
        return Ok(None);
    }
    let context = display.app_launch_context().ok_or("the Wayland display gave no launch context")?;
    let flags = gdk::gio::AppInfoCreateFlags::SUPPORTS_STARTUP_NOTIFICATION;
    let info = gdk::gio::AppInfo::create_from_commandline("true", Some("antidetect-lw-shell"), flags)
        .map_err(|error| format!("cannot make the launch info: {error}"))?;
    let id = context
        .startup_notify_id(Some(&info), &[])
        .ok_or("the compositor gave no activation token: it speaks neither xdg_activation_v1 nor gtk_shell1")?;
    Ok(Some(id.to_string()))
}

// GTK runs on the main thread. The request leaves the navigation callback first, as
// fullscreen::toggle explains, and the post runs off the main thread.
#[cfg(target_os = "linux")]
pub fn request(app: &AppHandle, core: &Url) {
    let app = app.clone();
    let endpoint = core.join(CORE_PATH);
    std::thread::spawn(move || {
        let (send, receive) = std::sync::mpsc::channel();
        let result = endpoint
            .map_err(|error| format!("cannot join {CORE_PATH} to the core URL: {error}"))
            .and_then(|endpoint| {
                app.run_on_main_thread(move || {
                    if send.send(wayland_token()).is_err() {
                        eprintln!("antidetect-lw-shell: the activation token thread ended before GTK answered");
                    }
                })
                .map_err(|error| format!("cannot reach the main thread: {error}"))?;
                let token = receive.recv().map_err(|_| "the main thread sent no answer".to_string())??;
                match token {
                    Some(token) => post(&endpoint, &token),
                    None => Ok(()),
                }
            });
        report(result);
    });
}

#[cfg(not(target_os = "linux"))]
pub fn request(_app: &AppHandle, _core: &Url) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_body_holds_the_token_as_json() {
        assert_eq!(body("abc-1"), r#"{"token":"abc-1"}"#);
        assert_eq!(body("a\"b"), r#"{"token":"a\"b"}"#);
    }

    #[test]
    fn only_the_token_path_on_the_core_origin_is_a_request() {
        let core = Url::parse("http://127.0.0.1:4765/").expect("a test URL parses");
        let at = |raw: &str| Url::parse(raw).expect("a test URL parses");
        assert!(is_request(&at("http://127.0.0.1:4765/__antidetect-shell/activation-token"), &core));
        assert!(!is_request(&at("http://127.0.0.1:4766/__antidetect-shell/activation-token"), &core));
        assert!(!is_request(&at("http://127.0.0.1:4765/__antidetect-shell/show-main"), &core));
    }

    #[test]
    fn the_core_path_joins_to_the_core_origin() {
        let core = Url::parse("http://127.0.0.1:4765/").expect("a test URL parses");
        assert_eq!(core.join(CORE_PATH).unwrap().as_str(), "http://127.0.0.1:4765/api/profile-bar/activation-token");
    }
}
