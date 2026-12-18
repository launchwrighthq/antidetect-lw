// F11 full screen (home-layout spec 2.2, W2). The page comes from the core over HTTP and the shell
// has no IPC command, so FULLSCREEN_SCRIPT asks for a toggle with a navigation to REQUEST_PATH.
// The on_navigation handler refuses that navigation and toggles the window. Escape does nothing.

use tauri::{AppHandle, Manager, Url};

pub const REQUEST_PATH: &str = "/__antidetect-shell/toggle-fullscreen";

pub const FULLSCREEN_SCRIPT: &str = r#"window.addEventListener("keydown", (event) => {
  if (event.key !== "F11" || event.repeat || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  window.location.assign("/__antidetect-shell/toggle-fullscreen");
}, true);"#;

pub fn is_request(url: &Url, core: &Url) -> bool {
    url.origin() == core.origin() && url.path() == REQUEST_PATH
}

// The toggle runs off the navigation callback: on the main thread a window call is handled in
// place, inside the runtime's borrow of its window map.
pub fn toggle(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let Some(window) = app.get_webview_window("main") else {
            return;
        };
        let result = window.is_fullscreen().and_then(|now| window.set_fullscreen(!now));
        if let Err(error) = result {
            eprintln!("antidetect-lw-shell: cannot toggle full screen: {error}");
        }
    });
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
        assert!(is_request(&url("http://127.0.0.1:4765/__antidetect-shell/toggle-fullscreen"), &core));
    }

    #[test]
    fn a_page_of_the_core_is_not_a_request() {
        let core = url("http://127.0.0.1:4765/");
        assert!(!is_request(&url("http://127.0.0.1:4765/"), &core));
        assert!(!is_request(&url("http://127.0.0.1:4765/profiles?group=a"), &core));
    }

    #[test]
    fn the_reserved_path_on_another_origin_is_not_a_request() {
        let core = url("http://127.0.0.1:4765/");
        assert!(!is_request(&url("http://127.0.0.1:4766/__antidetect-shell/toggle-fullscreen"), &core));
        assert!(!is_request(&url("https://example.com/__antidetect-shell/toggle-fullscreen"), &core));
    }

    #[test]
    fn the_script_navigates_to_the_reserved_path_on_f11() {
        assert!(FULLSCREEN_SCRIPT.contains(r#""F11""#));
        assert!(FULLSCREEN_SCRIPT.contains(&format!("{REQUEST_PATH:?}")));
        assert!(!FULLSCREEN_SCRIPT.contains("Escape"));
    }
}
