// The shell window and the background tray (spec section 2.6 D9, section 2.4 D21,
// R22 and R36). It opens one window on the system webview pointed at the local
// core daemon, which serves the UI and the /api endpoints. The daemon URL comes
// from ANTIDETECT_CORE_URL, so the launcher passes the port it bound. The shell
// bundles no Chromium: the custom engine is a separate payload the core launches.
// A page download goes to the Downloads folder, and the page learns the path (downloads.rs).
// F11 toggles full screen (home-layout spec 2.2, fullscreen.rs). A page brings this window to the
// front with a navigation too (show_main.rs), and the core asks for it when a profile bar asks for
// the home screen (shell_requests.rs). Before the home page asks the core to show a profile, it
// takes an activation token with a navigation (activation_token.rs). The hidden desktop entry of the
// one-window profile windows gives their taskbar entry the app icon (panel_entry.rs).
//
// A tray keeps the app in the background: closing the window hides it, the core
// keeps profiles running, and the tray reopens the window (tray.rs). A "Start at
// login" item toggles the OS login item through the autostart plugin, and the
// shell also applies the Settings autostart choice read from the core at startup.

use tauri::{AppHandle, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_autostart::{ManagerExt, MacosLauncher};

mod activation_token;
mod downloads;
mod fullscreen;
mod panel_entry;
mod shell_requests;
mod show_main;
mod tray;

const DEFAULT_CORE_URL: &str = "http://127.0.0.1:4765";

struct WindowFrame {
    decorations: bool,
    resizable: bool,
    maximizable: bool,
}

// The OS draws the minimize, maximize and close buttons (home-layout spec W1).
const MAIN_FRAME: WindowFrame = WindowFrame { decorations: true, resizable: true, maximizable: true };

// The login item starts the shell with this flag (R36). The window then starts
// hidden, and the tray holds the app.
const MINIMIZED_FLAG: &str = "--minimized";

fn starts_minimized<I: IntoIterator<Item = String>>(args: I) -> bool {
    args.into_iter().skip(1).any(|arg| arg == MINIMIZED_FLAG)
}

fn core_url() -> url::Url {
    let raw = std::env::var("ANTIDETECT_CORE_URL").unwrap_or_else(|_| DEFAULT_CORE_URL.to_string());
    url::Url::parse(&raw).expect("ANTIDETECT_CORE_URL must be a valid URL")
}

// Read the Settings autostart choice from the core and set the OS login item to
// match (spec 3.1 and R36). Best-effort: the core may not answer yet, and the
// tray item stays the live control.
fn apply_autostart_from_core(app: &AppHandle) {
    let Ok(endpoint) = core_url().join("/api/settings") else {
        return;
    };
    let want = ureq::get(endpoint.as_str())
        .timeout(std::time::Duration::from_millis(800))
        .call()
        .ok()
        .and_then(|resp| resp.into_string().ok())
        .and_then(|body| serde_json::from_str::<serde_json::Value>(&body).ok())
        .and_then(|body| body.get("autostart").and_then(|value| value.as_bool()));
    if let Some(want) = want {
        let manager = app.autolaunch();
        let _ = if want { manager.enable() } else { manager.disable() };
    }
}

pub fn run() {
    let target = core_url();

    tauri::Builder::default()
        // A second launch exits and shows the window of the first one, so the app
        // keeps one process and one tray icon. The plugin must be registered first.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main::front(app, None)))
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec![MINIMIZED_FLAG]),
        ))
        .setup(move |app| {
            let minimized = starts_minimized(std::env::args());
            let navigation_app = app.handle().clone();
            let navigation_core = target.clone();
            let window =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::External(target.clone()))
                    .title("Antidetect LW")
                    .visible(!minimized)
                    .inner_size(1180.0, 760.0)
                    .min_inner_size(900.0, 600.0)
                    .decorations(MAIN_FRAME.decorations)
                    .resizable(MAIN_FRAME.resizable)
                    .maximizable(MAIN_FRAME.maximizable)
                    .initialization_script(downloads::INIT_SCRIPT)
                    .initialization_script(fullscreen::FULLSCREEN_SCRIPT)
                    .on_download(downloads::on_download)
                    .on_navigation(move |url| {
                        if fullscreen::is_request(url, &navigation_core) {
                            fullscreen::toggle(&navigation_app);
                            return false;
                        }
                        if show_main::is_request(url, &navigation_core) {
                            show_main::raise(&navigation_app, show_main::token_of(url));
                            return false;
                        }
                        if activation_token::is_request(url, &navigation_core) {
                            activation_token::request(&navigation_app, &navigation_core);
                            return false;
                        }
                        true
                    })
                    .build()?;

            // Close to tray, so the core keeps profiles running with no window (R22). The focus ends
            // the attention mark of show_main.rs.
            let event_window = window.clone();
            window.on_window_event(move |event| match event {
                WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    let _ = event_window.hide();
                }
                WindowEvent::Focused(true) => {
                    if let Err(error) = event_window.request_user_attention(None) {
                        eprintln!("antidetect-lw-shell: cannot end the attention mark: {error}");
                    }
                }
                _ => {}
            });

            apply_autostart_from_core(app.handle());
            tray::build(app.handle(), &target)?;
            shell_requests::start(app.handle(), &target)?;
            if let Err(error) = panel_entry::write_entry() {
                eprintln!("antidetect-lw-shell: the profile windows get no app icon of their own: {error}");
            }

            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building the Antidetect LW shell")
        .run(move |_app, event| {
            if let RunEvent::Exit = event {
                shell_requests::stop();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|arg| arg.to_string()).collect()
    }

    #[test]
    fn the_login_item_flag_starts_the_window_hidden() {
        assert!(starts_minimized(args(&["antidetect-lw-shell", "--minimized"])));
    }

    #[test]
    fn a_launch_without_the_flag_shows_the_window() {
        assert!(!starts_minimized(args(&["antidetect-lw-shell"])));
        assert!(!starts_minimized(args(&["antidetect-lw-shell", "--minimised"])));
    }

    #[test]
    fn the_main_window_keeps_the_os_frame() {
        assert!(MAIN_FRAME.decorations);
        assert!(MAIN_FRAME.resizable);
        assert!(MAIN_FRAME.maximizable);
    }
}
