# One window mode: the profile bar inside the browser window

Date: 2026-12-17
Status: in-progress - build started 2026-12-17 on branch one-window-frame; Q1 holds its default

Status note: the build fixed four details that the first text left open. The engine events are
`barInput`, `showMain`, `windowClose` and `exiting` in the ring of `readProfileBarKeys` (2.4,
2.6). A page asks its engine with `window.open` of a reserved path, not a navigation (2.8). The
home button reaches the shell through a long poll of the core (2.17). The core never reattached
running engines after its own restart, so D16 runs each time the group forms (2.16).

Status note: [Bar windows and table columns](2026-12-20-bar-windows-and-table-columns.md) changes
the close and adds extra windows. A close of a profile's only window stops that profile, and the
tab to its left takes the window's place (its D1, in place of D6 here). A second or later window
of a profile closes alone and reports no `windowClose` (its D2). The bar tabs keep launch order
until a person moves one (its D4).

One window mode works today with two kinds of windows. The app shell draws the profile bar in its
own window. Each profile is a separate browser window. The desktop sees unrelated windows, so the
core holds them together with a different tool on each desktop: a KWin script on KDE, owned windows
on Windows, and a move-after relay on macOS. GNOME gets no tool. On 2026-12-17 the user minimized
the group on KDE and got a missing icon, an empty tray entry, and profile windows grouped under the
main app icon. Two profile windows also showed two styles of window buttons.

This spec replaces the separate bar window. Each profile window draws the bar itself, on the dock
side, as Chrome docks its developer tools. Only one profile window is on the desktop. The engine
takes every other profile off the desktop with the live move that already exists, and its pages
keep drawing. A switch shows the chosen profile at the place of the old one, then takes the old one
off. The desktop sees one normal window at a time, so minimize, maximize, move, the taskbar and
the window switcher work as they do for any window, on every desktop.

1. **Bar in the window.** Each profile window shows the profile bar on its dock side.
2. **One window on the desktop.** The other profiles run off the desktop and keep drawing.
3. **One taskbar entry.** The window on the desktop has the one entry of the group.
4. **Native controls.** The window's own minimize, maximize and close buttons act on the group.
5. **One look.** Every profile window of the group has the same frame and buttons.
6. **Less code.** The bar window, the KWin group script and the relays of the frame go.

![One profile window with the bar inside, and one taskbar entry](assets/2026-12-17-one-window-in-engine/window.svg)

![The four dock sides](assets/2026-12-17-one-window-in-engine/docks.svg)

![A switch, a close and a show](assets/2026-12-17-one-window-in-engine/switch.svg)

## 1. Scope and current behavior

### 1.1 What the user asked

> 1. Issues [...] z-idnex with window 2. Also I have opened profile but there is nothing here
> 3. Bug: clicking in antidetect on "running" badge brings window without sidebar What I wanted
> that instead of 10 icons (each window - icon), it show 1 there

> fuck its still broken: 1. I open 2 windows - good 2. then I clicked Minimize : a. icon
> dissapeared b. and then from tray too c. something is still fucked up d. then they grouped under
> antidetect main icon its a fucking mess [...] 1 tab has these icons [...] - one these Wtf is that
> shit? Can you make it properly, analyze propose a plan. That one window mode is complete mess

> Write a final spec

(2026-12-17.) The two pictures show one profile window with Chrome's own buttons (minimize,
maximize, close) and one with the buttons of the desktop theme (down arrow, up arrow, close). The
reply to the second message proposed the bar inside the window, one window on the desktop and a
switch by show and hide. This spec writes that plan down.

### 1.2 Acting accounts

The person at the desktop, and agents over MCP and CDP. No site account and no proxy account takes
part. Checks use local test profiles and local pages only.

### 1.3 Current implementation (local `main` `11ef0e7`)

| Area | Implemented | Gap |
|---|---|---|
| Bar window | The shell opens the window `profile-bar` and polls `GET /api/profile-bar/window` (`app/shell/src-tauri/src/profile_bar.rs`). On KDE it is 480 px thick and transparent, with an input region (`profile_bar/input_region.rs`), and it takes the app id `antidetect-lw-profiles` (`profile_bar/panel_entry.rs`). | A separate window that the desktop does not bind to the profile windows. |
| Group on KDE | A KWin script keeps the geometry, minimize state, stacking, `skipTaskbar` and `skipSwitcher` of the strip and the members (`app/core/src/profileBar/kwinGroupScript.ts`, `kwinGroupFrame.ts`). | On 2026-12-17 the core said `minimized: true` while KWin showed both members restored with `skipTaskbar: false`. The members joined the main app's taskbar group. |
| Group on Windows and macOS | `relayGroupFrame.ts` moves the members after the strip. Windows uses `setWindowOwner`, macOS `setTaskbarPresence`. | One more path to keep in step. |
| Group on GNOME | No tool. The bar can sit under a window, and an agent's visible launch takes the front (earlier spec A8). | Accepted limits. |
| Core state | `profileBarService.ts` keeps `minimized`, `hidden`, `frontSeq`, the bounds and the dock of the group. | It copies state that the desktop owns, and the copies drift. |
| Live move | `setDesktopPresence` takes every window of an engine off the desktop and back. The page stays visible and keeps drawing (agent display spec 2.3). The core calls it in `app/core/src/liveMove.ts`. | One window mode does not use it. |
| Theme | Each profile keeps its own Linux theme choice: Chrome's classic frame, or the GTK or Qt theme with the system title bar. | Two profile windows can look different. |
| Bar page and keys | `app/ui/src/profileBar/` draws tabs, menus, the hover card and `FrameButtons.tsx`. The engine reserves the switch keys and reports them with an activation token (`profile_bar_keys.cc`, `activation_event_ring.h`). | The page is kept. The frame buttons go. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| `docs/specs/archive/2026-12-16-profile-tab-bar.md` D2, D12 | The bar is a view inside each profile window (D1). |
| Same spec D4, D13 | The group rectangle is the bounds of the window on the desktop (D3). |
| Same spec D5 | The profiles behind are off the desktop, not covered (D2). |
| Same spec D10, D15 | One taskbar entry, because only one window is on the desktop (D4). |
| Same spec D16 | Minimize and maximize are native. Close hides the group (D5, D6). |
| Same spec D17, A8, A10 | Removed: no desktop-specific group tool and no input region (D13). An agent's visible launch no longer takes the front on GNOME (D11). |
| Same spec A7 | The token of a bar click comes from the engine (2.4). The shell token path serves the home screen only. |
| Same spec D1, D3, D8, D9, D11, D14 | Kept: the mode setting, the tabs, the menus, the keys, the dock setting (D12). |
| Same spec 2.11 | A profile in a running window sync stays out of the group (D14). |
| `docs/specs/archive/2026-12-16-agent-display-and-live-move.md` D3, D4 | Reused for the profiles behind. |

When this spec is implemented, the earlier spec takes the status `superseded-by` this file.

### 1.5 Exclusions

- Several profiles inside one engine window.
- One app window that streams the active profile.
- A change to Separate windows mode.
- A change to the hidden display, agent tools or CDP, except D11.
- Reordering tabs by drag.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | Each normal browser window of a group member shows the bar as a view on its dock side, beside the page, as docked developer tools sit (2.2). | The bar is part of the window, so the desktop moves, stacks and minimizes them together. | A separate bar window (today): each desktop needs its own glue, and it drifts. A native C++ bar: it rewrites the React bar. |
| D2 | One member is on the desktop, the active one. Every other member is off the desktop through `setDesktopPresence`, and its pages keep drawing (2.3). | The live move is built and checked on Linux, Windows and macOS. An agent keeps working in a profile behind. | Covered windows behind the active one (today): N taskbar entries and stacking fights. Minimize: a minimized window on Wayland stalls. |
| D3 | A switch reads the bounds and state of the window on the desktop, gives them to the chosen member, shows it with the activation token of the person's input, then takes the old member off (2.4). | Show before hide leaves no empty frame. The new window takes the same place. | Hide first: the desktop shows a gap. A stored group rectangle: a second copy that drifts. |
| D4 | Every member window uses one app id in One window mode (2.5). On Linux the app id names the group size, and a group of one keeps its profile's class (A5). | The one taskbar entry keeps its icon and its place across a switch. | The per-profile class for every group: the entry jumps on each switch. |
| D5 | Minimize, maximize, move and resize are the window's own controls. The core keeps no minimize or geometry state of the group (2.6). | The desktop owns that state, so no copy can drift. | Buttons on the bar (today): they copy the native ones. |
| D6 | A close of the window hides the group: every member goes off the desktop and keeps running. The tray item Show profiles and the running badge bring the group back (2.6, Q1). | The person keeps the agents' work. | Close stops the active profile: a close by habit loses a session. |
| D7 | On Linux in One window, every member window draws Chrome's own frame and buttons with the classic theme. The engine does not write the profile's theme setting (2.7). | Every window of the group looks the same. Separate windows keeps the person's choice. | Keep each profile's theme: two button styles in one group. |
| D8 | A menu or the hover card of the bar opens in a bubble anchored to the bar, as an extension popup does (2.8). | A pop can be larger than the bar and covers the page without a resize. | Grow the bar over the page: the input region of A10 again. Resize the page: it gets resize events. |
| D9 | The page sees no bar: `outerWidth`, `outerHeight`, `screenX` and `screenY` leave the bar out (2.9). | A side bar 200 px wide reads as open developer tools to detection scripts. | Count the bar: a fingerprint and devtools signal. |
| D10 | The bar view runs in its own off-the-record profile: no extensions, no history, no cookies of the profile, no automation or CDP target, and a direct loopback connection with no proxy (2.10). | No site, extension or agent of the profile sees the bar or the core address. | The profile's own storage: the core URL lands in history and in extension events. |
| D11 | In One window, a visible agent launch starts off the desktop as a tab behind the active one. No agent call switches the group. The hidden display is unchanged (2.11). | The person keeps the front window, on every desktop. | Show the window: GNOME gives it the focus (earlier A8). |
| D12 | Kept from the earlier spec: `windowMode`, `profileBarDock` (bottom, top, left, right), the tabs and their states, the launch menu, the right menu, the switch keys, and a mode change that applies at once (2.12). | The user accepted them. | None. |
| D13 | Removed: the bar window and its poll, the input region, the KWin group script, the relay frames, `FrameButtons`, and the engine methods `setWindowOwner`, `setTaskbarPresence` and `setWindowState` (2.13). | The bar inside the window needs none of them. | Keep them as a fallback: two designs to keep in step. |
| D14 | A profile in a running window sync stays out of the group. It keeps its own window and entry. The right menu lists it under "In window sync" (2.14). | A sync shows its windows side by side. | Hide sync windows: the sync breaks. |
| D15 | One window needs an engine with `setOneWindow`. An older engine refuses, the profile stays a separate window, and the bar menu says which engine version it needs (2.15). | The person sees why a profile is not in the group. | Mix the old strip with the new bar: two designs again. |
| D16 | The core holds only the member order, the active member and whether the group is shown. After a core restart it reads each engine's state and puts exactly one member on the desktop (2.16). | One owner for each fact. | Rebuild the group from stored geometry: copies drift. |

### 2.2 The bar in the window (D1)

The core sends `setOneWindow` to each member engine:

| Field | Value |
|---|---|
| `enabled` | `true` in One window, `false` to leave it. |
| `barUrl` | `http://127.0.0.1:<core port>/profile-bar?host=<profile id>` |
| `dock` | `bottom`, `top`, `left` or `right` |
| `appId` | `antidetect-lw-profiles` |

The engine adds a web view to each normal browser window. A popup window, an app window and a
DevTools window get no bar. The view sits on the dock side of the page area, inside the toolbar and
the tab strip, as docked developer tools sit. It is 40 px high at the bottom or the top, and 200 px
wide at the left or the right. A change of `dock` moves the view at once. `enabled: false` removes
the view, the app id and the theme pin of D7.

The bar page is the route `/profile-bar` of `app/ui`, as today. `host` names the profile whose
window shows it, and the bar draws that tab as active. So the bar of the chosen window is already
right at the moment of a switch.

### 2.3 One window on the desktop (D2)

| Member | Desktop presence | Taskbar, switcher, Dock |
|---|---|---|
| The active member, while the group shows | On | One entry |
| Every other member | Off | None |
| Every member, while the group is hidden | Off | None |

Off the desktop, the page stays visible, keeps its focus state and keeps drawing (agent display
spec D4). A window that a member opens while off the desktop starts off the desktop. So a popup of
a profile behind, such as a sign-in window, does not reach the screen.

### 2.4 A switch (D3)

A switch starts from a click on a tab, a switch key, the launch menu, or the running badge of the
home screen. The core then runs these steps:

1. Read `getWindowBounds` of the last active normal window of the old member: `bounds` and `state`
   (`normal`, `maximized` or `fullscreen`).
2. Set the same bounds and state on the last active normal window of the new member.
3. `setDesktopPresence` `onDesktop: true` on the new member, then `activateWindow` with the
   activation token of the input that started the switch.
4. `setDesktopPresence` `onDesktop: false` on the old member.

The token comes from the engine that took the input. A switch key gives its token today. A press in
the bar view or its bubble gives one too: the engine reports a `barInput` event with the token in
the ring of `readProfileBarKeys`. A switch from the home screen asks the shell for a token with the
navigation `/__antidetect-shell/activation-token`, which the main window takes over from the bar
window.
With no token, step 3 asks with the engine's own last input serial, as `activateWindow` does today.

On X11 and Windows, step 2 sets the place and the size. A native Wayland engine sets the size, and
the desktop picks the place (`positioned: false`). A Linux host that runs the engines on X11 keeps the place.

### 2.5 The taskbar entry (D4)

In One window, each member window takes one app id: the Wayland app id and the X11 `WM_CLASS` on
Linux, the AppUserModelID on Windows. The entry title is the page title of the active member, as for
any browser window.

| Group | App id on Linux | Taskbar icon on Linux |
|---|---|---|
| One member | The profile's own class, `antidetect-lw-<id8>` | The profile icon, as in Separate windows |
| 2 to 9 members | `antidetect-lw-profiles-<n>` | The browser emblem with a badge of n |
| 10 or more | `antidetect-lw-profiles-many` | The browser emblem with a badge `9+` |

The core writes a hidden desktop entry and an SVG icon for each group size, beside the profile
entries. The entry command shows the group, as the tray item Show profiles does. When a member joins
or leaves, the core sends `setOneWindow` again with the new app id to each member. Windows and macOS
keep the one app id `antidetect-lw-profiles`.

An X11 window names its entry in `_KDE_NET_WM_DESKTOP_FILE` with each class change. KWin picks the
entry of an X11 window once, when it maps the window, and a member maps again at each show. Without
the property, a window that was shown in the group kept the group entry after the mode went off
(A6).

On macOS each engine process has its own Dock icon. The active member has one, and the members off
the desktop have none (agent display spec 2.3). A switch can move the Dock icon. Risk 3.5 says so.

### 2.6 Window controls and close (D5, D6)

| Action | Effect |
|---|---|
| Minimize, by the button or the desktop | The window on the desktop minimizes. The other members are off the desktop already. |
| A click on the taskbar entry | The desktop restores the window. |
| Maximize, move, resize | The window changes. The next switch copies it (2.4). |
| Close: the button, `Alt+F4`, `Ctrl+Shift+W`, or a close of the last tab | The engine keeps the window and reports a `windowClose` event. The core takes every member off the desktop. The profiles keep running. |
| Tray item Show profiles (`POST /api/profile-bar/show`), or the running badge of a member | The active member, or the clicked one, comes back on the desktop and takes the front. |
| Exit from the browser menu | The engine reports an `exiting` event with the bounds and state of its window, then stops. The tab to its left becomes active and shows at those bounds. |
| The cross of a tab | That profile stops, as today. |
| The last member stops | Nothing of the group stays on the desktop. |

After a close of the last tab, the window keeps one new tab page, so a later show has a page.

### 2.7 One look (D7)

On Linux the person can pick Chrome's classic look, or the GTK or Qt theme with the system title
bar. In One window, the engine draws every member window with Chrome's own frame and buttons and
the classic theme. It reads no theme setting of the profile and writes none. On a return to
Separate windows the profile's own choice applies again. Windows and macOS have one native frame,
so D7 changes nothing there.

### 2.8 Menus and the hover card (D8)

A pop opens in a bubble widget of the window, anchored to the element of the bar, as an extension
popup opens from its toolbar button. The bubble loads `/profile-bar/pop?kind=<launch, menu,
card>&host=<profile id>` in the bar's off-the-record profile. The bubble takes the size of the
page content, up to 480 by 640 px. It closes on Escape, on a click outside it, and after a choice.

A page asks its engine with `window.open` of a reserved path on its own origin. The engine opens no
window for such a path and acts on it:

| Path | Action |
|---|---|
| `/__antidetect-engine/pop?kind=&host=&x=&y=&w=&h=[&tab=]` | Opens the bubble at the rect `x, y, w, h` of the bar view. `tab` names the profile of a hover card. |
| `/__antidetect-engine/pop-close` | Closes the bubble of the window. |
| `/__antidetect-engine/show-main` | Reports a `showMain` event with the token of the press (2.17). |

The hover card opens with no focus change.

### 2.9 What the page sees (D9)

The bar is part of the window, so a page could measure it. The engine leaves the bar out of the
values that a page reads:

| Value | With the bar at the bottom or the right | At the top or the left |
|---|---|---|
| `outerWidth`, `outerHeight` | The window minus the bar | The window minus the bar |
| `screenX`, `screenY` | As without the bar | Moved past the bar |
| `innerWidth`, `innerHeight` | The page area, as always | The page area, as always |

`outerHeight - innerHeight` then has the value of the same window with no bar. Screen values
(`screen.width`, `availHeight`) do not change.

### 2.10 Isolation of the bar view (D10)

| Area | Rule |
|---|---|
| Storage | Its own unique off-the-record profile of the engine. No cookie, storage, cache or history entry of the person's profile. |
| Extensions | None. No extension event sees a request of the bar. |
| Network | A direct connection to the loopback core. The profile's proxy and the tab proxy routes do not apply. |
| Automation | Not a CDP target. Not in `listTabs` or any automation answer. Agent input cannot reach it. |
| Fingerprint | No change to any value a page of the profile reads, apart from 2.9. |

### 2.11 Agents (D11)

| Case | Behavior |
|---|---|
| `launch_profile` with `display` `hidden` | As today: the hidden display, no tab. |
| `launch_profile` with `display` `visible` in One window | The engine starts with `--antidetect-off-desktop`. The profile gets a tab behind the active one and never takes the front. |
| An MCP call, CDP command or agent input on a member | It runs at once. The group does not switch. |
| `show_profile` on a profile in One window | It joins the group as a tab behind the active one. |
| `hide_profile` on a member | Its tab goes, and its window stays off the desktop. |
| A screenshot of a member off the desktop | It works, as for any window off the desktop. |

### 2.12 What stays (D12)

The tabs keep the states, sizes, agent mark and hover card of the earlier spec 2.4. The launch menu
and the right menu keep their items, and the right menu loses no item. The switch keys stay
`Ctrl+Alt+1` to `9`, `Ctrl+Alt+PageDown` and `Ctrl+Alt+PageUp`. `windowMode` and `profileBarDock`
keep their keys and values, so no migration runs. The dock side moves to the right menu item
"Dock side". A mode change applies at once:

| Change | Effect |
|---|---|
| `separate` to `one-window` | Each running visible profile outside a sync gets `setOneWindow`. The window the person used last stays on the desktop. The others go off it. |
| `one-window` to `separate` | Each member gets `setOneWindow` `enabled: false` and comes back on the desktop at its own last bounds. |

### 2.13 What goes (D13)

| Part | Where |
|---|---|
| The bar window, its poll and its window state route | `app/shell/src-tauri/src/profile_bar.rs`, `profile_bar/watch.rs`, `report.rs`, `native.rs`, `GET /api/profile-bar/window` |
| The input region | `profile_bar/input_region.rs`, `app/ui/src/profileBar/useInputRegion.ts` |
| The Wayland app id of the strip and the shell's group entry | `profile_bar/panel_entry.rs` and the later `panel_entry.rs`: the core writes the entries of 2.5 (A5) |
| The group frames | `kwinGroupScript.ts`, `kwinGroupFrame.ts`, `relayGroupFrame.ts`, `groupFrame.ts`, `groupGeometry.ts`, `windowGroup.ts`, `frameBodies.ts`, `barFrame.ts` |
| The frame buttons and the pop height | `FrameButtons.tsx`, `usePopHeight.ts` |
| Engine methods | `setWindowOwner`, `setTaskbarPresence`, `setWindowState`, `window_group*.cc` |

The core keeps its tab model (`barTabs.ts`), its keys (`barKeys.ts`) and the routes the bar page
calls. The engine keeps `activateWindow`, `getWindowBounds`, `setWindowBounds` and the key ring.

### 2.14 Window sync (D14)

A profile that joins a running window sync leaves the group. It comes back on the desktop at the
sync placement, with its own app id and entry. When the sync ends, the profile joins the group
again as a tab behind the active one.

### 2.15 An older engine (D15)

`setOneWindow` on an engine before it answers `unknown_method`. The core keeps that profile a
separate window and lists it in the right menu under "Needs a newer engine", with the engine version
of the release that brings the method.

### 2.16 The state of the group (D16)

| Fact | Owner |
|---|---|
| Member order and the active member | The core, in memory |
| Group shown or hidden | The core, in memory |
| Window bounds, maximized, minimized | The desktop, read at a switch |
| On or off the desktop | Each engine, in the answer of `setOneWindow` and `setDesktopPresence` |

The core does not reattach running engines after its own restart, and it did not before this spec.
So the core applies this rule each time the group forms: at a mode change, a launch, the end of a
sync and the start of the service. It sends `setOneWindow` to each member and reads `onDesktop`
from the answer. When the group is hidden, no member stays on the desktop. Otherwise the core
keeps the active member, or the first in tab order, and takes the others off.

### 2.17 The home button

The home button of the bar and the item "Open home" ask the engine with
`/__antidetect-engine/show-main`. The engine reports a `showMain` event with the token of the press.
The core queues a shell request `{kind: "showMain", token}`. The shell long-polls
`GET /api/shell/requests` and brings the home screen to the front with the token.

### 2.18 Components

The boards come from `assets/2026-12-17-one-window-in-engine-boards.py`.

| Element | Component |
|---|---|
| Tabs, home button, launch button, count, menu button | The bar page of `app/ui/src/profileBar/`, unchanged except D13 |
| Vertical bar for left and right | The same tab component in a column, as the dock setting draws it today |
| Launch menu, right menu, hover card | The existing pop components, hosted in the engine bubble of D8 |
| Bar view and bubble | New engine views: a web view in the browser window, and a bubble widget as extension popups use |
| Window buttons | Chrome's own frame (D7); no new component |

## 3. Delivery and validation

### 3.1 Migration and configuration

1. No settings migration: `windowMode` and `profileBarDock` keep their values.
2. No env key and no infrastructure change.
3. The engine change needs an engine release on Linux, Windows and macOS. Linux builds in the
   Ubicloud CI (`engine-build.yml`), Windows and macOS on the build hosts. No Chromium build runs on
   a developer workstation.
4. The fake engine gets `setOneWindow`, the ring events of 2.4 and 2.6 and the off-desktop start
   first, so the core tests run before the engine release.

### 3.2 Documentation

- `contracts/src/engine-ipc.md`: `setOneWindow`, the `barInput`, `showMain`, `windowClose` and
  `exiting` events, the reserved paths of 2.8, the `state` field of `getWindowBounds`, and the
  removal of the window group methods.
- `docs/architecture.md`: the bar inside the window and the switch by desktop presence.
- The MCP tool text of `launch_profile`, `show_profile` and `hide_profile`: the One window cases of
  2.11.
- The earlier spec takes the status `superseded-by` this file once this spec is implemented.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Bar view | With the fake engine, each member gets `setOneWindow` with `barUrl`, `dock` and `appId`. A dock change sends the new `dock`. |
| Switch | The core sends `getWindowBounds` to the old member, the same bounds and state to the new one, then `onDesktop: true` to the new one, `activateWindow`, and `onDesktop: false` to the old one, in that order. |
| One on the desktop | After any sequence of launches, switches, stops, closes and shows, at most one member is on the desktop. |
| Close | A `windowClose` event takes every member off the desktop and stops no profile. Show profiles brings the active one back. |
| Running badge | A click on the running badge of a member switches to it and shows the group. |
| Agent launch | A visible agent launch in One window starts off the desktop and changes no active member. |
| Agent call | No MCP call switches the group or sends `onDesktop: true`. |
| Older engine | `unknown_method` keeps the profile separate and lists it under "Needs a newer engine". |
| Core restart | With two engines on the desktop at the start, the core keeps one. |
| Engine checks | `verify_automation.py` and `verify_automation_mac.py`: the bar view exists on the dock side; `outerWidth` and `outerHeight` leave it out; it is no CDP target; its request skips the proxy; a close gives a `windowClose` event and keeps the process; a Linux member draws the classic frame with a GTK theme profile. |

The gate is `bash tools/verify.sh`. The spec page renders with `ah spec render`.

### 3.4 Live qualification

- **L1. KDE Plasma Wayland, X11 engines.** A private `kwin_wayland
  --virtual --xwayland` session. Three person profiles and one visible agent profile in One window.
  The run records, after each step, the KWin window list with `skipTaskbar`, `minimized` and the
  geometry: a launch, a switch by click and by key, minimize, restore from the taskbar, maximize, a
  switch while maximized, close, Show profiles, each dock side, and an agent screenshot of a member
  off the desktop. Pass: one profile window on the desktop at every step, one taskbar entry, the
  same geometry across a switch, and the agent calls answer 200.
- **L2. KDE Plasma Wayland, native Wayland engines.** The same steps. It records where the desktop
  puts a shown window.
- **L3. GNOME Wayland.** The same steps on the GNOME Linux host, in a private headless session. It
  records that an agent launch does not take the front and that a switch by click takes it.
- **L4. Windows.** The same steps on the Windows build host. It records the taskbar button and that
  a member off the desktop keeps drawing.
- **L5. macOS.** The engine checks of 3.3 on the Mac build host, and the Dock icon across a switch.

### 3.5 Risks

- **Focus of a shown window.** A shown window comes from another process than the click. The token
  of the click covers Wayland. KWin with X11 engines can still keep it behind, and L1 checks it.
- **Memory.** Each member runs one more renderer for its bar view. L1 records its memory.
- **Restore after a maximized switch on KWin X11.** A member that is maximized off the desktop
  restores 12 by 22 px larger than the bounds it was given. The live move has the same limit
  (agent display spec, 2.3).
- **Dock icon on macOS.** Each engine process has its own Dock icon, so a switch can move it.
- **Place on native Wayland.** The desktop places a shown window there (L2, L3).
- **Reserved keys.** A site that uses `Ctrl+Alt+digit` loses those keys in One window, as today.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Does the window's close button hide the group and keep every profile running, or stop only the active profile? | Hide the group, and keep every profile running (D6). |
| Q2 | May the Windows live check (L4) open profile windows on the desktop of the Windows build host? The engine checks there run headless. | Answered on 2026-12-18: "Yes". L4 ran there. |
| Q3 | May the engine release with `setOneWindow` be published for Linux, Windows and macOS? | Answered on 2026-12-18: "I want to test here first". A Linux test host runs the build of CI run 50235443975 with main `98620b0`; the release waits for the user's test. |

### 3.7 Live results

| Run | Date | Result |
|---|---|---|
| Engine checks, Linux | 2026-12-18 | CI engine-build run 50235443975 at `8859501`: the 7 gating checks pass, `one_window_bar` included. |
| Engine checks, macOS | 2026-12-18 | Mac build host at `8859501`: `profile_bar`, `one_window_bar`, `every_method`, `tab_lifecycle`, `close`, `minimized` and `desktop_presence` pass headless. `one_window_bar` and `desktop_presence` pass with real windows. |
| Engine checks, Windows | 2026-12-18 | Windows build host, release build at `8859501`: `profile_bar`, `one_window_bar`, `every_method`, `tab_lifecycle` and `close` pass headless. A run with real windows needs a private desktop, which `one_window_bar` does not have yet. |
| L1, KDE with X11 engines | 2026-12-18 | 46 of 54 steps pass with the engine of run 50235443975. The 8 other steps are listed below the table. |
| D8 menus, KDE with X11 engines | 2026-12-18 | Engine of run 50235443975. The launch menu (302 by 72 px), the right menu (262 by 138 px) and the hover card (282 by 136 px) each open in an engine bubble over the page. The page keeps 1200 by 693 px and gets no resize event. One profile window stays on the desktop. Escape, a page click and a pointer leave close them. The hover card does not change the active window. |
| L3, GNOME Wayland | 2026-12-18 | A private headless gnome-shell on the GNOME Linux host. Every step shows one profile window. A click on a tab and `Ctrl+Alt+2` switch and take the focus. The agent launch keeps the person's window in front. Close, Show profiles, minimize and restore work. The three person launches through the API took no focus: the test gave no person input before them. |
| L4, Windows 11 | 2026-12-18 | 74 of 74 steps pass on the signed-in desktop of the Windows build host, with a private core at main `98620b0` and the engine at `8859501`. See the paragraph below the table. |
| L2, L5 | 2026-12-18 | Not run. |

In L1 each step showed one profile window with the app id and one taskbar entry. A switch by
click, by key and while maximized kept the geometry. Minimize, restore, close, Show profiles, the
running badge and the four docks worked. The agent launch never took the front, and its screenshot
off the desktop answered 200. The 7 geometry steps after the maximize step compare with the bounds
before it, and they meet the restore limit of 3.5. The pixel comparison of A4 differs only in the
frame color of each profile, and both frames show Chrome's buttons. Each engine took about 320 MiB
PSS, of which the bar renderer took about 9 MiB.

L4 repeats the L1 steps with Windows window commands, a mouse click on the real taskbar button for
the restore, and the taskbar buttons read through UI Automation after each step. Each step with a
window on the desktop showed one taskbar button, `Appid: antidetect-lw-profiles`, named
"Chromium - 1 running window", while four engines ran. A close left no taskbar button. The bar
keys, a tab click, the taskbar restore, maximize, Show profiles, the running badge and the four
docks kept one window at the same geometry, and D9 held on each dock. A member off the desktop
answered an agent screenshot and drew 34 animation frames in one second. Each engine took about
240 MiB private memory. The window was 1000 by 600 px, inside the claimed screen.

The first L1 run found two engine bugs, both fixed. A key in the bar view did not reach the browser
shortcuts. A member that left the desktop moved 16 by 10 px at each return on KWin. The D8 run found a
third: the right menu opened at the right edge of the bar, and its bubble was clipped to about 50 px
wide. Its arrow now follows the half of the bar that holds the anchor.

## 4. Amendments

| ID | Amendment (user, YYYY-MM-DD) |
|---|---|
| A1 | One taskbar icon for the group instead of one per profile window (user, 2026-12-17: "instead of 10 icons (each window - icon), it show 1 there"). |
| A2 | The running badge of the home screen shows the group with its bar (user, 2026-12-17: "clicking in antidetect on "running" badge brings window without sidebar"). |
| A3 | Minimize and restore keep the group whole: no lost icon, no lost tray entry, no profile window grouped under the main app icon (user, 2026-12-17). |
| A4 | Every profile window of the group has the same window buttons (user, 2026-12-17: "1 tab has these icons [...] - one these"). |
| A5 | The group's taskbar icon is the browser icon with the number of profiles, and a group of one shows its profile icon (user, 2026-12-18: "I propose for one-window have icon like chrome + some number instead of profile icon there in the bottom? when its separated it becomes single icon"; a group of one: "Its own profile icon"). |
| A6 | After the mode goes off, each window shows its own profile icon (user, 2026-12-18: "when separation is done , 1 window is left with box icon, not browser icon"). |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | Each normal window of a member shows the bar on its dock side, 40 px high at the bottom or top and 200 px wide at the left or right, beside the page. | Engine checks of 3.3, and L1. | merged |
| D2 | At most one member is on the desktop. The others are off it, and their pages keep drawing. | Core tests of 3.3, and L1. | merged |
| D3 | A switch gives the new member the bounds and state of the old one, shows it, then takes the old one off. | A core test of the call order, and L1. | merged |
| D4 | The group has one taskbar, panel or switcher entry: one app id per group size on Linux, `antidetect-lw-profiles` on Windows. | L1 and L4. | merged |
| D5 | Minimize, restore, maximize, move and resize use the window's own controls. The core keeps no minimize or geometry state of the group. | Core tests, and L1. | merged |
| D6 | Each close path of 2.6 hides the group and stops no profile. Show profiles and the running badge bring it back. | Core and engine checks, and L1. | merged |
| D7 | On Linux in One window, every member window draws Chrome's frame and buttons with the classic theme, whatever the profile's theme. Separate windows keeps the profile's theme. | An engine check with a GTK theme profile, and L1. | merged |
| D8 | The launch menu, the right menu and the hover card open in a bubble over the page, and the page gets no resize. | Engine and UI tests, and L1. | merged |
| D9 | `outerWidth`, `outerHeight`, `screenX` and `screenY` leave the bar out on each dock side. | An engine check per dock side. | merged |
| D10 | The bar view is no CDP or automation target, gets no extension, keeps no history or cookie in the profile, and reaches the core with no proxy. | Engine checks of 3.3. | merged |
| D11 | A visible agent launch in One window starts off the desktop as a tab behind. No agent call switches the group. | Core tests, L1 and L3. | merged |
| D12 | The tabs, menus, switch keys, dock setting and mode change work as 2.12 says. | UI and core tests, and L1. | merged |
| D13 | The parts of 2.13 are gone from the shell, the core, the UI, the engine and the contract. | Read the tree at the base branch. | merged |
| D14 | A profile in a running window sync stays a separate window and shows under "In window sync". | A core test. | merged |
| D15 | An engine without `setOneWindow` keeps its profile separate and shows under "Needs a newer engine". | A core test with the fake engine switch. | merged |
| D16 | After a core restart, exactly one member is on the desktop, or none when the group was hidden. | A core test. | merged |
| A1 | The group shows one taskbar icon, whatever the number of members. | L1 and L4. | merged |
| A2 | The running badge of a member shows the group with that member and its bar. | A core test, and L1. | merged |
| A3 | After minimize and restore, the group has its one entry, the tray item works, and no member joins the main app's entry. | L1. | merged |
| A4 | Two members with different theme settings show the same window buttons. | L1 with one GTK theme profile and one classic profile. | merged |
| A5 | On Linux the group's one taskbar entry shows the browser emblem with the member count, the count follows joins and leaves, and a group of one shows its profile icon. | A core test of the app id per group size, a unit test of the entries, and a KDE check on the laptop. | merged |
| A6 | After the mode goes off, every former member has its own profile entry and icon, also a window that was shown in the group. | The engine check of `_KDE_NET_WM_DESKTOP_FILE`, and the KWin window list on the laptop. | merged |
| R1 | `engine-ipc.md`, `docs/architecture.md` and the MCP tool text describe the new behavior. | Read the documents. | merged |
| R2 | L1 passes in a private KDE session with X11 engines. | The run log with the KWin window list per step. | merged |
| R3 | The engine release with `setOneWindow` builds on Linux, Windows and macOS and passes the engine checks of 3.3. | CI and build host logs. | merged |
