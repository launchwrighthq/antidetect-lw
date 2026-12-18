# Python client for the core daemon

Date: 2026-11-20
Status: implemented - 12 rows done, audited; released as antidetect-client-v0.1.0

A Python app cannot drive an Antidetect LW profile, for example a sign-up form with a captcha.
Today it can only reach the daemon through MCP or raw HTTP, and Python browser code usually
expects a Playwright `Page` over CDP. CDP is out by design (browser spec D7). This spec delivers:

1. **A Python package `antidetect-lw`.** A sync client over the daemon's HTTP API. It opens a
   profile, drives it with the agent-control actions, and stops it. It ships as a wheel on a
   GitHub release.
2. **A tool route on the HTTP API.** `POST /api/profiles/:id/tools/:name` runs the same tool
   handlers and the same per-profile queue as the MCP server.
3. **Coordinate pointer tools.** `mouse_move` and `click_at` move and click at viewport
   coordinates on a human path. A click reaches a cross-origin frame, such as the Turnstile
   checkbox.
4. **Ephemeral profiles.** A profile created with `ephemeral: true` is deleted with its data when
   it stops, and at the next daemon start when the daemon died first.
5. **A `FakeSession` for consumer unit tests.** It has the `Session` signatures, so a consumer
   tests with no Node and no daemon.

The package names follow `2026-12-13-public-open-source.md` D7. Since that spec, PyPI carries the
package as `antidetect-lw` by the workflow `clients-release.yml`.

## 1. Scope and current behavior

### 1.1 What the owner asked

A Python app drives the browser through a Python package. The transport is the custom HTTP API
of the daemon, because CDP is detectable. The spec answers why the daemon is Node (D1).

### 1.2 Acting accounts

The caller is a Python worker on the same host as the daemon. This spec allows no real account
action.

### 1.3 Current implementation (local `main`)

| Area | Implemented | Gap |
|---|---|---|
| Engine transport | The engine serves `contracts/src/engineIpc.ts` on the `--antidetect-ipc-socket` unix socket. Only the core opens it. No DevTools agent attaches (agent-control spec D1, D4). | Nothing. |
| Pointer input | `dispatchGesture` replays a `PointerGesture` of kind `move`, `click`, `doubleClick` or `hover` in viewport CSS pixels. The engine posts native `ui::MouseEvent`s to the tab's view window (`input_events.cc`), so Chromium hit-tests into cross-origin frames. | The tools click only by `ref`. No tool takes coordinates. |
| Tools | `contracts/src/mcpTools.ts` lists 17 tools. `evaluate` takes `world: "isolated" \| "main"`. `toolDispatcher.ts` runs each call on a per-profile `ProfileQueue`. | Only the MCP server on port 8787 reaches the dispatcher. `startMcpServer` builds its own dispatcher. |
| HTTP API | `httpApi.ts` on `127.0.0.1:4765`: profile create, launch, stop, delete, devices, proxy check. | No route runs a tool. |
| Profiles | `profiles` table in `contracts/db/app-schema.sql`. `deleteProfile` stops the session, forgets the lease and removes the row. | No ephemeral flag. Nothing deletes a profile on stop. |
| Python | `packages/device-catalog` ships the wheel `antidetect-lw-device-catalog` with `tools/build-device-catalog-wheel.sh`. | No client package. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| [Browser spec](2026-11-17-antidetect-browser.md) D7 | Kept. The client uses no CDP. |
| [Browser spec](2026-11-17-antidetect-browser.md) D9 | Kept. The daemon stays Node. A Python consumer gets a client package (D1 here). |
| [Agent-control spec](2026-11-20-agent-control-real-engine.md) 2.10 | The dispatcher now serves the MCP server and the HTTP tool route, with one shared `ProfileQueue` (D2). |
| [Agent-control spec](2026-11-20-agent-control-real-engine.md) 2.5 | Adds two pointer tools on the existing `dispatchGesture` (D3). No engine change. |
| [Device catalog spec](2026-11-20-device-catalog-package.md) | The release and vendoring flow is the model for the client wheel (D7). |

### 1.5 Exclusions

- No async API. The target caller is a sync worker.
- No auth token on the HTTP API. The caller runs on the daemon host. A remote caller is future
  work.
- No Playwright compatibility layer. A caller ports its code to the `Session` methods.
- No engine change.
- No change to the UI. An ephemeral profile shows in the tile list while it lives.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | The daemon stays Node. Python gets a client package that talks to the daemon over HTTP. See 2.2. | The daemon shares its types with the React UI and the engine contract (browser spec D9). Any daemon is a separate process that owns windows, sockets and profiles, so a consumer needs a client in every case. | A Python daemon. It rewrites working code and still needs a client. |
| D2 | `POST /api/profiles/:id/tools/:name` runs a tool through the same dispatcher and `ProfileQueue` as MCP. See 2.3. | One sync HTTP call per action fits a sync Python client. One port, and MCP can stay off. | The `mcp` Python SDK: async only, needs a loop thread and port 8787. Hand-written JSON-RPC over Streamable HTTP: a session handshake and SSE parsing for no gain. CDP: browser spec D7. |
| D3 | New tools `mouse_move` and `click_at` take viewport CSS pixel coordinates of the top-level page. They plan a human path from the last pointer point and send one `dispatchGesture`. See 2.4. | The Turnstile checkbox sits in a cross-origin frame with no usable ref. A native event at page coordinates reaches it as a person's click does. | A ref inside the frame: the snapshot does not reliably give one. A dedicated "solve Turnstile" tool: site logic in the daemon. |
| D4 | A profile created with `ephemeral: true` is deleted with its data on stop, on engine exit and at daemon start. See 2.5. | A caller can open one fresh profile per attempt. A crash must not leave profiles behind. | Client-side delete: a crashed worker leaks the profile. |
| D5 | The package is `antidetect-lw`, import `antidetect_client_python`, Python 3.12 or later, one runtime dependency `httpx`. It is sync. See 2.6. | The target caller is a sync worker. | An async API. |
| D6 | `input_value`, `count` and `inner_text` are client helpers over `evaluate` in the isolated world. `sleep` is a client sleep. See 2.6. | The isolated world shares the DOM, so it reads a hidden input's value. No engine method is needed. | New engine methods for each read. |
| D7 | `FakeSession` ships in the package. One contract test suite runs against `FakeSession` and against a real `Session` on the fake engine. See 2.7. | A caller tests with no Node. The shared suite keeps the two in step. | A fake in the consumer repo: it drifts from the real client. |
| D8 | The wheel ships on a GitHub release `antidetect-client-python-v<version>` with `SHA256SUMS`, built by `tools/build-antidetect-client-python-wheel.sh`. See 3.1. | The device catalog ships its wheel the same way. | PyPI: a public package of a private product. |

### 2.2 Why Node (D1)

The browser is C++. The daemon is the process that owns profiles, proxy leases, engine processes
and the engine sockets. The UI and MCP agents share that state, so it stays one process. Its
language does not limit a consumer, because no consumer imports it. The client is the Python
surface.

### 2.3 The tool route (D2)

`POST /api/profiles/:id/tools/:name` with a JSON body of the tool's arguments, without `profile`.

| Case | Answer |
|---|---|
| The tool ran | 200, the tool's JSON result. `screenshot` returns `{ "pngBase64": "<data>" }`. |
| Unknown tool name | 404, `{ "code": "unknown_tool", "message": ... }`. |
| Profile not launched | 409, `{ "code": "not_launched", ... }`. |
| Bad argument | 400, `{ "code": "invalid_argument", ... }`. |
| A stable engine error (agent-control spec 2.8) | 422, `{ "code": "<engine code>", ... }`, such as `no_such_ref` or `busy`. |
| Any other failure | 500, `{ "code": "internal", ... }`. |

The daemon builds one dispatcher in `buildCore.ts` and passes it to the MCP server and the HTTP
API. An MCP call and an HTTP call on the same profile therefore queue behind each other.

### 2.4 Coordinate pointer tools (D3)

| Tool | Arguments | Gesture |
|---|---|---|
| `mouse_move` | `x`, `y` | kind `move` on a planned path from the last pointer point |
| `click_at` | `x`, `y`, `button` (`left` default, `right`, `middle`) | kind `click` on a planned path, pressed at the end point |

Both take viewport CSS pixels of the top-level page, the same space as a snapshot box and
`getBoundingClientRect` in the main frame. A point outside the viewport fails with
`out_of_viewport`. On a touch profile, `click_at` becomes a tap at the point, as the engine already
does for a click. `mouse_move` fails with `hover_not_supported_on_touch`. The `AutomationClient`
keeps the end point as the next start, as `click` does.

### 2.5 Ephemeral profiles (D4)

`POST /api/profiles` accepts `ephemeral: true`. The name defaults to `ephemeral-<short id>`. The
`profiles` table gains `ephemeral INTEGER NOT NULL DEFAULT 0`, added to an older database by the
existing column upgrade. `ProfileSummary` carries `ephemeral`.

The daemon deletes an ephemeral profile in three cases:

1. `POST /api/profiles/:id/stop`.
2. The engine process exits, for example when a person closes the window or the engine crashes.
3. Daemon start finds an ephemeral profile left from a run that died.

A delete removes the row, the `user-data-dir`, the proxy row and its keychain entry, the lease and
the window icon. A failed delete logs the profile id and the path, and the next start retries it.

### 2.6 The package (D5, D6)

`packages/antidetect-client-python`, source in `python/antidetect_client_python/`. The public surface:

```python
class Client:
    def __init__(self, base_url: str = "http://127.0.0.1:4765", timeout_s: float = 60.0) -> None: ...
    def health(self) -> dict: ...
    def open(self, profile_id: str) -> Session: ...
    def open_ephemeral(self, *, device_id: str, proxy: Proxy | None = None,
                       name: str | None = None) -> Session: ...
    def close(self) -> None: ...  # also a context manager

@dataclass(frozen=True)
class Proxy:
    type: Literal["HTTP", "HTTPS", "SOCKS5"]
    host: str
    port: int
    username: str | None = None
    password: str | None = None

class Session:  # also a context manager; close() on exit
    profile_id: str
    ephemeral: bool
    def navigate(self, url: str) -> str: ...
    def snapshot(self) -> dict: ...
    def screenshot(self, ref: str | None = None) -> bytes: ...
    def click(self, ref: str) -> None: ...
    def double_click(self, ref: str) -> None: ...
    def hover(self, ref: str) -> None: ...
    def type(self, ref: str, text: str) -> None: ...
    def press_key(self, ref: str, key: str) -> None: ...
    def scroll(self, delta_x: float, delta_y: float, ref: str | None = None) -> None: ...
    def mouse_move(self, x: float, y: float) -> None: ...
    def click_at(self, x: float, y: float, button: str = "left") -> None: ...
    def wait_for(self, *, text: str | None = None, ref: str | None = None,
                 network_idle: bool = False, timeout_ms: int = 5000) -> None: ...
    def evaluate(self, script: str, world: Literal["isolated", "main"] = "isolated") -> Any: ...
    def input_value(self, selector: str) -> str | None: ...
    def count(self, selector: str) -> int: ...
    def inner_text(self, selector: str = "body") -> str: ...
    def set_input_files(self, ref: str, paths: list[str], timeout_ms: int = 5000) -> None: ...
    def drop_files(self, ref: str, paths: list[str]) -> None: ...
    def get_cookies(self, urls: list[str] | None = None) -> list[dict]: ...
    def read_console(self) -> list[dict]: ...
    def read_network(self) -> list[dict]: ...
    def sleep(self, ms: int) -> None: ...
    def close(self) -> None: ...  # stops the profile; the daemon deletes an ephemeral one
```

`open` launches the profile when it is idle. `open_ephemeral` creates the profile with the catalog
device id and the proxy, then launches it. A launch failure deletes the ephemeral profile before
the error goes up.

Every daemon error becomes `AntidetectError(code, message, status)`. Subclasses exist for the
codes a caller branches on: `NotLaunched`, `NoSuchRef`, `Busy`, `OutOfViewport`,
`FileChooserNotOpened`, `NavigationFailed`. `evaluate` raises `EvaluateError` when the page script
throws. A connection failure raises `DaemonUnreachable` with the base URL.

The selector helpers pass the selector as a JSON string literal into the script, so a quote in a
selector cannot break out of it.

### 2.7 FakeSession (D7)

`antidetect_client_python.testing.FakeSession` has every `Session` method. A test scripts answers with
`fake.answer("evaluate", value)` and `fake.page(text=..., inputs={selector: value})`, and reads
`fake.calls` as a list of `(method, kwargs)`. `FakeClient` returns `FakeSession` objects from
`open` and `open_ephemeral`. A method with no scripted answer raises `AssertionError` with the
method name.

`tests/contract/` holds one suite that takes a session factory. It runs with `FakeSession` in the
package tests, and with a real `Session` against a daemon on the fake engine in the gate.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. The `profiles` table gains `ephemeral`. The column upgrade adds it to an older database. A
   migration never deletes a profile that is not ephemeral.
2. No new env variable.
3. `tools/build-antidetect-client-python-wheel.sh` builds the wheel and `SHA256SUMS` into
   `packages/antidetect-client-python/dist/antidetect-client-python/<version>/`. A release needs
   the user's go: it is a push to origin.
4. `tools/verify.sh` runs the package's ruff and pytest, and the contract suite against a daemon
   on the fake engine.

### 3.2 Documentation

- `packages/antidetect-client-python/README.md`: install from the release, the API, the error
  codes and a Turnstile-style example with `click_at`.
- `README.md`: the tool route and the package in the tree table.
- `contracts/src/mcpTools.ts` descriptions for `mouse_move` and `click_at`.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Tool route | Each tool answers over HTTP with the same result as over MCP, on the fake engine. |
| Shared queue | An HTTP call and an MCP call on one profile run one after the other, never at once. |
| Unknown tool | 404 `unknown_tool`. |
| `click_at` | The fake engine records one `click` gesture whose last sample is the given point. The next gesture starts there. |
| `click_at` outside viewport | `out_of_viewport`, no gesture recorded. |
| Touch profile | `click_at` records a tap. `mouse_move` fails with `hover_not_supported_on_touch`. |
| Ephemeral stop | After stop, the row, the `user-data-dir` and the proxy keychain entry are gone. |
| Ephemeral engine exit | Killing the engine process deletes the profile. |
| Ephemeral sweep | A row left with `ephemeral = 1` is deleted at the next daemon start. |
| Normal profile | Stop keeps a non-ephemeral profile. |
| Hidden input | `input_value` reads the value of a zero-size hidden input on a fake page. |
| Selector quoting | `count('a[title="x\'y"]')` runs and returns a number. |
| Contract suite | The same suite passes on `FakeSession` and on a real `Session` with the fake engine. |
| Error mapping | `no_such_ref` from the daemon raises `NoSuchRef`. A stopped daemon raises `DaemonUnreachable`. |

The gate is `bash tools/verify.sh`. The spec renders with `ah spec render`.

### 3.4 Live qualification

- **L1. Cross-origin click on the real engine.** On a Linux machine, under `xvfb-run`, open a test page
  that embeds a cross-origin iframe with a button. `click_at` at the button's page coordinates.
  The iframe records one trusted `click` with `isTrusted: true`. This proves the hit-test path with
  no third-party site.

  Result 2026-11-20: pass. The engine is a local engine build under
  `xvfb-run -a -s "-screen 0 1920x1080x24"`, with `ANTIDETECT_ENGINE_ARGS="--no-sandbox
  --password-store=basic --ozone-platform=x11"`. The daemon runs from this worktree with
  `pnpm --filter @antidetect/core start`, a scratch data folder and `ANTIDETECT_PORT=0`. The driver
  runs with `uv run --directory packages/antidetect-client-python python driver.py`. It opens an ephemeral
  profile on `custom-desktop-13400-rtx4060-ubuntu2404` with no proxy. The top page on
  `http://127.0.0.1:49615/` holds an iframe from `http://localhost:59421/frame.html`. An isolated
  `evaluate` reads the iframe box as x 220.01, y 180.01, width 360.00, height 240.00, in a 1919 by
  992 viewport at `devicePixelRatio` 1. `click_at(340.01, 240.01)` aims at the button center, 120
  by 60 inside the frame. The frame posts `{"origin":"http://localhost:59421","count":1,
  "isTrusted":true,"clientX":120,"clientY":60}` to the top page, and `input_value("#result")` reads
  it. The top document records 0 clicks, and the count stays 1 after one more second. After
  `close()`, `GET /api/profiles` does not list the profile, and its `user-data` folder is gone.
  No process of the run stays alive.
- **L2. Turnstile demo page.** The real engine, an ephemeral profile and a proxy open Cloudflare's
  public Turnstile demo. `click_at` at the checkbox. The token field fills. Record the date and
  the result. This needs the user's go, because it touches an outside service.

### 3.5 Risks

- **The checkbox position moves.** The caller computes it from the widget box, so a Cloudflare
  layout change breaks the offset. The caller owns that offset, not the daemon.
- **A main-world `evaluate` is observable.** The tool description says so. A caller uses it only
  where an isolated world cannot work.
- **A port reachable by any local user.** The HTTP API has no token and binds `127.0.0.1`. Another
  local user on a shared host could drive a profile. A single-user host closes that path.
- **One daemon per host.** The daemon is a desktop service bound to local engine processes. Two
  daemons on one data directory would sweep each other's ephemeral profiles. One user service per
  host prevents that.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Publish the release on GitHub now, or keep the wheel local? | Build it locally. Publish only on the user's go. |
| Q2 | Should the UI hide ephemeral profiles? | They show as normal tiles while they live. |

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: the client is abstract enough to reuse for every flow, not for one flow only, and it reads every required field. The client covers every browser flow of its consumers, including request and response headers and bodies. The scope moves to a follow-up spec. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D2 | `POST /api/profiles/:id/tools/:name` runs every tool with the MCP result and the error table of 2.3. | Route tests on the fake engine, one per tool and per error row. | merged |
| R1 | An HTTP call and an MCP call on one profile never run at once. | A test starts both and reads the order of engine calls. | merged |
| D3 | `mouse_move` and `click_at` send one human gesture to the given viewport point, refuse a point outside the viewport, and follow the touch rules of 2.4. | Fake-engine tests read the recorded gesture. | merged |
| R2 | `click_at` reaches a cross-origin iframe on the real engine. | L1 records a trusted click inside the iframe, with the date. | proven |
| D4 | An ephemeral profile and its data are gone after stop, after engine exit and after a daemon start that finds it. | Tests for the three cases check the row, the folder and the keychain entry. | merged |
| R3 | Stop never deletes a non-ephemeral profile. | A test stops a normal profile and reads it back. | merged |
| D5 | `pip install` of the wheel gives `antidetect_client_python` with the `Client`, `Session` and `Proxy` signatures of 2.6, sync, with `httpx` as the only dependency. | A test imports the wheel in a clean venv and checks the signatures. | merged |
| D6 | `input_value`, `count` and `inner_text` read the DOM through the isolated world, and a quote in a selector cannot break the script. | Contract tests on the fake engine. | merged |
| R4 | A daemon error raises the matching `AntidetectError` subclass, and a stopped daemon raises `DaemonUnreachable`. | Client tests against a stub server. | merged |
| D7 | `FakeSession` has every `Session` method, and one contract suite passes on both. | The gate runs the suite twice. | merged |
| D8 | `tools/build-antidetect-client-python-wheel.sh` builds the wheel and `SHA256SUMS`. | The gate builds the wheel and installs it. | merged |
| R5 | The release `antidetect-client-v0.1.0` holds the wheel and `SHA256SUMS`. | `gh release view` lists both files. | pushed |
