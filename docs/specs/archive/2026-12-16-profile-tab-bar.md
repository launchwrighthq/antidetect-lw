# One-window mode with a profile bar

Date: 2026-12-16
Status: implemented - audit 23 of 23 at main 8de5ad78b on 2026-12-17; the frame (A9) and the fixed KDE strip (A10) landed at 31993f1, released in engine 636f7af and app 37e3039

Status note: the first build is on local `main` at 15c0a64. The macOS keys and the GNOME token
were missing there, and A6 and A7 add them. At a change to One window, the active tab is the profile
that agents and the app last focused, because the core cannot read which window is in front.
L2 on 2026-12-16 found two GNOME limits that no client can change. GNOME places the bar and the
profile windows itself and keeps no window above, so the bar can sit under a profile window (D2).
GNOME also gives each new window the focus and then refuses to give it back, so an agent's visible
launch takes the front there (D6). The user accepted both limits and skipped a GNOME Shell extension (A8).
After a try on a KDE Plasma host, the user asked for a frame instead of a loose strip (A9). D12 to D17
replace D2, the screen placement of D4, D10 and A1.

Each running profile is a free window today. Five profiles give five overlapping windows, and a
switch means a search through the desktop panel. This spec adds a second window mode. In the mode
One window, a bar at the bottom of the screen shows each profile on screen as a tab. All profile
windows share the space above the bar, so one profile shows at a time. The mode Separate windows
keeps today's behavior and stays the default.

Each profile stays its own engine process, with its own fingerprint and proxy. Agents keep the
hidden display, and they keep driving many profiles at the same time. A profile behind the active
one keeps running, so an agent can work in it while the person works in another.

1. **Window mode.** A setting chooses Separate windows or One window.
2. **Profile bar.** In One window, a bar at the bottom shows one tab per profile on screen, with
   its colour, name, proxy country, state and an agent mark.
3. **One place.** Every profile window takes the space above the bar. A switch raises one window.
4. **Agents.** Hidden launches stay hidden. An agent never raises a window or changes the active
   tab.

![The whole screen in One window mode](assets/2026-12-16-profile-tab-bar/screen.svg)

![Today, the setting, the menus and the bar states](assets/2026-12-16-profile-tab-bar/states.svg)

## 1. Scope and current behavior

### 1.1 What the user asked

> ## Isolated tabs, profile per tab Is there a way to launch normal chrome window where each tab
> behaves like separate profile, is it doable?

> Switching faster, fewer windows on screen and many accounts in one window So what would you
> suggest?

> Lets build step 1, show me example locally how it will look before full build

> - Ok I like bottom task bar
> - Add this as optional mode in settings, either run in windows as before, or one window like this
> - It should still allow agents to run in hidden mode + do many tabs at the same time
>
> Analyze write a final spec

> Idk what you did, but it doesn't work like I want: When 1 window opens in windowed mode, you see
> window with attached bottom bar. Also allow to reposition it: side, top, bottom , like "Inspect
> element in browser". It doesn't live separately from window, it attaches to 1 window and I see
> here like one icon which I open and it opens all windows. The strip can not live itself without
> windows. When I collapse chrome window it collapses the strip? or maybe the strip is a frame and
> has its own close/minimize?

> 1. yes 2. yes 3. yes 4. all + windows + mac. go ahead, commit merge push rebuild all

(2026-12-15 and 2026-12-16.) Step 1 is the bar of the reply to the second message. Step 2, one app
window that streams the active profile, is not part of this spec (1.5). "Bottom task bar" puts the
profile bar at the bottom of the screen (A1).

### 1.2 Acting accounts

The person at the desktop, and agents over MCP and CDP. No site account and no proxy account takes
part. Checks use local test profiles and local pages only.

### 1.3 Current implementation (local `main` `f743078`)

| Area | Implemented | Gap |
|---|---|---|
| Window bounds | Engine IPC `getWindowBounds` and `setWindowBounds` (`contracts/src/engine-ipc.md`). Window sync arranges windows with them (`app/core/src/sync/windowArrange.ts`). | No command activates a window. |
| KDE Wayland placement | A KWin script places windows by `linuxWindowClass` (`app/core/src/sync/kwinPlacement.ts`, `kwinScript.ts`). | It sets the geometry only. |
| Agent focus | `focus_profile` and `POST /api/profiles/:id/focus` pick the target of later MCP calls. They raise no window. | None. This spec keeps it. |
| Agent display | `launch_profile` takes `display` `visible` or `hidden`. Hidden runs on a private screen (hidden display spec). | None. This spec keeps it. |
| Covered windows | A covered engine window draws and takes agent input. A minimized one on Wayland got no frame until the draw lock of 2026-12-10, and a screenshot of it can still fail with `no_frame`. | Decides D5. |
| Agent mark | A tile shows `CDP open` or `CDP in use` from `profile.cdp` (`app/ui/src/screens/ProfileTile.tsx`). | The bar reuses it. |
| Settings | `app/core/src/settingsStore.ts` keeps key and value settings, such as `bulkLaunchConcurrency`. Settings has a Profiles section. | No window mode. |
| Shell | Tauri opens one webview window, `main` (`app/shell/src-tauri/src/lib.rs`). | No second window. |

### 1.4 Related specs

| Earlier spec | Relation |
|---|---|
| `docs/specs/archive/2026-12-15-stop-all-restore-running.md` | The bar menu calls the same Stop all. |
| Window synchronizer spec 2.10, D12 | The bar reuses the placement path. A profile in a running sync keeps the sync placement (2.11). |
| Hidden display spec D7 | Unchanged. A hidden profile gets no tab (D6). |
| `docs/specs/2026-12-10-agent-windows-without-frames.md` | D5 avoids the minimized state that spec worked around. |

### 1.5 Exclusions

- One app window that streams the active profile (step 2). The user asked for step 1 only.
- Several profiles inside one engine window.
- Hiding the profile windows from the desktop panel.
- Reordering tabs by drag.
- A bar per display.
- A change to hidden launches, agent tools or CDP.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | A setting `windowMode`, `separate` or `one-window`, in Settings, Profiles. The default is `separate` (2.2). | The user asked for an optional mode. | A plain on/off toggle: two named modes read clearer. |
| D2 | In `one-window`, the bar is a second shell window: frameless, 40 px high, the full width of the work area, at its bottom (2.3). | The user likes the bar at the bottom. It works with the app window minimized. | Tabs in the app head: the large app window must stay on screen. |
| D3 | One tab per profile with a window on screen, in launch order. States: launching, running, stopped by itself. A tab shows the agent mark while `profile.cdp` is open (2.4). | The bar shows what is on screen and who drives it. | Tabs for stopped profiles: the launch menu covers them. |
| D4 | Each profile window takes the work area minus the bar (2.5). | One place on screen, so a switch looks like a tab change. | Free placement: the windows overlap again. |
| D5 | A switch raises and activates the chosen window. The others stay behind it, never minimized (2.6). | A covered window keeps drawing, so agent work behind continues. | Minimize the others: a minimized window on Wayland stalls. |
| D6 | Agents: hidden launches stay hidden and get no tab. A visible agent launch opens behind the active tab. An agent call never raises a window or changes the active tab (2.7). | The person keeps control of the front window while agents run many profiles. | Agent launches take the front: they would take the person's keyboard. |
| D7 | The home button brings the app window to the front. | The app stays one click away. | Hiding the app: it holds the settings and the profile list. |
| D8 | `+` opens a launch menu of stopped profiles with search. The right menu holds Open home, Stop all, Use separate windows, and the list of hidden profiles (2.8). | The common actions stay on the bar. | A full profile list on the bar: the app has it. |
| D9 | Shortcuts `Ctrl+Alt+1` to `Ctrl+Alt+9`, `Ctrl+Alt+PageDown` and `Ctrl+Alt+PageUp`. The engine reserves them in `one-window` and reports them to the core (2.9). | A profile window has the focus, so only the engine sees the keys. | A global shortcut of the shell: Wayland gives no global shortcut to an app. |
| D10 | Each profile window keeps its desktop panel entry (2.10). | GNOME Wayland has no API to hide one. | Skip the panel now: it works on X11 and KDE only. |
| D11 | A change of the mode applies at once to the profiles that run (2.2). | No restart for a setting. | Apply at the next launch only: the screen would mix both modes. |
| D12 | The strip is the frame of one window group: the strip and the active profile window form one rectangle. The strip draws its own minimize, maximize and close buttons, and a drag on it moves the group (2.12). Replaces D2. | The user wants one window with an attached strip, like docked developer tools. | A strip pinned to the screen edge: it lives apart from the windows. |
| D13 | The group rectangle is the frame of record. The active profile window fills it minus the strip. A move or resize of the strip or of the active profile window moves the others with it (2.12). Replaces the screen placement of D4. | The group must behave as one window. | A fixed work-area place: the user cannot move or size the group. |
| D14 | A setting `profileBarDock`: `bottom` (the default), `top`, `left` or `right`, chosen from the bar menu and kept. Left and right give a vertical strip 200 px wide (2.12). Replaces A1. | The user asked for the sides of a docked inspector. | Bottom only: the user asked for all four. |
| D15 | The profile windows of the group have no taskbar, panel, Dock or window switcher entry. The strip window has the one entry (2.12). Replaces D10. | One icon opens the group. | One entry per profile: the user called it messy. |
| D16 | Minimize on the strip, or on a profile window, minimizes the group; a restore restores the strip and the active window. Close hides the group: the strip hides, the profile windows minimize, and the profiles keep running; the tray item Show profiles brings the group back. With no profile on screen, the strip does not show (2.12). | The strip cannot live without its windows, and agents keep working. | Close stops every profile: agents lose their work. |
| D17 | KDE Plasma, with Wayland or X11 engines: a KWin group script that stays loaded in One window. Windows: each profile window becomes an owned window of the strip. macOS: the core moves, sizes, minimizes and restores the profile windows after the strip, and the engines leave the Dock. GNOME keeps the limits of A8 (2.12). | Each desktop offers a different tool. | One cross-desktop path: Wayland lets no client place another's window. |

### 2.2 The window mode (D1, D11)

`windowMode` is a core setting in `settingsStore.ts`, saved in the database like
`bulkLaunchConcurrency`. Settings, Profiles shows it as two radio buttons with the hints of the
states board.

| Change | Effect |
|---|---|
| `separate` to `one-window` | The bar opens. Each profile window on screen gets a tab and the placement of 2.5. The window in front becomes the active tab. |
| `one-window` to `separate` | The bar closes. Every window stays where it is. |

### 2.3 The bar window (D2)

The shell opens a second webview window, `profile-bar`, that loads the bar route of `app/ui`. It
reads the same core state as the home screen. It sits at the bottom of the work area of the display
that holds the app window, and it has no panel entry. The profile windows end above it, so no
window covers it. Where the platform allows it, the bar also stays above other windows.

### 2.4 Tabs (D3)

| State | Tab |
|---|---|
| launching | A spinner in place of the avatar. |
| running | The avatar in the profile colour, the name and the proxy country flag. |
| stopped by itself | A red warning icon and a red name. A click relaunches the profile. The cross removes the tab. |

A tab of a profile with an open CDP endpoint also shows the `Agent` mark. A tab is 200 px wide.
More tabs shrink each tab to 120 px, and the flag and the mark go. Past that, arrows and a count of
the tabs out of view show. A hover card shows the group, the proxy with its latency, the device and
the shortcut. A person's launch becomes the active tab when its window shows.

### 2.5 Placement (D4)

The core places each profile window of the bar at the work area minus the bar, at launch and when
the mode turns on. It uses `setWindowBounds`. On KDE Plasma Wayland the KWin script places the
windows that the engine cannot place. On GNOME Wayland no client can place a window: the windows
take the size, the desktop picks the place, and the bar shows the `placement_unsupported` notice
once.

### 2.6 Switch and stop (D5)

A switch raises and activates the chosen window. The engine gets a new IPC command
`activateWindow`. On KDE Wayland the KWin script activates the window, because a Wayland client
cannot activate itself. On GNOME Wayland the bar passes the activation token of the click to the
engine (Q2). The other windows stay behind, at the same place, and keep drawing. The cross stops
the profile with the same core call as the stop button, and the tab to its left becomes active.

The GNOME path (A7): a click on a tab, a click in a menu and a key on the bar page first navigate to
`/__antidetect-shell/activation-token`. The shell refuses that navigation and asks GTK for an
`xdg_activation_v1` token, as a launcher does for an app it starts. It sends the token to the core
with `POST /api/profile-bar/activation-token`. The core passes it once, with `activateWindow`
`token`, and the engine activates its window with that token. A token older than 5 s is not used.
A refusal still shows the notice of A5.

### 2.7 Agents (D6)

| Case | Behavior |
|---|---|
| `launch_profile` with `display` `hidden` | As today: a private screen, no tab. The right menu lists the profile under "On the hidden display", and the bar shows the count. |
| `launch_profile` with `display` `visible` | The window takes the place of 2.5 behind the active tab. The core activates the active tab's window again after the new window shows. |
| An MCP call, CDP command or agent input on a profile behind | It runs at once. The window stays behind, and the active tab does not change. |
| `focus_profile` | As today: it picks the MCP target and raises no window. |
| A person shows a hidden profile from the app | It restarts visible (hidden display spec) and gets a tab. |

Agents can drive every running profile at the same time, on screen and hidden. Agent input runs
inside the engine and needs no window focus. A screenshot of a window behind works, because the
window is covered and not minimized.

### 2.8 Menus (D7, D8)

The launch menu lists stopped profiles, last used first, with a search field. A click launches the
profile on screen, and its tab becomes active. The right menu holds Open home, Stop all, Use
separate windows, and the profiles on the hidden display with their agent mark. A menu opens above
its button.

### 2.9 Shortcuts (D9)

| Keys | Action |
|---|---|
| `Ctrl+Alt+1` to `Ctrl+Alt+9` | Switch to tab 1 to 9. |
| `Ctrl+Alt+PageDown`, `Ctrl+Alt+PageUp` | Next and previous tab. |

In `one-window`, the engine handles these keys before the page, as retail Chrome does with its own
shortcuts. On macOS it takes them with a local event monitor of the browser process, with Control
and Option for Ctrl and Alt (A6). It sends an IPC event to the core, and the core switches. A page gets no key event for
them. In `separate`, the engine passes the keys to the page as today.

### 2.10 Panel entries (D10)

Each profile window keeps its own desktop panel entry in both modes.

### 2.11 Window sync

A profile in a running window sync keeps the sync placement. Its tab shows, and a switch to it
only activates it.

### 2.12 The frame (D12 to D17)

The group has one rectangle G. The strip takes 40 px of G on the dock side, or 200 px on the left
or right. The active profile window takes the rest. The other profile windows of the group take the
same place behind it, as D5 says. G starts as the work area of the display.

| Action | Effect |
|---|---|
| A drag on an empty part of the strip | The group moves. |
| A move or resize of the active profile window by its own frame | The strip and the other profile windows follow. |
| Maximize on the strip | G becomes the work area. A second click restores the earlier G. |
| Minimize on the strip, or on any profile window of the group | The strip and every profile window of the group minimize. |
| A click on the strip's panel entry | The group restores, with the active window in front. |
| Close on the strip | The strip hides, the profile windows minimize, the profiles keep running. The tray item Show profiles restores the group. |
| A dock side from the bar menu | The strip moves to that side of G and the active window takes the rest. The setting keeps it. |
| The last profile on screen stops | The strip hides. |

| Desktop | How the group stays together |
|---|---|
| KDE Plasma (Wayland or X11 engines) | A KWin script stays loaded while the mode is on. It knows the strip by its caption and the profile windows by their window class. It keeps the geometry, minimize state, stacking and `skipTaskbar` and `skipSwitcher` of the group. The core loads it again when the tabs, the active tab or the dock side change. |
| Windows | The engine makes each of its windows an owned window of the strip (`setWindowOwner` with the strip's window handle), so they minimize, restore and stack with it and have no taskbar button. The core moves and sizes them after the strip. Windows destroys owned windows with their owner, so the shell sends `setWindowOwner` with no handle to each engine before it exits. |
| macOS | The engine leaves the Dock (`setTaskbarPresence`). The core moves, sizes, minimizes and restores the profile windows after the strip (`setWindowBounds`, `setWindowState`), and the strip comes to the front with the active window. |
| GNOME | No client can place or group another's windows. The bar stays as A8 accepts. |

On KDE the strip window keeps the full menu thickness (480 px toward the inside of G) at all times
(A10). Only the strip and an open menu or card draw. The rest of the window is transparent, and its
input region lets each click through to the profile window under it. A menu or the hover card then
changes no window geometry: the page sends the shell the new input region, and the shell sets it at
once. The KWin group script alone places and sizes the strip window, and the shell never resizes it
there (`placement: "desktop"` in the bar window state). On the other desktops the window grows for a
menu as before (`placement: "shell"`).

## 3. Delivery and validation

### 3.1 Migration and configuration

1. A settings migration adds `windowMode` with the value `separate`.
2. No env key and no infrastructure change.
3. The engine change (`activateWindow`, the reserved keys) needs an engine release and a new app
   build. The fake engine gets the same command and event first.

### 3.2 Documentation

- `contracts/src/engine-ipc.md`: `activateWindow` and the shortcut event.
- `docs/architecture.md`: the window mode, the bar window and the placement path.
- The MCP tool text of `launch_profile`: in One window, a visible launch opens behind the person's
  active profile.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Default | A fresh install has `windowMode` `separate`, and a launch opens no bar. |
| Mode change | `separate` to `one-window` places the running windows and opens the bar. Back to `separate` closes it and moves nothing. |
| Placement | Each profile window of the bar gets the work area minus 40 px at its bottom. |
| Switch | The chosen window gets `activateWindow`. No window gets minimized. |
| Agent launch | A visible `launch_profile` keeps the active tab, and the active window is activated again. |
| Agent call | An MCP call on a profile behind changes no active tab and sends no `activateWindow`. |
| Hidden | A hidden launch gets no tab and shows in the right menu and the count. |
| Shortcut | In `one-window`, the fake engine sends the key event and the core switches. In `separate` the page gets the key. |
| Stopped by itself | An engine exit keeps the tab in state stopped. A click relaunches. |

The gate is `bash tools/verify.sh`. The spec page renders with `ah spec render`.

### 3.4 Live qualification

- **L1. KDE Plasma Wayland.** In a private KDE session, five local profiles in One window, two of
  them driven by a test agent. Switch by click and by shortcut. The agent takes screenshots and
  types in a profile behind. A screenshot shows one window above the bar, and the agent log shows
  no failed call.
  Result on 2026-12-16: pass, run 5 of 5. The run used a private `kwin_wayland --virtual` session
  of 1600 x 1000, the real engine 159.0.8154.58 (local build with this change), the core of this
  branch and the shell built in a Debian container. Three profiles launched by the person, two by
  an agent and one hidden. KWin reported the bar at 0,960 1600 x 40, kept above, with no panel
  entry, and each profile window at 0,0 1600 x 960 with its panel entry. A click on tab 1, then
  `Ctrl+Alt+2` and `Ctrl+Alt+PageDown` in the profile window, each moved the front window. The
  agent calls on the two profiles behind and the hidden one all answered 200, and no agent call
  moved the front window. The right menu grew the bar window to 215 px. Runs 1 to 4 found three
  defects, now fixed: the KWin scripts ran before the Wayland window showed, an agent window took
  the front, and the bar window stayed 200 px high. The run also found that the agent `type` tool
  drops the first one or two characters in every profile, the hidden one included, so this mode
  does not cause it.

  Rerun on 2026-12-16 with A6 and A7 on `main` at e436b79: the same steps pass in three runs. The
  bar now asks the shell for an activation token at each tab click, and KWin gave one each time.
  A menu stayed shut in two earlier runs because the test moved the pointer in one jump; with
  pointer moves in steps it opened in every run. The bar page now also sends its height requests
  one at a time.
- **A6 check on macOS.** On 2026-12-16 a clean build of `main` at e436b79 on the Mac build host (699 s)
  passes the `profile_bar` check of `verify_automation_mac.py`. A real Control+Option key press
  cannot run there: no process on the Mac build host has the right to post key events.
- **L2. GNOME Wayland.** The same run on a GNOME Linux host (GNOME 50). It records the placement and the
  answer of Q2.

  Result on 2026-12-16, in a private headless `gnome-shell` on the GNOME Linux host, with the real
  engine of `main` and the shell of this branch. The test engine ran with `--no-sandbox`, because
  Ubuntu there blocks the sandbox of a binary with no AppArmor profile; that changes no window rule.
  A click on tab 1 of the bar and `Ctrl+Alt+2` in a profile window each brought the chosen profile
  to the front, in every run. A switch with no fresh token, 6 s after the last input, was refused,
  so the token path is what makes the switch work on GNOME. GNOME put the bar in the middle of the
  screen and kept it under the profile windows, and the core showed `placement_unsupported`. An
  agent's visible launch took the front. A token from the person's window did not help, and an
  engine started with an invalid `XDG_ACTIVATION_TOKEN` still took the focus, so the build has no
  workaround for it. The run also found that the core ended when its host probe engine died, and
  that fix is on `main`.
- **L3. Windows.** The same run. It records that a covered window still draws for the agent.

- **R3. The frame on KDE with X11 engines.** Result on 2026-12-16: pass, 17 of 17 steps, in a private
  `kwin_wayland --virtual --xwayland` session of 1600 x 1000 with an installed release engine
  (`--ozone-platform=x11`), the core and the shell of the branch `one-window-frame`. The strip has the
  one panel entry and the profile windows none. A move of the strip moves the windows; a resize of the
  active window moves the strip and the other window; minimize from the strip or from a profile window
  minimizes the group, and show restores it; close hides the strip and minimizes the windows while the
  profiles run; maximize fills the screen and restore returns to the earlier place; each dock side
  puts the strip on that side; no strip shows with no profile. Two defects of the first run are fixed:
  the shell pinned the strip's length, so KWin could not resize it, and the restore after a maximize
  kept the frame shadow of an X11 engine.
- **Fixes after the release, 2026-12-17.** The user reported three defects on KDE. The active profile
  window could sit over the strip, because KWin raises a clicked window after `windowActivated`. The
  running badge of a closed group showed the window with no strip. The strip shared the panel icon of
  the main window. Fixes: the group script watches the stacking order of the members, the raise route
  shows the group, and the strip takes the Wayland app id `antidetect-lw-profiles` with a hidden
  desktop entry of that id. Check in a private KWin with a calculator beside the group: pass, 10 of 10
  steps.
- **D17 on Windows and macOS.** Result on 2026-12-16 and 2026-12-17, from the release builds. Windows
  engine at 2ab0bf5, built on the Windows build host: the `window_group` check passes
  (`setWindowOwner`, `setTaskbarPresence`, `setWindowState`), with 22 of 24 checks passing; the two
  others are the known `human_click` flake and `two_finger_touch`, which passes 2 of 2 alone. macOS
  engine at 63ca53c, built on the Mac build host: 47 and 32 checks pass, `window_group` among them,
  headless and windowed. The Linux engine at 636f7af compiles in CI and passes its gating checks
  (run 50069846535; its attach step fails because the release is attached by hand). The engine
  release 636f7af and the app of 37e3039 are published.
- **A10. Menus with no geometry change on KDE.** Result on 2026-12-17: pass, 5 of 5 steps, in the same
  private session. A KWin script logged each strip geometry. Through four hover cards, four menu
  heights and three launch menus opened with a click on the + button, the strip window kept one
  geometry, 0,520 1600 x 480, with no change event. The launch menu drew above the strip. A click on
  the transparent part activated the profile window under it. The run before the fix showed the defect
  that the user saw as flicker: the shell resized the strip itself, to the full screen width and
  downward off the screen, against the KWin script.

L3 has not run.

### 3.5 Risks

- **Activation on Wayland.** A Wayland client cannot raise itself. KDE has the KWin script. GNOME
  needs the activation token of the bar click (Q2).
- **Placement on GNOME Wayland.** Mutter picks the place of each window. Same-size windows can
  still land at different places.
- **Covered windows on Windows and macOS.** Chrome can mark a covered window as occluded. A page
  then sees `visibilityState` `hidden`, as in retail Chrome. The agent screenshot takes the capture
  lock of the draw-lock spec, and L3 checks it.
- **Reserved keys.** A site that uses `Ctrl+Alt+digit` loses those keys in One window.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Are `Ctrl+Alt+1` to `9` and `Ctrl+Alt+PageDown` / `PageUp` the right keys? | Answered 2026-12-16: yes (A4). |
| Q2 | On GNOME Wayland, may a switch only raise when the activation token works, and else show a notice once? | Answered 2026-12-16: yes (A5). |

## 4. Amendments

| ID | Amendment (user, YYYY-MM-DD) |
|---|---|
| A1 | The profile bar sits at the bottom of the screen (user, 2026-12-16: "I like bottom task bar"). |
| A2 | One window is an optional mode in Settings beside the old behavior, Separate windows (user, 2026-12-16). |
| A3 | Agents keep the hidden display and keep driving many profiles at the same time (user, 2026-12-16). |
| A4 | The switch keys are `Ctrl+Alt+1` to `9`, `Ctrl+Alt+PageDown` and `Ctrl+Alt+PageUp` (user, 2026-12-16: "Ok"). |
| A5 | On GNOME Wayland a failed activation shows a notice once (user, 2026-12-16: "ok"). |
| A6 | macOS takes the switch keys too: build the macOS key hook now (user, 2026-12-16: "Build it now"). |
| A7 | On GNOME Wayland the click's activation token goes from the bar to the engine (user, 2026-12-16: "Build the token path"). |
| A9 | The strip becomes the frame of one window group: own minimize, maximize and close, one taskbar icon, dock side bottom, top, left or right, close hides the group and the profiles keep running, on KDE, Windows and macOS (user, 2026-12-16: "1. yes 2. yes 3. yes 4. all + windows + mac"). |
| A10 | No flicker when a menu or the hover card opens or closes, and the strip stays attached to the group: on KDE the strip window never resizes for a menu (user, 2026-12-17: "fix flickering its visible on recording why", and "I dont want this window bar to be always on screen"). |
| A8 | On GNOME the limits of the Status note stay: the bar can sit under profile windows and away from the bottom, and an agent's visible launch takes the front. No GNOME Shell extension is built for them (user, 2026-12-16: "1. ok", "2. skip"). |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | Settings, Profiles offers Separate windows and One window. Separate windows is the default and behaves as before. | A UI test, a core test and a fresh install. | merged |
| D3 | The bar shows one tab per profile on screen, in launch order, with the states of 2.4 and the agent mark. | UI and core tests with the fake engine. | merged |
| D4 | Each profile window of the bar takes the work area minus the bar. | A core test of the bounds, and L1. | merged |
| D5 | A switch raises and activates the chosen window and minimizes no window. The cross stops the profile. | A core test with the fake engine, and L1. | merged |
| D6 | Hidden launches stay hidden and get no tab. A visible agent launch opens behind the active tab. No agent call raises a window or changes the active tab. | Core tests of 3.3, and L1. | merged |
| D7 | The home button brings the app window to the front. | A shell check. | merged |
| D8 | The launch menu and the right menu work as 2.8 says. | UI tests. | merged |
| D9 | In One window, the shortcuts of 2.9 switch tabs and the page gets no key event for them. In Separate windows the page gets them. | A fake engine test, and L1. | merged |
| D11 | A change of the mode applies at once, as 2.2 says. | A core test and L1. | merged |
| A2 | Separate windows stays available and unchanged. | The UI test of D1 and the existing launch tests. | merged |
| A3 | While the person works in one profile, an agent drives two other profiles on screen and one hidden profile with no failed call. | L1 agent log. | merged |
| A6 | On macOS in One window, the engine takes the switch keys of 2.9 before the page and reports them; in Separate windows the page gets them. | The macOS engine builds; a check on the Mac build host, or the reason it cannot run there. | merged |
| A7 | On GNOME Wayland a switch from the bar passes a fresh activation token from the shell through the core to `activateWindow`, and the engine activates with it. | Core and shell tests of the token path, an engine build, and L2 on a GNOME Linux host. | merged |
| D12 | The strip is the frame of the group: its own minimize, maximize and close buttons, and a drag on it moves the group. | UI tests, a shell check and R3. | merged |
| D13 | A move or resize of the strip or of the active profile window moves the others; maximize fills the work area and restores. | Core tests and R3. | merged |
| D14 | The dock side is bottom, top, left or right from the bar menu, kept in `profileBarDock`, with a vertical strip on the left and right. | UI and core tests, and R3. | merged |
| D15 | The profile windows of the group have no taskbar, panel, Dock or switcher entry, and the strip has one. | R3 on KDE; the engine checks of `setWindowOwner` and `setTaskbarPresence`. | merged |
| D16 | Minimize, restore and close act on the whole group as 2.12 says; close keeps the profiles running and the tray brings the group back; no strip shows with no profile on screen. | Core and shell tests, and R3. | merged |
| D17 | The group works on KDE with Wayland and X11 engines, on Windows and on macOS by the means of 2.12. | R3 on KDE; Windows and macOS engine builds and their checks, or the reason a check cannot run. | merged |
| A10 | On KDE a menu or the hover card opens and closes with no change of the strip window geometry and no gap frame; the strip keeps the group's width and its outer edge; a click outside the strip and the open element reaches the profile window. | Core, shell and UI tests, and a run in a private KWin that logs each strip geometry and clicks through the transparent part. | merged |
| R1 | `engine-ipc.md`, `docs/architecture.md` and the `launch_profile` text describe the new behavior. | Read the documents. | merged |
| R2 | L1 passes in a private KDE Plasma Wayland session. | A screenshot and the run log. | merged |
| R3 | In a private KDE session with X11 engines: the group moves, resizes, minimizes, restores, hides and shows as one window, on each dock side, with one panel entry. | A screenshot per dock side and the run log. | merged |
