# Agent control on the real engine

Date: 2026-11-20
Status: implemented - 39 of 40 rows done, audited; R20 (the live post) moved outside this spec by the owner (A14)

An agent drives a profile only through the reference fake engine today. The compiled engine has
no automation endpoint, so every MCP call fails with `NO_AUTOMATION_ENDPOINT`. The input layer has
no native binding, so every click and keystroke fails too. No MCP tool can attach a file to a page,
so an agent cannot upload an image or a video even on the fake engine.

This spec delivers:

1. **The private automation endpoint in the compiled engine.** The engine answers every method of
   the engine IPC contract over its local socket, with no DevTools agent attached.
2. **Human input inside the engine.** The engine replays the planned human mouse path and key
   timing into its own window. The OS cursor does not move, and several profiles take input at
   the same time.
3. **The `set_input_files` MCP tool.** The agent clicks the page's upload control, and the engine
   answers the file chooser with the files the agent named. The page sees what it sees with a
   person.

## 1. Scope and current behavior

### 1.1 What the owner asked

The owner asked for an analysis of a gap and a plan to close it. The gap came from a report of an
agent that uses the MCP server. The report said that the MCP server has no way to attach a file to
an `<input type=file>`, and it proposed a `set_input_files` tool backed by an engine IPC call. The
analysis found that the endpoint and the input layer are also missing on the compiled engine.

The owner asked for a spec first, answered Q1 to Q6 (A2 to A7), and then approved the build.

### 1.2 Acting accounts

The client is an agent that connects to the core's MCP server on the same host. The
synthetic checks use local probe pages and no account. The live cases in 3.4 need one test
account that the user owns, on one site that the user names. A live case is not permission to use
any account.

### 1.3 Current implementation (local `main`)

| Area | Implemented | Gap |
|---|---|---|
| Compiled engine | Built from tag 141.0.7390.54 through `engine/build/integrate.py` and `engine/overrides/`. Incremental rebuilds take minutes. | Nothing in this area blocks the work. The agent saw the fake engine because its core runs without `ANTIDETECT_ENGINE_PATH`. |
| Automation endpoint | Patch 0001 holds `AutomationEndpoint` as a skeleton: `Listen()` returns false and the dispatch is a comment. Patch 0001 declares only the `antidetect-device-config` switch. | No socket and no method handlers. The `--antidetect-ipc-socket` switch that the engine host passes has no reader. The engine host falls back to `noEndpointClient()`, so every call fails with `NO_AUTOMATION_ENDPOINT`. |
| Automation hardening | Patch 0016 returns false for `navigator.webdriver`. Its other rules are a comment. | The rule that no DevTools agent reaches the page has no check. |
| Input planning | `app/engine-host/src/input/` plans a human mouse path, key dwell and flight times, and scroll steps. `AutomationClient` hands each gesture to an `InputInjector`. | The planners work. Nothing can carry a gesture to the engine. |
| Input injection | `nativeInput.ts` throws `NativeInputUnavailableError` on every platform. The core uses `unavailableInputInjector()`. | Every human-input MCP tool fails. Section 2.5 explains why OS-level injection is the wrong layer for this product. |
| MCP tools | 13 tools in `contracts/src/mcpTools.ts`, routed to the focused session by `focusedController()`. | No tool attaches a file. |
| Fake engine | `engine/fake-engine/` answers the 14 methods of `ENGINE_METHODS` and records each input event. | No file chooser and no gesture method. |

### 1.4 Related specs

This spec continues [the browser spec](2026-11-17-antidetect-browser.md), section 2.7.

| Earlier row | Change in this spec |
|---|---|
| Browser spec D7 | Keeps "a private read channel, never the public CDP endpoint". Replaces "OS-level input injection" with input that the engine replays into its own window (D6, D7 here). |
| Browser spec 2.7, input layer paragraph | Superseded by section 2.5 here. `SendInput`, `CGEvent` and `uinput` are no longer the input path. |
| Browser spec 2.7, `evaluate` row | Refined by D5 here: the script runs in an isolated world. |
| Browser spec 2.7, tool table | Gains `set_input_files` (D9). |
| Browser spec R12 and L3 | Become reachable on the compiled engine. L1 and L2 here are the concrete runs. |

### 1.5 Exclusions

- Window layout tools (move, resize, minimize). Tabs are in scope (A11, 2.13).
- The upload root and the file count limit. They move to v1.1 (A4).
- Folder uploads (`webkitdirectory`, `showDirectoryPicker`) and the save dialogs
  (`showSaveFilePicker`, a download prompt).
- An MCP client on another host. File paths name files on the core's host (D10).
- Platform-specific posting flows. The tools stay generic (browser spec 1.5).
- The native OS input bindings. `nativeInput.ts` stays as it is, unused by the core.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | The endpoint lives in the browser process as engine overrides that `integrate.py` wires in. It listens on the `--antidetect-ipc-socket` path and serves the contract of `engineIpc.ts`. See 2.2. | `integrate.py` is the path that compiles today: the spoofing and the mobile emulation landed through it. | A CDP bridge on `--remote-debugging-port` or `--remote-debugging-pipe` (browser spec D7: CDP is observable). A helper process (it cannot reach the `WebContents`). |
| D2 | The socket file has mode 0600 inside a 0700 folder. The endpoint takes one client at a time and refuses a second. On Windows the pipe admits only the current user. See 2.2. | The socket drives the profile and reads its pages, so only the core may reach it. | A TCP port on 127.0.0.1. Any local process can connect, and a page can probe the port. |
| D3 | With no `tab` argument, the endpoint drives the active tab of the profile's last active window. Superseded in part by D15: a call that names a tab drives that tab. See 2.3 and 2.13. | A call with no `tab` keeps working as before. | Refusing a call that names no tab (breaks every existing client). |
| D15 | Every tab-scoped engine method and MCP tool takes an optional `tab`, an id the engine assigns for the life of the tab. `list_tabs`, `new_tab` and `close_tab` manage tabs (A11). See 2.13. | Two agents in one profile drive two pages without fighting over one tab. | One profile per agent: a second identity and a second cookie jar, when the user wants parallel agents on one account. |
| D16 | `new_tab` opens the tab in a new window by default. `window: false` opens it in the background of the last active window. See 2.13. | A page in its own window is visible and takes input. A background tab reads `visibilityState` hidden and gets no input. | Background tabs in one window as the default: an agent driving a hidden page shows a page that receives input while hidden. |
| D17 | Input to a tab that is not the active tab of its window first activates that tab, as a person clicks the tab strip. Gestures serialize per tab, and gestures on different tabs replay at the same time. The page focus hold is per tab. See 2.13. | Two agents in two windows replay their gestures in parallel, and each driven page keeps focus. | One gesture at a time per profile: it serializes every agent of the profile. |
| D4 | The read layer uses browser-side observers and attaches no DevTools agent. See 2.3. | Stock Chrome runs these observers already, so the page sees no change. | An internal `DevToolsAgentHost` session. It attaches the inspector, and pages detect that. |
| D5 | `evaluate` runs in an isolated world with a reserved world id by default. `world: "main"` runs it in the page's own world, on the agent's request (A5). See 2.4. | A page that patches a prototype cannot see or trap the agent's script in the isolated world. The main world reads page globals when the agent needs them. | The main world as the default. A patched `JSON.stringify` observes the call and reads a stack frame with no script URL. |
| D6 | The engine host plans each gesture and sends it in one `dispatchGesture` call. The engine replays the samples on its UI thread, into the event handler of the driven tab's view window. See 2.5. | No OS cursor moves and no window takes OS focus, so profiles run in parallel (browser spec A1). The view handler still runs the input router, the touch emulator and the wheel phases. | `uinput` cannot aim at a window under Wayland, moves the user's cursor and drives one window at a time. The top-level window event sink activates the OS window on every press. `RenderWidgetHost::Forward*Event` skips the view handler, so the event order differs from real input. |
| D7 | While an agent drives a tab, that tab keeps page focus and stays visible, with no OS window activation. The hold starts at a gesture and ends 30 s after the last one. See 2.5. | A page that receives input while `document.hasFocus()` is false, or while it is hidden, sees a contradiction. | Activating the OS window: it steals the desktop user's focus and serializes the profiles. A hold for the whole process life: a tab the person leaves keeps focus, which a person never has. |
| D8 | With a mobile device config, a click is a tap and a scroll is a touch drag. `hover` fails with `hover_not_supported_on_touch`. See 2.5. | A phone has no mouse. Mouse events on a profile with `maxTouchPoints` > 0 and a coarse pointer contradict the device. | Mouse events on a mobile profile. |
| D9 | `set_input_files` arms a one-shot file selection, clicks the upload control with a human gesture, and the engine answers the file chooser with the armed files. See 2.6. | The page sees a trusted click, a `change` event and real file data, as with a person. It also covers hidden inputs that the page opens from a button. | Setting the files on the input by ref. It gives a `change` with no click, and hidden inputs usually have no ref. `DOM.setFileInputFiles` over CDP (browser spec D7). |
| D10 | The core accepts absolute paths of existing regular files and passes their real paths to the engine. The upload root moves to v1.1 (A4). See 2.7. | The engine needs files it can open. The user deferred the root check. | Base64 file bytes over MCP: a video is too large for a JSON message, and the agent runs on the same host. |
| D11 | Every endpoint failure carries a stable `error.code` from the table in 2.8. | The agent reads the code and corrects its next call. | Free-text errors only. |
| D12 | Every MCP tool takes an optional `profile`, a profile id or name. `list_profiles` lists the launched profiles. With no `profile`, the focused session stays the target (A2). See 2.10. | One agent drives several accounts at once (browser spec A1). | One MCP server per profile. It multiplies ports and agent configs. |
| D13 | The armed file slot also answers `showOpenFilePicker` (A3). See 2.6. | Some upload pages use the File System Access API in place of an input. | A second arming method. One slot keeps one rule for the agent. |
| D14 | `drop_files` drags files onto a drop zone. The pointer enters the window from its edge on a human path, and the page gets trusted `dragenter`, `dragover` and `drop` events with the files (A3). See 2.11. | Some upload pages accept a drop only. | A script-built `DataTransfer` and a dispatched `drop`. The events are untrusted and `files` stays empty for a page check. |

### 2.2 The endpoint (D1, D2)

The endpoint is a browser-process object created after the browser main loop starts. It reads
the socket path from `--antidetect-ipc-socket`. The C++ goes under
`engine/overrides/chrome/browser/antidetect/automation/`. `integrate.py` copies it and adds the
construction hook, with the same marker-guarded edits as the mobile emulation. Patch 0001's
skeleton changes to match, so the series and the compiled tree say the same thing.

| Platform | Transport |
|---|---|
| Linux, macOS | A unix domain socket in a per-user folder: `$XDG_RUNTIME_DIR/antidetect-lw`, else `<tmpdir>/antidetect-lw-<uid>`. The core creates the folder with mode 0700. The endpoint refuses to listen when the folder is not owned by its own user or has any group or other permission bit. It creates the socket with mode 0600 and removes a stale socket file first. |
| Windows | A named pipe whose security descriptor admits only the current user's SID. |

The framing is unchanged: one JSON request per line in, one JSON response per line out, matched by
`id`. The endpoint runs each handler on the UI thread and never blocks it. A second client gets
`busy` and is closed. When the client disconnects, the endpoint ends the agent session (2.5) and
clears an armed file selection (2.6).

`launch` on the real engine confirms the session. The engine already read the device config from
`--antidetect-device-config`. `launch` compares the config it receives with the loaded config. A
different config fails with `config_mismatch`. A match returns a `sessionId`. `close` closes the
browser the way a person closes its last window, so session restore keeps the tabs.
`readFingerprint` returns the loaded config without `noiseSeeds` (engine `channel.md`).

### 2.3 The read layer (D3, D4)

Every read targets the driven tab: the active tab of the profile's last active window.

| Method | Source in the browser process |
|---|---|
| `navigate` | `NavigationController::LoadURLWithParams` on the driven tab, with a typed-URL transition. It resolves when the navigation commits, or fails with `navigation_failed` and the net error name. |
| `snapshot` | A one-shot accessibility tree snapshot of the driven tab (`WebContents::RequestAXTreeSnapshot`). Each node gets a ref built from its frame and its accessibility node id. Each element box is in CSS pixels of the viewport. |
| `screenshot` | `RenderWidgetHostView::CopyFromSurface` of the visible viewport, encoded as PNG. With a ref, the endpoint crops the image to the element box. |
| `readConsole` | `WebContentsObserver::OnDidAddMessageToConsole`, kept in a ring buffer of 1,000 messages per session. |
| `readNetwork` | Navigation observers and `WebContentsObserver::ResourceLoadComplete`, in a ring buffer of 2,000 requests per session. A navigation in flight has no `endedAt`. |

A ref stays the same across two snapshots while the page does not replace the node. A ref that no
longer resolves fails with `no_such_ref`. `Snapshot` gains `focusedRef`, the ref of the element
that has keyboard focus, so the engine host knows when `type` must click first (2.5).

A one-shot snapshot turns the renderer's accessibility on for the request and back off after it.
Accessibility stays on only when the OS asks for it, as in stock Chrome.

### 2.4 evaluate (D5)

The endpoint runs the script with `RenderFrameHost::ExecuteJavaScriptInIsolatedWorld` in the main
frame of the driven tab. The world id is a reserved antidetect value. The result is the JSON value
of the script's completion value, or `ok: false` with the error text. A promise result resolves
before the response. The result keeps `kind: "script"`.

The isolated world shares the DOM, so the script can read and change elements. It cannot read
page globals such as a framework's state object.

The MCP tool and the IPC method take an optional `world`, `"isolated"` or `"main"`. The default is
`"isolated"`. With `"main"`, the script runs in the page's own world and reads page globals. The
tool description says that a page can observe a main-world call. The result carries the world it
ran in.

### 2.5 Input in the engine (D6, D7, D8)

The engine host keeps the planners of `app/engine-host/src/input/`. A new `EngineInputInjector`
implements `InputInjector`. It sends each planned gesture to the engine in one `dispatchGesture`
call. The gesture types `PointerGesture`, `KeyGesture` and `ScrollGesture` move to
`contracts/src/engineIpc.ts`, because the IPC carries them. The core uses `EngineInputInjector`
for the real engine and the fake engine alike. The fake engine records each gesture and refuses a
touch hover as the real engine does.

The engine replays one gesture at a time:

1. It converts each sample from viewport CSS pixels to window coordinates, with the device pixel
   ratio and the mobile emulation scale.
2. It posts each sample at its `offsetMs`, with a timer on the UI thread.
3. It dispatches each event to the event handler of the driven tab's view window, with the
   window as the event target. A press also focuses the web contents, as the window focus
   controller does for a real press. On macOS it hands each event to the view's web event path,
   the calls the Cocoa view makes after it turns an `NSEvent` into a web event. Nothing reaches the
   window server, so no cursor moves and no window becomes key.
4. It resolves `dispatchGesture` after the last event.

A second gesture while one plays fails with `gesture_in_progress`. The existing `click`, `hover`,
`type`, `press` and `scroll` calls with `humanInput: true` record that the gesture ran. With
`humanInput: false` the engine dispatches the same events at the element centre with no path and
no delay.

`type` and `press_key` deliver keys to the focused element. When `focusedRef` differs from the
ref, the engine host clicks the ref with a human gesture first. A character that has no key on the
profile's keyboard layout, such as an emoji, goes in as text through the window's text input
client. The page then sees an `input` event with `inputType` `insertText`, as with an IME. When
the focused element accepts no text within 500 ms, the call fails with `text_input_unavailable`.

A gesture starts a hold on the driven tab (D7). While the hold is on, `document.hasFocus()` stays
true, no `blur` fires when another application takes OS focus, and the page stays visible when
another window covers it. The engine does not activate the OS window. The hold moves to a new
driven tab and leaves the old one. It ends 30 s after the last gesture, when the person switches
to another tab of the profile, or when the client disconnects. Focus and visibility then follow
the OS window again. With no agent gesture, a profile behaves as stock Chrome.

With a mobile device config (D8), a click gesture becomes a touch press and release at the last
path point, with the planned press time. A scroll becomes a touch drag. `hover` fails with
`hover_not_supported_on_touch`.

### 2.6 set_input_files (D9)

The MCP tool takes:

| Argument | Type | Meaning |
|---|---|---|
| `ref` | string | The element that opens the file chooser, such as an "Add photo" button. It can be the file input itself. |
| `paths` | string array | Absolute paths of existing regular files on the core's host (2.7). |
| `timeoutMs` | number, optional | How long to wait for the page to open the chooser. The default is 5,000 ms. |

The handler runs these steps:

1. The core checks every path (2.7). A refused path fails the call before any engine call.
2. The core sends `armFileChooser` with the real paths.
3. The core clicks `ref` with a human gesture (2.5).
4. The core sends `fileChooserOutcome` with `waitMs` set to `timeoutMs`.
5. The tool returns the file names and sizes, or the failure code.

In the engine, the hook sits at the start of `FileSelectHelper::RunFileChooser`. The page opens
the chooser with its own `input.click()` or a click on a visible input. The hook checks the armed
slot:

| Chooser mode | Armed slot | Engine action |
|---|---|---|
| Open one file | One path | Answers the listener with the file. Shows no dialog. Outcome `consumed`. |
| Open one file | Two or more paths | Cancels the chooser. Outcome `refused`, code `multiple_not_allowed`. |
| Open several files | One or more paths | Answers with every file. Outcome `consumed`. |
| Folder upload, save | Any | Leaves the slot armed and shows the normal dialog. |
| Any | Empty | Shows the normal dialog, as for a person. |

A second hook answers `showOpenFilePicker` from the same slot (D13). It sits where the File System
Access chooser opens its select-file dialog. `multiple: false` with two or more paths gives
`refused` and `multiple_not_allowed`, and the page's promise rejects with `AbortError`, as when a
person cancels. A consumed pick resolves the page's promise with one file handle per path.

`fileChooserOutcome` waits until the slot is consumed or refused, or until `waitMs` passes. At the
deadline it clears the slot and returns `expired`, which the tool reports as
`file_chooser_not_opened`. The slot also clears when the client disconnects. A person who opens a
chooser by hand while no slot is armed always gets the normal dialog.

The page reads real file data: the name, the size, the type from the extension and the
`lastModified` date of the file on disk.

### 2.7 File paths (D10)

`set_input_files` and `drop_files` check their paths in the core. The core refuses a call before
any engine call when:

| Case | Code |
|---|---|
| `paths` is empty, or a path is relative | `invalid_paths` |
| A path does not exist, or is not a regular file after symlinks | `not_a_file` |

The engine receives only the resolved real paths. A path list has no count limit and a file has no
size limit, because the engine opens each file from disk. The upload root and a count limit are
v1.1 work (A4).

### 2.8 Error codes (D11)

| Code | Meaning |
|---|---|
| `not_launched` | A method came before `launch` (unchanged). |
| `busy` | A second client connected while one is attached. |
| `config_mismatch` | `launch` sent a config that differs from the loaded one. |
| `no_such_ref` | The ref does not resolve in the driven tab. |
| `navigation_failed` | The navigation did not commit. The message names the net error. |
| `gesture_in_progress` | A gesture came while another one plays. |
| `text_input_unavailable` | The focused element accepted no text within 500 ms. |
| `hover_not_supported_on_touch` | `hover` on a mobile profile. |
| `multiple_not_allowed` | The page's input takes one file and the call named more. |
| `file_chooser_not_opened` | The page opened no chooser within `timeoutMs`. |
| `invalid_paths`, `not_a_file` | The core refused a path (2.7). |
| `no_such_profile` | The `profile` argument names no launched profile (2.10). |
| `invalid_profile` | The `profile` name matches two or more profiles (2.10). |
| `drop_rejected` | The drop target did not accept the drop (2.11). |
| `no_such_tab` | The `tab` argument names no open tab of the profile (2.13). |
| `tab_hidden` | The tab is not the active tab of its window: a screenshot of it, or a replay whose tab was hidden mid-way (2.13). |
| `last_tab` | `close_tab` named the only open tab; closing it would end the session (2.13). |

### 2.9 Contract changes

| Contract | Change |
|---|---|
| `EngineRequestMap` | Adds `dispatchGesture { gesture }` → `Ok`, `armFileChooser { paths }` → `Ok`, `fileChooserOutcome { waitMs }` → `{ state, files?, code? }` (`state` is `consumed`, `refused` or `expired`), `dropFiles { ref, paths, path }` → `Ok`, and `getCookies { urls? }` → `{ cookies }`. |
| `evaluate` | Params gain the optional `world`. The result gains `world`. |
| `Snapshot` | Adds the optional `focusedRef`. |
| Gesture types | Move from `app/engine-host/src/input/types.ts` to `contracts/src/engineIpc.ts`, with a touch flag for D8. |
| `mcpTools` | Adds `set_input_files`, `drop_files`, `get_cookies` and `list_profiles`. Every tool gains the optional `profile`. `evaluate` gains `world`. |
| Core HTTP API | Adds `POST /api/profiles/:id/focus` (2.12). |
| Fake engine | Implements the five new methods. Its page model gets a file input that a click on its opener consumes, a drop zone and a cookie jar. |

### 2.10 Profile selection (D12)

Every MCP tool takes an optional `profile`: a profile id or an exact profile name. The core routes
the call to that launched session. A name that two profiles share fails with `invalid_profile`,
and the agent then passes the id. A profile that is not launched fails with `no_such_profile`.
With no `profile`, the call goes to the focused session, as today.

`list_profiles` returns each launched profile: `id`, `name`, whether it is focused, and whether
the engine is `real` or `fake`. Calls to two profiles run at the same time. Calls to one profile
run in order, so two gestures never interleave on one page.

### 2.11 drop_files (D14)

The MCP tool takes `ref`, the drop zone, and `paths`, checked as in 2.7. The engine host plans a
human path from a point on the window edge to the centre of the drop zone. The engine replays it as
a drag that carries the files:

1. It sends a drag enter at the first sample, with drop data that holds the file paths.
2. It sends a drag over at each further sample, at the sample's time.
3. It sends the drop at the last sample and ends the drag.

The page sees trusted `dragenter`, `dragover` and `drop` events, and `dataTransfer.files` holds
the files. A target that does not cancel `dragover` refuses the drop, and the call fails with
`drop_rejected`. A mobile profile fails with `hover_not_supported_on_touch`, because a phone has no
file drag.

### 2.12 Cookies and focus (A6)

`get_cookies` reads the driven profile's cookie store from the browser process, through the
profile's cookie manager. It takes optional `urls` and returns, for each cookie: `name`, `value`,
`domain`, `path`, `expires`, `httpOnly`, `secure` and `sameSite`. `httpOnly` cookies are included.
With no `urls`, it returns every cookie of the profile. The page sees nothing: no script runs and
no request goes out.

`POST /api/profiles/:id/focus` makes a running profile the focused session with no restart. It
answers 200 with the profile id. A profile that is not running answers 409.

### 2.13 Tabs (D15, D16, D17)

The engine gives each tab an id, a string that stays the same for the life of the tab and is unique
within the browser process. Every tab-scoped engine method takes an optional `tab`: `navigate`,
`snapshot`, `screenshot`, `click`, `hover`, `type`, `press`, `scroll`, `evaluate`,
`dispatchGesture`, `armFileChooser`, `fileChooserOutcome`, `dropFiles`, `readConsole` and
`readNetwork`. The browser-client methods that read or act on one page are tab-scoped too: the six
network capture and response wait methods, `listFrames`, `readFrameEvents`, `readLoadState`,
`waitForLoadState`, `setDialogPolicy` and `readDialogs`. With no `tab`, a method drives the active
tab of the last active window, as D3 says. `getCookies`, `setCookies`, `clearCookies`,
`readFingerprint`, `launch` and `close` stay profile-wide. A `tab` that names no open tab fails
with `no_such_tab`.

| Engine method | Params | Result |
|---|---|---|
| `listTabs` | none | `{ tabs }`: each tab's `id`, `url`, `title`, `windowId`, `active` (the active tab of its window) and `default` (the one tab a call with no `tab` drives) |
| `newTab` | optional `url`, optional `window` (default true) | `{ tab }`, the new tab. With `window: true` it opens in a new browser window of the profile. With `window: false` it opens in the background of the last active window. |
| `closeTab` | `tab` | `Ok`. The only open tab fails with `last_tab`. |

Per-tab state:

| State | Scope |
|---|---|
| Snapshot refs | One tab. A ref used on another tab fails with `no_such_ref`. |
| Console and network ring buffers | One tab each. |
| Network capture, its ring and its armed response waits | One tab each. |
| Frames, frame events and load state | One tab each. A `frameId` names a frame of one tab. |
| Dialog policy and dialog history | One tab each. |
| Armed file selection | One tab. A chooser that another tab opens shows the normal dialog. |
| Gesture replay and `gesture_in_progress` | One tab. Two tabs replay at the same time. |
| Page focus hold | One tab. Two driven tabs in two windows each keep page focus during their hold. |
| Pointer position and element boxes in the engine host | One tab each. |

A gesture or a direct action on a tab that is not the active tab of its window activates that tab
first, waits until its page reads visible, then replays. The tab's page then reads visible, as with
a person who clicks the tab strip.

The tabs of one window share one input lane, because a person uses one tab of a window at a time.
A gesture on a tab whose window already replays a gesture on another tab fails with
`gesture_in_progress`, and the other tab stays active. Parallel agents use separate windows, which
`new_tab` opens by default. A replay whose tab stops being the active tab of its window, for
example because the person switched tabs, stops at once and fails with `tab_hidden`. No hidden page
receives input. A `screenshot` of a tab that is not the active tab of its window fails with
`tab_hidden`; reads do not activate a tab. File drops follow the same lane rule, and each drop keeps
its own drag state.

A request from a shared or service worker belongs to no tab. It appears in the network capture of
every tab that captures and whose filters take it. When a person closes a tab, the engine drops
that tab's state at once.

The MCP server gives every tool except `list_profiles`, `get_cookies`, `set_cookies`,
`clear_cookies`, `list_tabs` and `new_tab` an optional `tab`. It adds three tools that take the optional `profile`:

| Tool | Arguments | Returns |
|---|---|---|
| `list_tabs` | none | The tabs of `listTabs` |
| `new_tab` | optional `url`, optional `window` | The new tab, with its id |
| `close_tab` | `tab` | `ok` |

A tool call with no `tab` resolves the default tab's id once, at its start, from `listTabs`. It then
queues on that tab, and every engine call of that tool goes to that tab, even when another agent
opens or closes a tab meanwhile. The MCP server serializes calls per profile and tab id. Calls to
two tabs of one profile run at the same time, and a call with no `tab` shares the queue of the tab
it resolved to.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. No database migration and no new environment variable.
2. The core uses `EngineInputInjector` for every session. With no engine path, the fake engine
   records the gestures.
3. The engine build applies the new overrides through `integrate.py`. Patch 0001's skeleton
   changes in the same commit.
4. A deployed core sets `ANTIDETECT_MCP_ENABLED=true`. When another server holds the default port
   8787, `ANTIDETECT_MCP_PORT` names a free port.
5. After R19 passes, the engine arguments of a deployed core hold no `--remote-debugging-port`. An
   open DevTools port is a signal that a page can probe. Done: the launched browser's command line
   has no `--remote-debugging-port`.

### 3.2 Documentation

- `contracts/src/engine-ipc.md`: the three methods, `focusedRef`, the error codes and the
  in-engine meaning of `humanInput`.
- `engine/channel.md`: the endpoint, the read sources, the input replay and the file chooser hook.
- `docs/architecture.md`: the input path, from planner to engine.
- The MCP tool descriptions of `set_input_files` and `drop_files` say that paths name files on
  the core's host.

### 3.3 Synthetic checks

The gate is `bash tools/verify.sh`. The engine checks run with a new
`engine/build/verify-automation.sh <chrome>` against a local build and a `file://` probe page.
The probe records every event it receives with its `isTrusted` flag and its time.

| Case | Required observation |
|---|---|
| Every method answers | The script drives each method of `ENGINE_METHODS` and the three new ones on the real engine, and each returns its contract shape. |
| Socket access | The socket mode is 0600 in a 0700 folder. A second client gets `busy`. The engine refuses a folder with mode 0755 or another owner. |
| Stable refs | Two snapshots of an unchanged probe give the same refs. `focusedRef` names the focused field. |
| Isolated evaluate | A global set by `evaluate` is undefined in the page world. A page that wraps `JSON.stringify` and `Function.prototype.toString` records no call. |
| No automation signal | The probe records the same values with an agent session as with no session: `navigator.webdriver`, a console argument with a getter, an `Error` with a `stack` getter, and the `debugger` statement time. |
| Human click | The probe sees a trail of trusted `mousemove` events that ends on the target, then `mousedown`, `mouseup` and `click`. The OS cursor position is the same before and after. |
| Key timing | Each keydown-to-keyup time on the probe is within 5 ms of the planned dwell time. |
| Two profiles at once | Two engines take a click gesture at the same time, and each probe records its own full trail. |
| Page focus | `document.hasFocus()` stays true on the probe while another window has OS focus, and the keys still land. With no gesture since launch, and 30 s after the last gesture, the probe gets `blur` when another window takes OS focus. |
| Covered window | Two engine windows overlap. The covered one stays visible while an agent drives it, and its probe records the full `mousemove` trail. |
| Touch profile | On a mobile config, a click gives `pointerdown` with `pointerType` `touch`, and `hover` fails with `hover_not_supported_on_touch`. |
| Emoji text | Typing an emoji gives an `input` event with `inputType` `insertText` and the emoji in the field. |
| Upload through a hidden input | A button that calls `input.click()` on a hidden multiple input gets two files. The `change` event fires, `input.files` holds the right names and sizes, and no dialog window opens. |
| Single input, two paths | The call fails with `multiple_not_allowed`, and the input stays empty. |
| No chooser | A ref that opens no chooser fails with `file_chooser_not_opened`. A chooser opened next by hand shows the normal dialog. |
| Path refusal | An empty list, a relative path, a folder and a missing file each fail before any engine call. |
| Large upload | Twenty files, one of them 512 MB, attach in one `set_input_files` call, and the page reads every size. |
| File picker API | A page that calls `showOpenFilePicker({ multiple: true })` gets two handles whose files hold the right names and sizes. |
| Drop | A drop zone that cancels `dragover` gets trusted `dragenter`, `dragover` and `drop` events, and `dataTransfer.files` holds the files. `screenX - clientX` is the same on every drag event. A zone that does not cancel it gives `drop_rejected`. |
| Main-world evaluate | `world: "main"` reads a page global. The default call returns undefined for it. |
| Cookies | `get_cookies` returns an `httpOnly` cookie that the probe server set, with every field, and the probe page records no script run. |
| Profile selection | Two launched profiles each get a `navigate` through `profile`, at the same time, and each loads its own URL. An unknown name gives `no_such_profile`. |
| Focus route | `POST /api/profiles/:id/focus` on a running profile changes the target of a call without `profile`, and the browser process keeps its pid. A stopped profile answers 409. |
| Tab lifecycle | `newTab` with `window: true` and with `window: false` each returns a tab that `listTabs` then lists with its window and active state. `closeTab` removes it. The only tab gives `last_tab`. An unknown id gives `no_such_tab` on every tab-scoped method. |
| Two agents, two windows | Two tabs in two windows of one profile each take a click and typed text at the same time. Each probe records only its own trusted trail and keys, each field holds its own text, and both pages keep `document.hasFocus()` true during the gestures. |
| Background tab | A gesture on a background tab activates it first. The page then reads visible and records the trusted click. |
| One window, one lane | A gesture on a second tab of a window that replays a gesture on its first tab fails with `gesture_in_progress`, and the first tab stays active and records its full trail. Switching tabs by hand during a replay stops it with `tab_hidden`, and the hidden page records no event after the switch. A screenshot of a background tab fails with `tab_hidden`. Two drops in two windows each keep a constant `screenX - clientX`. |
| macOS input | On a Mac, with the engine headless and no window on its desktop, a click gesture, typed text with an emoji, a wheel scroll and a file drop reach the probe page as trusted events with the planned path and timing, a gesture on a background tab activates it first, one window replays one gesture at a time, and a touch profile gets a tap. The checks run through `verify-automation.sh` or a Mac runner of the same checks. |
| Linux arm64 build | The CI workflow `engine-build` builds the `linux-arm64` target from main with `run_ninja` on, the build applies `integrate.py`, and the job uploads the binary. The run log shows the automation sources compiled. |
| Per-tab state | A ref from tab A fails with `no_such_ref` on tab B. A file selection armed for tab A leaves a chooser that tab B opens at the normal dialog. Console messages of tab A do not appear in tab B's `readConsole`. |
| MCP tab queues | On the fake engine, calls to two tabs of one profile overlap in time, and calls to one tab run in order. A call with no `tab` and a call that names the default tab's id run in order. A multi-step tool with no `tab` keeps every engine call on the tab it resolved, while another call opens a new window. `list_tabs`, `new_tab` and `close_tab` pass the MCP parity test. |
| MCP parity | The MCP parity test covers every new tool on the fake engine. |

### 3.4 Live qualification

- **L1. One real post.** The user runs this case with an agent of the user's own (A7). The agent
  drives a profile through MCP, uploads one image to the user's own account and posts it.
  The evidence is the post URL and the log of the MCP calls.
- **L2. Detection sites under agent control.** The agent opens CreepJS, bot.sannysoft,
  Pixelscan, BrowserScan and a Cloudflare Turnstile page. Each result matches a no-agent run of
  the same profile on the same build and day (A8): the profile stops, Chrome's session restore
  reloads the page on the next launch, and only a browser-side screenshot and an isolated-world
  text read take the result. The run uses no account. The DataDome demo left L2 because its URL
  now redirects to its author's home page.

#### macOS input

The engine was built on an Apple silicon Mac with `rebuild.sh`: 43 steps, 0 failures.
`engine/build/verify_automation_mac.py` ran the input checks with the engine headless and a mock
keychain.

| Check | Result |
|---|---|
| human_click, key_timing, human_scroll, emoji_text, drop, background_tab, touch_profile, every_method | PASS |
| one_window_lane | PASS. A trusted key makes the page open a foreground tab mid-replay, in place of Ctrl+Tab, which cannot reach a headless window. The replay stops with `tab_hidden`. |
| human_click, OS cursor half | Not read: the check process had no window server session. |
| page_focus, long_gesture_hold, fullscreen_hold, covered_window, two_agents | Not run: they need OS focus or real windows, which a headless run does not have. |

A headless window is never key and never covered, so those paths did not run headless. A review
then found two defects in them: a replayed key that the page left unhandled could reach another
key window, and a pointer lock could outlive the window's key status. Both were fixed, and
the engine was rebuilt (43 steps, 0 failures). The nine
headless checks pass again.

Windowed run in a console session on a Mac (A13):

| Check | Result |
|---|---|
| page_focus, fullscreen_hold, two_agents | PASS |
| long_gesture_hold | PASS. macOS reported no cover, so its visibility part did not run. |
| covered_window | PASS. The covered page was already visible before the gesture, so the occlusion path did not run. |
| omnibox_click | PASS. macOS has no F6 pane key; the start tab of a new engine puts the focus in the omnibox. |
| key_redispatch (new) | PASS. With another window key, unhandled keys replayed into a second window reached that window's page only. |
| pointer_lock_release (new) | PASS. A lock taken after an agent click ended when a test window took focus. |

Not proven on macOS: the occlusion path of the hold (minimized windows, sleeping displays, the 1 s
occlusion delay), because macOS reported no cover in these runs. The two new checks were not run
against the build before the fix.

The macOS entry point is the `RenderWidgetHostViewMac` calls that the Cocoa view makes after it turns
an `NSEvent` into a web event, and `WebContentsNSViewHost` for a drop (engine `channel.md`).

#### Linux arm64 build in CI

A run of the `engine-build` workflow built the `linux-arm64` target from main. The run took 2 h
45 min and passed.

| Step | Result |
|---|---|
| Compile with ninja | PASS. Chrome linked for arm64 with the arm64 sysroot. |
| List the automation objects | PASS. 8 objects in `obj/chrome/browser/ui/ui`, `automation_endpoint.o` and `automation_session.o` among them. |
| Upload the binary | PASS. Artifact `chrome-linux-arm64`, 696 MB. |

An earlier run linked chrome too, then failed only its object list, which read the wrong folder.
A later commit fixed the path. No check runs the arm64 binary, as answer Q1 states.

#### Tab targeting on Linux

An MCP session on a Linux deploy of main drove a throwaway profile with no proxy, deleted after. `list_tabs` listed one tab, active and default. `new_tab` with a
URL opened a second window. `navigate` on both tabs at the same time took 1.49 s in total, against
1.23 s and 1.49 s per tab. `snapshot` on each tab read its own URL. `close_tab` closed the second
tab. On the only tab it failed with `last_tab`, and an unknown id gave `no_such_tab`.

#### Measured on Linux

A core of main ran with MCP on a free port. `GET /api/health` answered
`{"status":"ok","engine":"real"}`.

R19: an MCP session drove the throwaway profile `agent-check-r19`. `list_profiles` read engine `real`.
`navigate`, `snapshot`, `click`, `type`, `set_input_files` with two files and a main-world `evaluate`
each answered with no error. The page read one trusted click, both files in its change handler and
the typed text. No call returned `NO_AUTOMATION_ENDPOINT`.

L2, first agent run: profile `l2-detection-check` (device `dell-xps-15-9530-win11`, no
proxy, no account).

| Site | Agent-driven result |
|---|---|
| CreepJS | 0% headless, 0% stealth, 38% like headless |
| bot.sannysoft.com | Every row of the top table passed |
| BrowserScan bot detection | Normal: Webdriver, User-Agent, CDP and Navigator |
| Cloudflare Turnstile, non-interactive | Success with no interaction |
| Pixelscan, scan started by an agent click | "No automated behavior detected". Fingerprint "inconsistent": time zone, proxy and masking flags |
| DataDome demo | Not run: the demo URL now redirects to its author's home page |

L2, paired run, with the DevTools port removed. The CreepJS, sannysoft and BrowserScan pairs ran
on one build. The Turnstile and Pixelscan pairs ran on a later build. Each pair ran on one build. Each site ran once
driven by the agent and once with no agent, as L2 says:

| Site | Agent | No agent |
|---|---|---|
| CreepJS | 0% headless, 0% stealth, 38% like headless | The same |
| bot.sannysoft.com | 4 passed, 0 failed | The same |
| BrowserScan bot detection | Normal | Normal |
| Cloudflare Turnstile, non-interactive | Success | Success |
| Pixelscan fingerprint check | No automated behavior detected; inconsistent: time zone, proxy, masking | The same |

During an earlier attempt of this run, one `navigate` to the Turnstile page did not answer for
180 s. A headless repeat of the same steps answered every navigate in under 1 s, and the final run
had no hang.

Pixelscan's fingerprint flags come from the device setup, not from agent control. The device time
zone (America/New_York) does not match the IP of the run, which used no proxy, and the Linux
host fonts sit under a Windows config. The fonts fix is the hardware-leaks spec.

![BrowserScan bot detection under agent control](assets/2026-11-20-agent-control-real-engine/l2-agent-browserscan.png)

![Cloudflare Turnstile under agent control](assets/2026-11-20-agent-control-real-engine/l2-agent-turnstile.png)

![Pixelscan scan started by an agent click](assets/2026-11-20-agent-control-real-engine/l2-agent-pixelscan.png)

### 3.5 Risks

- **The rebase burden grows.** The hooks in `FileSelectHelper`, the view event handler and the
  focus path move between Chromium versions. The marker-guarded edits of `integrate.py` fail
  loudly on a rebase, and `verify-automation.sh` catches a silent break.
- **The network list is incomplete.** `ResourceLoadComplete` reports a subresource only when it
  ends, so `readNetwork` lists no subresource in flight. `wait_for` with `networkIdle` can return
  while a fetch runs. The page's own loading state limits the error.
- **Focus emulation can disagree with the OS.** A page that compares `document.hasFocus()` with
  `visibilityState` or window size changes can see a focused page in a covered window. The same
  holds for a person who types into a window behind another, so the signal is weak.
- **The socket is a control channel.** Any process running as the user can connect while the core
  is not attached. Mode 0600 and the one-client rule limit the reach to the user's own processes.
- **A replayed gesture is not a hardware event.** The OS sees no input device event. A page cannot
  read the OS input queue, so the page-visible events are the ones that matter.

### 3.6 Open questions

The owner answered Q1 to Q6 (A2 to A7). No question is open.

| ID | Question | Answer |
|---|---|---|
| Q1 | Which platforms must pass the checks in this spec? | Linux x64 passes every check. Linux arm64 builds from the same code. Windows and macOS compile in CI and run no check. |
| Q2 | Do the MCP tools need a profile selector? | Yes (A2). |
| Q3 | Does the spec cover `showOpenFilePicker` and drag-and-drop uploads? | Yes (A3). |
| Q4 | Are the upload root default and the 20-file limit right? | Neither ships now. Both move to v1.1 (A4). |
| Q5 | Does the agent need main-world `evaluate`? | Yes, as an opt-in (A5). |
| Q6 | Which test account and site does L1 use? | The user runs L1 (A7). |

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: the spec comes before any code. The scope is option A of the analysis: the endpoint, input in the engine, and `set_input_files`. The owner then approved the build. |
| A2 | The owner decided: every MCP tool takes an optional `profile`, so one agent drives several profiles (D12). |
| A3 | The owner decided: `showOpenFilePicker` and drag-and-drop uploads are in scope (D13, D14). |
| A4 | The owner decided: the upload root and the file count limit are not built now. They are v1.1 work. |
| A5 | The owner decided: `evaluate` can run in the main world on request. The isolated world stays the default (D5). |
| A6 | The owner decided: `get_cookies` returns `httpOnly` cookies too, and a focus route switches the focused profile with no browser restart (2.12). |
| A7 | The owner decided: the owner runs L1 with an agent that the owner picks. |
| A8 | The owner decided: the agent runs the hand half of L2 and the DevTools port removal. The L2 comparison run has no agent in place of a person (3.4), and the port came out of the deployed engine arguments. |
| A12 | The owner decided: the macOS input replay of spec 2.5 step 3 (R35) and the Linux arm64 engine build of the Q1 answer (R36) are built. |
| A13 | The owner decided: the macOS checks that need real windows and OS focus (page focus, long gesture hold, fullscreen, covered window, two agents) run in a windowed console session on a Mac. |
| A11 | The owner decided: parallel agents need tab targeting. Each tool takes a tab argument, and `list_tabs` and `new_tab` join the tools. Tab targeting enters the spec (D15 to D17, 2.13). |
| A14 | The owner decided: the live post of R20 runs outside this spec. This spec closes with R20 open. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| R1 | A real engine launched by the core answers every method of the engine IPC contract, and no MCP call fails with `NO_AUTOMATION_ENDPOINT`. | The "every method answers" check passes. | merged |
| R2 | Only the core's user can reach the socket, and a second client is refused with `busy`. | The "socket access" check passes. | merged |
| R3 | `launch` on the real engine refuses a config that differs from the loaded one with `config_mismatch`. | `verify-automation.sh` sends a changed config. | merged |
| R4 | `snapshot` returns stable refs, element boxes in viewport CSS pixels and the focused element. | The "stable refs" check passes. | merged |
| R5 | `screenshot`, `readConsole` and `readNetwork` return the driven tab's viewport image, console messages and requests. | `verify-automation.sh` compares each with the probe's known content. | merged |
| R6 | `evaluate` runs in an isolated world that the page cannot observe. | The "isolated evaluate" check passes. | merged |
| R7 | An agent session adds no automation signal that the probe can read. | The "no automation signal" check passes. | merged |
| R8 | Pointer, key and scroll actions reach the page as trusted events with the planned path and timing, and the OS cursor does not move. | The "human click" and "key timing" checks pass. | merged |
| R9 | Two profiles take input at the same time without OS window activation. | The "two profiles at once" check passes. | merged |
| R10 | The driven tab keeps focus and stays visible while an agent drives it, and behaves as stock Chrome otherwise. | The "page focus" and "covered window" checks pass. | merged |
| R11 | A mobile profile gets touch input, and `hover` fails with `hover_not_supported_on_touch`. | The "touch profile" check passes. | merged |
| R12 | Text with a character that has no key reaches the field as inserted text. | The "emoji text" check passes. | merged |
| R13 | `set_input_files` attaches the named files through the page's own file chooser, with a trusted click and no dialog. | The "upload through a hidden input" check passes on the real engine and on the fake engine. | merged |
| R14 | `set_input_files` with more files than the input takes fails with `multiple_not_allowed` and leaves the input empty. | The "single input, two paths" check passes. | merged |
| R15 | When no chooser opens in time, the call fails with `file_chooser_not_opened` and leaves no armed selection. | The "no chooser" check passes. | merged |
| R16 | The core refuses an empty list, a relative path and a path that is not a regular file before any engine call. Twenty files, one of 512 MB, attach in one call. | The "path refusal" and "large upload" checks pass. | merged |
| R17 | The MCP server lists every new tool, and the fake engine answers the five new methods. | The "MCP parity" check passes, and `bash tools/verify.sh` exits 0. | merged |
| R18 | The engine IPC doc, the engine channel doc and the architecture doc describe the new methods and the input path. | A reviewer finds each item of 3.2 in the docs. | merged |
| R19 | On Linux, an MCP session navigates, snapshots and clicks on a profile of the deployed engine. | A recorded MCP session on a Linux deploy returns results with no error. | deployed |
| R20 | An agent posts one image to the user's own account through MCP. | The user's L1 run records the post URL. | proven |
| R21 | Detection sites score an agent-driven session the same as a no-agent session of the same profile (A8). | L2 records both results with the date. | proven |
| R22 | A `profile` argument routes any tool to that launched profile, two profiles run at once, and `list_profiles` lists the launched profiles. | The "profile selection" check passes. | merged |
| R23 | `showOpenFilePicker` receives the armed files as file handles. | The "file picker API" check passes. | merged |
| R24 | `drop_files` delivers the files through a trusted drag and drop, and a refusing target gives `drop_rejected`. | The "drop" check passes. | merged |
| R25 | `evaluate` with `world: "main"` reads page globals, and the default stays isolated. | The "main-world evaluate" check passes. | merged |
| R26 | `get_cookies` returns the profile's cookies with every field, `httpOnly` included, with no page-visible effect. | The "cookies" check passes. | merged |
| R27 | The focus route switches the focused profile with no browser restart, and answers 409 for a stopped profile. | The "focus route" check passes. | merged |
| R28 | `listTabs`, `newTab` and `closeTab` work on the real engine, with `last_tab` and `no_such_tab` as 2.13 says. | The "tab lifecycle" check passes. | merged |
| R29 | Every tab-scoped method acts on the named tab, and with no `tab` on the default tab as before. | The "tab lifecycle" and "per-tab state" checks pass, and every earlier check still passes. | merged |
| R30 | Two agents drive two windows of one profile at the same time with no interference, and both pages keep focus during their gestures. | The "two agents, two windows" check passes. | merged |
| R31 | A gesture on a background tab activates it first, a window replays one gesture at a time, and no hidden page receives input. | The "background tab" and "one window, one lane" checks pass. | merged |
| R32 | Snapshot refs, console and network buffers, and the armed file selection belong to one tab. | The "per-tab state" check passes. | merged |
| R33 | The MCP server offers `list_tabs`, `new_tab` and `close_tab`, takes `tab` on every tab-scoped tool, and serializes per profile and tab. | The "MCP tab queues" check passes, and `bash tools/verify.sh` exits 0. | merged |
| R34 | The engine IPC doc and the engine channel doc describe tabs. | A reviewer finds `listTabs`, `newTab`, `closeTab`, the `tab` param and the two error codes in both docs. | merged |
| R35 | On macOS the engine replays pointer, key, scroll, touch and drop gestures into the driven tab as trusted events, with the same lane, activation and `tab_hidden` rules as on Linux. | The "macOS input" check passes on a Mac, and the result is recorded. | merged |
| R36 | The Linux arm64 engine builds in CI from main with the automation code. | The "Linux arm64 build" check: the CI run's log and uploaded binary. | merged |
