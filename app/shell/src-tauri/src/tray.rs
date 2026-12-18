// The tray menu (app spec 2.4, R22): the running profiles, then Open, Show profiles,
// Start at login and Quit. Show profiles posts SHOW_PROFILES_PATH, and the core brings back the
// profile window of one-window mode after a close (one-window-in-engine spec 2.6, D6). A thread
// reads GET /api/profiles?running=true every REFRESH_EVERY and sets a new menu when the list
// changes. A profile item shows the window and sends the page OPEN_PROFILE_EVENT, and the UI opens
// the editor of that profile (app/ui/src/app/useShellOpenProfile.ts).

use std::sync::{Arc, Mutex};
use std::time::Duration;

use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, Wry,
};
use tauri_plugin_autostart::ManagerExt;

use crate::show_main;

const TRAY_ID: &str = "main-tray";
const PROFILE_ITEM_PREFIX: &str = "profile:";
const OPEN_PROFILE_EVENT: &str = "antidetect-shell-open-profile";
const REFRESH_EVERY: Duration = Duration::from_secs(5);
const FETCH_TIMEOUT: Duration = Duration::from_secs(2);
const SHOW_PROFILES_PATH: &str = "/api/profile-bar/show";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RunningProfile {
    pub id: String,
    pub name: String,
}

// The list the menu shows now, shared by the refresh thread and the menu events.
type Shown = Arc<Mutex<Vec<RunningProfile>>>;

pub fn running_profiles(body: &str) -> Result<Vec<RunningProfile>, String> {
    let value: serde_json::Value =
        serde_json::from_str(body).map_err(|error| format!("the profile list is not JSON: {error}"))?;
    let list = value.as_array().ok_or("the profile list is not a JSON array")?;
    list.iter()
        .map(|item| {
            let field = |key: &str| item.get(key).and_then(|value| value.as_str()).map(str::to_string);
            match (field("id"), field("name")) {
                (Some(id), Some(name)) => Ok(RunningProfile { id, name }),
                _ => Err(format!("a profile summary has no id or no name: {item}")),
            }
        })
        .collect()
}

pub fn item_id(profile_id: &str) -> String {
    format!("{PROFILE_ITEM_PREFIX}{profile_id}")
}

pub fn profile_of(item_id: &str) -> Option<&str> {
    item_id.strip_prefix(PROFILE_ITEM_PREFIX)
}

pub fn running_url(core: &url::Url) -> Result<url::Url, url::ParseError> {
    core.join("/api/profiles?running=true")
}

pub fn show_profiles_url(core: &url::Url) -> Result<url::Url, url::ParseError> {
    core.join(SHOW_PROFILES_PATH)
}

pub fn open_profile_script(profile_id: &str) -> String {
    let detail = serde_json::json!({ "id": profile_id });
    format!("window.dispatchEvent(new CustomEvent({OPEN_PROFILE_EVENT:?}, {{ detail: {detail} }}));")
}

fn fetch_running(endpoint: &url::Url) -> Result<Vec<RunningProfile>, String> {
    let body = ureq::get(endpoint.as_str())
        .timeout(FETCH_TIMEOUT)
        .call()
        .map_err(|error| format!("GET {endpoint} failed: {error}"))?
        .into_string()
        .map_err(|error| format!("GET {endpoint} sent no text body: {error}"))?;
    running_profiles(&body)
}

fn post_show_profiles(core: &url::Url) -> Result<(), String> {
    let endpoint = show_profiles_url(core).map_err(|error| format!("cannot join {SHOW_PROFILES_PATH} to {core}: {error}"))?;
    ureq::post(endpoint.as_str())
        .timeout(FETCH_TIMEOUT)
        .call()
        .map(|_| ())
        .map_err(|error| format!("POST {endpoint} failed: {error}"))
}

// A menu event runs on the main thread, so the post runs on a thread of its own.
fn show_profiles(core: &url::Url) {
    let core = core.clone();
    std::thread::spawn(move || {
        if let Err(error) = post_show_profiles(&core) {
            eprintln!("antidetect-lw-shell: Show profiles failed: {error}");
        }
    });
}

fn menu(app: &AppHandle, profiles: &[RunningProfile]) -> tauri::Result<Menu<Wry>> {
    let menu = Menu::new(app)?;
    if profiles.is_empty() {
        menu.append(&MenuItem::with_id(app, "no-running", "No running profiles", false, None::<&str>)?)?;
    }
    for profile in profiles {
        menu.append(&MenuItem::with_id(app, item_id(&profile.id), &profile.name, true, None::<&str>)?)?;
    }
    menu.append(&PredefinedMenuItem::separator(app)?)?;
    menu.append(&MenuItem::with_id(app, "open", "Open Antidetect LW", true, None::<&str>)?)?;
    menu.append(&MenuItem::with_id(app, "show-profiles", "Show profiles", true, None::<&str>)?)?;
    let autostart = app.autolaunch().is_enabled().unwrap_or(false);
    menu.append(&CheckMenuItem::with_id(app, "autostart", "Start at login", true, autostart, None::<&str>)?)?;
    menu.append(&MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?)?;
    Ok(menu)
}

fn show_menu(app: &AppHandle, profiles: &[RunningProfile]) {
    let result = menu(app, profiles).and_then(|menu| match app.tray_by_id(TRAY_ID) {
        Some(tray) => tray.set_menu(Some(menu)),
        None => Ok(()),
    });
    if let Err(error) = result {
        eprintln!("antidetect-lw-shell: cannot set the tray menu: {error}");
    }
}

fn shown_now(shown: &Shown) -> Vec<RunningProfile> {
    shown.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).clone()
}

fn open_profile(app: &AppHandle, profile_id: &str) {
    show_main::front(app, None);
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if let Err(error) = window.eval(open_profile_script(profile_id)) {
        eprintln!("antidetect-lw-shell: cannot open profile {profile_id} in the window: {error}");
    }
}

fn toggle_autostart(app: &AppHandle, shown: &Shown) {
    let manager = app.autolaunch();
    let now = manager.is_enabled().unwrap_or(false);
    if let Err(error) = if now { manager.disable() } else { manager.enable() } {
        eprintln!("antidetect-lw-shell: cannot change the login item: {error}");
    }
    show_menu(app, &shown_now(shown));
}

fn on_menu_event(app: &AppHandle, core: &url::Url, id: &str, shown: &Shown) {
    match id {
        "open" => show_main::front(app, None),
        "show-profiles" => show_profiles(core),
        "quit" => app.exit(0),
        "autostart" => toggle_autostart(app, shown),
        other => {
            if let Some(profile_id) = profile_of(other) {
                open_profile(app, profile_id);
            }
        }
    }
}

// The shell is a single instance (lib.rs), so one refresh thread runs per desktop.
fn start_refresh(app: AppHandle, endpoint: url::Url, shown: Shown) {
    std::thread::spawn(move || {
        let mut last_error: Option<String> = None;
        loop {
            match fetch_running(&endpoint) {
                Ok(profiles) => {
                    last_error = None;
                    let mut held = shown.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
                    if *held != profiles {
                        *held = profiles.clone();
                        let handle = app.clone();
                        if let Err(error) = app.run_on_main_thread(move || show_menu(&handle, &profiles)) {
                            eprintln!("antidetect-lw-shell: cannot queue the tray menu update: {error}");
                        }
                    }
                }
                Err(error) => {
                    if last_error.as_deref() != Some(error.as_str()) {
                        eprintln!("antidetect-lw-shell: the tray cannot read the running profiles: {error}");
                        last_error = Some(error);
                    }
                }
            }
            std::thread::sleep(REFRESH_EVERY);
        }
    });
}

pub fn build(app: &AppHandle, core: &url::Url) -> tauri::Result<()> {
    let shown: Shown = Arc::default();
    let on_menu = shown.clone();
    let menu_core = core.clone();
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(
            app.default_window_icon()
                .cloned()
                .expect("a bundle icon is configured in tauri.conf.json"),
        )
        .tooltip("Antidetect LW")
        .menu(&menu(app, &[])?)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| on_menu_event(app, &menu_core, event.id.as_ref(), &on_menu))
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main::front(tray.app_handle(), None);
            }
        })
        .build(app)?;
    let endpoint = running_url(core).expect("ANTIDETECT_CORE_URL takes the /api/profiles path");
    start_refresh(app.clone(), endpoint, shown);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn running_profiles_reads_the_id_and_name_of_each_summary() {
        let body = r#"[{"id":"p1","name":"Shopper-US-01","tileStatus":"running"},{"id":"p2","name":"Pixel \"UK\"","tileStatus":"launching"}]"#;
        assert_eq!(
            running_profiles(body).unwrap(),
            vec![
                RunningProfile { id: "p1".into(), name: "Shopper-US-01".into() },
                RunningProfile { id: "p2".into(), name: "Pixel \"UK\"".into() },
            ]
        );
    }

    #[test]
    fn running_profiles_refuses_a_body_that_is_not_a_profile_list() {
        assert!(running_profiles("{}").is_err());
        assert!(running_profiles(r#"[{"name":"no id"}]"#).is_err());
    }

    #[test]
    fn a_profile_item_id_names_its_profile() {
        assert_eq!(profile_of(&item_id("p1")), Some("p1"));
        assert_eq!(profile_of("open"), None);
    }

    #[test]
    fn the_running_url_asks_the_core_for_running_profiles() {
        let core = url::Url::parse("http://127.0.0.1:4765").unwrap();
        assert_eq!(running_url(&core).unwrap().as_str(), "http://127.0.0.1:4765/api/profiles?running=true");
    }

    #[test]
    fn show_profiles_posts_to_the_profile_bar_route() {
        let core = url::Url::parse("http://127.0.0.1:4765").unwrap();
        assert_eq!(show_profiles_url(&core).unwrap().as_str(), "http://127.0.0.1:4765/api/profile-bar/show");
    }

    #[test]
    fn open_profile_script_dispatches_the_id_as_json() {
        assert_eq!(
            open_profile_script("p\"1"),
            r#"window.dispatchEvent(new CustomEvent("antidetect-shell-open-profile", { detail: {"id":"p\"1"} }));"#
        );
    }
}
