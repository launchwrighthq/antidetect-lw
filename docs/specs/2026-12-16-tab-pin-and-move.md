# Agent tools to pin, unpin and move tabs

Date: 2026-12-16
Status: approved

An agent can list, open, close and drive the tabs of a profile. It cannot pin a tab, unpin it,
put it at another place in its tab strip, or move it to another window. A person does all four
with the mouse in the tab strip. The tab control spec listed pinned tabs and tab moves between
windows as out of scope.

This spec delivers:

1. **Pin and unpin.** The agent tools `pin_tab` and `unpin_tab` pin and unpin one tab, as the
   tab menu items Pin and Unpin do.
2. **Move.** The agent tool `move_tab` puts a tab at another place in its window, in another
   window of the profile, or in a new window.
3. **Tab places in the list.** Each `list_tabs` entry says whether the tab is pinned and where it
   sits in its tab strip.

## 1. Scope and current behavior

### 1.1 What the user asked

> "2. did we built that agent can pin the tab/unpin?" (2026-12-15)

> "2. write spec
> build pin/unpin, move tabs" (2026-12-16)

### 1.2 Acting accounts

The synthetic checks use the fake engine and local test pages. The engine check uses a test
profile on a Linux host with local pages, no real account and no login.

### 1.3 Current implementation (local `main` `f743078`)

| Area | Implemented | Gap |
|---|---|---|
| Agent tab tools | `list_tabs`, `new_tab` and `close_tab` in `contracts/src/mcpTools.ts`, served by `app/mcp/src/tabToolHandlers.ts`. | No pin, unpin or move tool. |
| Tab list entry | `TabInfo` in `contracts/src/engineIpc.ts`: `id`, `url`, `title`, `windowId`, `active`, `default`, `targetId`, `kind`, `extensionId`. | No pinned state and no place in the tab strip. |
| Engine | `listTabs`, `newTab` and `closeTab` in `engine/overrides/chrome/browser/antidetect/automation/tab_methods.cc`. A tab id is `tab-<n>` from `SessionTabHelper::IdForTab`, which stays the same when the tab moves between windows. | No method changes the pinned state or the place of a tab. |
| Fake engine | `engine/fake-engine/src/tabs.ts` models windows and tabs. `FakeTab.windowId` is read-only. | No pinned state, and a tab cannot change its window. |
| Clients | Python `Tab` and Node `Tab` hold `id`, `window_id`, `active`, `default`, `kind` and `close()`. | No `pin`, `unpin` or `move`. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| Tab control 1.5 (`docs/specs/2026-11-21-tab-control.md`), carried into agent-control spec 2.13 | The exclusion "pinned tabs, tab moves between windows" ends. Tab groups and window resizes stay out. |
| Agent-control 2.13 (`docs/specs/2026-11-20-agent-control-real-engine.md`), the tab list | `list_tabs` entries gain `pinned` and `index` (D2). |
| Client tabs (`docs/specs/2026-11-21-client-tabs.md`) D4 | A `Session` still keeps the tab that was the default at open. "Pin" in that row means this binding, not a pinned tab of the tab strip. |

### 1.5 Exclusions

- No tab groups, and no tool that closes or resizes a window.
- No move of a tab to another profile.
- No move of several tabs in one call.
- The window synchronizer does not mirror a pin or a move of the leader to its followers.
- No app UI change. The person sees the pins and the moves in the browser tab strip.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | Three agent tools: `pin_tab`, `unpin_tab` and `move_tab`. Each takes a required `tab` and answers `{ tab }`, the `list_tabs` entry of the tab after the change (2.2). | The names match the tab menu items and the user's words. The answer saves a second `list_tabs` call. | One `update_tab` tool with `pinned`, `index` and `window`. A call with several switches mixes their errors and is harder for an agent to read. |
| D2 | Each `list_tabs` entry gains `pinned` (boolean) and `index` (the zero-based place in its tab strip). A toolbar popup and a side panel have no place in a tab strip: they carry `pinned: false` and no `index`. | An agent needs the current places to plan a move and to check the result. | A separate `list_windows` tool. The window id is already in each entry. |
| D3 | Pinning puts the tab at the end of the pinned tabs of its window. Unpinning puts it at the first place after the pinned tabs. A tab that is already in the asked state stays where it is, and the call succeeds (2.3). | Chrome keeps every pinned tab before every unpinned tab. These are the places that the tab menu gives. | A pin that keeps the index. Chrome does not allow a pinned tab after an unpinned one. |
| D4 | `move_tab` with `index` and no `window` puts the tab at that place in its own window. The index clamps: past the end means the end, and a pinned tab stays among the pinned tabs, an unpinned tab after them. The answer gives the real place (2.4). | A drag in the tab strip clamps the same way. The agent reads the result. | Refuse a clamped index with `invalid_argument`. An agent then needs to count pinned tabs before each move. |
| D5 | `move_tab` with `window` puts the tab in another normal window of the profile, at `index` or at the end. `window: "new"` puts it alone in a new window. The tab keeps its id, its page, its history, its pinned state and its recorders (2.4). | The tab is the same page, so an agent keeps driving it by the same id. | Close the tab and open its URL in the target window. That loses the page state and the id. |
| D6 | A tab moved into an existing window lands in the background there. The active tab of that window stays active. A tab moved into a new window is its only tab and is active. | The tab does not hide a page that a person or another agent looks at. An input tool activates a background tab when it needs one (agent-control 2.13). | Activate the moved tab. It would hide the active tab of the target window. |
| D7 | Pin, unpin and move need a tab in a normal browser window. An extension window, a toolbar popup, a side panel and a tab of a popup window fail with `not_normal_window`. A `window` that names a window that is not a normal window fails the same way. A `window` that names no open window fails with `no_such_window` (2.5). | Chrome has no tab strip in those windows. The Chrome extension API refuses the same moves. | Let the engine try. The tab would vanish into a window that has no tab strip. |
| D8 | A move of the last tab of a window into another window closes the empty window, as Chrome does after a drag. A move of the only tab of a window into a new window changes nothing and succeeds. | It keeps the browser's own rule. A new window for a tab that is already alone gives nothing. | Refuse the last tab of a window with `last_tab`. The profile still has its tab, so no session ends. |
| D9 | A move into another window ends the page focus hold of the tab. While `mouse_down` or `keyboard_down` holds a button or a key on the tab, the move fails with `button_held` or `key_held` and changes nothing. | A held button or key belongs to the window that took the press. Moving the tab would leave it stuck. | Release the held button or key. The page would get a release that the agent did not ask for. |
| D10 | No tool of this spec activates an OS window or moves the OS focus. A new window from `window: "new"` opens shown but not active, as a `new_tab` window does. | Profiles run side by side, and the person keeps the OS focus (agent-control D6). | Activate the target window. It takes the focus from the person. |
| D11 | The three tools run on the queue of their tab, as `close_tab` does. The MCP server and `POST /api/profiles/:id/tools/<name>` run them through the one dispatcher. | A move does not interleave with a click on the same tab. | No queue. A move could land in the middle of a gesture. |
| D12 | The engine gains `pinTab { tab, pinned }` and `moveTab { tab, index?, window? }`. Each answers `{ tab: TabInfo }`. The fake engine models both. | The engine owns the tab strips. The fake engine lets the gate test the tools with no browser. | Pin and move through CDP. CDP has no pin, and its move is a DevTools-only path that the profile must not expose. |
| D13 | The Python and Node clients gain `Tab.pin()`, `Tab.unpin()` and `Tab.move(...)`, and the `Tab` fields `pinned` and `index`. Each method returns a new `Tab` with the state after the change. | Client code drives tabs through `Tab` objects. | Leave the tools to the generic tool call. The client coverage test refuses a tool with no method or listed exclusion. |
| D14 | The pinned state survives a browser restart through Chrome's session restore. Tab ids do not survive it (agent-control 2.13). | This is Chrome's own behavior and needs no code. | A store of pinned tabs in the profile. Chrome already keeps it. |

### 2.2 The tools (D1)

| Tool | Arguments | Result |
|---|---|---|
| `pin_tab` | `tab` (required) | `{ tab }`, with `pinned: true`. |
| `unpin_tab` | `tab` (required) | `{ tab }`, with `pinned: false`. |
| `move_tab` | `tab` (required). `index` (optional integer, 0 or more). `window` (optional string: a `windowId` from `list_tabs`, or `"new"`). At least one of `index` and `window`. | `{ tab }`, with the `windowId` and the `index` after the move. |

`move_tab` with neither `index` nor `window` fails with `invalid_argument`. A negative or
non-integer `index` fails with `invalid_argument`. With `window: "new"`, the tool ignores `index`.

### 2.3 Pin and unpin (D3)

| Start | `pin_tab` | `unpin_tab` |
|---|---|---|
| Unpinned at index 4, two pinned tabs before it | Pinned at index 2 | Unchanged at index 4 |
| Pinned at index 0, two pinned tabs in the window | Unchanged at index 0 | Unpinned at index 1 |

The active tab of the window stays active. The page does not reload.

### 2.4 Move (D4, D5, D6, D8)

| Call | Result |
|---|---|
| `index` only | The tab moves inside its window to the clamped index. |
| `window` = own window | The same as `index` only. With no `index`, the tab moves to the end of its zone. |
| `window` = another normal window | The tab leaves its window and enters the target window at the clamped index, or at the end. It keeps its pinned state, so a pinned tab enters among the pinned tabs. It lands in the background (D6). |
| `window: "new"` | The tab leaves its window and becomes the only, active tab of a new normal window. The window takes the size of the profile's first window, as a `new_tab` window does. |

When the moved tab was the active tab of its old window, Chrome activates the next tab there. The
default tab of the profile (the `default` flag of `list_tabs`) can change after a move. `list_tabs`
gives the new one.

### 2.5 Error codes (D7, D9)

| Code | Cause |
|---|---|
| `no_such_tab` | `tab` names no open tab of the profile. |
| `not_normal_window` | The tab is an extension window, a toolbar popup or a side panel, or it sits in a popup window. Or `window` names a window that is not a normal browser window. |
| `no_such_window` | `window` names no open window of the profile. |
| `button_held`, `key_held` | A move into another window while `mouse_down` or `keyboard_down` holds a button or a key on the tab. |
| `invalid_argument` | `move_tab` with neither `index` nor `window`, or with a bad `index`. |
| `unknown_method` | The engine is older than this spec. The app passes the engine message on. |

## 3. Delivery and validation

### 3.1 Wiring

- Contract: `contracts/src/mcpTools.ts` gains the three tool definitions. `contracts/src/engineIpc.ts`
  gains `pinTab`, `moveTab`, their params, `pinned` and `index` on `TabInfo`, and the codes
  `not_normal_window` and `no_such_window`. The generated `contracts/openapi/client-api.json`
  gains the tool routes.
- Engine: `tab_methods.cc` gains `PinTab` and `MoveTab`, registered in `automation_methods.cc`.
  `automation_responder.h` gains the two codes. `engine/build/verify_automation.py` gains a case
  for both methods.
- Core: `app/core/src/automationController.ts` and the engine-host automation client pass the
  two methods on.
- MCP: `app/mcp/src/tabToolHandlers.ts` gains the three handlers. The tools join the state-changing
  tool list of `app/mcp/src/inputTools.ts`, as `close_tab` does.
- Fake engine: `engine/fake-engine/src/tabs.ts` models pinned state, tab order and moves.
- Clients: Python and Node `Tab` methods and fields, their fakes, and their coverage lists.
- Docs: `contracts/src/engine-ipc.md` documents the methods and the codes.
  `docs/architecture.md` names the tools beside the other tab tools.

### 3.2 Synthetic checks

| Case | Required observation |
|---|---|
| Pin and unpin | On the fake engine, `pin_tab` moves a tab to the end of the pinned tabs. `unpin_tab` moves it to the first place after them. `list_tabs` shows `pinned` and `index`. |
| Clamp | `move_tab` with an index inside the pinned zone puts an unpinned tab at the first unpinned place. An index past the end puts it at the end. |
| Other window | `move_tab` with a `windowId` puts the tab in that window, in the background, with the same id. The old window closes when it held only that tab. |
| New window | `move_tab` with `window: "new"` gives the tab a new `windowId` and `active: true`. |
| Refusals | A toolbar popup id fails with `not_normal_window`. An unknown window fails with `no_such_window`. A move into another window with a held button fails with `button_held`. |
| Clients | Python and Node `Tab.pin()`, `unpin()` and `move()` send the tools and return the new state. |

The gate is `bash tools/verify.sh`.

### 3.3 Engine check

- **E1. Linux engine build.** `verify_automation.py` runs a pin, an unpin, a move inside a window,
  a move to another window and a move to a new window on a local Linux build of the engine, headless,
  with local pages. Each answer and the next `listTabs` agree.

### 3.4 Risks

- **An agent moves a tab that a person looks at.** The tab leaves the person's window. D6 and D10
  keep the person's active tab and the OS focus. The person can drag the tab back.
- **An older engine.** The app can run with an engine of an earlier release. The tools then fail
  with `unknown_method` until the engine release that holds this spec.

### 3.5 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Must the window synchronizer mirror a pin or a move of the leader to its followers? | No. |

## 4. Amendments

None.

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | `pin_tab`, `unpin_tab` and `move_tab` exist on the MCP server and the HTTP tool route, each with a required `tab`, and each answers `{ tab }` with the state after the change. | Contract and MCP tests, and a core tool route test. | merged |
| D2 | Each `list_tabs` entry has `pinned` and `index`. A toolbar popup and a side panel have `pinned: false` and no `index`. | Fake engine tests and the engine check E1. | merged |
| D3 | Pinning puts a tab at the end of the pinned tabs, and unpinning at the first place after them. A tab already in that state stays. | Fake engine tests and E1. | merged |
| D4 | `move_tab` with an index moves the tab in its window, and the index clamps to the end and to the zone of the pinned state. | Fake engine tests and E1. | merged |
| D5 | `move_tab` with a window id or `"new"` moves the tab to that window or a new one, with the same tab id, page and pinned state. | Fake engine tests and E1. | merged |
| D6 | A tab moved into an existing window lands in the background, and a tab in a new window is active. | Fake engine tests and E1. | merged |
| D7 | Extension surfaces, popup windows and unknown windows fail with `not_normal_window` or `no_such_window`, and change nothing. | Fake engine tests and engine code review. | merged |
| D8 | Moving the last tab of a window closes that window. Moving the only tab of a window to a new window changes nothing. | Fake engine tests and E1. | merged |
| D9 | A move into another window ends the tab's page focus hold, and fails with `button_held` or `key_held` while a button or a key is held on the tab. | Fake engine tests and engine code review. | merged |
| D10 | No tool of this spec activates an OS window. A new window opens shown and not active. | Engine code review: the new window uses `ShowInactive`. | merged |
| D11 | The three tools run on the queue of their tab. | An MCP test where a move waits for a slow call on the same tab. | merged |
| D12 | The engine answers `pinTab` and `moveTab`, and the fake engine models both. | E1 passes on a local Linux engine build. Fake engine tests. | merged |
| D13 | Python and Node `Tab` have `pin()`, `unpin()`, `move()`, `pinned` and `index`, and both client coverage tests pass. | Client tests. | merged |
| D14 | Pinning needs no store of its own. Chrome's session restore keeps it. | No code stores pinned tabs: `git grep` finds none. | merged |
| R1 | `engine-ipc.md`, `docs/architecture.md` and the generated client API document name the new methods and tools. | `git grep pin_tab` and `git grep moveTab` in docs and contracts. | merged |
