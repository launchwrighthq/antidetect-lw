# Agent control of a window that draws no frames

Date: 2026-12-10
Status: implemented - 14 rows done, audited; engine-v141.0.7390.54 republished on 2026-12-10.

An agent drives a profile whose window is minimized on a Wayland desktop. The first screenshot or
gesture stops the page from drawing. After that a scroll moves nothing, a dialog never shows and a
screenshot never answers. The agent also has no tool to start or stop a profile, and the browser
fills saved passwords into the forms the agent works on.

This spec delivers:

1. **A minimized window keeps drawing while an agent drives it.** Clicks, scrolls and screenshots
   work on a minimized Wayland window as on a shown one.
2. **A screenshot never hangs.** It answers with an image or with a named error in 5 seconds.
3. **Profile lifecycle tools for agents.** An agent starts, stops and selects a profile, and
   lists the profiles that do not run.
4. **A per-profile switch for saved passwords and form fill.** With the switch off, the browser
   offers and fills nothing by itself.

## 1. Scope and current behavior

### 1.1 What the user asked

The owner asked whether a report is true that a hidden window cannot scroll. The owner then asked
for an analysis of six problems of an agent session, and for a spec of the five fixes, built with
`/lw-goal-spec`.

### 1.2 Acting accounts

The consumer is an agent session that drives a profile through the agent tools (the MCP server of
the app). The checks use probe pages and a private screen. No live account is in scope.

### 1.3 Current implementation (before this spec)

Measured on 2026-12-10 with the installed engine, on a
private `kwin_wayland --virtual` screen and on a private Xvfb screen.

| Area | Implemented | Gap |
|---|---|---|
| Covered window | The focus hold (`page_focus_hold.cc`) keeps a covered tab visible. Measured: 60 frames per second, a 300 px wheel scroll moves 300 px, a screenshot answers at once, on X11 and on Wayland. | None. |
| Minimized window, Wayland | `document.visibilityState` stays `visible` and `requestAnimationFrame` runs at 60 per second until the first screenshot or gesture. | After that call: 0 frames per second, a 300 px wheel scroll moves 0 px, and `screenshot` gives no answer in 20 s. A restore of the window recovers at once. |
| Chrome switches | None of `--disable-backgrounding-occluded-windows`, `--disable-renderer-backgrounding`, `--disable-background-timer-throttling` is set. | Measured with all three set: the same stall. They are no fix. |
| Wayland frame code | `WaylandFrameManager` waits for the frame callback of the compositor. It stops the wait only while a video capture lock is on the window (`SetVideoCapture`, `EvaluateShouldSkipFrameCallbacks`, `EvaluateShouldAckSwapWithoutCommit`). | The focus hold takes no such lock, so a window with no frame callback blocks its frames. |
| Screenshot | `screenshot_method.cc` calls `CopyFromSurface` and waits for the copy with no time limit. It refuses a background tab with `tab_hidden`. | A copy that never comes back leaves the call open. |
| Agent tools | `list_profiles` lists launched profiles only. The daemon has `POST /api/profiles/:id/launch`, `/stop`, `/show` and `/focus`. | No agent tool calls them. An agent cannot start a profile after an app restart. |
| Saved passwords and form fill | The engine runs with the stock password manager and autofill on. No profile option changes them. | The browser fills saved personal data into a form that an agent then submits. |
| Captcha solvers | The solver chain has service and vision solvers. | None in the code. See 1.5. |

### 1.4 Related specs

- `docs/specs/2026-11-20-agent-control-real-engine.md`: the automation endpoint, the focus hold
  (D7) and the `screenshot` method.
- `docs/specs/2026-11-21-hidden-display.md`: the `display` argument of a launch and its error
  codes.
- `docs/specs/2026-11-25-agent-input-gaps.md`: held input and gestures.

| Earlier row | Change in this spec |
|---|---|
| Agent control D7 | The hold also keeps the window drawing when the compositor sends no frame callback (D1). The rejection of a tab capturer stays. |
| Agent control 2.2, `screenshot` | The method gets a 5 s limit and the `no_frame` error (D3). |

### 1.5 Exclusions

- No change to the captcha solvers. The report of a missing service key is a key setup issue,
  not a code fault.
- No Chrome backgrounding switch. The measurement of 1.3 shows no effect.
- No script scroll as a fallback of the scroll tools. It gives an untrusted scroll and hides a
  stall.
- No raise of an OS window to the front. A Wayland client cannot raise itself, and D1 removes
  the need.
- No change for a minimized window on Windows, macOS or X11. No measurement exists for them.
- No engine release, no deploy to a machine and no push to origin.
- No change to the Python and Node clients.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | While the focus hold is on a tab, its window holds one `aura::WindowTreeHost::VideoCaptureLock`. The lock ends with the hold. See 2.2. | Upstream frame code already stops the wait for frame callbacks under this lock. The lock is on the window, so the page reads no capture state. | A tab capturer (`IncrementCapturerCount`): agent control D7 rejected it, because fullscreen turns into fullscreen-within-tab. A patch that removes the frame callback wait for every window: it changes frame pacing for a person too. |
| D2 | A screenshot holds the same lock from its start to its answer. It starts no focus hold. See 2.3. | A read must not change `document.hasFocus()`. Without the lock the copy itself starts the stall (1.3). | A screenshot that starts the focus hold: it makes a read visible to the page. |
| D3 | `screenshot` answers in 5 s. With no copy in that time it fails with the new code `no_frame`. See 2.3. | A call with no answer blocks the agent and reads as a hung tab. | A longer limit: a drawn frame takes under 0.1 s (1.3). No limit: the current fault. |
| D4 | Three agent tools: `launch_profile`, `stop_profile`, `focus_profile`. `list_profiles` gets the argument `launched`. See 2.4. | The daemon routes exist. An agent must recover after an app restart with no person. | A `show_profile` tool: a visible relaunch belongs to the person at the desktop. A tool that raises the window: see 1.5. |
| D5 | A profile option `formFill` (boolean). Off turns off the offer to save, the fill of passwords and the fill of addresses and cards. See 2.5. | The fill happens with no agent action, so no tool rule can stop it. | An app-wide switch: a profile for hand use keeps its password manager. Deleting saved data: a switch must be reversible. |
| D6 | `formFill` defaults to on. Q1 asks for another default. | On is the stock browser and changes no existing profile. | Off for every profile: it removes the password manager from hand-used profiles with no request. |

### 2.2 The hold keeps the window drawing (D1)

The hold takes the lock when it starts on a tab and frees it when it ends or the tab closes. Two
held tabs of one window take two locks. A hold that moves to a tab of another window moves its
lock.

| Window state on Wayland | Behavior during the hold |
|---|---|
| Shown or covered | As today. |
| Minimized | The page draws. A wheel scroll moves the page, a click reaches its target, and `requestAnimationFrame` runs. |
| Restored during the hold | The page keeps drawing with no gap that a probe page records as a failed gesture. |

The page reads no new state: `document.visibilityState` and `document.hasFocus()` keep the values
of agent control D7, and `requestFullscreen` stays stock. After the hold ends, the window behaves
as stock Chrome again.

On X11, Windows and macOS the lock is taken too, and the behavior of the existing checks does not
change.

### 2.3 Screenshot (D2, D3)

1. The method takes the lock on the window of the tab.
2. It starts the copy and a 5 s timer.
3. The copy answers first: the method replies with the image.
4. The timer fires first: the method replies with the error `no_frame` and the message
   `the window drew no frame in 5 s; is it minimized or on a sleeping display?`.
5. The method frees the lock in both cases. A copy that arrives after the error is dropped.

`no_frame` is a new code of the engine IPC contract (`contracts/src/engineIpc.ts`). The agent tool
`screenshot` passes it on as its error code. The `tab_hidden` refusal of a background tab stays.

### 2.4 Profile lifecycle tools (D4)

| Tool | Arguments | Result | Errors |
|---|---|---|---|
| `launch_profile` | `profile` (id or exact name, required), `display` (`visible` or `hidden`, default `visible`), `startPages` (boolean, default true) | The id, the name, the display and the count of opened start pages. The profile becomes the focused session. | `invalid_argument` for no match or a shared name, `invalid_display`, `already_running`, `display_unavailable`, `display_failed` |
| `stop_profile` | `profile` (required) | The id and the name. A profile that does not run stops with no error. | `invalid_argument` |
| `focus_profile` | `profile` (required) | The id and the display. Later calls with no `profile` argument go to this session. | `invalid_argument`, `not_launched` |

The tools call the same core functions as the HTTP routes, so a warm-up session, an ephemeral
profile and a team restore behave as with the route.

`list_profiles` takes `launched`: `true` (default) keeps today's list, `false` lists the profiles
that do not run, and `"all"` lists both. Each entry gains the boolean `launched`. An entry that
does not run has `focused: false` and `cdp: null`.

The tool descriptions name the `hidden` display as the choice for a run with no person, and say
that it exists only where `GET /api/health` reports it.

### 2.5 The `formFill` option (D5, D6)

| Layer | Behavior |
|---|---|
| Storage | A column of the profile options table, default on. A profile from before the column reads on. |
| API | `formFill` in the options of `GET`, `POST` and `PATCH /api/profiles`. A value that is no boolean fails with 422. |
| UI | One switch in the profile editor, "Save and fill passwords and forms", with one help line. English and every shipped locale. On 2026-12-10 the UI ships English only: `app/ui` holds no locale files. |
| Launch | The launch message carries the value. The engine applies it before the first page loads. The host also passes `--antidetect-form-fill-off` for the value off, because the engine restores tabs before the launch message. |
| Engine, off | No offer to save a password. No password, address or card fill, also not from a click in the field. Saved data stays on disk. |
| Engine, on | Stock behavior. |
| Change while running | The new value applies at the next launch. The editor says so. |
| Transfer and clone | A clone and an exported profile keep the value. |

## 3. Delivery and validation

### 3.1 Migration and configuration

1. One migration adds the `formFill` column with default on. It changes no other column and no
   saved browser data.
2. The engine overrides gain the lock in the hold and in the screenshot, the 5 s limit and the
   `formFill` launch field. `integrate.py` wires them.
3. No env key changes.

### 3.2 Documentation

- `engine/channel.md`, section "Page focus": the lock and the minimized window.
- `contracts/src/engine-ipc.md`: `no_frame` and the `formFill` launch field.
- The agent tool list in the app README or tool help, where it lists `list_profiles`.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Minimized window, hold | `verify-automation.sh <chrome> --hidden`: a new check minimizes the window through KWin scripting, clicks, then reads at least 30 frames per second, a 300 px scroll within 2 px, and a screenshot answer under 5 s. |
| Minimized window, screenshot only | The same check with no gesture before: two screenshots in a row answer, and the frame rate after them is at least 30 per second. |
| Restore | The window is restored after the hold check. The frame rate is at least 30 per second and a click records its full trail. |
| `no_frame` | A test of the screenshot timer with a copy that never answers gets `no_frame` between 4.5 s and 6 s. |
| Existing engine checks | `verify-automation.sh <chrome> --headful` and `--hidden` pass with the checks `covered_window`, `page_focus`, `long_gesture_hold` and `fullscreen_hold` included. |
| Lifecycle tools | Tests on the fake engine: launch by name, launch hidden, each error code of 2.4, stop, focus, and the three values of `launched`. |
| `formFill` storage and API | Tests: default on, a round trip through `PATCH`, a 422 for a string, a clone keeps the value. |
| `formFill` engine | A probe page with a saved login: with the switch off the field stays empty after load and after a click, and no save prompt opens after a submit. With it on the field fills. |

The gate command of the repository (`ah config get harness.gateCommand`) passes. `ah spec render`
renders this document.

### 3.4 Live qualification

- **L1. Minimized window on the desktop.** One profile on a Linux desktop, minimized by the user, driven
  by an agent for a click, a scroll and a screenshot. It needs a deployed engine and the user's
  go, so it is outside the Done means rows.

### 3.5 Risks

- **The lock changes frame pacing.** Under the lock, frames go out without the compositor's
  callback when it is late by 50 ms. The risk is extra GPU work during a hold. The lock ends with
  the hold.
- **Another compositor.** The check runs on KWin. Mutter sends the suspended state about 3 s
  after a cover (upstream comment in `wayland_frame_manager.cc`). The lock covers that path in
  upstream code, and no check here proves it.
- **Engine build time.** The engine rows need a compiled engine. An incremental build of the
  local tree is the path; a full build takes hours.
- **`formFill` off and a page signal.** A page cannot read the preference. A page can see that no
  autofill happened, which also holds for a person with the manager off.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Does `formFill` start off for new profiles, or for profiles that an agent launches? | Answered by A1: off for a launch through `launch_profile`, on by default elsewhere. |
| Q2 | Does `launch_profile` default to the hidden display where the machine has it? | `visible`, as the HTTP route. |

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: form fill stays off for a profile that an agent launches, and on by default for other profiles. A launch through `launch_profile` runs with the form fill off, whatever the `formFill` option of the profile says. A launch from the app or from `POST /api/profiles/:id/launch` takes the option, which stays on by default (D6). This answers Q1. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| R1 | On Wayland, a minimized window draws while an agent holds its tab: at least 30 frames per second, and a 300 px wheel scroll moves the page 300 px within 2 px. | The minimized-window check of 3.3 passes on a compiled engine with `--hidden`. | merged |
| R2 | A click on a minimized Wayland window reaches its target with a full trusted pointer trail. | The same check reads the probe log. | merged |
| R3 | A screenshot of a minimized Wayland window answers with an image in under 5 s, with and without a gesture before it, and the page still draws after it. | The two minimized-window cases of 3.3. | merged |
| R4 | A screenshot with no frame fails with `no_frame` in 4.5 s to 6 s, and the next call on the tab gets an answer. | The `no_frame` case of 3.3. | merged |
| R5 | The page reads no new state from the lock: `visibilityState`, `hasFocus()` and fullscreen behave as before this spec. | The existing checks `covered_window`, `page_focus`, `long_gesture_hold` and `fullscreen_hold` pass on the new engine. | merged |
| R6 | `launch_profile` starts a profile by id or exact name, on the visible or the hidden display, and reports each error code of 2.4. | The lifecycle tool tests of 3.3. | merged |
| R7 | `stop_profile` stops a running profile and accepts one that does not run. | The lifecycle tool tests. | merged |
| R8 | `focus_profile` makes a running profile the target of calls with no `profile` argument, and fails with `not_launched` for one that does not run. | The lifecycle tool tests. | merged |
| R9 | `list_profiles` lists stopped profiles with `launched: false`, both kinds with `"all"`, and today's list by default. | The lifecycle tool tests. | merged |
| R10 | A profile has the `formFill` option: default on, stored, in the profile API, kept by a clone, and a non-boolean value fails with 422. | The storage and API tests of 3.3. | merged |
| R11 | The profile editor has the switch "Save and fill passwords and forms" in every shipped locale, and it saves the option. | A UI test toggles it and reads the saved value. The gate has no locale check, because English is the only shipped locale. | merged |
| R12 | With `formFill` off, the engine fills no saved login into a form and opens no save prompt. With it on, the saved login fills. | The `formFill` engine case of 3.3 on a compiled engine. | merged |
| R13 | `engine/channel.md` and `contracts/src/engine-ipc.md` describe the lock, `no_frame` and the `formFill` launch field. | Read the two files. | merged |
| A1 | A launch through `launch_profile` runs with the form fill off, also for a profile whose `formFill` option is on. A launch through the HTTP launch route takes the profile option. | The lifecycle tool test reads `formFill` of both launches. | merged |
