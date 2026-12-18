# Tab control: list, open, close and drive tabs of one profile in parallel

Date: 2026-11-21
Status: superseded-by docs/specs/2026-11-20-agent-control-real-engine.md - its tab rows were built as section 2.13 there (D15 to D17, R28 to R34), landed

An agent drives only the active tab of a profile's last active window. No MCP tool names a tab,
and no tool lists, opens or closes one. Calls to one profile run one at a time. A caller with
several tabs in one profile cannot drive them at the same time, and cannot even pick which tab a
call reaches.

This spec delivers:

1. **Tab tools.** `list_tabs`, `new_tab` and `close_tab` on the MCP server and the HTTP tool route.
2. **A tab argument.** Every page tool takes an optional `tab`. With no `tab`, a call reaches the
   same tab as today.
3. **Parallel tabs.** Calls to two tabs of one profile run at the same time, each with its own
   gesture, pointer, file slot and page focus hold, when the two tabs sit in different windows.

## 1. Scope and current behavior

### 1.1 What the owner asked

The owner asked for a spec of these tools and rules:

- `list_tabs {profile}` returns the tab id, the URL, the title and the active flag.
- `new_tab {profile, url}` returns a tab id.
- `close_tab {profile, tab}` closes a tab.
- Every page tool takes an optional `tab`.
- The queue is per tab, so two tabs of one profile take input at the same time.
- The focus hold is per tab.
- `get_cookies` stays per profile.

### 1.2 Acting accounts

The synthetic checks use local test pages only. The live case uses a test profile on a Linux host and local probe
pages, with no real account and no login.

### 1.3 Current implementation (local `main`)

| Area | Implemented | Gap |
|---|---|---|
| Driven tab | `DrivenTab()` in `engine/overrides/chrome/browser/antidetect/automation/automation_target.cc` returns the active tab of the most recently active normal window. Every method reads it. | No method takes a tab. |
| Engine session | `AutomationSession` holds one `replay`, one `pointer`, one `file_slot` and one `focus_hold` for the attached client. | The state is per client, so a gesture in one tab blocks every other tab with `gesture_in_progress`. |
| Focus hold | `PageFocusHold` holds one tab. `AntidetectHoldPageFocus` in `engine/overrides/content/browser/antidetect/automation_input.cc` keeps one global `HeldTab()`. | Two tabs cannot hold page focus at once. |
| Console and network | `PageRecorder` is a `WebContentsUserData`, so each tab already has its own ring buffers. | Only the driven tab is readable. |
| MCP queue | `app/mcp/src/profileQueue.ts` chains the calls of one profile. `toolDispatcher.ts` keys it by profile id. | Two tabs of one profile wait for each other. |
| MCP tools | 19 tools in `contracts/src/mcpTools.ts`, each with an optional `profile` except `list_profiles`. | No tab tools and no `tab` argument. |
| HTTP tool route | `POST /api/profiles/:id/tools/:name` in `app/core/src/toolRoute.ts` runs the same dispatcher. | It inherits the gaps of the MCP layer. |
| Fake engine | `engine/fake-engine/src/pageModel.ts` models one page per session. | No tabs or windows. |

### 1.4 Related specs

`docs/specs/2026-11-20-agent-control-real-engine.md` built the endpoint, the input layer and the
profile selector. This spec changes these rows:

| Earlier row | Change in this spec |
|---|---|
| Agent-control D3 | The endpoint drives the tab that a call names. With no tab, it still drives the active tab of the last active window. The exclusion "Tab tools in this spec" ends here. |
| Agent-control D7 | The page focus hold is per tab. Several tabs hold page focus at once, at most one per window (2.6). |
| Agent-control 2.10 | Calls to one tab run in order. Calls to two tabs of one profile run at the same time (2.5). |

### 1.5 Exclusions

- No input to a tab that is hidden behind another tab of its window. Such a call activates the tab
  first, or fails (D4).
- No tab groups, pinned tabs, tab moves between windows or window resizes.
- No change to the Python client (`antidetect-client`). It reaches the new tools through its
  generic tool call, and a typed wrapper is a follow-up of the Python client spec.
- No app UI change. The person sees the windows and tabs that the agent opens.
- No tab id that survives a browser restart.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | The engine gives each tab an id string that stays the same while the tab lives, from the tab's session id. MCP calls it `tab`, IPC calls it `tabId` (2.2). | An index changes when a tab closes or moves. | The tab index or the URL: both change or repeat. |
| D2 | A page tool with no `tab` drives the active tab of the last active window, as today. | Existing agents keep working. | A required `tab`: it breaks every current caller. |
| D3 | `list_tabs`, `new_tab` and `close_tab` manage the tabs (2.3). `new_tab` opens a new window by default. | A tab in its own window is visible, so it can take input in parallel. | A new tab in the current window by default: it hides a tab that another agent drives. |
| D4 | Input tools and `screenshot` need a visible tab. On a background tab, they activate it when no hold covers its window, else they fail with `window_busy`. Other tools read a background tab as it is (2.4). | A hidden page that gets trusted input contradicts itself, and a hidden view has no surface to copy. | Input to a hidden tab: the page reads `visibilityState` hidden while it gets clicks. |
| D5 | The core queues calls per tab. A call with no `tab` resolves the driven tab first, then joins its queue (2.5). | Two tabs of one profile then run at the same time. | A per-profile queue: it serializes the tabs. |
| D6 | The engine keeps the gesture, the pointer, the file slot and the page focus hold per tab (2.6). | One tab's gesture then blocks only that tab. | Per-client state: it blocks every tab. |
| D7 | `close_tab` refuses the profile's last tab with `last_tab`, and closes other tabs with no `beforeunload` prompt (2.3). | Closing the last tab ends the browser, which is `stop`. A prompt would wait for a person. | A prompt that the call waits on: an agent cannot answer it. |
| D8 | `get_cookies` and `list_profiles` stay per profile and take no `tab`. | One profile has one cookie store. | A per-tab cookie read: it returns the same store. |

### 2.2 Tab ids (D1)

A tab id is a string such as `t1843`, built from the tab's `SessionID`. It stays the same across
navigations, activations and moves inside a window. It ends when the tab closes. After a browser
restart, session restore brings back the tabs with new ids, and `list_tabs` returns them.

A `tab` that names no open tab of the profile fails with `no_such_tab`.

### 2.3 Tab tools (D3, D7)

| Tool | Arguments | Result |
|---|---|---|
| `list_tabs` | `profile` | `tabs`: each with `tab`, `url`, `title`, `active` (the active tab of its window), `window` (a window id string) and `driven` (true for the tab that a call with no `tab` reaches). Windows come in activation order, and the tabs of a window in strip order. |
| `new_tab` | `profile`, `url`, `window`: `"new"` (default) or `"current"` | `{ tab }`. `"new"` opens a normal window with one tab, as Ctrl+N then typing the URL. `"current"` adds a background tab to the window of the driven tab, as a middle click on a link. The call returns when the navigation commits, or fails with `navigation_failed`. |
| `close_tab` | `profile`, `tab` | `Ok`. The tab closes as a person closes it, with no `beforeunload` prompt. Its unload handlers run. The last tab of the profile fails with `last_tab`. |

A new window takes the size of the profile's first window, so a mobile profile keeps its phone
viewport. A window opened by `new_tab` stays open until a person or `close_tab` closes it.

### 2.4 Visible and background tabs (D4)

| Tool | Background tab |
|---|---|
| `click`, `double_click`, `hover`, `mouse_move`, `click_at`, `type`, `press_key`, `scroll`, `set_input_files`, `drop_files`, `screenshot` | Activates the tab in its window, as a person clicks the tab, then runs. When another tab of that window holds page focus (2.6), the call fails with `window_busy` and changes nothing. |
| `navigate`, `snapshot`, `evaluate`, `wait_for`, `read_console`, `read_network` | Runs on the tab where it is. The tab stays in the background. |

An activation never activates the OS window and never moves the OS focus. To drive two tabs of one
window in parallel, the agent opens one of them with `new_tab` in a new window.

### 2.5 Queues (D5)

The core keys its call chain by profile and tab. Calls to one tab run in order. Calls to two tabs
run at the same time, as calls to two profiles do today.

| Call | Queue |
|---|---|
| A page tool with `tab` | The queue of that tab. |
| A page tool with no `tab` | The core reads the driven tab with `listTabs`, then joins its queue. |
| `close_tab` | The queue of the closed tab. Calls that wait behind it fail with `no_such_tab`. |
| `list_tabs`, `new_tab`, `get_cookies`, `list_profiles` | No queue. They run at once. |

The MCP server and the HTTP tool route share one dispatcher, so their calls to one tab queue
behind each other.

### 2.6 Engine state per tab (D6)

A per-tab record replaces the per-client fields of `AutomationSession`. It holds the gesture that
plays, the last pointer position, the armed file slot and the page focus hold of one tab. It ends
when the tab closes or the client disconnects.

- **Gestures.** A second gesture on a tab that plays one fails with `gesture_in_progress`. A
  gesture on another tab plays at the same time. Both replays post their timed events on the UI
  thread.
- **File slot.** `armFileChooser` takes `tabId`. The chooser hook answers from the slot of the tab
  that opened the chooser.
- **Page focus hold.** A gesture starts a hold on its tab, as in agent-control 2.5. Several tabs
  hold at once, each in its own window. A hold ends 30 s after the tab's last gesture, when a
  person activates another tab of its window, when a person activates another window, when the tab
  closes, or when the client disconnects.

The content layer keeps a set of held tabs in place of the one `HeldTab()`.

### 2.7 Error codes

| Code | Meaning |
|---|---|
| `no_such_tab` | The `tab` names no open tab of the profile. |
| `window_busy` | An input tool or `screenshot` named a background tab whose window has a held tab. |
| `last_tab` | `close_tab` named the profile's only tab. |

### 2.8 Contract changes

| Contract | Change |
|---|---|
| `EngineRequestMap` | Adds `listTabs` → `{ tabs }`, `newTab { url, window }` → `{ tabId }` and `closeTab { tabId }` → `Ok`. Every page method gains an optional `tabId`. |
| `mcpTools` | Adds `list_tabs`, `new_tab` and `close_tab`. Every page tool gains the optional `tab`. `get_cookies` and `list_profiles` do not. |
| `ProfileQueue` | Keys by profile and tab (2.5). |
| Fake engine | Models windows and tabs, with one page model per tab, so the core tests run without the compiled engine. |

## 3. Delivery and validation

### 3.1 Migration and configuration

1. No database migration and no new environment variable.
2. An agent that sends no `tab` gets the same target and the same results as before.

### 3.2 Documentation

- `docs/architecture.md`: the tab argument, the tab tools and the per-tab queue, next to "Profile
  selection".
- `contracts/src/engine-ipc.md`: the three methods, `tabId` and the three error codes.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Tab ids | `list_tabs` returns one id per tab. An id stays the same after a navigation and after another tab closes. |
| Default target | A tool with no `tab` reaches the active tab of the last active window, and the existing MCP tests pass unchanged. |
| New and close | `new_tab` with `"new"` adds a window, with `"current"` a background tab in the driven tab's window. `close_tab` removes the tab. The last tab fails with `last_tab`. |
| Two tabs at once | Two tabs in two windows of one profile take a click gesture at the same time, and each probe records its own full trail with `document.hasFocus()` true. |
| Window busy | A click on a background tab whose window holds another tab fails with `window_busy`, and the held tab stays active. |
| Background reads | `navigate`, `snapshot` and `evaluate` on a background tab return its content, and the tab stays in the background. |
| Per-tab queue | Two calls to two tabs overlap in time. Two calls to one tab do not. |
| File slot per tab | `set_input_files` on two tabs at once fills each tab's own input. |

The gate is `bash tools/verify.sh`. The engine checks extend `engine/build/verify_automation.py`.
`ah spec render` renders this document.

### 3.4 Live qualification

- **L1. Two tabs on a Linux host.** A test profile, no account, two windows on local probe pages.
  Two MCP clients drive the two tabs at the same time for 2 minutes. Record each probe's event
  trail, the focus state, and any `gesture_in_progress` or `window_busy` error.

### 3.5 Risks

- **Two focused windows.** Two held tabs both report `document.hasFocus()` true. Two same-origin
  pages in those windows can compare that through `BroadcastChannel`. A person has one focused
  window. Separate sites per tab limit this, and the hold ends 30 s after the last gesture.
- **Window clutter.** Each parallel tab is a window on the person's desktop.
- **Chromium moves.** The tab strip and the session id APIs can change between Chromium versions.
  The marker-guarded edits of `integrate.py` fail loudly on a mismatch.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Should `new_tab` with `"new"` place each window apart on the screen, or let Chrome place it? | Answered: Chrome places it. |
| Q2 | Should the core cap the number of tabs one profile can drive in parallel? | Answered: no cap. |

## 4. Amendments

| ID | Amendment |
|---|---|

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | Each tab has an id that stays the same across navigations and other tabs closing, and an unknown id fails with `no_such_tab`. | The "tab ids" check. | merged |
| D2 | A tool with no `tab` reaches the active tab of the last active window. | The "default target" check and the existing MCP tests. | merged |
| D3 | `list_tabs` returns every tab with its id, URL, title, active, window and driven fields. `new_tab` opens a new window or a background tab and returns its id. | The "new and close" check. | merged |
| D4 | An input tool on a background tab activates it, or fails with `window_busy` when its window holds another tab. Reads stay in the background. | The "window busy" and "background reads" checks. | merged |
| D5 | Calls to two tabs of one profile run at the same time, and calls to one tab run in order. | The "per-tab queue" check. | merged |
| D6 | Two tabs in two windows take gestures at the same time, each with its own focus hold and file slot. | The "two tabs at once" and "file slot per tab" checks. | merged |
| D7 | `close_tab` closes a tab with no prompt, and refuses the last tab with `last_tab`. | The "new and close" check. | merged |
| D8 | `get_cookies` and `list_profiles` take no `tab`. | A contract test on `mcpTools`. | merged |
| R1 | `docs/architecture.md` and `contracts/src/engine-ipc.md` describe the tab tools, `tabId` and the error codes. | The sections exist. | merged |
| R2 | On a Linux host, two MCP clients drive two tabs of one profile at the same time with no lost or crossed input. | L1 record. | proven |
