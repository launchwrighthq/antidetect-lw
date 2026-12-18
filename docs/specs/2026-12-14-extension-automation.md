# Agent automation of extensions

Date: 2026-12-14
Status: approved

An agent cannot open, read or operate an installed extension. The engine hides every extension
page from the automation tab list on purpose (profile-extensions D13). The toolbar popup, the side
panel and the background worker have no automation path at all. The user decided that an agent may
drive extensions fully, behind a switch per profile.

This spec delivers:

1. **A switch per profile, off by default.** "Let agents drive extensions" turns the whole feature
   on for one profile. A change reaches a running profile at once.
2. **Every extension surface is a target.** Extension tabs, extension windows, the toolbar popup
   and the side panel appear in the tab list. Every page and input tool works on them.
3. **Open and close.** An agent clicks a toolbar action, opens an extension page or a side panel,
   waits for a window that an extension opens, and closes any of them.
4. **Scripts with full access.** `evaluate` in an extension page reaches the `chrome.*` APIs. A new
   tool runs script in the background worker or the offscreen document.
5. **Browser prompts and controls.** An agent answers permission requests, sets site access, runs
   extension commands and runs extension context menu items.
6. **Lifecycle per profile.** An agent lists, installs, turns on, turns off and clears the data of
   the extensions of a profile. Turning one off unloads it from the running browser at once.
7. **Clients and the CDP port follow.** The Python and Node clients get the new tools. Human input
   of the Playwright and Puppeteer port reaches extension surfaces.

## 1. Scope and current behavior

### 1.1 What the user asked

> ## automation for extensions
> - We need to build full agentic automation of extensions via our automation API
> - Open, close, do any action
>
> Analyze

The user, 2026-12-14. The analysis asked three questions: a switch per profile off by default, the
scope of the first build, and whether `evaluate` may run inside extension pages. The answers:

> 1. Yes
> 2. Full entire access
> 3. Allow full
>
> Write a final spec

### 1.2 Acting accounts

The local core service acts for the one desktop user. Agents reach it through the MCP endpoint and
the HTTP tool route. Scripts reach it through the CDP port of the automation-port spec. The
synthetic checks use a probe extension that the check writes to a temporary folder, and no account.
The live cases in 3.4 install public extensions and create a local test wallet with no funds. A
live case is not permission to use a real account or a funded wallet.

### 1.3 Current implementation (local `main` `176075a`)

| Area | Implemented | Gap |
|---|---|---|
| Tab list | `ForEachTab` (`engine/overrides/.../automation/tab_target.cc`) visits windows of `TYPE_NORMAL` and `TYPE_POPUP`. It skips a tab whose URL has the `chrome-extension` scheme. | A window that `chrome.windows.create({type: "popup"})` opens is `TYPE_APP_POPUP` on desktop (`windows_api.cc` of Chromium 159). The filter skips it twice. |
| Tab resolution | `ResolveTab` resolves a `tab-<n>` id through `ForEachTab`, else the default tab. Every page and input method uses it. | No id form for a web contents outside a tab strip. |
| Default tab | `DrivenTab` (`automation_target.cc`) skips a window whose active tab shows an extension page. | None. This spec keeps it (D4). |
| Toolbar popup | No engine method. Chromium has `ExtensionActionRunner::RunAction`, the path of a toolbar click, and `ExtensionsContainer::ShowToolbarActionPopupForAPICall`, the path of `chrome.action.openPopup`. | No way to open, list or drive a popup. |
| Side panel | None. Chromium opens an extension panel through `SidePanelOpenFunction` (`side_panel_api.h`). | No way to open, list or drive a panel. |
| Background worker | None. `ServiceWorkerContext::ExecuteScriptForTest` runs script in a worker. `BackgroundScriptExecutor` is `testonly` in `extensions/browser/BUILD.gn`. | No script path into a worker or an offscreen document. |
| Prompts | `set_dialog_policy` and `read_dialogs` cover the JavaScript dialogs of a tab (`dialog_manager.h`). | No path to the `chrome.permissions.request` prompt or to site access. |
| Commands, menus | None. | No way to run a `chrome.commands` shortcut or a `chrome.contextMenus` item. |
| Lifecycle | `extensionRoutes.ts` serves the library, stage and commit, per-profile on and off rows and remove-data. `loadExtensions` loads into a running engine (`extensionLiveLoad.ts`). | No agent tool. No unload: an off row applies at the next launch. |
| Options | `profile_options` holds the automation columns. `AutomationGroup.tsx` shows Agent control, Connectors, Captchas and Playwright and Puppeteer. `allowAgents` guards MCP calls only (`toolDispatcher.ts`). | No extension switch. |
| CDP port | Raw CDP reaches extension targets now. `cdpInputRouter.ts` maps a CDP session to a tab through `listTabs`. | With human input on, a click on an extension page fails with "human input finds no tab of DevTools target". |
| Engine check | `check_d13_extension_tabs_hidden` in `engine/build/user_extensions_probe.py` asserts that `listTabs` has no extension URL. | Holds only with the switch off after this spec. |
| Clients | `profile_members.py` and `profile_members.ts` wrap each tool in a written method. | No extension methods. |

### 1.4 Related specs

This spec continues [Per-profile extensions](2026-11-22-profile-extensions.md),
[Extensions marketplace](2026-12-09-extensions-marketplace.md),
[Agent control on the real engine](2026-11-20-agent-control-real-engine.md) and
[Playwright and Puppeteer access per profile](2026-11-22-automation-port.md).

| Earlier row | Change in this spec |
|---|---|
| Profile-extensions Q3, answer "No" | Yes, for a profile with the switch on (D1). |
| Profile-extensions D13 and 2.14 row "Extension pages as tabs" | With the switch on, the tab list holds extension surfaces and the tab methods drive them (D3). The other rows of 2.14 stay: no extension reaches the socket. |
| Profile-extensions Done means row D13 | Holds for a profile with the switch off. |
| Marketplace exclusion "Unloading an extension from a running profile" and 1.4 row "An extension that leaves the set still leaves at the next launch" | An extension that leaves the launch set unloads at once (D15). |
| Agent-control 2.13, the default tab | Unchanged. A call with no tab never lands on an extension surface (D4). |
| Automation-port 2.6, `targetId` in `listTabs` | Extension surfaces carry it too (D16). |

### 1.5 Exclusions

- The omnibox keyword input of an extension and `chrome.notifications` (Q1).
- Deleting a library entry, and updating or rolling back a library entry, from an agent tool. Both
  reach every profile that uses the entry (Q2).
- A tile chip for a profile with the switch on (Q3).
- DevTools for an extension.
- `chrome://extensions` and other `chrome://` pages. The tools of this spec replace them.
- A change to raw CDP beyond the human input mapping of D16.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | A switch per profile, `automation.extensions`, off by default, gates every part of this spec (2.2). | The user answered "Yes" to a switch off by default. A wallet extension can sign transactions. | Always on. A list of allowed extensions per profile, which the user did not ask for. |
| D2 | The engine enforces the switch. The core sends `setExtensionAutomation` at launch and at each save while the profile runs (2.2). | One gate covers the MCP tools, the HTTP tool route, the warm-up robot and CDP human input. A change needs no restart. | A command-line switch, which needs a restart. A filter in the core only, which the HTTP route and the robot pass around. |
| D3 | Each extension surface gets an id in the tab list, with a `kind` and an `extensionId`. Every page and input tool takes the id (2.3). | One model keeps the 50 tab tools. An agent learns no second tool family. | One tool family per surface. |
| D4 | A call with no `tab` never resolves to an extension surface (2.3). | An agent that names no tab keeps the behavior of today. A wallet window that takes focus does not catch a stray click. | Follow focus to the newest window. |
| D5 | `click_extension_action` runs the action as a toolbar click does: it grants `activeTab`, then opens the popup or fires `action.onClicked` (2.4). | Many extensions read the `activeTab` grant. `chrome.action.openPopup` grants nothing. | The `openPopup` path. A pointer move to the toolbar icon, which may sit unpinned in the puzzle menu. |
| D6 | A popup that an agent opened stays open when it loses focus (2.4). | Chromium closes a popup on deactivation. Hidden windows, minimized windows and parallel agents take focus. | Focus the window before each call, which races with other agents. |
| D7 | `open_extension_page` opens a page of the extension, the options page by default, in a new window or a background tab (2.4). | Options and onboarding pages are plain extension pages. | Driving the options panel embedded in `chrome://extensions`. |
| D8 | `open_extension_side_panel` opens the panel of one extension in one window (2.4). | The panel is a separate web contents with no tab. | No side panel support. |
| D9 | `evaluate_extension_background` runs script in the service worker or the offscreen document. It starts a stopped worker (2.5). | The worker holds the state and the listeners of a Manifest V3 extension. It stops after 30 s idle. | An in-process DevTools session to the worker. CDP, which is off by design. |
| D10 | `evaluate` with `world: "main"` in an extension page reaches the `chrome.*` APIs (2.5). | The user answered "Allow full". | Input only on extension pages. |
| D11 | The engine holds each extension permission prompt and an agent reads and answers it (2.6). | `chrome.permissions.request` shows a browser dialog that no page tool reaches. | An accept-all policy, which removes the decision. |
| D12 | `set_extension_site_access` sets the host access of an extension: on click, on one site or on all sites (2.6). | Site access is browser UI in the puzzle menu. | No site access tool. |
| D13 | `run_extension_command` fires a `chrome.commands` command. The menu tools list and run the extension items of a right click at a point (2.7). | A command and a menu item are actions that a person takes. | Synthesizing the key chord of a command, which the page receives first. |
| D14 | Agent tools list, install, turn on, turn off and clear the data of the extensions of one profile (2.8). | The user asked for full access. The core already holds the logic behind the HTTP routes. | HTTP routes only, which agents do not see. |
| D15 | An extension that leaves the launch set of a running profile unloads at once through a new engine method `unloadExtensions` (2.8). | An agent that turns an extension off expects it gone. | Unload at the next launch. |
| D16 | Extension surfaces carry `targetId` in `listTabs`, so CDP human input reaches them (2.9). | Today a human-input click on an extension page fails. | Raw input only on extension targets. |
| D17 | The Automation group gains an Extensions section with the switch and a warning (2.10). | The user sets the switch per profile. | A setting in the Extensions screen, which manages the library and not agents. |
| D18 | A restored or imported profile starts with the switch off (2.11). | A file from elsewhere must not open wallet access by itself. | Keep the value of the archive. |
| D19 | `wait_for_extension_surface` waits for a new extension surface. The core polls `listTabs` (2.4). | A wallet opens its confirm window after a page action, with a delay. The engine IPC has no push events. | An engine event stream. |
| D20 | The Python and Node clients get one method per new tool and the new tab fields (2.12). | Scripts use the clients, not raw tool calls. | Raw tool calls only. |

### 2.2 The switch (D1, D2)

`ProfileOptions.automation` gains `extensions: boolean`. The default is `false`.
`contracts/db/app-schema.sql` gains `automation_extensions INTEGER NOT NULL DEFAULT 0` in
`profile_options`. The options route refuses a value that is not a boolean with
`invalid_automation_extensions`.

The engine starts every launch with extension automation off. The new IPC method
`setExtensionAutomation` takes `{ enabled: boolean }` and answers `{ enabled }`. The core sends it
after the launch handshake and before the launch reply. It sends it again when a save changes the
value of a running profile.

| State | Behavior |
|---|---|
| Off | The tab list, the default tab and the tab methods behave as on `176075a`. A tool of this spec fails with `extension_automation_off`. The engine method `unloadExtensions` still runs, because the core unloads an extension that leaves the launch set (D15). A tab id of an extension surface fails with `extension_automation_off`. |
| On | The engine lists and drives extension surfaces. Every tool of this spec runs. |
| Turned off while an agent drives a popup | The popup stays open for the person. The next call on its id fails with `extension_automation_off`. |
| Engine without the method | Every tool of this spec fails with `engine_without_extension_automation`. The editor shows the switch with the hint "This engine has no extension automation. Update the engine." |

The switch is independent of "Allow agents". With "Allow agents" off, MCP calls stay refused as
today. The HTTP tool route and the warm-up robot read the extension switch only.

The lifecycle tools of 2.8 also work on a stopped profile. For a stopped profile the core reads the
switch from `profile_options`.

### 2.3 The target model (D3, D4)

`TabInfo` in `contracts/src/engineIpc.ts` gains two fields:

- `kind`: `"tab"`, `"extension_page"`, `"extension_window"`, `"extension_popup"` or `"side_panel"`.
- `extensionId`: the 32-letter Chrome extension id. Absent on `kind` `"tab"`.

| Kind | What it is in Chromium | Id | `windowId` | `close_tab` |
|---|---|---|---|---|
| `tab` | A web page in a tab of a normal or popup window | `tab-<n>` | Its window | Closes the tab, as today |
| `extension_page` | A `chrome-extension://` page in a tab of a normal window | `tab-<n>` | Its window | Closes the tab |
| `extension_window` | The tab of a `TYPE_APP_POPUP` window that an extension opened | `tab-<n>` | Its window | Closes the window |
| `extension_popup` | The toolbar popup, an `ExtensionViewHost` in a bubble | `popup-<n>` | The window of its toolbar | Closes the popup |
| `side_panel` | An extension page in the side panel of a window | `panel-<n>` | Its window | Closes the panel |

- `<n>` of a popup or a panel comes from an engine counter. The engine never reuses a number in one
  launch.
- `active` is true for a shown popup and a shown panel. `default` is false for every extension
  surface.
- A page tool on a popup or a panel acts on its web contents: snapshot, screenshot, click, type,
  scroll, evaluate, frames, console, network, dialogs and waits. Input goes through the in-engine
  replay of agent-control, as for a tab. Window tools (`getWindowBounds`, `setWindowBounds`) act on
  the window of the surface.
- `navigate` on any extension surface loads the URL in that surface.
- `close_tab` refuses the last tab of the profile (`last_tab`). An extension surface never counts
  as that tab.
- `list_tabs` with the switch on returns tabs and extension surfaces in one list. The order is
  window activation order, then the tab strip, then the popup, then the panel of each window.

`DrivenTab` keeps its rule. A window whose active tab shows an extension page never holds the
default tab. A popup and a panel are never the default tab.

### 2.4 Open and close (D5, D6, D7, D8, D19)

| Tool | Arguments | Result | Errors |
|---|---|---|---|
| `click_extension_action` | `extension`, `window` (optional window id) | `{ outcome: "popup", tab }` or `{ outcome: "clicked" }` | `extension_not_loaded`, `no_action`, `action_disabled`, `no_toolbar_window`, `popup_failed` |
| `open_extension_page` | `extension`, `path` (optional, relative), `window` (default `true`) | `{ tab }` | `extension_not_loaded`, `no_options_page`, `invalid_extension_path` |
| `open_extension_side_panel` | `extension`, `window` (optional window id) | `{ tab }` | `extension_not_loaded`, `no_side_panel`, `no_toolbar_window` |
| `wait_for_extension_surface` | `extension` (optional), `kind` (optional), `timeoutMs` (default 30000, at most 120000) | The `TabInfo` of the first new surface | `timeout` |
| `close_tab` | `tab` | As today | As today, plus `extension_automation_off` |

`click_extension_action`:

1. The engine picks the named window, else the last active normal window that shows a toolbar.
2. It runs `ExtensionActionRunner::RunAction` on the active tab of that window with tab permissions
   granted, as a toolbar click does.
3. With a popup, the answer waits until the popup page commits, at most 10 s, and names its id.
4. Without a popup, Chromium fires `action.onClicked`, and the answer is `clicked`.
5. An action that the extension turned off for the active tab gives `action_disabled`. The click
   changes nothing.
6. One popup shows per window. A click on a second action closes the first popup, as in Chromium.

A popup that an agent opened ignores the loss of focus (D6). It closes on `close_tab`, on its own
`window.close()`, when its window closes, or when a person clicks its action again. A popup that a
person opened behaves as in Chromium. The agent can still drive it while it shows.

`open_extension_page` with no `path` opens the `options_ui` or `options_page` of the manifest.
Otherwise it opens `chrome-extension://<id>/<path>`. The core refuses a `path` that starts with `/`
or that holds `..`, `:` or `\` (`invalid_extension_path`). `window: true` opens a new normal window,
as `new_tab` does. `window: false` opens a background tab in the last active normal window.

`wait_for_extension_surface` reads `listTabs` at the call. It polls every 100 ms and answers with
the first surface whose id the first read lacked and that matches the filters.

### 2.5 Scripts (D9, D10)

`evaluate` on an extension surface takes the same arguments as on a tab. `world: "main"` runs in
the page of the extension. That world holds every `chrome.*` API that the manifest grants.
`world: "isolated"` runs in the automation world and sees the DOM only, as on a web page.

`evaluate_extension_background` takes `extension`, `script` and `context`. `context` is `"worker"`
(the default) or `"offscreen"`.

| Context | Behavior |
|---|---|
| `worker` | The engine finds the service worker of the extension. A stopped worker starts first, with a deadline of 10 s (`worker_start_timeout`). The script runs in the worker global scope through `ServiceWorkerContext::ExecuteScriptForTest`. |
| `offscreen` | The engine runs the script in the main world of the offscreen document of the extension. No document gives `no_offscreen_document`. |
| An extension with no background worker | `no_worker`. |

The script may return a promise. The answer has the shape of the `evaluate` answer: the JSON value,
or the exception text. The size limits of `evaluate` apply.

### 2.6 Prompts and site access (D11, D12)

The engine records each `chrome.permissions.request` prompt and keeps it open for an answer.

| Tool | Arguments | Result | Errors |
|---|---|---|---|
| `read_extension_prompts` | none | `{ prompts: [{ id, extensionId, kind: "permissions", permissions: [...], origins: [...], since }] }` | none |
| `answer_extension_prompt` | `id`, `accept` | `{ accepted }` | `no_prompt` |
| `set_extension_site_access` | `extension`, `access`, `url` (with `on_site`) | `{ access }` | `extension_not_loaded`, `no_host_permissions`, `invalid_url` |

- A prompt shows to the person too. The first answer, of the person or of an agent, closes it.
- `access` is `"on_click"`, `"on_site"` or `"on_all_sites"`. The engine applies it as the puzzle
  menu does. `on_site` needs the `url` of the site.
- `chrome.permissions.request` needs a user gesture in the extension page. A click of the
  in-engine replay counts as one, as a click of a person does.
- A JavaScript dialog of an extension page uses `set_dialog_policy` and `read_dialogs` with the
  surface id, as on a tab.

### 2.7 Commands and context menus (D13)

| Tool | Arguments | Result | Errors |
|---|---|---|---|
| `run_extension_command` | `extension`, `command`, `tab` (optional) | `{ ran: true }` | `extension_not_loaded`, `unknown_command` |
| `list_extension_menu_items` | `tab`, `x`, `y`, `frameId` (optional) | `{ items: [{ extensionId, id, parentId, title, type, checked, enabled }] }` | `no_menu` |
| `run_extension_menu_item` | `tab`, `x`, `y`, `extension`, `item`, `frameId` (optional) | `{ ran: true }` | `unknown_menu_item`, `item_disabled` |

- `run_extension_command` fires `chrome.commands.onCommand` with the tab, as the shortcut does. The
  command `_execute_action` runs `click_extension_action`. The commands and their shortcuts come
  from `list_extensions`.
- The menu tools replay a right click at the point, so the page receives the `contextmenu` event
  of a person. The engine builds the menu, reads or runs the extension items, then closes the menu.
  An item runs with the context of that point: link, image, selection or page.

### 2.8 Lifecycle (D14, D15)

| Tool | Arguments | Result | Errors |
|---|---|---|---|
| `list_extensions` | none | `{ extensions: [...] }`, one entry per extension of the launch set or loaded now | none |
| `install_extension` | `source`: a store link, a store id, or an absolute path of a `.crx` file or a folder on the core host | The new `list_extensions` entry and `permissions` | The stage and download codes of profile-extensions 2.6 and marketplace 2.9 |
| `set_extension_enabled` | `extension`, `enabled` | The `list_extensions` entry | `extension_not_in_library`, `live_load_failed`, `unload_failed` |
| `remove_extension_data` | `extension` | `{ removesAt: "next_launch" }` | `extension_not_in_library` |

One `list_extensions` entry holds:

- `id`, `name`, `version`, `manifestVersion`.
- `loaded`: true when the running engine holds it enabled.
- `inLaunchSet` and `source`: `"group"` or `"profile"`.
- `action`: `{ title, popup: boolean }` or null.
- `sidePanel`, `worker`, `optionsPage`: booleans.
- `commands`: `[{ name, description, shortcut }]`.
- `siteAccess`: `"on_click"`, `"on_site"`, `"on_all_sites"` or null.

`install_extension` stages the source with the library code of the Add dialog. It commits it into
the library with an `on` row for this profile only, then loads it into a running profile with
`loadExtensions`. An extension already in the library gets the `on` row and the load. The answer
lists the permissions of the manifest. No group changes.

`set_extension_enabled` writes the `on` or `off` row of this profile, the row that the editor
writes. `launchSet` is unchanged: group rows plus profile `on` rows minus profile `off` rows. On a
running profile, `true` loads through `loadExtensions` and `false` unloads through
`unloadExtensions`.

`unloadExtensions` takes `{ ids }` and answers `{ unloaded: [...], failed: [{ id, reason }] }`. The
engine removes each extension from the running profile and closes its surfaces. The data of the
extension stays. The engine leaves no disable reason in the profile preferences, so the next launch
loads exactly the launch set.

`remove_extension_data` calls the remove-data path of profile-extensions 2.10. It applies at the
next launch, as today.

### 2.9 The CDP port (D16)

`listTabs` sets `targetId` on every extension surface of a launch with the CDP pipe.
`cdpInputRouter.ts` then maps a session on an extension page, popup or panel to its surface id.
Human input works there as on a tab. With the extension switch off, the router refuses human input
on an extension target with `extension_automation_off`. A service worker target stays raw CDP.

### 2.10 The editor (D17)

![Profile editor, Automation group: Today and the Extensions section off and on](assets/2026-12-14-extension-automation/editor-automation.svg)

The Today column is `assets/2026-12-14-extension-automation/today-editor-automation.png`, captured
on 2026-12-14 from the local core. The board script is
`assets/2026-12-14-extension-automation-boards.py`.

| Element | Component | Note |
|---|---|---|
| Section "Extensions" | `Section` | New section between Connectors and Captchas. |
| Row "Let agents drive extensions" | `SettingRow` and `Switch` | Off hint: "Off: extension pages stay hidden from every agent and script." On hint: "Applies at once, also while the profile runs." |
| Warning | `Banner` with `tone="warn"` | "Agents can confirm wallet transactions, read extension storage and change site access. Turn this on only for a profile whose extensions an agent may use." |
| Engine hint | `SettingRow` description | "This engine has no extension automation. Update the engine." Shown when the running engine lacks the method. |

No new component.

### 2.11 Archives and restore (D18)

A profile archive carries `automation.extensions` with the other options. A restore and an import
write `false`, whatever the archive holds. An archive from before this spec has no field and reads
`false`.

### 2.12 Clients (D20)

The Python client and the Node client get one method per new tool of 2.4 to 2.8. `TabInfo` gains
`kind` and `extension_id` (Python) or `extensionId` (Node). Each error code of 2.13 maps to the
typed error of the client. Each client gets a minor version.

### 2.13 Error codes

| Code | Meaning |
|---|---|
| `extension_automation_off` | The switch of this profile is off. The message names the switch and the Automation group. |
| `engine_without_extension_automation` | The running engine lacks `setExtensionAutomation`. |
| `extension_not_loaded` | The id is not loaded in the running profile. |
| `extension_not_in_library` | The id is not in the library. |
| `no_action`, `action_disabled`, `no_toolbar_window`, `popup_failed` | 2.4. |
| `no_options_page`, `invalid_extension_path`, `no_side_panel` | 2.4. |
| `no_worker`, `worker_start_timeout`, `no_offscreen_document` | 2.5. |
| `no_prompt`, `no_host_permissions`, `invalid_url` | 2.6. |
| `unknown_command`, `no_menu`, `unknown_menu_item`, `item_disabled` | 2.7. |
| `live_load_failed`, `unload_failed` | 2.8. |
| `invalid_automation_extensions` | 2.2. |

## 3. Delivery and validation

### 3.1 Migration and configuration

1. `contracts/db/app-schema.sql` gains `automation_extensions`. `app/profiles/src/db.ts` adds the
   column to an existing database with `ALTER TABLE`, default `0`. The migration turns the switch
   on for no profile.
2. `contracts/src/engineIpc.ts` and `contracts/src/engine-ipc.md` gain the methods of 2.2 to 2.8
   and the `TabInfo` fields. `engine/fake-engine/` implements each of them.
3. `contracts/src/mcpTools.ts` gains the tools of 2.4 to 2.8, in a new file
   `contracts/src/mcpExtensionTools.ts`.
4. The engine methods ship in a new engine release. Until a profile runs that engine, the tools
   answer `engine_without_extension_automation`.
5. No env key and no secret.

### 3.2 Documentation

- `contracts/src/engine-ipc.md`: the new methods and fields.
- `docs/architecture.md`: the extension surfaces in the automation section.
- `docs/clients.md` and both client READMEs: the new methods.
- `docs/cdp-access.md`: human input on extension targets.
- Profile-extensions spec: a status note that names this spec for Q3 and D13.
- Marketplace spec: a status note that names this spec for the unload.

### 3.3 Synthetic checks

A new engine check `engine/build/verify-extension-automation.sh` loads a probe extension. The probe
has a popup, an options page, a side panel, a service worker, an offscreen document, a command, a
context menu item, an optional permission and a button that opens a popup window.

| Case | Required observation |
|---|---|
| Switch off | `listTabs` holds no extension surface. Each new method answers `extension_automation_off`. The default tab is unchanged. |
| Switch on, extension tab | `open_extension_page` gives a `tab-<n>` id of kind `extension_page`. A click on a probe button changes its DOM, read by `snapshot`. |
| Extension window | A click on the probe button opens a window. `wait_for_extension_surface` gives kind `extension_window`. `close_tab` closes the window. |
| Toolbar popup | `click_extension_action` gives `popup-<n>`. The popup reads `activeTab` access to the active tab. It stays open after another window takes focus. `close_tab` closes it. |
| Action without popup | `click_extension_action` gives `clicked`. The worker records `action.onClicked`. |
| Side panel | `open_extension_side_panel` gives `panel-<n>`. `type` fills a field there. |
| Worker script | The worker is stopped after idle. `evaluate_extension_background` starts it and reads `chrome.storage.local`. |
| Offscreen script | `evaluate_extension_background` with `offscreen` reads the document title. |
| Main-world evaluate | `evaluate` with `world: "main"` in the popup reads `chrome.runtime.id`. |
| Permission prompt | A click on the probe button calls `chrome.permissions.request`. `read_extension_prompts` lists it. `answer_extension_prompt` with `accept: true` grants it, read by `chrome.permissions.contains`. |
| Site access | `set_extension_site_access` with `on_click` withdraws host access. `chrome.permissions.getAll` shows the change. |
| Command | `run_extension_command` fires `onCommand` with the active tab. |
| Context menu | `list_extension_menu_items` at a link lists the probe item. `run_extension_menu_item` fires `contextMenus.onClicked` with that `linkUrl`. |
| Unload | `unloadExtensions` removes the probe and closes its popup. A relaunch with the probe in the launch set loads it enabled. |
| Live switch | `setExtensionAutomation` false on a running engine hides every surface at once. |
| Default tab | With the probe window active, a call with no `tab` acts on the web tab. |
| CDP human input | With the CDP pipe and human input, a Playwright click in the popup lands through the planner. |

The same cases run on macOS through `verify_automation_mac.py` and on Windows through
`verify_automation_win.py`, each with an `--only` filter for the extension cases.

The core, MCP, UI and client unit tests cover the switch store, the restore reset, the tool
arguments, the polling of `wait_for_extension_surface`, the lifecycle rows and each error code. The
gate is `bash tools/verify.sh`. This document renders with
`ah spec render docs/specs/2026-12-14-extension-automation.md`.

### 3.4 Live qualification

Each live case needs the go of the user. None uses a funded wallet.

- **L1. MetaMask popup.** Install MetaMask with `install_extension` into a test profile. Create a
  new local wallet through the onboarding page. Open the popup and read the account address with
  `snapshot`. Evidence: the tool log and a screenshot of the popup.
- **L2. Wallet connect.** A local test page calls `eth_requestAccounts`. Wait for the MetaMask
  window with `wait_for_extension_surface` and approve the connection. Evidence: the address that
  the page reads.
- **L3. Popup on a hidden window.** Repeat L1 on a profile launched on the hidden display.
  Evidence: the popup id and a screenshot while the window has no focus.
- **L4. macOS and Windows.** Run the toolbar popup and side panel cases on the macOS and Windows
  build hosts. Evidence: the check reports.

Results of L1 and L2, 2026-12-14, on the Linux engine of CI run 49227430663 with a temporary core
on a private Xvfb display. The agent tools alone installed MetaMask 13.61.0.0 from the store,
onboarded a new unfunded wallet, read its address and approved a connect from a local page. That
MetaMask declares no toolbar popup: its action opens the side panel, so `click_extension_action`
answered `clicked`, and both reads ran in the side panel. The wallet data is deleted.

Results of the engine cases, 2026-12-14, all on engines built from `dd26edc`:

| Platform | Engine | `switch_off` to `default_tab` (16 cases) | `cdp_human_input` |
|---|---|---|---|
| Linux x64 | CI run 49268446751, dev build | 16 PASS | runs in `verify-cdp-port.sh`: 2 PASS on the CI engine of run 49216067893 |
| macOS arm64 | incremental build on the macOS build host | 16 PASS | SKIP: `verify-cdp-port.sh` reads `/proc` and `ss`, so it runs on Linux only |
| Windows x64 | incremental build on the Windows build host, 166 steps | 16 PASS, twice | SKIP, for the same reason |

| L1: the address in the MetaMask side panel | L2: the connect request | L2: the address the page received |
|---|---|---|
| ![MetaMask side panel showing the account address](assets/2026-12-14-extension-automation/l1-metamask-side-panel-address.png) | ![MetaMask connect request for 127.0.0.1](assets/2026-12-14-extension-automation/l2-metamask-connect-request.png) | ![Local test page showing the connected account](assets/2026-12-14-extension-automation/l2-page-connected.png) |

### 3.5 Risks

- **Wallet access.** With the switch on, any agent that reaches the profile can confirm a
  transaction and read the storage of an extension. The switch is off by default, a restore turns
  it off, and the editor warns.
- **Kept-open popup.** A popup that ignores focus loss is not stock behavior. A person can see a
  popup that stays open. It applies only to a popup that an agent opened.
- **Test-named Chromium call.** `ExecuteScriptForTest` can change in a later Chromium. The engine
  check of the worker case catches it at each rebase.
- **Disable reasons.** An unload that leaves a disable reason keeps the extension off at the next
  launch. The Unload case checks it.
- **Popup and panel input on macOS and Windows.** The replay enters per web contents. The bubble
  and the panel sit in other native views. L4 and the platform checks prove it.
- **Detection.** A page can see a `contextmenu` event from the menu tools, as from a person. The
  extension sees the same `activeTab` grant as on a click. Nothing opens a DevTools port.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Should agents type an omnibox keyword of an extension and read or click `chrome.notifications`? | Not built in this spec. |
| Q2 | Should an agent delete, update or roll back a library entry that other profiles share? | Not built. The agent changes this profile only. |
| Q3 | Should a tile show a chip while the switch is on? | No chip. The editor warning only. |

## 4. Amendments

| ID | Amendment (user, 2026-12-14) |
|---|---|
| A1 | Agents may drive extension pages, which reverses profile-extensions Q3, behind a switch per profile that is off by default. |
| A2 | The first build covers every extension surface, in one spec. |
| A3 | Script in extension pages and in the background worker has full access, `chrome.*` included. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | A new and an existing profile have the extension switch off. The editor saves it on and off. | A core test reads the default after the migration. A UI test saves both values. | merged |
| D2 | With the switch off, the engine lists no extension surface and refuses each method of this spec with `extension_automation_off`. A save on a running profile changes this at once. | Engine cases "Switch off" and "Live switch". | merged |
| D3 | With the switch on, `list_tabs` holds every extension surface with its `kind` and `extensionId`, and each page and input tool acts on it. | Engine cases "extension tab", "Extension window", "Toolbar popup", "Side panel". | merged |
| D4 | A call with no `tab` never acts on an extension surface. | Engine case "Default tab". | merged |
| D5 | `click_extension_action` opens the popup with the `activeTab` grant, or fires `action.onClicked`. | Engine cases "Toolbar popup" and "Action without popup". | merged |
| D6 | A popup that an agent opened stays open while another window has focus, and `close_tab` closes it. | Engine case "Toolbar popup". | merged |
| D7 | `open_extension_page` opens the options page and a named page, and refuses an unsafe path. | Engine case "extension tab" and a core test of the path rule. | merged |
| D8 | `open_extension_side_panel` opens a panel that takes typed input. | Engine case "Side panel". | merged |
| D9 | `evaluate_extension_background` runs in a stopped worker and in the offscreen document. | Engine cases "Worker script" and "Offscreen script". | merged |
| D10 | `evaluate` in the main world of an extension page reads `chrome.*`. | Engine case "Main-world evaluate". | merged |
| D11 | An agent reads and answers a permission prompt. | Engine case "Permission prompt". | merged |
| D12 | `set_extension_site_access` changes the host access of an extension. | Engine case "Site access". | merged |
| D13 | An agent runs a command and an extension context menu item. | Engine cases "Command" and "Context menu". | merged |
| D14 | An agent lists, installs, turns on, turns off and clears the data of the extensions of one profile, running or stopped. | Core tests of each tool on a running and a stopped fake engine. | merged |
| D15 | Turning an extension off unloads it at once, and the next launch loads exactly the launch set. | Engine case "Unload" and a core test of the row write. | merged |
| D16 | CDP human input clicks in an extension popup with the switch on, and is refused with it off. | Engine case "CDP human input" and a core router test. | merged |
| D17 | The Automation group shows the Extensions section, the warning while on, and the engine hint, as the board shows. | A UI test of the three states and a capture beside the board. | merged |
| D18 | A restored or imported profile has the switch off. | A core test restores an archive that holds `true`. | merged |
| D19 | `wait_for_extension_surface` answers with a new surface, and with `timeout` after its deadline. | A core test with a fake engine and engine case "Extension window". | merged |
| D20 | Both clients expose every new tool, the new tab fields and the new error codes. | Python and Node client tests against the fake daemon. | merged |
| R1 | The fake engine implements every new method and field. | Core and MCP tests run against it. | merged |
| R2 | `engine-ipc.md`, `architecture.md`, `clients.md`, `cdp-access.md` and both client READMEs describe the new behavior. | A reviewer reads each section. | merged |
| R3 | The engine cases pass on macOS and Windows. | `verify_automation_mac.py` and `verify_automation_win.py` reports. | merged |
| R4 | A profile on an engine without the methods answers `engine_without_extension_automation` and the editor shows the engine hint. | A core test with a fake engine that lacks the method. | merged |
| R5 | MetaMask installs, onboards and connects to a local page through agent tools alone. | Live cases L1 and L2, with the user's go. | proven |
