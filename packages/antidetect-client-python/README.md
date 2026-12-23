# antidetect-lw (Python client)

`antidetect-lw` is a sync Python client for the Antidetect LW core daemon. It manages profiles,
opens one, drives it over the daemon HTTP API on `127.0.0.1:4765`, and stops it. It uses no CDP
and no DevTools agent. It also downloads the engine, the fonts and the core, and starts them from
code. The specs are `docs/specs/2026-11-20-python-client.md` (0.1.0) and
`docs/specs/2026-11-20-browser-client-api.md` (0.2.0) and `docs/specs/2026-11-21-client-tabs.md`
(0.3.0 and 0.3.1) and `docs/specs/2026-11-22-cookie-import-export.md` (0.4.0) and
`docs/specs/2026-11-25-agent-input-gaps.md` (0.5.0) and `docs/specs/2026-12-02-client-languages.md`
(0.6.0) and `docs/specs/2026-11-20-device-catalog-package.md` amendment A1 (0.7.0) and
`docs/specs/2026-12-13-public-open-source.md` section 2.7 (0.8.0) and
`docs/specs/2026-12-14-extension-automation.md` (0.9.0). 0.3.x needs a daemon with the
tab tools. The two cookie file methods of 0.4.0 need a daemon with the cookie routes of the
cookie-import-export spec. The 0.5.0 methods need the daemon tools that "Changes in 0.5.0" names.

The distribution is `antidetect-lw`, and the import name stays `antidetect_client_python`. The
package needs Python 3.12 or newer and has one runtime dependency, `httpx`. The client and the
daemon run on the same host, or the daemon runs in a container beside the worker.

## Install

```sh
pip install antidetect-lw          # or: uv add antidetect-lw
antidetect-lw install              # the engine, the fonts and the core, into the cache
```

`antidetect-lw install` prints the path of the engine binary, the font store and the core bundle.
A second run finds every part in the cache and downloads nothing. The same call from code is
`install()`.

| Release | File | Unpacked into |
|---|---|---|
| `engine-v<version>` | `antidetect-engine-<version>-<target>.tar.gz` and `engine-<target>.json` | `<cache>/engines/<version>/` |
| `fonts-<commit>` | `fonts-<commit>.tar.gz.partNN` and the note `fonts-<commit>.json` | `<cache>/fonts/<commit>/` |
| `core-v<version>` | `antidetect-lw-core-<version>-<target>.tar.gz` | `<cache>/core/<version>/antidetect-lw-core-<version>-<target>/` |

- The targets are `linux-x64`, `mac-arm64` and `windows-x64`.
- Each release holds `SHA256SUMS`. A file with another sha256 stops the install with
  `checksum_mismatch`, and the cache keeps no folder of that part.
- The releases come from `https://github.com/launchwrighthq/antidetect-lw/releases/download`.
  `ANTIDETECT_LW_RELEASE_URL` replaces that base URL, for example for a mirror or a test server.
- The cache is `~/.cache/antidetect-lw`. `ANTIDETECT_LW_CACHE` or `--cache` sets another folder.
- Each client version pins one engine version, one fonts commit and one core version.
  `--engine-version`, `--fonts-commit` and `--core-version` choose others.

## Launch from code

```python
from antidetect_client_python import launch

with launch(data_dir="./antidetect-data") as client:
    print(client.health())
    with client.open_ephemeral(device_id="asus-rog-strix-g16-g614jv-win11") as page:
        page.navigate("https://example.com/")
        print(page.title())
```

`launch(installation=None, *, data_dir=None, env=None, timeout_s=60.0)` runs `install()` when it
gets no installation. It starts the core of the bundle on a free port of `127.0.0.1`, with
`ANTIDETECT_ENGINE_PATH` and `ANTIDETECT_FONT_STORE` set to the cached files. It returns a
`Client` once `GET /api/health` answers `ok`. Closing that client stops the core. The core writes
its output to `<cache>/core/logs/core-<port>.log`. A core that exits first raises `core_exited`,
and a core that is not healthy in `timeout_s` raises `core_unhealthy`. Both messages end with the
last lines of the log.

`data_dir` sets `ANTIDETECT_DATA_DIR`. Without it the core keeps its profiles in
`~/.antidetect-lw`. `env` adds variables to the core, for example
`{"ANTIDETECT_ENGINE_ARGS": "--no-sandbox"}` on a host that blocks the Chromium sandbox.

## Worker example

A worker starts the core itself:

```python
from antidetect_client_python import install, launch

installation = install()                       # downloads nothing when the cache is full
with launch(installation, data_dir="/var/lib/worker/antidetect") as client:
    for job in jobs():
        with client.open_ephemeral(device_id=job.device_id) as page:
            page.navigate(job.url)
            job.done(page.content())
```

A worker can also run the daemon image as a sidecar and connect with `Client(base_url)`. The image
holds the engine and the fonts, so the worker needs no `install`:

```yaml
services:
  antidetect:
    image: ghcr.io/launchwrighthq/antidetect-lw-daemon:0.1.0
    shm_size: 2gb
    volumes:
      - antidetect-data:/data
  worker:
    build: .
    environment:
      ANTIDETECT_URL: http://antidetect:4765
    depends_on:
      - antidetect
volumes:
  antidetect-data:
```

```python
import os

from antidetect_client_python import Client

with Client(os.environ["ANTIDETECT_URL"]) as client:
    print(client.health())
```

`app/core/deploy/README.md` describes the image, its volume and its environment keys.

## Quick start

```python
from antidetect_client_python import Client

with Client() as client, client.open("<profile id>") as page:
    page.navigate("https://example.com/")
    page.get_by_role("link", name="More information").click()
    print(page.url, page.title())
```

`Client.open` launches the profile when it is idle. `Session.close` stops it. Both objects are
context managers. A session from `Client.open` or `Client.open_ephemeral` dismisses dialogs after a
human delay, so an `alert` never blocks a flow. `set_dialog_policy` changes that.

## Changes after 0.9.0

- A tab and a domain can have their own proxy: `Tab.set_proxy`, `Tab.clear_proxy`, `Tab.proxy`,
  the `proxy` argument of `new_tab`, and `set_domain_proxy`, `clear_domain_proxy` and
  `list_proxies` of `Session` (section "Proxies of a tab and of a domain").
- `ProviderProxy` and `ScriptProxy` are the proxies of a provider account and of a proxy script.
- Each error code of these members raises a subclass of `ProxyRuleError` (section "Errors").
- `FakeSession` and `FakeTab` have the same members. Every 0.9.0 name works as before.
- `Session.export` exports the profile to an encrypted `.adprofile` file, and `download_to` fetches
  the file from the core machine. `Client.import_profile` imports such a file from the client
  machine (section "Export and import"). Each refusal raises a subclass of `TransferError`.

## Changes in 0.9.0

- `Session` gets one member per extension tool: it lists, installs, turns on and off, and clears
  the data of the extensions of the profile. It also opens and drives their pages, popups, side
  panels and background scripts (section "Extensions").
- A `Tab` can be an extension surface. `Tab.kind` and `Tab.extension_id` name it.
- Each error code of the extension tools raises a subclass of `ExtensionError` (section "Errors").
- `FakeSession` scripts extensions with `extension_automation`, `add_extension`,
  `add_extension_prompt`, `add_extension_menu_item` and `queue_extension_surface`.
- The extension members need a daemon and an engine with extension automation. On an older
  engine they raise `EngineWithoutExtensionAutomation`. Every 0.8.0 name works as before.

## Changes in 0.8.0

- The distribution is now `antidetect-lw`. The import name stays `antidetect_client_python`, so
  every 0.7.0 import works as before.
- `install()` and the command `antidetect-lw install` download and check the engine, the fonts and
  the core (section "Install").
- `launch()` starts the cached core and returns a client that stops it on close (section "Launch
  from code").

## Changes in 0.7.0

`Client.devices()` returns the device list of the daemon, phones included. A row with
`"formFactor": "mobile"` is an Android phone, and its `id` opens with `open_ephemeral` or
`create_profile`. `FakeClient.devices()` returns the answer that a test sets, or else `[]`. Every
0.6.0 name works as before.

The daemon list answers the browser path. For requests from an HTTP client, the
`antidetect-lw-device-catalog` wheel gives the headers and the curl_cffi target. There a phone has a
target at Chrome 131 only, and `headers` refuses a phone at another major. The section "A phone in an HTTP client" of
`packages/device-catalog/README.md` gives the rule.

## Changes in 0.6.0

The distribution `antidetect-client` is now `antidetect-client-python`, and the import
`antidetect_client` is now `antidetect_client_python`. `antidetect_client.testing` is now
`antidetect_client_python.testing`. The wheel has no module under the old import name. The release
tag is `antidetect-client-python-v<version>`. Every 0.5.0 name and signature stays the same.

## Changes from 0.1.0

Every 0.1.0 name still works. Four behaviors changed:

- `navigate` returns a `NavigationResult`. It is a `str` of the committed URL, so a comparison
  with a URL still works. It also has `url` and `status`.
- In `evaluate`, `world` is keyword-only. The second positional parameter is now `arg`.
- `open` and `open_ephemeral` set the dialog policy `dismiss`.
- An HTTP read timeout in the client raises `TimeoutError` (code `timeout`, status `None`).

## Changes in 0.5.0

Every 0.4.0 name works as before. Each new method calls one daemon tool, and a daemon without
that tool answers `unknown_tool`. Phase 1 tools need a daemon with phase 1 of the input gaps spec.
Phase 2 tools also need the phase 2 engine build, which adds the gesture kinds `down` and `up`,
the key stroke types and inserted text. Until that build runs, a phase 2 method fails in the
daemon.

| Method | Daemon tool | Phase |
|---|---|---|
| `mouse.click(x, y, button="left", modifiers=None)` | `click_at` with `modifiers` | 1 |
| `mouse.dblclick(x, y, button="left", modifiers=None)` | `double_click_at` | 1 |
| `mouse.drag(x1, y1, x2, y2, button="left", modifiers=None, via=None)` | `mouse_drag` with `modifiers` and `via` | 1 |
| `mouse.press(x, y, duration_ms, button="left")` | `mouse_press` with no upper limit on `durationMs` | 1 |
| `keyboard.press(key, modifiers=None)` | `keyboard_press` with a chord or `modifiers` | 1 |
| `go_back(wait="load")`, `go_forward(...)`, `reload(...)` | `go_back`, `go_forward`, `reload` | 1 |
| `Locator.click(..., modifiers=None)`, `Locator.double_click(..., modifiers=None)` | `locator_click`, `locator_dblclick` with `modifiers` | 1 |
| `Locator.drag_to(target, ..., modifiers=None)` | `locator_drag_to` with `modifiers` | 1 |
| `Locator.press(key, ..., modifiers=None)` | `locator_press` with a chord or `modifiers` | 1 |
| `Locator.hold(duration_ms, position=None, timeout_ms=30000)` | `locator_hold` | 1 |
| `mouse.down(x=None, y=None, button="left")`, `mouse.up(...)` | `mouse_down`, `mouse_up` | 2 |
| `keyboard.down(key)`, `keyboard.up(key)` | `keyboard_down`, `keyboard_up` | 2 |
| `keyboard.insert_text(text)` | `keyboard_insert_text` | 2 |
| `touch.pinch(x, y, scale, duration_ms=None)`, `touch.rotate(x, y, degrees, duration_ms=None)` | `touch_pinch`, `touch_rotate` | 2 |

- `mouse.press` no longer says the daemon bounds the hold to 20 s. The daemon takes any
  `duration_ms` of 1 or more. The HTTP timeout of `mouse.press` and `Locator.hold` grows by the
  hold, so a hold of 120,000 ms returns.
- `mouse.click` runs the `click_at` tool directly, so `FakeSession.calls` records it as the tool.
  The tuple is the same as the 0.4.0 method record.
- Seven error classes are new: `NoHistory`, `ButtonHeld`, `ButtonNotHeld`, `KeyHeld`,
  `KeyNotHeld`, `TextInputUnavailable` and `TouchUnavailable`.
- `FakeSession` and `FakeTab` run every new method.

## Changes in 0.4.0

- `Client.import_cookies` sends a JSON or Netscape cookie file to a profile, running or stopped.
- `Client.export_cookies` writes a running profile's cookies to a file with mode 0600.
- `FakeClient` has both methods. Every 0.3.1 name works as before.

## Changes in 0.3.1

- A `Session` pins the tab that is the default at open, and `Session.tab_id` gives its id. In
  0.3.0 a `Session` call followed the engine default, so after `new_tab()` or a popup it drove the
  new tab.
- `new_tab(url)` opens a blank tab, then navigates it and waits for `load`. In 0.3.0 it returned
  while the tab was still on `about:blank`.

## Client

| Call | What it does |
|---|---|
| `Client(base_url="http://127.0.0.1:4765", timeout_s=60.0)` | Holds one HTTP connection pool to the daemon. |
| `health()` | Returns `GET /api/health`, for example `{"status": "ok", "engine": "real"}`. |
| `open(profile_id)` | Returns a `Session` on a saved profile. It launches the profile when the profile is idle. |
| `open_ephemeral(*, device_id, proxy=None, name=None)` | Creates a profile with `ephemeral: true` and launches it. The daemon deletes it on close. A failed launch deletes it, then the error goes up. |
| `create_profile(device_id, proxy=None, name=None)` | Creates a saved profile and returns its id. The name defaults to `client-<8 hex digits>`. |
| `delete_profile(profile_id)` | Deletes the profile and its data at once. It sends `DELETE /api/profiles/<id>?permanent=true`, so the profile skips the trash of the app. |
| `profiles()` | Returns the profile summaries. |
| `devices()` | Returns the device summaries of `GET /api/devices`: `id`, `os`, `deviceClass`, `formFactor` (`desktop` or `mobile`), `chromeVersion`, `complete` and `shortfalls`. |
| `import_cookies(profile_id, path, format="auto", mode="merge", dry_run=False)` | Sends the bytes of a cookie file and returns the report: one entry per cookie with `index`, `name`, `domain`, `path`, `status` and `reason`, and a `summary`. The report holds no value. `format` is `auto`, `json` or `netscape`. `mode="replace"` deletes every cookie of the profile first. A running profile gets the cookies at once (state `written`). A stopped profile gets them at its next start, before any page loads (state `pending`). `dry_run=True` writes nothing (state `preview`). |
| `export_cookies(profile_id, path, format="json", domains=None)` | Writes the cookies of a running profile to `path` and returns `{"path", "count", "leftOut"}`. The file has mode 0600 on Linux and macOS. `format` is `json` (the common extension shape) or `netscape`. `domains` keeps only those sites and their subdomains. A stopped profile raises `NotLaunched`. |
| `backup_job(job_id)` | Returns the job of a backup or an export from `Session.backup(wait=False)` or `Session.export(wait=False)`: `id`, `kind`, `state` (`running`, `done`, `failed` or `skipped`), `path`, `size`, `error` and the times. |
| `import_profile(path, passphrase=None, recovery_key=None, on_clash=None, preview=False)` | Sends a local `.adprofile` or `.adbackup` file to the core and returns the restore report with `restoredId` (section "Export and import"). |
| `Proxy(type, host, port, username=None, password=None)` | A static proxy. `type` is `HTTP`, `HTTPS` or `SOCKS5`. The repr hides the password. |
| `ProviderProxy(provider, country, account=None, lifetime_minutes=None)` | A lease from a provider account of the core, for a tab or a domain. `provider` is `iproyal` or `webshare`. `country` is a two-letter code. |
| `ScriptProxy(script_id, country=None, params=None)` | A proxy script of the core, for a tab or a domain. The repr hides `params`. |

The device sets the user agent and the client hints. No member of the client sets a user agent.
A saved profile keeps its device, so a stored session comes back with the same identity.

## Session

All coordinates are CSS pixels of the top-level viewport. Every wait takes `timeout_ms` and
raises `TimeoutError` when it runs out.

### Navigation and page state

| Call | What it does |
|---|---|
| `navigate(url, wait="load")` | Loads the URL and waits for `commit`, `domcontentloaded`, `load` or `networkidle`. Returns `NavigationResult(url, status)`. A net error raises `NavigationFailed` with the `ERR_*` name. |
| `go_back(wait="load")`, `go_forward(wait="load")` | Moves one history entry and waits for the load state, as `navigate` does. Returns a `NavigationResult` with `status` `None`. No entry in that direction raises `NoHistory`. |
| `reload(wait="load")` | Reloads the page and returns a `NavigationResult`. |
| `url` | The committed URL of the main frame. |
| `title()` | The document title. |
| `content(frame=None)` | The HTML of the page, or of one frame. |
| `load_state()` | `navigationCount`, `url`, `phase`, `idle`, `status`, `lastNetError`. |
| `wait_for_load_state(state="load", timeout_ms=30000)` | Waits for the state and returns the load state. |
| `expect_navigation(wait="load", timeout_ms=30000)` | A context manager. It waits on exit for the navigation that the block started. `value` is a `NavigationResult`. |
| `wait_for_url(glob, wait="commit", timeout_ms=30000)` | Waits for a committed main-frame URL that matches the glob, and returns it. |
| `wait_for_function(expression, arg=None, polling_ms=100, *, world="isolated", frame=None, timeout_ms=30000)` | Tests the expression until it is truthy, and returns its value. |
| `frame_events(since=None)` | `attached`, `detached`, `navigationStarted`, `redirected`, `committed`, `failed`, `domContentLoaded` and `load`, each with `seq`, `frameId` and `url`. |
| `evaluate(script, arg=None, *, world="isolated", frame=None)` | Runs the script and returns its JSON value. With `arg`, the script is a function expression and gets `arg` as JSON. A Promise resolves first. `world="main"` reads page globals, and the page can observe that call. |

A URL glob matches the whole URL. `*` matches any run of characters, `/` included. Every other
character is literal, `?` too. `*/api/graphql*` matches each GraphQL call of any host.

### Locators

`locator(selector)`, `get_by_role(role, name=None, exact=False)`, `get_by_text(text,
exact=False)`, `get_by_label(text, exact=False)` and `get_by_placeholder(text, exact=False)`
return a `Locator`. A `Frame` has the same members. A locator is lazy: each call resolves it
again, in an isolated world that the page cannot see.

| Selector | Matches |
|---|---|
| `#email`, `css=form input` | CSS. It also searches open shadow roots. |
| `text=Sign in`, `text="Sign in"` | Visible text: a case-insensitive substring, or the exact text in quotes. |
| `role=button[name="Next"]`, `role=button[name="Next" s]` | ARIA role and accessible name: a substring, or the exact name with `s`. |
| `label=Email`, `placeholder=Search` | A form control by label or placeholder, with the quoting of `text=`. |
| `xpath=//form//button` | XPath. |

| Locator member | What it does |
|---|---|
| `nth(i)`, `first`, `last`, `filter(has_text=None, has=None)` | Narrow the match. `has` is a selector or a bare locator of a descendant. Filter before `nth`. |
| `count()`, `is_visible()`, `bounding_box()` | Read at once, with no wait. |
| `is_checked()`, `text()`, `inner_text()`, `input_value()`, `get_attribute(name)` | Read, and wait for the element first when it is absent. |
| `evaluate(fn, arg=None)` | Calls `fn`, a function expression `(el, arg) => ...`, with the element. |
| `wait_for(state="visible")` | `attached`, `detached`, `visible` or `hidden`. |
| `click(position=None, button="left", modifiers=None)`, `double_click(position=None, modifiers=None)`, `hover()` | A human gesture at the box. `position` is `(x, y)` inside the element. `modifiers` is a list of `Control`, `Alt`, `Meta` and `Shift`, held around the press. |
| `hold(duration_ms, position=None)` | Waits as `click` does, then presses inside the box and holds still for `duration_ms`. It works in a cross-origin frame. |
| `fill(text)`, `type(text)`, `press(key, modifiers=None)` | Keys with human timing. `fill` clicks the field, selects its value with Control+A (Meta+A on a macOS device), deletes it, then types. `press` takes a chord such as `Control+a`. |
| `focus()`, `blur()` | `el.focus()` and `el.blur()` in the isolated world. |
| `check()`, `uncheck()` | Click the box, or its label when the box is hidden, when the state differs. |
| `select_option(value=None, label=None)` | Focus the select, then arrow keys until the option is selected. A native `<select>` only: a combobox refuses at once; `fill` it, then `click` the option. |
| `set_input_files(files, chooser_timeout_ms=5000)` | Click the element that opens the file chooser, and answer it. A hidden file input needs only to be attached: the click goes to its box, else to its visible label. With neither, it fails with `invalid_argument`; pass the visible control that opens the chooser. |
| `drag_to(target, modifiers=None)`, `drag_by(dx, dy)` | Press, move with the button held, release. |
| `screenshot()` | PNG of the viewport, clipped to the element box. |
| `scroll_into_view()` | A human wheel until the box is in the viewport. |

An action waits until the element is attached and visible with a box, and scrolls it into view.
An action on several matches uses the first, or `nth`. No match in time raises `TimeoutError`.

`files` is a list of paths or `(name, bytes)` pairs. The client writes the bytes to a temp file on
this host and uploads it by path. The page sees `name`. The temp files stay until `close()`.

### Frames

`frames()` returns every frame, the main frame first. `frame(url=None, name=None)` returns the
first frame whose URL matches the glob and whose name is the name, or raises `NoSuchFrame`. A
`Frame` has `frame_id`, `parent_id`, `url`, `name`, `origin`, `is_oopif`, `box`, `visible`,
`load_state` and `is_main`. Its members are `evaluate(script, arg=None, world="isolated")`,
`content()`, `screenshot(clip=None)`, `wait_for_function(...)`, `locator(...)` and the `get_by_*`
members. They work in a cross-origin frame. The fields are the values at the `frames()` call.

### Network

| Call | What it does |
|---|---|
| `expect_response(url, method=None, status=None, timeout_ms=30000, max_body_bytes=None)` | A context manager. It arms a wait on enter, before the action. On exit it waits for the first matching response that started after the arm. `value` is a `Response`. The engine drops a wait with no outcome call `timeout_ms` + 120,000 ms after the arm (600,000 ms at most), so a block that runs longer raises `no_such_wait`. |
| `capture(urls=None, *, resource_types=None, sources=None, request_bodies=True, response_bodies=True, max_request_body_bytes=None, max_response_body_bytes=None, max_total_body_bytes=None, raw_headers=True)` | Starts a capture and returns a `Capture`. A second call restarts it, and the log and the bodies clear. |
| `Capture.requests(since=None, urls=None)` | The captured requests, one `Request` per request id. `Capture.cursor` is the highest `seq` read, for the next `since`. |
| `Capture.body(request_id)` | The decoded response body. |
| `Capture.stop()` | Stops the capture. The log stays readable. The context manager stops it on exit. |

A `Request` has `method`, `url`, `headers`, `raw_headers`, `body`, `post_data()`,
`post_data_json()`, `post_data_form()`, `frame_id`, `source`, `resource_type`, `state`,
`net_error`, `redirects` and `response`. A `Response` has `status`, `status_text`, `ok`, `url`,
`headers`, `raw_headers`, `body`, `text()`, `json()`, `truncated` and `request`. `headers` is a
dict with lower-case names. A repeated header joins with `, `, and `set-cookie` lines join with a
newline. `raw_headers` is the list of `(name, value)` pairs on the wire, with `Cookie` and
`Set-Cookie`, or `None` when the capture ran with `raw_headers=False`.

Capture limits: a response body up to 1 MiB by default and 16 MiB at most, a request body up to
64 KiB and 1 MiB, all bodies of a session up to 64 MiB and 256 MiB, and a ring of 2,000 requests.
The oldest body goes first. Not captured: answers from the Blink memory cache and from service
worker CacheStorage, `data:` and `blob:` URLs, and WebSocket frames.

### Downloads

The browser sends a download to its download manager, so the network capture does not see it. A
`Downloads` handle drives the download subsystem of the profile, the way `capture()` drives a
network capture. `page.downloads()` returns the handle, and a `Tab` has `downloads()` too. The
contract is `contracts/src/engine-ipc.md`, the Downloads section.

| Call | What it does |
|---|---|
| `set_policy(policy, *, folder=None, filename=None, overwrite=False, max_download_bytes=None, accept_danger=True)` | Arms the policy for the session, or for the tab of a `Tab` handle. `policy` is `memory`, `save` or `default`. A later call replaces it. |
| `start(url, *, folder=None, filename=None, overwrite=False, max_download_bytes=None)` | Starts a download of `url` and returns its `DownloadRecord`. With no policy and no `folder` the bytes go to memory; with `folder` the engine writes the file there. A `url` that is not http or https raises code `invalid_argument`. |
| `list(since=None, limit=None)` | Returns the download records in `seq` order. A record comes again after each state change, so merge records by `downloadId`. `cursor` on the handle is the highest `seq` read. |
| `body(download_id)` | Returns the full bytes, reading every 4 MiB chunk to `eof`. A download still arriving returns the bytes held so far. |
| `wait_for(url=None, since=None, wait_ms=30000)` | Waits for the first download that starts after the call. `url` is a glob the final URL must match. Returns the record at `wait_ms` even while it still arrives, and raises `TimeoutError` on no match. |
| `cancel(download_id)` | Stops the download and drops its held body or its partial file. |

The two held policies are `memory` and `save`:

| Policy | Where the bytes go | Read |
|---|---|---|
| `memory` | Process memory, up to `max_download_bytes` (64 MiB by default, 256 MiB at most). | `body()` reads from memory. A download over the cap raises code `download_too_large`; pass a `folder` for a large file. |
| `save` | A file under `folder`, an absolute path on the daemon host. `overwrite` false adds a numeric suffix such as `name (1).csv`, true replaces the file. | `body()` reads the file as it writes, and the record's `savedPath` holds the final path. A folder outside the allowed root raises `path_refused`. |

A `DownloadRecord` has `downloadId`, `url`, `suggestedFilename`, `mimeType`, `totalBytes`,
`receivedBytes`, `state` (`started`, `receiving`, `complete`, `interrupted` or `canceled`),
`proxyRule`, `savedPath`, `danger` and the times. A download keeps the tab's session cookies and
proxy route, so a file behind a login arrives as the signed-in browser gets it.

```python
with client.open(profile_id) as page:
    page.navigate("https://app.example.com/dashboard")
    downloads = page.downloads()
    record = downloads.start("https://app.example.com/reports/april.csv")
    data = downloads.body(record["downloadId"])
    print(record["suggestedFilename"], len(data))
```

The profile already holds the sign-in cookies, so the navigation lands on the authenticated page
and the download carries the same session. For a file too large to hold in memory, set the save
policy first:

```python
downloads.set_policy("save", folder="/var/lib/worker/out")
saved = downloads.start("https://app.example.com/exports/full.zip")
print(saved["savedPath"])
```

### Cookies, dialogs and input

| Call | What it does |
|---|---|
| `get_cookies(urls=None)` | The cookies, `httpOnly` included. |
| `add_cookies(cookies)` | Writes each cookie with every field, `httpOnly` included, and returns one result per cookie with `ok`. Each cookie needs `url` or `domain`. A cookie from `get_cookies` is valid input. |
| `clear_cookies(domain=None, name=None)` | Deletes cookies and returns the count. |
| `set_dialog_policy(action="dismiss", prompt_text=None, delay_ms=(800, 2500))` | `accept` or `dismiss` answers each dialog after a random delay in the range. `dismiss` accepts a `beforeunload`, so a leave-page warning never cancels `navigate()`. `show` gives it to a person. |
| `dialogs(since=None)` | Each dialog as a `Dialog` with `type`, `message`, `frame_id`, `action`, `outcome` and times. |
| `keyboard.press(key, modifiers=None)`, `keyboard.type(text)` | Keys to the focused element. No click comes first. `key` is one key or a chord such as `Control+a` or `Shift+Tab`. The daemon splits a chord only when each part before the last is a modifier, so `+` and `a+b` stay one key. A chord and `modifiers` together raise `invalid_argument`. |
| `keyboard.down(key)`, `keyboard.up(key)` | Holds a key across calls. A held modifier applies to every later gesture. A second `down` raises `KeyHeld`, an `up` of a key that is not held raises `KeyNotHeld`. |
| `keyboard.insert_text(text)` | Commits up to 10,000 characters as one IME text, with no key events. `Tab` inserts the word. No focused editable element raises `TextInputUnavailable`. |
| `mouse.move(x, y)`, `mouse.click(x, y, button="left", modifiers=None)`, `mouse.dblclick(x, y, button="left", modifiers=None)` | Human paths at viewport points. `dblclick` is a double tap on a touch profile. A touch profile refuses a non-empty `modifiers` list with `invalid_argument`. |
| `mouse.drag(x1, y1, x2, y2, button="left", modifiers=None, via=None)` | One drag through each `(x, y)` point of `via`, in order, with the button down for the whole path. `via` takes 20 points at most. A point outside the viewport raises `OutOfViewport`. |
| `mouse.press(x, y, duration_ms, button="left")` | Presses at the point, holds still for `duration_ms` (1 or more, no upper limit), and releases. |
| `mouse.down(x=None, y=None, button="left")`, `mouse.up(x=None, y=None, button="left")` | Holds a button across calls. With a point, the mouse moves there first. A second `down` raises `ButtonHeld`, an `up` of a button that is not held raises `ButtonNotHeld`. The engine releases a held button or key on a navigation, a tab close, or after 300 s with no gesture. |
| `touch.pinch(x, y, scale, duration_ms=None)` | Two fingers on a line through the point zoom the page by `scale` (0.2 to 5): 2 doubles `visualViewport.scale`. A phone fits a zoom of about 3 in one pinch. The daemon default is 400 ms. A profile with no touch screen raises `TouchUnavailable`. |
| `touch.rotate(x, y, degrees, duration_ms=None)` | Two fingers turn around the point by `degrees` (-360 to 360), clockwise for a positive value. |

### Captchas

The core detects and solves captchas with its solver chain (captcha-solvers spec). These two
members call the agent tools `captcha_state` and `solve_captcha` on the tab. A daemon without the
solver tools answers `unknown_tool`.

| Call | What it does |
|---|---|
| `captcha_state()` | The captchas on the tab now, as dicts with `kind`, `frameId` (`None` for a top-frame captcha such as the Cloudflare challenge page), `host`, `siteKey`, `coveredBy` and `covering`. `coveredBy` lists the usable solvers in chain order, each once, and an empty list means no solver covers the captcha. `covering` lists the usable chain entries in chain order as dicts with `id` and `mode` (`token` or `puzzle`). It only reads the page. |
| `solve_captcha(timeout_ms=300000)` | Runs the solver chain once on the tab with the app's attempt settings, also when automatic solving is off. Returns a dict with `outcome`, `kind`, `solverId`, `mode`, `attempts` and `errorCode`. `mode` is the mode of the chain entry that ran: `token` (a service returns a token) or `puzzle` (the profile's browser clicks the puzzle), and `None` when no solver ran. `timeout_ms` is 1,000 to 900,000 ms, and the HTTP call waits that long plus 10 s. A sync follower raises `SyncActive`. |

`outcome` is one of these values:

| Outcome | Meaning |
|---|---|
| `solved` | A solver passed the success check. `solverId` and `mode` name its chain entry. |
| `failed` | Every usable solver used its attempts, or the timeout ran out (`errorCode` `timeout`). The core then leaves that page alone for the retry pause of the settings. |
| `gone` | No captcha was on the tab (`kind` is `None`), or it went away during the run. |
| `skipped` | The captcha is on an excluded site, its kind is off, or its page is in the retry pause. |
| `no-solver` | No usable solver covers the kind, for example GeeTest, or a paid kind with no key. |

The kinds are `turnstile`, `cloudflare-challenge`, `recaptcha-v2`, `arkose`, `image-text`,
`hcaptcha`, `recaptcha-v3`, `aws-waf`, `geetest` and `datadome`. The first six have solvers.
The solver ids are `builtin`, `capsolver`, `capzy`, `2captcha`, `anticaptcha`, `claude-vision`
and `openai-vision`.

The built-in solver clicks like a person and sends nothing out. A paid provider receives the page
URL, the site key and the captcha image. A vision solver (`claude-vision`, `openai-vision`)
receives only the hCaptcha challenge image. With "Solve through the profile's proxy" on, it also
receives the profile's proxy login and user agent. It never receives cookies. Provider keys are
set on the Solvers tab of the app, never through the client.

### Tabs and popups

`open` and `open_ephemeral` pin the default tab, the active tab of the last active window, as
the tab of the `Session`. `Session.tab_id` is its id. Each page call of the `Session` carries this
id, so `new_tab()` and a popup do not take over the `Session`. When the pinned tab closes, a page
call of the `Session` raises `NoSuchTab`. A `Tab` has every page member of `Session`, and each
call carries its own tab id. Its locators, frames, captures, waits, dialogs, keyboard, mouse and
uploads carry the id too. Cookies and the tab list act on the whole profile, so they stay on
`Session` and carry no tab.

| Call | What it does |
|---|---|
| `tabs()` | The open tabs as `Tab` objects, in the order they opened. A fresh profile has one. |
| `new_tab(url=None, window=True, proxy=None)` | Opens a tab and returns it. `window=True` opens a new window, and the tab becomes the default. `window=False` opens a background tab in the last active window. With `url`, it navigates the new tab and returns after `load`. With `proxy`, the tab has its own proxy before its first request. |
| `tab(id)` | The `Tab` with this id. An unknown id raises `NoSuchTab`. |
| `expect_popup(timeout_ms=30000)` | A context manager. It lists the tab ids on enter. On exit it polls the list until a new id appears, and `value` is that `Tab`. A miss raises `TimeoutError`. `Tab` has it too. |
| `Tab.close()` | Closes the tab. The only open tab raises `AntidetectError` with code `last_tab`. |
| `Tab.pin()`, `Tab.unpin()` | Pins the tab at the end of the pinned tabs of its window, or unpins it to the first place after them. A tab already in that state stays. Each returns a new `Tab` with the state after the change. |
| `Tab.move(index=None, window=None)` | Moves the tab to `index` in its window, or into `window`: a `window_id` of `tabs()`, or `"new"` for a new window, which ignores `index`. The index clamps to the end and to the zone of the pinned state. A tab moved into another window keeps its id and lands in the background. A new window opens with the tab as its only, active tab. Neither argument raises `ValueError`. Returns a new `Tab`. |

`Tab.id`, `window_id`, `active`, `default`, `pinned`, `index` and `proxy` are the values at the time
of the call that gave the tab. `index` is the zero-based place in the tab strip, and `None` on a toolbar
popup or a side panel. `Tab.url` and `Tab.title()` read the page now. A call on a closed tab
raises `NoSuchTab`. `pin`, `unpin` and `move` raise `AntidetectError` with code
`not_normal_window` for an extension window, a toolbar popup, a side panel or a popup window, and
`no_such_window` for a `window` that is not open. A move into another window while
`mouse.down` or `keyboard.down` holds input on the tab raises `ButtonHeld` or `KeyHeld`.

```python
with session.expect_popup() as popup:
    session.get_by_role("link", name="Open in new tab").click()
tab = popup.value
tab.get_by_label("Email").fill("me@example.com")
tab.close()
```

A link with `target=_blank` opens its tab in the window of its page, as the active tab, so the
popup becomes the default tab. The `Session` stays on its pinned tab. `expect_popup` takes the first new id, so a tab that another agent
opens on the same profile in the block can be taken for the popup.

### Proxies of a tab and of a domain

Each request takes the first of these that applies: the rule of its domain, the proxy of its tab,
the proxy of the profile. A proxy that fails blocks its own traffic. It never falls back to another
one.

| Call | What it does |
|---|---|
| `Tab.set_proxy(proxy)` | Gives the tab its own proxy for everything its page loads, and reloads the tab. Returns `{"tab", "rule", "exitIp", "exitCountry", "warnings"}`, where `tab` is a new `Tab`. The proxy stays through navigation and a browser restart. A tab that the page opens takes the same proxy. |
| `Tab.clear_proxy()` | Takes the proxy off the tab, reloads it and returns a new `Tab`. A tab with no proxy stays as it is. |
| `Tab.proxy` | The label of the tab proxy, such as `HTTP host:port`, or `None`. |
| `set_domain_proxy(domains, proxy)` | Sends each request to the domains and their subdomains through `proxy`, in every tab. Returns `{"rule", "exitIp", "exitCountry", "warnings"}`. The rule stays with the profile. The same domains again replace the proxy of their rule. |
| `clear_domain_proxy(domains)` | Takes the domains out of their rules. Returns the domains that were in a rule. A rule with no domain goes. |
| `list_proxies()` | `profile` (or `None`), `domainRules` and `tabRules`. A rule has `id`, `kind`, `domains`, `tabs`, `proxy`, `state` (`unchecked`, `starting`, `ok`, `failed` or `missing`), `reason`, `exitIp` and `exitCountry`. No answer holds a username or a password. |

`proxy` is a proxy line, such as `http://user:pass@host:port`, or a `Proxy`, a `ProviderProxy` or a
`ScriptProxy`. The core checks the proxy first. One that does not answer raises `ProxyUnreachable`,
and nothing changes. A call that sets a proxy waits for 130 seconds at least, because a lease and
its exit gate take time. `warnings` can hold `timezone_mismatch` and `site_open_in_other_tab`. The
tabs of a profile share cookies and the device, so one site in two tabs with two proxies sees one
visitor from two addresses. The answer types are in `antidetect_client_python.proxy_rules`.

```python
session.set_domain_proxy(["example.com"], ProviderProxy("iproyal", "DE"))
tab = session.new_tab("https://example.org/", proxy="socks5://user:pass@203.0.113.7:1080")
print(tab.proxy, session.list_proxies()["domainRules"][0]["exitIp"])
tab = tab.clear_proxy()
```

### Extensions

The extension members need the switch "Let agents drive extensions" of the profile. It is in the
Automation group of the profile editor, and it is off by default. While it is off, every member
below raises `ExtensionAutomationOff`, and `tabs()` lists no extension surface. With the switch
on, `tabs()` also lists the extension surfaces of the profile. `Tab.kind` is `tab`,
`extension_page`, `extension_window`, `extension_popup` or `side_panel`, and `Tab.extension_id`
is the 32-letter extension id.

A surface `Tab` has every page member: snapshot, locators, input, `evaluate`, dialogs and waits.
`evaluate(script, world="main")` in an extension page reaches the `chrome.*` APIs of the
extension. `Tab.close()` closes the popup, the panel or the window of a surface. A surface is
never the default tab, so a `Session` never pins one.

| Call | What it does |
|---|---|
| `extensions()` | The extensions of the launch set and the extensions the browser holds now. Each entry has `id`, `name`, `version`, `manifestVersion`, `loaded`, `inLaunchSet`, `source`, `action`, `sidePanel`, `worker`, `optionsPage`, `commands` and `siteAccess`. |
| `install_extension(source)` | Adds a store link, a store id, or an absolute `.crx` or folder path on the daemon host to the library, on for this profile only. A running profile loads it at once. Returns `{"entry", "permissions"}`. |
| `set_extension_enabled(extension, enabled)` | Writes the on or off row of this profile. A running profile loads or unloads the extension at once. Returns the entry. |
| `remove_extension_data(extension)` | Clears the data of the extension at the next launch. Returns `"next_launch"`. |
| `click_extension_action(extension, window=None)` | Clicks the toolbar button, as a person does. Returns the popup as a `Tab`, or `None` when the extension got `action.onClicked`. |
| `open_extension_page(extension, path=None, window=True)` | Opens the options page, or `path` in the extension, in a new window or a background tab. Returns the `Tab`. |
| `open_extension_side_panel(extension, window=None)` | Opens the side panel in one window. Returns the panel as a `Tab`. |
| `wait_for_extension_surface(extension=None, kind=None, timeout_ms=30000)` | Waits for a surface that is not open at the call, such as the confirm window of a wallet. A miss raises `TimeoutError`. |
| `evaluate_extension_background(extension, script, context="worker")` | Runs `script` in the service worker or the offscreen document and returns its JSON value. A stopped worker starts first. |
| `read_extension_prompts()`, `answer_extension_prompt(id, accept)` | Read and answer the open `chrome.permissions.request` prompts. |
| `set_extension_site_access(extension, access, url=None)` | Sets `on_click`, `on_site` (with `url`) or `on_all_sites`, as the puzzle menu does. |
| `run_extension_command(extension, command)` | Fires a `chrome.commands` command with the tab. `Tab` has it too. |
| `extension_menu_items(x, y, frame=None)` | Right-clicks the point and lists the extension items of the context menu. `Tab` has it too. |
| `run_extension_menu_item(x, y, extension, item, frame=None)` | Right-clicks the point and runs one extension item. `Tab` has it too. |

`wait_for_extension_surface` reads the tab list when the call starts, and a surface in that read
is not new. A surface that opened before the call is in `tabs()` instead.

```python
popup = session.click_extension_action(wallet_id)
popup.get_by_role("button", name="Connect").click()
confirm = session.wait_for_extension_surface(wallet_id, kind="extension_window")
confirm.get_by_role("button", name="Confirm").click()
state = session.evaluate_extension_background(wallet_id, "chrome.storage.local.get()")
```

### Backups

A backup goes to the backup folder of the core, the same as Back up now in the app. A running
profile backs up live: the core copies its folder and checks each database copy. The browser keeps
running, and the backup holds the cookies of the running browser.

| Call | What it does |
|---|---|
| `backup(wait=True, timeout=600.0)` | Starts a backup and returns the job. With `wait`, it reads `GET /api/transfer-jobs/<id>` once a second until the job ends, for `timeout` seconds at most, then raises `TimeoutError`. A `failed` job raises the error of its code, for example `LiveCopyTorn` or `DiskFull`. |
| `list_backups()` | The backups of the profile, newest first. Each has `id`, `kind` (`scheduled`, `manual` or `before-restore`), `live`, `size`, `path` and `createdAt`. |

`backup()` raises `ProfileBusy` while a restore, an export or another backup of the profile runs.
A closed session can still back up: the routes take a stopped profile. The client has no restore
or delete of a backup. A person does those in the app.

```python
job = session.backup()
print(job["size"], session.list_backups()[0]["live"])
```

### Export and import

An export writes one encrypted `.adprofile` file with the profile, its device, its cookies and its
proxy. Another install imports it with the passphrase. A running profile exports live and keeps
running.

| Call | What it does |
|---|---|
| `export(passphrase, include_secrets=True, wait=True, timeout=600.0, download_to=None)` | Starts an export and returns the job. `passphrase` has 12 characters or more. `include_secrets` adds the proxy password and the secrets the proxy reads. With `wait`, it reads the job once a second until it ends, for `timeout` seconds at most. A `failed` job raises the error of its code. |
| `Client.import_profile(path, passphrase=None, recovery_key=None, on_clash=None, preview=False)` | Streams the local file to `POST /api/profiles/import`. Send `passphrase`, or `recovery_key` for a backup file of another install. `preview=True` returns what the file holds and writes nothing. `on_clash` is `"replace"` or `"copy"`, needed when a profile with the archived id exists. |

The export file lands in the export folder of the core machine, at the `path` of the done job.
`download_to` fetches it to a local path over `GET /api/transfer-jobs/<id>/file`, with mode 0600
on Linux and macOS. Use it when the client runs on another machine or in a container.
`download_to` needs `wait=True`. A failed download deletes the part it wrote.

```python
job = session.export("a long passphrase", download_to="Daily.adprofile")
report = other_client.import_profile("Daily.adprofile", passphrase="a long passphrase",
                                     on_clash="copy")
print(report["restoredId"])
```

### Show and hide

`open` and `open_ephemeral` launch a profile on the desktop. A running profile can leave the
desktop and come back with no restart (`docs/specs/archive/2026-12-16-agent-display-and-live-move.md`).
The page, its forms and its connections stay, and the page reads the same values.

| Call | What it does |
|---|---|
| `show()` | Moves the profile to the desktop and brings its window to the front. Returns `{"id", "display", "restarted"}`. |
| `hide()` | Moves the profile off the desktop. Every member works on it. Returns `{"id", "display"}`. |

A profile that is already there stays, with the same result. `restarted` is `True` when the
engine has no live move, so the daemon restarted the browser to show it. The session then pins
the new default tab and sets the dialog policy `dismiss`, as `open` does. Set another policy
again after such a show. A closed session raises `NotLaunched` and sends nothing.

`hide()` on an engine without the live move raises `AntidetectError` with code `engine_too_old`.
A host with no hidden display raises code `display_unavailable`. Both methods need a daemon with
the show and hide routes of that spec, and an older daemon answers `hide()` with `not_found`.

```python
session.hide()
session.locator("#email").fill("user@example.com")
if session.show()["restarted"]:
    print("the engine restarted; the page state is gone")
```

### 0.1.0 members

| Call | What it does |
|---|---|
| `snapshot()` | `url`, `title`, `tree` and `elements`, each element with a `ref` and a `box`. A tree node and its element carry `checked`, `pressed`, `disabled`, `expanded` and `selected` where the state applies. |
| `screenshot(ref=None, *, clip=None, frame=None)` | PNG bytes of the viewport, clipped to an element, to a box, to a frame or to a box in a frame. |
| `click`, `double_click`, `hover(ref)`, `type(ref, text)`, `press_key(ref, key)` | Act on a snapshot ref. |
| `scroll(delta_x, delta_y, ref=None)` | Scrolls with a human wheel. |
| `mouse_move(x, y)`, `click_at(x, y, button="left")` | The same as `mouse.move` and `mouse.click`. |
| `wait_for(*, text=None, ref=None, network_idle=False, timeout_ms=5000)` | Waits in the daemon until the conditions hold. |
| `input_value(selector)`, `count(selector)`, `inner_text(selector="body")` | CSS reads in the isolated world, with no wait. |
| `set_input_files(ref, paths, timeout_ms=5000)` | Clicks the opener and answers the file chooser. `paths` also takes `(name, bytes)` pairs. |
| `drop_files(ref, paths)` | Drags files onto a drop zone. |
| `read_console()`, `read_network()` | The console messages and the network log. |
| `sleep(ms)` | Sleeps in the client. |
| `close()` | Stops the profile. The daemon deletes an ephemeral profile. A second call does nothing. |

## Errors

Every failure raises `AntidetectError` with `code`, `message` and `status`. `status` is the HTTP
status, or `None` when the failure is in the client.

| Class | Code | When |
|---|---|---|
| `TimeoutError` | `timeout` | A wait ran out (HTTP 408). The message names the wait. |
| `NotLaunched` | `not_launched` | The profile is not running, or the session is closed. |
| `NoSuchRef` | `no_such_ref` | The ref does not resolve in the page. Take a new snapshot. |
| `NoSuchFrame` | `no_such_frame` | The frame is gone, or no frame matches `frame()`. |
| `NoSuchTab` | `no_such_tab` | The tab is closed, or no open tab has the id. |
| `Busy` | `busy` | The engine refuses a second client. |
| `OutOfViewport` | `out_of_viewport` | A point or a clip lies outside the viewport. |
| `FileChooserNotOpened` | `file_chooser_not_opened` | The page opened no file chooser in time. |
| `NavigationFailed` | `navigation_failed` | The navigation did not commit. The message names the net error. |
| `EvaluateError` | `evaluate_error` | The page script threw. |
| `DaemonUnreachable` | `daemon_unreachable` | No daemon answers at the base URL. |
| `NoHistory` | `no_history` | `go_back` or `go_forward` has no entry in that direction. |
| `ButtonHeld`, `ButtonNotHeld` | `button_held`, `button_not_held` | `mouse.down` of a held button, or `mouse.up` of a button that is not held. |
| `KeyHeld`, `KeyNotHeld` | `key_held`, `key_not_held` | `keyboard.down` of a held key, or `keyboard.up` of a key that is not held. |
| `TextInputUnavailable` | `text_input_unavailable` | `keyboard.insert_text` found no focused editable element. |
| `TouchUnavailable` | `touch_unavailable` | `touch.pinch` or `touch.rotate` on a profile with no touch screen. |
| `ExtensionAutomationOff` | `extension_automation_off` | The extension switch of the profile is off. |
| `EngineWithoutExtensionAutomation` | `engine_without_extension_automation` | The engine of the profile has no extension automation. Update the engine. |
| `ExtensionNotLoaded`, `ExtensionNotInLibrary` | `extension_not_loaded`, `extension_not_in_library` | The running profile does not hold the extension, or the library does not hold it. |
| `ProfileBusy`, `ProfileEphemeral` | `profile_busy`, `profile_ephemeral` | `backup()` while another transfer of the profile runs, or on an ephemeral profile. |
| `LiveCopyTorn`, `LiveCopyLocked`, `DiskFull` | `live_copy_torn`, `live_copy_locked`, `disk_full` | A backup job failed: a database of the running profile failed 3 checked copies, a file of it stayed locked in 3 copies, or the backup folder is full. |
| `PassphraseTooShort` | `passphrase_too_short` | `export()` got a passphrase of fewer than 12 characters. |
| `WrongPassphrase`, `NotAProfileFile`, `ArchiveDamaged` | `wrong_passphrase`, `not_a_profile_file`, `archive_damaged` | `import_profile()`: the key does not open the file, the file is not a profile file, or it is cut short or changed. |
| `ProfileExists` | `profile_exists` | `import_profile()` without `on_clash`, and a profile with the archived id exists. |
| `ExportFileMissing` | `export_file_missing` | `download_to` of a job that is not a done export, or whose file is gone. |
| `EngineTooOld` | `engine_too_old` | The engine is older than the engine of an import file, or `hide`/`show` needs a newer engine. The message names the versions. |
| `ProxyUnreachable` | `proxy_unreachable` | The check or the lease of a new tab or domain proxy failed. Nothing changed. |
| `InvalidProxy`, `InvalidDomain` | `invalid_proxy`, `invalid_domain` | The proxy or a domain does not parse. The message never repeats a proxy line. |
| `DomainTaken`, `TooManyRules` | `domain_taken`, `too_many_rules` | Another rule holds the domain, or the profile holds 50 rules of that kind. |
| `EngineLacksProxyRules` | `engine_lacks_proxy_rules` | The engine of the profile cannot route rules. `open` of a profile with rules raises it too. Update the engine. |
| Another subclass of `ExtensionError` | each other code of extension-automation spec 2.13 | The class name is the code in PascalCase, for example `NoSidePanel` for `no_side_panel`. |
| `AntidetectError` | any other code | For example `last_tab`, `not_normal_window`, `no_such_window`, `display_unavailable`, `capture_not_started`, `no_such_request`, `no_such_wait`, `body_evicted`, `invalid_argument`, `unknown_tool`, `not_found`, `internal`. |

`TimeoutError` of this package is not the built-in `TimeoutError`. Import it from
`antidetect_client_python`. Catch `ExtensionError` for any failure of an extension member, and
`BackupError` for any failure of `backup()`, and `TransferError` for a refused export or import.
Catch `ProxyRuleError` for a refused tab or domain
proxy. A failed job with a code the client does not know
raises `AntidetectError` with code `backup_failed`, or `export_failed` for an export job.

## Examples

### Register form with a response check

```python
from antidetect_client_python import Client

with Client() as client, client.open_ephemeral(device_id=DEVICE, proxy=PROXY) as page:
    page.navigate("https://accounts.example.com/register")
    page.get_by_label("Login").fill("john.doe.1990")
    with page.expect_response("*/api/check-login*", method="POST") as check:
        page.get_by_label("Login").blur()
    if not check.value.json().get("available"):
        raise RuntimeError(f"login taken: {check.value.text()}")
    page.get_by_label("I agree to the terms").check()
    with page.expect_response("*/register/submit*", method="POST") as submit:
        page.get_by_role("button", name="Create account").click()
    print(submit.value.status, submit.value.json())
```

### API capture of request headers and body

```python
with page.capture(["*api.example.com/v1/*"]) as capture:
    page.navigate("https://app.example.com/")
    page.wait_for_load_state("networkidle")
    first = capture.requests()[0]
request_fields = {
    "api_key": first.headers.get("x-api-key"),
    "content_type": first.headers.get("content-type"),
    "cookie": dict(first.raw_headers or []).get("Cookie"),
}
payload = first.post_data_json()
```

### Cross-origin captcha frame

```python
challenge = page.frame(url="*hcaptcha.com*")
sitekey = challenge.url.split("sitekey=")[1].split("&")[0]
challenge.locator("#checkbox").click()
png = challenge.screenshot()
with page.expect_response("*/getcaptcha/*") as task:
    page.frame(url="*hcaptcha.com/captcha*").get_by_role("button", name="Verify").click()
print(sitekey, task.value.json())
```

### Captcha before a sign-in

```python
page.navigate("https://example.com/login")
for challenge in page.captcha_state():
    print(challenge["kind"], challenge["siteKey"], challenge["coveredBy"])
result = page.solve_captcha(timeout_ms=120000)
if result["outcome"] not in ("solved", "gone"):
    raise RuntimeError(f"captcha {result['kind']}: {result['outcome']} {result['errorCode']}")
page.get_by_role("button", name="Sign in").click()
```

### Select

```python
page.get_by_label("Country").select_option(label="Italy")
assert page.get_by_label("Country").input_value() == "it"
```

### Dialog

```python
page.set_dialog_policy("accept", prompt_text="guest")
page.get_by_role("button", name="Buy").click()
for dialog in page.dialogs():
    print(dialog.type, dialog.message, dialog.outcome)
```

### Drag

```python
slider = page.frame(url="*captcha*").locator(".slider-handle")
slider.drag_by(212, 0)
page.mouse.drag(40, 300, 260, 302)
```

### Cookie restore

`Client.import_cookies` and `Client.export_cookies` move a cookie file in and out of a profile.
Import works on a stopped profile too, so the first page of the next start carries the cookies.

```python
report = client.import_cookies(profile_id, "site-cookies.json", dry_run=True)
print(report["summary"])
client.import_cookies(profile_id, "site-cookies.json")
with client.open(profile_id) as page:
    page.navigate("https://app.example.com/")
    page.wait_for_url("*/dashboard*", timeout_ms=15000)
    client.export_cookies(profile_id, "site-cookies.json")
```

The export file signs in as the profile. Keep it private. `Session.add_cookies` and
`Session.get_cookies` stay the path for single cookies on a running profile.

### Upload bytes

```python
page.get_by_role("button", name="Upload photo").set_input_files([("photo.jpg", jpeg_bytes)])
```

### Persistent profile

```python
profile_id = client.create_profile(DEVICE, proxy=PROXY, name="profile-17")
with client.open(profile_id) as page:
    page.navigate("https://example.com/")
```

A profile window on a daemon with a display is a normal window, so an operator can solve a step
by hand.

## Unit tests in a consumer

`antidetect_client_python.testing` has `FakeSession` and `FakeClient`, with the signatures of `Session`
and `Client`. They need no Node and no daemon.

```python
from antidetect_client_python.testing import FakeClient, FakeSession

fake = FakeSession()
fake.add_element("label=Email", value="")
fake.add_element('role=button[name="Register"]')
fake.add_response("https://x.test/api/register", method="POST", body={"ok": True})
client = FakeClient(fake)
# run the code under test with client, then read fake.calls
```

- `add_element(selector, *, frame=None, count=1, text="", value=None, attributes={},
  visible=True, checked=None, box=..., options=None, evaluate=None, has=(), label_box=None)`
  scripts an element. A locator matches it when its selector string and frame are the same.
  `fill`, `type`, `check`, `uncheck`, `select_option` and `set_input_files` change it.
  `set_input_files` takes a hidden element that has a `label_box`.
- `add_response(url, *, status=200, body=b"", headers=None, method="GET", request_headers=None,
  request_body=None, raw_request_headers=None, raw_response_headers=None, frame="f1")` adds a
  finished request. A dict body is JSON. Each `expect_response` takes the next match, and a
  capture lists every match.
- `add_frame(url, *, name="", frame_id=None, box=None, visible=True, is_oopif=True, html=None)`
  adds a child frame of the main frame `f1`.
- `add_navigation(url, status=200)` queues a navigation that the next navigation wait commits.
- `add_dialog(message, type="alert")` records a dialog with the outcome of the current policy.
- `add_captcha(kind, *, host="example.com", site_key=None, frame=None, covered_by=None,
  covering=None)` puts a captcha on the page. `covering` lists the chain entries as dicts with
  `id` and `mode`. Without it, each `covered_by` id gets its default mode, and `covered_by`
  defaults to `("builtin",)`. `captcha_state` lists the captcha. `solve_captcha` takes the first
  one: with an empty `covering` it answers `no-solver`, else the first entry solves it in one
  attempt and it leaves the page. With no captcha it answers `gone`. `answer("solve_captcha", result)` scripts
  any other result.
- Each commit, from `navigate` or a queued navigation, adds a history entry after the current one.
  `go_back`, `go_forward` and `reload` move along the entries, and the end of the list raises
  `NoHistory`.
- `mouse.down`, `mouse.up`, `keyboard.down` and `keyboard.up` keep the held buttons and keys of
  the tab, and raise `ButtonHeld`, `ButtonNotHeld`, `KeyHeld` and `KeyNotHeld` as the engine does.
  The fake does not release held input on a navigation or after a time.
- `page(text=None, inputs=None, *, url=None, title=None, html=None)` scripts the 0.1.0 selector
  helpers, `url`, `title()` and `content()`.
- `answer(name, value)` scripts a 0.1.0 method, or overrides a tool by its tool name. Several
  answers play in order, and the last one repeats. An exception as the answer is raised.
- `navigate` with no answer commits the URL with status 200. `get_cookies` with no answer
  returns the cookies that `add_cookies` wrote. Other 0.1.0 methods that return a value need an
  answer, or they raise `AssertionError` with the name.
- `calls` lists every 0.1.0 method as `(method, kwargs)`, and every 0.2.0 member as the tool it
  runs, `(tool, arguments)`. `uploads` maps each fake upload path to its bytes.
- Each tab has its own page, scripted the same way. `FakeSession` scripts and drives its pinned
  tab, the first tab, also after `new_tab()` or `open_popup()` moves the default. `tabs()`, `new_tab()` and `tab(id)` give `FakeTab` objects with every `Tab` member and the
  scripting members above. `open_popup(url)` on a session or a tab opens `url` in a new tab, as a
  `target=_blank` link does, and returns its `FakeTab`. Call it in an `expect_popup` block. A call
  of a `FakeTab` goes to the same `calls` with its `tab`. Cookies stay on the session.
- The extension switch of a `FakeSession` starts off. Set `extension_automation = True` to turn
  it on. `add_extension(extension_id, name, *, action="popup", side_panel=False, worker=True,
  options_page=False, commands=(), site_access="on_all_sites", permissions=(), loaded=True)`
  scripts an extension. With `loaded=False` it is in the library only, and `install_extension`
  takes its id. The extension members open their surfaces as `FakeTab` objects and raise the
  errors of the engine. `add_extension_prompt` opens a permission prompt,
  `add_extension_menu_item` adds a context menu item, and `queue_extension_surface` queues a
  surface for the next matching `wait_for_extension_surface`. `evaluate_extension_background`
  needs an answer.
- The proxy members work on rules in the fake. Every proxy that parses answers at once with state
  `ok` and a fake exit address. Script a refusal with
  `answer("set_tab_proxy", ProxyUnreachable("proxy_unreachable", "no answer", 422))` on the session,
  and other results with the tool names `set_domain_proxy`, `new_tab` and `list_proxies`. A popup of
  `open_popup` shares the rule of its opener. `FakeClient` puts the `proxy` of a profile in
  `list_proxies()["profile"]`.
- `FakeClient(*sessions)` hands out the given sessions from `open` and `open_ephemeral`, then new
  ones. `create_profile`, `delete_profile` and `profiles` work on a list in the fake.
- `FakeClient.import_cookies` parses the file with a small codec. A profile with an open session
  gets the cookies in that session's jar (state `written`). Any other profile gets state
  `pending`, the import waits in `pending_cookies`, and the next `open` of that profile writes it.
  `export_cookies` writes the open session's jar to the file with mode 0600, and raises
  `NotLaunched` for a profile with no open session.
- `FakeSession.show()` and `hide()` set `display`, which starts at `visible`, and return the
  result of a live move. `answer("show", result)` plays another result, such as one with
  `restarted` `True`, or an error.
- `FakeSession.backup()` ends at once with a `done` job and a `manual` backup that
  `list_backups()` then lists, with `live` true while the session is open.
  `FakeClient.backup_job(job_id)` reads the jobs of the sessions it handed out. A `failed` job
  given with `answer("backup", job)` raises the error of its code when `wait` is true.
- `FakeSession.export()` ends at once with a `done` export job. `download_to` gets a fake export
  file, and `FakeClient.import_profile` reads it back: `profiles()` then lists the profile, under
  a new id for `on_clash="copy"`. A taken id without `on_clash` raises `ProfileExists`, and
  another file raises `NotAProfileFile`. The fakes check no passphrase.

## Build the wheel

```sh
git tag antidetect-client-python-v0.9.0
bash tools/build-antidetect-client-python-wheel.sh
```

The script refuses a dirty tree and a HEAD without the tag `antidetect-client-python-v<version>`.
Each refusal names the failed check and exits 1. It runs `uv build --wheel` and writes the
vendoring layout `packages/antidetect-client-python/dist/antidetect-client-python/<version>/` with
the wheel and `SHA256SUMS`. It prints the wheel path and its sha256. It never creates or pushes a
tag. The workflow `.github/workflows/clients-release.yml` publishes the package to PyPI.

## Tests

```sh
cd packages/antidetect-client-python
uv run ruff check .
uv run pytest            # unit tests and the contract suite on FakeSession
uv run pytest -m wheel   # builds the wheel with the script and installs it in a clean venv
uv run pytest -m daemon  # the contract suite on a real Session, daemon on the fake engine
```

The daemon run starts `pnpm --filter @antidetect/core start` with a temporary data folder and a
free port. It needs `pnpm install` first. Set `ANTIDETECT_CLIENT_DAEMON_URL` to use a running
daemon instead. That daemon must report the fake engine on `/api/health`.
