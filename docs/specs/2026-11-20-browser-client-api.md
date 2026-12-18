# Browser client API for every flow

Date: 2026-11-20
Status: implemented - 16 rows done, audited; released as antidetect-client-v0.2.0

The `antidetect-client` 0.1.0 package drives one flow: the Turnstile step. Common browser flows, such as
a sign-up form with a captcha, a login form, a JSON API session, a shop checkout and a captcha driver, need
about 20 capabilities that the client lacks. The two largest gaps are request and response headers and bodies, and element actions by
selector. This spec makes the client a general browser API. Every flow then moves off Playwright
with no CDP. It delivers:

1. **Network capture in the engine.** Request headers and bodies, response status, headers and
   bodies, wire headers including `Cookie` and `Set-Cookie`, and a wait for the first response
   that matches a URL. A browser-side loader proxy does it, with no DevTools agent.
2. **Locators.** CSS, text, role, label and placeholder selectors, in the page or in any frame,
   with human actions: click, fill, type, press, check, select an option, focus, blur, drag,
   hover, upload, plus reads for text, value, attribute, visibility, box and screenshot.
3. **Frames.** A list of every frame with its URL, box and visibility. Evaluate, locate and
   screenshot inside a cross-origin frame.
4. **Page state.** Load state, navigation waits, URL waits, function waits, frame events and page
   HTML.
5. **Cookies, dialogs and profiles.** Cookie write, dialog policy and history, and persistent
   profiles managed from the client.

## 1. Scope and current behavior

### 1.1 What the owner asked

The owner asked for a client that is abstract enough to reuse for every flow, not for one flow
only. The client must read every field that a flow needs. This is amendment A1 of
[the Python client spec](2026-11-20-python-client.md).

### 1.2 Acting accounts

The consumers are scripts that drive their own flows. 1.4 lists the capabilities they need.
This spec allows no real account action. The live checks run local test pages only.

### 1.3 Current implementation (local `main`)

| Area | Implemented | Gap |
|---|---|---|
| Network | `readNetwork`: requestId, method, url, resourceType, status, times. Ring of 2,000. | No headers, no bodies, no wait for a response, no frame of a request. |
| Actions | Click, hover, type, press by snapshot ref. `click_at` and `mouse_move` by viewport point. | No selector actions. No fill, focus, blur, check, select, drag. |
| Reads | `input_value`, `count`, `inner_text` by CSS in the client. `evaluate` in the main frame. | No frame target. No attribute, box, visibility or element screenshot. |
| Frames | Snapshot refs cover child frames (`f<FrameTreeNodeId>n<axId>`). | No frame list, no evaluate or screenshot in a frame. Child boxes miss the iframe border. |
| Page state | `wait_for` text, ref, network idle. | No load state, no navigation counter, no frame events. `navigate` gives no HTTP status. |
| Cookies | `getCookies` with every field. | No cookie write. |
| Dialogs | None. A dialog blocks the page. | No policy, no history. |
| Errors | A `wait_for` timeout answers 500 `internal`. | No `timeout` code. |

### 1.4 Flow inventory

| Capability | Flows | Data read |
|---|---|---|
| Response body by URL, live wait | SIGNUP, LOGIN, SHOP, TRACE | a register form `verify` and `submit` JSON; a field check JSON; hCaptcha `challenge.js`, `getcaptcha`; an API submit JSON |
| Request headers | SESSION, TRACE | `x-api-key`, `x-requested-with`, `sec-ch-ua*`, `user-agent`, `accept-language` |
| Request body | SIGNUP, SESSION, TRACE | a form POST: `variables` and the page tokens |
| Full trace, wire headers | TRACE | every header and body, page and frame HTML |
| Selector actions | SIGNUP, LOGIN, SESSION, UPLOAD, SHOP | CSS, role, label, placeholder, text; fill, check, focus, blur, nth, filter |
| Cross-origin frames | SIGNUP, LOGIN | hCaptcha and reCAPTCHA frames: URL, box, visibility, text, click, response fields |
| Element screenshot | SIGNUP, LOGIN, UPLOAD | challenge area PNG, also inside a frame |
| Navigation and load waits | SIGNUP, LOGIN, SHOP | the navigation a click starts; domcontentloaded, load |
| Cookie write | LOGIN, UPLOAD | stored session cookies |
| Drag | SIGNUP, LOGIN | hCaptcha drag with the button held |
| Frame events | SIGNUP, LOGIN | sitekey in a frame URL, frame navigation |
| Dialogs, select, file chooser, page HTML, failed requests, persistent profile | SHOP, UPLOAD, TRACE | alert text, option value, the bytes of an uploaded image |

SIGNUP is a sign-up form with a captcha frame. LOGIN is a login form with a captcha frame. SESSION
reads the requests of a JSON API on `api.example.com`, UPLOAD is an image upload step and SHOP a shop checkout. TRACE is a
tool that records a full request trace.

### 1.5 Related specs

| Earlier row | Change in this spec |
|---|---|
| [Python client](2026-11-20-python-client.md) A1 | This spec builds A1. |
| [Python client](2026-11-20-python-client.md) 1.5 "No Playwright compatibility layer" | Kept. The client gets its own locator API with the same capabilities, not Playwright names. |
| [Agent control](2026-11-20-agent-control-real-engine.md) D1, D4 | Kept. Capture is a loader proxy in the browser process. No DevTools agent attaches. |
| [Agent control](2026-11-20-agent-control-real-engine.md) 2.3 `readNetwork` | Kept for compatibility. The capture methods carry the new data. |
| [Browser spec](2026-11-17-antidetect-browser.md) R9 | Kept. A session never sets its own user agent. The device decides it (D9 here). |

### 1.6 Exclusions

- Request routing: block, change headers, fulfil. No flow uses it, and a fulfilled response is
  visible to the page.
- HTML5 `draggable` drag and drop. The flows drag with pointer events only.
- A per-session user agent. The device sets it (D9).
- WebSocket and WebTransport frames. No flow reads them.
- An async API.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | The engine captures requests with a URLLoaderFactory proxy installed in `ChromeContentBrowserClient::WillCreateURLLoaderFactory`. See 2.2. | It sees navigations, documents, workers and service workers, request bodies, response headers and bodies, and keeps CORS and cookies unchanged. Extensions webRequest uses the same hook. | CDP or a DevTools agent: browser spec D7. `NavigationThrottle`: navigations only. |
| D2 | Wire headers (`Cookie`, `Set-Cookie`, `Sec-Fetch-*`) come from a content hook in `NetworkServiceDevToolsObserver`, for marked requests only. See 2.2. | The loader proxy never sees `Set-Cookie`. The owner asked for all fields. No DevTools agent or session attaches. | `OnCookiesAccessed`: parsed cookies of frames only. |
| D3 | A response wait is armed before the action and read after, like `armFileChooser`. See 2.3. | A click and its response race. Arming first never misses a fast response. | Poll the capture log: misses a response before the first poll unless capture runs always. |
| D4 | Locators resolve in an isolated world with one selector engine for CSS, `text=`, `role=`, `label=`, `placeholder=` and `xpath=`. Actions run as human gestures at the resolved box. See 2.4. | The page cannot see the resolver. The gesture is trusted input. | Snapshot refs only: a round trip per action and no CSS. Untrusted `el.click()`: the page sees `isTrusted: false`. |
| D5 | The engine lists frames with boxes in top-level viewport CSS pixels. Evaluate and screenshot take a `frameId`. See 2.5. | A cross-origin frame cannot be read from its parent. The browser process reaches every frame. | Matching iframe elements by `src` in the parent: breaks on redirects and nested frames. |
| D6 | Load state and frame events come from browser-side `WebContentsObserver` callbacks. See 2.6. | The page cannot see them, and they cover cross-origin frames. | `document.readyState` polling: misses fast navigations and cross-origin frames. |
| D7 | `setCookies` writes through the browser-process cookie manager. See 2.7. | It sets `httpOnly` cookies and needs no page. | `document.cookie`: no `httpOnly`, page-visible. |
| D8 | A dialog policy answers dialogs in the browser after a human delay, and the engine keeps a dialog history. See 2.7. | An instant answer is a bot signal. A blocked page stalls a flow. | Showing every dialog: the agent cannot see it. |
| D9 | The client has no user agent option. A stored session reuses its device id. | One identity per profile (browser spec R9). A UA that differs from the device is a mismatch that sites detect. | A free UA override, as Playwright allows. |
| D10 | The Python API has `Session`, `Frame`, `Locator`, `Request`, `Response`, `Capture` and `ResponseWait`. Every new engine method also gets an MCP tool. See 2.8. | One vocabulary for agents and code. | A Python-only API: MCP agents lose the capability. |
| D11 | Every wait that runs out raises a `timeout` code (HTTP 408), with the wait named in the message. | A caller must tell a timeout from a crash. | `internal` 500, as today. |
| D12 | Bytes for an upload are written by the client to a temp file on the daemon host, then uploaded by path. | The daemon and client share the host (Python client spec 1.2). | Bytes over the engine IPC: a second upload path. |

### 2.2 Network capture (D1, D2)

The proxy runs on one sequenced thread-pool runner, never the UI thread. With nothing armed, it
forwards each loader and client pipe unchanged. While a capture or a wait is armed, it interposes
the selected requests and records an entry when the final URL matches a glob. It tees the response
body for a match only. The tee copies each chunk into the capture buffer and writes it on at once,
so the page keeps its backpressure. Bodies are decoded (the network service removes gzip and br).

| Field | Source |
|---|---|
| `requestHeaders` | The loader request, as the page or the browser set them. Includes `x-*` headers set by page script and the client hints. |
| `requestBody` | `ResourceRequest::request_body` bytes; a blob through `DataPipeGetter::Clone`; a file by path and size; a stream as `skipped`. |
| `status`, `responseHeaders`, `mimeType` | `URLResponseHead`. |
| `responseBody` | The tee, up to the cap. |
| `rawRequestHeaders`, `rawResponseHeaders` | D2: the network service observer for requests marked with an `adx-` `devtools_request_id`. They include `Cookie`, `Set-Cookie`, `Sec-Fetch-*`, `Origin`, `Accept-Encoding`. |
| `frameId`, `source`, `navigationId` | The factory's frame, or `serviceWorker` and `sharedWorker` with no frame. |
| `netError` | `OnComplete` error code name, for failed requests. |

Caps: response body 1 MiB by default and 16 MiB at most per request; request body 64 KiB and
1 MiB; 64 MiB per session for all bodies, 256 MiB at most; a ring of 2,000 entries. The oldest
body goes first and its entry keeps `bodyState: "evicted"`. `readResponseBody` returns chunks of
4 MiB at most.

New engine methods: `startNetworkCapture`, `stopNetworkCapture`, `readCapturedRequests`,
`readResponseBody`, `armResponseWait`, `responseWaitOutcome`. Shapes follow the research of
2026-11-20: `NetworkCaptureParams`, `CapturedRequest`, `CapturedBody`. New codes:
`capture_not_started`, `no_such_request`, `body_evicted`.

Not captured: the Blink memory cache, service worker CacheStorage answers, `data:` and `blob:`
URLs, WebSocket. The tool descriptions say so.

### 2.3 Response and request waits (D3)

`Session.expect_response(url, method=None, status=None, timeout_ms=30000)` is a context manager.
It arms on enter. The caller acts inside the block. On exit it waits and gives a `Response` with
`status`, `headers`, `raw_headers`, `body` (bytes), `text()`, `json()` and `request`. A `Request`
has `method`, `url`, `headers`, `raw_headers`, `body`, `post_data_json()`, `post_data_form()` and
`frame_id`. A miss raises `TimeoutError` with code `timeout`.

`armResponseWait` takes an optional `expireMs`, 1 to 600,000 ms, default 120,000. A wait with no
outcome call by then is dropped with its record and body. A later outcome call for it, and a
second outcome call on a finished wait, fail with `no_such_wait`, which the HTTP route answers
with 422. `expect_response` arms with `expireMs` set to `timeout_ms` + 120,000 ms, at most
600,000 ms, so the `with` block has 120 s before the wait expires.

`Session.capture(urls, ...)` starts a capture and returns a `Capture` with `requests(since=None)`,
`body(request_id)` and `stop()`. TRACE uses it for a full trace, SESSION for the first `/api/`
request.

### 2.4 Locators (D4)

`Session.locator(selector)`, `get_by_role(role, name=None, exact=False)`, `get_by_text(text)`,
`get_by_label(text)` and `get_by_placeholder(text)` return a `Locator`. A `Frame` has the same
methods. A locator is lazy: it resolves on each action.

| Locator member | Behavior |
|---|---|
| `nth(i)`, `first`, `last`, `filter(has_text=, has=)` | Narrow the match. |
| `count()`, `is_visible()`, `is_checked()`, `bounding_box()`, `text()`, `inner_text()`, `input_value()`, `get_attribute(name)`, `evaluate(fn, arg=None)` | Reads in the isolated world. |
| `wait_for(state="visible", timeout_ms=30000)` | `attached`, `detached`, `visible`, `hidden`. |
| `click()`, `double_click()`, `hover()`, `click(position=(x, y))` | Scroll into view with a human wheel when needed, then a human gesture at the box. |
| `fill(text)` | Click to focus, select the value by script in the isolated world, delete it with one trusted Backspace, then type with human timing. |
| `type(text)`, `press(key)` | Keys to the element after a focus click when it lacks focus. |
| `focus()`, `blur()` | `el.focus()` and `el.blur()` in the isolated world. The events fire as for a script focus. |
| `check()`, `uncheck()` | Click the box, or its label when the box is hidden, when the state differs. |
| `select_option(value=None, label=None)` | Focus the select, then arrow keys until the option is selected: trusted `input` and `change`. |
| `set_input_files(paths or bytes)` | The existing `set_input_files` flow. It waits for `attached`, then clicks the element box when it shows, else its label box, as `check()` does. With neither, it fails with `invalid_argument` and asks for the visible trigger locator. |
| `drag_to(target)`, `drag_by(dx, dy)` | A `drag` gesture: press, move with the button held, release. |
| `screenshot()` | The viewport screenshot clipped to the box. |
| `scroll_into_view()` | A human wheel until the box is inside the viewport. |

A locator that matches nothing within its timeout raises `timeout`. A strict action on more than
one match uses the first and does not fail; `count()` tells the caller.

### 2.5 Frames (D5)

`Session.frames()` returns `Frame` objects: `frame_id`, `parent_id`, `url`, `name`, `origin`,
`is_oopif`, `box`, `visible`. `Session.frame(url=None, name=None)` finds one by URL glob or name.
`Frame.evaluate`, `Frame.locator`, `Frame.content()` and `Frame.screenshot()` run in that frame.
Boxes are top-level viewport CSS pixels. For an out-of-process frame the engine transforms its four
corners to the root. A same-process frame uses its host box plus the content inset. The snapshot
uses the same box, which fixes the 2 px iframe border offset.

### 2.6 Page state (D6)

| Member | Behavior |
|---|---|
| `navigate(url, wait="load")` | Returns `NavigationResult(url, status)`. A net error raises `NavigationFailed` with the `ERR_*` name. |
| `url`, `title()` | The committed URL and title. |
| `wait_for_load_state(state="load")` | `commit`, `domcontentloaded`, `load`, `networkidle`. |
| `expect_navigation(wait="load")` | A context manager: reads the navigation counter on enter, waits for a higher counter and the state on exit. |
| `wait_for_url(glob)` | Waits for a committed main-frame URL that matches. |
| `wait_for_function(expr, arg=None, polling_ms=100)` | Polls an isolated or main-world expression until it is truthy. |
| `frame_events(since=None)` | `attached`, `detached`, `navigationStarted`, `committed`, `failed`, `domContentLoaded`, `load` per frame. |
| `content()` | The HTML of the page. |
| `keyboard.press(key)`, `keyboard.type(text)` | Keys to the focused element. |
| `mouse.move`, `mouse.click`, `mouse.drag(x1, y1, x2, y2)` | Viewport points, human paths. |
| `evaluate(script, arg=None, world="isolated", frame=None)` | The argument is JSON. A Promise resolves before the result returns. |

### 2.7 Cookies, dialogs, profiles (D7, D8)

- `add_cookies(cookies)` sets each cookie with every field and returns a per-cookie result.
  `clear_cookies(domain=None)` removes cookies.
- `set_dialog_policy(action="dismiss", prompt_text=None, delay_ms=(800, 2500))` sets the answer.
  `"show"` restores stock behavior. `dialogs(since=None)` returns each dialog with its type,
  message, frame, outcome and times. The default policy for a client session is `dismiss`.
  `alert`, `confirm` and `prompt` follow the policy. Under `dismiss` and `accept`, a
  `beforeunload` dialog is accepted and the page leaves, so a leave-page warning never cancels
  `navigate()`. Under `show` it is the stock dialog.
- `Client.create_profile(device_id, proxy=None, name=None)` returns a profile id that persists.
  `Client.delete_profile(id)`, `Client.profiles()`. `Client.open(id)` launches it. A profile
  window on a daemon with a display is a normal window, so an operator can solve a step by hand.

### 2.8 Python surface and tools (D10)

The package keeps every 0.1.0 name. New classes live in `antidetect_client`: `Frame`, `Locator`,
`Request`, `Response`, `Capture`, `Dialog`, `NavigationResult`, `TimeoutError`, `NoSuchFrame`.
`FakeSession` gains every new member, with scripted locators, frames, responses and dialogs. The
contract suite covers each new member on the fake and on the fake engine.

Each engine method gets an MCP tool and so a route through `POST /api/profiles/:id/tools/:name`.
Locator actions are tools that take `selector` and an optional `frameId` (`locator_click`,
`locator_fill`, and the rest). The version becomes 0.2.0.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. No database change.
2. The engine needs a rebuild. `integrate.py` gains `integrate_automation_network`,
   `integrate_automation_frames` and `integrate_automation_dialogs`, with anchors that fail loudly.
   The result goes to a new
   engine folder. The running engine copy is not replaced.
3. The wheel `antidetect-client` 0.2.0 ships on a GitHub release, in the vendoring layout
   `dist/antidetect-client/0.2.0/` with `SHA256SUMS`.

### 3.2 Documentation

`contracts/src/engine-ipc.md` (every new method and code), `packages/antidetect-client/README.md`
(the full API with one example per flow kind), `README.md` (capture limits).

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Capture | A local page sends a POST with a JSON body and a custom header. The capture holds both, the response headers and the response body. |
| Wire headers | The captured `rawRequestHeaders` hold `Cookie`, and `rawResponseHeaders` hold `Set-Cookie`. |
| Response wait | `expect_response` around a click returns the JSON body of the response that click caused. |
| Worker | A fetch from a dedicated worker and from a service worker is captured with its source. |
| Caps | A 20 MiB response is truncated at the cap, and the page still gets all of it. |
| Page sees nothing | With capture on, the page reads no new global, header or error, and Resource Timing stays within the A/B noise of capture off. |
| Locators | Each selector kind finds its element. Click, fill, check, select, drag and upload give trusted events. |
| Frames | A cross-origin frame is listed with the right box. Evaluate, locator click and screenshot work inside it. |
| Load and navigation | `expect_navigation` around a link click returns after the new page loads. A net error gives its `ERR_*` name. |
| Cookies | `add_cookies` sets an `httpOnly` cookie that the next request carries. |
| Dialogs | An `alert` is dismissed after the delay, and the history holds its message. |
| Timeout | A wait that runs out raises `TimeoutError`, HTTP 408. |
| Fake parity | The contract suite passes on `FakeSession` and on the fake engine. |

The gate is `bash tools/verify.sh`. The engine check is `engine/build/verify-automation.sh`
with new cases for capture, frames, cookies, dialogs, drag and load state.

### 3.4 Live qualification

- **L1. Local flow pages on the real engine.** Under `xvfb-run`, local pages copy the shapes of the
  flows: a JSON register form with a response check, an API form POST with `x-*` headers, a
  cross-origin frame with a checkbox and a challenge, a select, a dialog, a drag slider. One
  Python script per page runs on the real engine. Each records its result with the date.

  Results. The engine is a build with the response wait expiry and the `beforeunload` answer of
  2.3 and 2.7. The daemon is `@antidetect/core` under `xvfb-run` and `dbus-run-session`, on device
  `dell-xps-15-9530-win11`. One
  ephemeral session runs the page scripts in order. Origin A is `127.0.0.1:<p1>`, origin B is
  `localhost:<p2>`. Every page passed. The same scripts passed twice on an earlier build.

  | Page | Flow shape | Observed | Result |
  |---|---|---|---|
  | 0 Warm-up | A plain button, clicked until a press lands | The first click landed, 0.4 s after the first navigate. | pass |
  | 1 Register | Label and placeholder `fill`, submit, a JSON POST with `x-requested-with`, `expect_response` | Status 200. Response `{"verdict": "accepted", ...}`. `post_data_json()` holds the email, the password and `trusted: true`. The page shows `accepted`. | pass |
  | 2 API form | A form POST with `x-api-key`, `x-requested-with`, and `token`, `rev`, `variables` in the body, read with `capture` | `x-api-key` and `x-requested-with` in `headers`. `post_data_form()` gives `token` and `rev`. Raw request `Cookie: session=l1session`. Raw response holds both `Set-Cookie` lines, `HttpOnly` included. | pass |
  | 3 Frames | A page on origin A with a frame on origin B (`?sitekey=`), a 2 px border, a checkbox and a challenge text | `frames()` lists `f1` and `f2`. `f2` has `isOOPIF` true and box (122, 162, 400 x 300), the border included. Challenge text read in the frame, box at (142, 242), 240 x 120. `get_by_label("I am human").check()` gives a trusted `change`. Element screenshot 241 x 122 px. Frame screenshot 400 x 300 px. | pass |
  | 4 Select | `select_option` by label and by value, `check` on a checkbox with opacity 0 and size 0 | Values `de`, then `it`. Every `input` and `change` is trusted. The arrow keys pass the options between, so `it` fires on the way to `de`. The box is checked through its label. A second `check` changes nothing. | pass |
  | 5 Dialog | `alert()` under policy `dismiss` with a delay of 800 to 1,500 ms | History: `alert`, `Saved as draft`, `dismissed`. Delay 954 ms. The page measured 956 ms. | pass |
  | 6 Slider | A pointer-event thumb on a 340 px track, `drag_by(300, 0)` | Value 100, 21 moves with the button held, every event trusted. The thumb moved from x 100 to x 396. | pass |
  | 7 Cookies | `add_cookies` of an `httpOnly` host cookie, then a navigation and a fetch | Result `ok`. `get_cookies` gives `httpOnly` true. The navigation and the fetch both send `l1_stored=stored-l1-value`. `document.cookie` does not show it. | pass |
  | 8 Navigation | `expect_navigation` around a link click, then `navigate` to a missing page | URL `/nav/done?step=2`, status 200. The missing page gives status 404. | pass |

  In every run the first click landed. The engine report names a loss of presses in the first 3 s
  of a fresh window. Here the profile launch and the first navigate took longer than that.

### 3.5 Risks

- **Timing.** The proxy adds a hop to each request start, and a matched request adds a hop per
  chunk. The A/B check bounds it, the same profile as Chrome with a webRequest extension.
- **Rebase cost.** `WillCreateURLLoaderFactory` changes between milestones. The anchors fail loudly.
- **Focus by script.** `focus()` and `blur()` are script calls, as the flows do today.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | None open. | |

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: the client is reusable for every flow and reads every required field. This spec is that amendment. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | The engine captures request headers and body, response status, headers and body, and the frame and source, for navigations, documents, workers and service workers, within the caps. | `verify-automation.sh` capture and worker cases on the real engine; fake-engine tests. | merged |
| D2 | Captured requests carry the wire headers, `Cookie` and `Set-Cookie` included. | `verify-automation.sh` wire-header case. | merged |
| R1 | With capture on, a probe page sees no new signal and its Resource Timing stays within the noise of capture off. | `verify-automation.sh` A/B case with the numbers and the date. | merged |
| D3 | `expect_response` returns the response a click caused, with its body, and raises `TimeoutError` on a miss. | Contract suite on fake and fake engine; L1. | merged |
| D4 | Every locator kind and member of 2.4 works in the page and in a frame, and actions are trusted. | Contract suite; core locator tests on the fake engine; L1. | merged |
| D5 | `frames()` lists every frame with a correct box, and evaluate, locator and screenshot work in a cross-origin frame. | `verify-automation.sh` frame case; L1. | merged |
| D6 | Load state, navigation waits, URL and function waits, frame events and page HTML behave as 2.6. | Contract suite; `verify-automation.sh` load case. | merged |
| D7 | `add_cookies` sets every field, `httpOnly` included, and the next request sends it. | `verify-automation.sh` cookie case; contract suite. | merged |
| D8 | The dialog policy answers after a delay inside the range, and the history records each dialog. | `verify-automation.sh` dialog case. | merged |
| D9 | No client member sets a user agent. | Signature test. | merged |
| D10 | `FakeSession` has every new member, and every engine method has an MCP tool and an HTTP route. | Signature test; route test per new tool. | merged |
| D11 | Every wait that runs out raises `TimeoutError` over HTTP 408. | Route and client tests. | merged |
| D12 | `set_input_files` accepts bytes and a file name. | Contract suite. | merged |
| R2 | Each flow page of L1 passes on the real engine. | L1 results with the date. | proven |
| R3 | `antidetect-client` 0.2.0 is on a GitHub release in the vendoring layout. | `gh release view`. | pushed |
