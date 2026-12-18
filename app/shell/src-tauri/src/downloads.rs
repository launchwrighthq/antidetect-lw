// Downloads in the shell window (cookie-import-export spec 2.10, R25). The webview keeps the
// place the platform picks: the user's Downloads folder with a free file name (wry on WebKitGTK,
// WebView2 on Windows). When a download ends, the shell sends the page the full path in a DOM
// event, so the UI names where the file went. The page learns of the shell from INIT_SCRIPT.

use std::path::Path;

use tauri::{webview::DownloadEvent, Runtime, Webview};

pub const DOWNLOAD_EVENT: &str = "antidetect-shell-download";

pub const INIT_SCRIPT: &str =
    r#"window.__ANTIDETECT_SHELL__ = Object.freeze({ downloadEvent: "antidetect-shell-download" });"#;

pub fn on_download<R: Runtime>(webview: Webview<R>, event: DownloadEvent<'_>) -> bool {
    if let DownloadEvent::Finished { url, path, success } = event {
        let script = finished_script(url.as_str(), path.as_deref(), success);
        if let Err(error) = webview.eval(script) {
            eprintln!("antidetect-lw-shell: cannot report the download of {url} to the page: {error}");
        }
    }
    true
}

pub fn finished_script(url: &str, path: Option<&Path>, success: bool) -> String {
    let detail = serde_json::json!({
        "url": url,
        "path": path.map(|path| path.to_string_lossy()),
        "success": success,
    });
    format!("window.dispatchEvent(new CustomEvent({DOWNLOAD_EVENT:?}, {{ detail: {detail} }}));")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn detail_of(script: &str) -> serde_json::Value {
        let prefix = r#"window.dispatchEvent(new CustomEvent("antidetect-shell-download", { detail: "#;
        let body = script
            .strip_prefix(prefix)
            .and_then(|rest| rest.strip_suffix(" }));"))
            .expect("the script dispatches the shell download event");
        serde_json::from_str(body).expect("the detail is JSON")
    }

    #[test]
    fn finished_script_dispatches_the_path_as_json() {
        let path = "/home/user/Downloads/Shop \"US\"</script>-cookies-2026-11-23.json";
        let script = finished_script("blob:http://127.0.0.1:4765/5f1c", Some(Path::new(path)), true);
        assert_eq!(
            detail_of(&script),
            serde_json::json!({ "url": "blob:http://127.0.0.1:4765/5f1c", "path": path, "success": true })
        );
    }

    #[test]
    fn finished_script_keeps_a_missing_path_and_a_failure() {
        let script = finished_script("blob:x", None, false);
        assert_eq!(detail_of(&script), serde_json::json!({ "url": "blob:x", "path": null, "success": false }));
    }

    #[test]
    fn init_script_names_the_event() {
        assert!(INIT_SCRIPT.contains(&format!("{DOWNLOAD_EVENT:?}")));
    }
}
