// The requests of the core to the desktop shell (one-window-in-engine spec 2.4, contract
// ShellRequest in contracts/src/profileBar.ts). One thread long-polls GET REQUESTS_PATH. A showMain
// request brings the main window to the front with the token of the input that the engine took.
// After a failed poll the thread waits RETRY_AFTER, so a core that restarts gets the poll again.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tauri::{AppHandle, Url};

use crate::show_main;

const REQUESTS_PATH: &str = "/api/shell/requests";
const WAIT_MS: u64 = 25_000;
// The core answers at WAIT_MS at the latest, so a longer timeout means a core that hangs.
const REQUEST_TIMEOUT: Duration = Duration::from_millis(WAIT_MS + 5_000);
const RETRY_AFTER: Duration = Duration::from_secs(2);

static STOPPING: AtomicBool = AtomicBool::new(false);

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ShellRequest {
    ShowMain { token: Option<String> },
}

pub fn requests_url(core: &Url) -> Result<Url, url::ParseError> {
    core.join(&format!("{REQUESTS_PATH}?waitMs={WAIT_MS}"))
}

// A ShellRequestsResult: {"request": null} or {"request": {"kind": "showMain", "token"?: string}}.
pub fn parse(body: &str) -> Result<Option<ShellRequest>, String> {
    let value: serde_json::Value =
        serde_json::from_str(body).map_err(|error| format!("the shell requests answer is not JSON: {error}"))?;
    let request = value.get("request").ok_or("the shell requests answer has no request field")?;
    if request.is_null() {
        return Ok(None);
    }
    match request.get("kind").and_then(|kind| kind.as_str()) {
        Some("showMain") => {
            let token = match request.get("token") {
                None | Some(serde_json::Value::Null) => None,
                Some(serde_json::Value::String(token)) => Some(token.clone()).filter(|token| !token.is_empty()),
                Some(other) => return Err(format!("the token of a showMain request is not a string: {other}")),
            };
            Ok(Some(ShellRequest::ShowMain { token }))
        }
        _ => Err(format!("the shell request has an unknown kind: {request}")),
    }
}

fn fetch(endpoint: &Url) -> Result<Option<ShellRequest>, String> {
    let body = ureq::get(endpoint.as_str())
        .timeout(REQUEST_TIMEOUT)
        .call()
        .map_err(|error| format!("GET {endpoint} failed: {error}"))?
        .into_string()
        .map_err(|error| format!("GET {endpoint} sent no text body: {error}"))?;
    parse(&body)
}

fn act(app: &AppHandle, request: ShellRequest) {
    match request {
        ShellRequest::ShowMain { token } => show_main::raise(app, token),
    }
}

// The shell is a single instance (lib.rs), so one poll thread runs per desktop.
pub fn start(app: &AppHandle, core: &Url) -> Result<(), url::ParseError> {
    let endpoint = requests_url(core)?;
    let app = app.clone();
    std::thread::spawn(move || {
        let mut last_error: Option<String> = None;
        while !STOPPING.load(Ordering::Relaxed) {
            match fetch(&endpoint) {
                Ok(request) => {
                    last_error = None;
                    if let Some(request) = request.filter(|_| !STOPPING.load(Ordering::Relaxed)) {
                        act(&app, request);
                    }
                }
                Err(error) => {
                    if last_error.as_deref() != Some(error.as_str()) {
                        eprintln!("antidetect-lw-shell: the poll of the core requests failed: {error}");
                        last_error = Some(error);
                    }
                    std::thread::sleep(RETRY_AFTER);
                }
            }
        }
    });
    Ok(())
}

pub fn stop() {
    STOPPING.store(true, Ordering::Relaxed);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_request_parses_to_none() {
        assert_eq!(parse(r#"{"request":null}"#), Ok(None));
    }

    #[test]
    fn a_show_main_request_carries_its_token() {
        assert_eq!(
            parse(r#"{"request":{"kind":"showMain","token":"kwin-1/a&b"}}"#),
            Ok(Some(ShellRequest::ShowMain { token: Some("kwin-1/a&b".to_string()) }))
        );
    }

    #[test]
    fn a_show_main_request_without_a_token_has_none() {
        let none = Ok(Some(ShellRequest::ShowMain { token: None }));
        assert_eq!(parse(r#"{"request":{"kind":"showMain"}}"#), none);
        assert_eq!(parse(r#"{"request":{"kind":"showMain","token":null}}"#), none);
        assert_eq!(parse(r#"{"request":{"kind":"showMain","token":""}}"#), none);
    }

    #[test]
    fn a_body_that_is_not_a_shell_requests_result_is_an_error() {
        assert!(parse("not json").is_err());
        assert!(parse("{}").is_err());
        assert!(parse(r#"{"request":{"kind":"quit"}}"#).is_err());
        assert!(parse(r#"{"request":{"kind":"showMain","token":7}}"#).is_err());
    }

    #[test]
    fn the_poll_asks_the_core_to_wait() {
        let core = Url::parse("http://127.0.0.1:4765").expect("a test URL parses");
        assert_eq!(requests_url(&core).unwrap().as_str(), "http://127.0.0.1:4765/api/shell/requests?waitMs=25000");
    }
}
