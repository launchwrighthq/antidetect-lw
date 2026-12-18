# Agent display setting and a live move between hidden and visible

Date: 2026-12-16
Status: implemented - 20 rows done, audited at main ccd9f837b; the core holds `liveMove.ts` and the engine holds `desktop_presence.cc`.

An agent launch opens a window on the desktop of the person unless the agent asks for the hidden
display. A hidden profile runs on a private screen, so Show has to restart the browser. The restart
loses an open form or a login popup. It also changes values that a page can read, such as the
refresh rate and the window size. This spec delivers:

1. **Agent display setting.** Settings chooses Hidden, Auto or Visible for agent launches. Hidden
   is the default.
2. **Live move.** A running profile leaves the desktop and comes back with no restart. The page,
   its forms and its connections stay.
3. **Same values.** A page reads the same values before, during and after a move, and it gets no
   event from the move.
4. **Agent tools.** In Auto, an agent shows a profile when it needs the person, then hides it again.

## 1. Scope and current behavior

### 1.1 What the user asked

> Making hidden the default for agents. [...] Make this option configurable in Settings
>
> 1. Default display for agents: hidden, can be set to visible and "auto" - its when agent does on
>    hidden and then moves back to visible? or something like that

> 1. Can we make running profile move between displays
> 2. Make sure no values change when they move

> 1. do test
> 2. write spec
> 3. /lw-goal-spec

> - send agents and build it asap
> - meanwhile doing tests
>
> This need to be tested too: a desktop smaller than the profile's window, a real 144 Hz monitor,
> GNOME, Windows and macOS.

(2026-12-16.)

### 1.2 Acting accounts

The person at the desktop, and agents over MCP and HTTP. No site account and no proxy account takes
part. Every check uses a test profile and a local page.

### 1.3 Current implementation (local `main` `a37f1c5`)

| Area | Implemented | Gap |
|---|---|---|
| Agent launch | `displayArgument` in `app/mcp/src/profileToolHandlers.ts` gives `visible` with no argument. | No setting. |
| Hidden launch | `app/engine-host/src/hiddenDisplay.ts` starts a private `kwin_wayland --virtual` and the engine on it. | Linux with KWin only. |
| Show | `CoreApi.showProfile` stops the engine and launches it visible. | Open forms and popups go. |
| Hide | None. | A visible profile cannot leave the desktop. |
| Window system | A Linux service can run visible profiles with `--ozone-platform=x11`. A hidden launch always runs on Wayland. | A switch changes the window system too. |
| Refresh rate | `requestAnimationFrame` follows the monitor. | 144 Hz visible and 60 Hz hidden on one machine. |
| Reduced motion | `prefers-reduced-motion` reads the desktop setting of the host. | It differs between the desktop and the private screen. |
| Settings | `app/core/src/settingsStore.ts` holds key and value settings. | No agent display. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| `docs/specs/2026-11-21-hidden-display.md` D1 | The private screen stays for a host with no desktop session. A host with a desktop session uses the live form (D3). |
| `docs/specs/2026-11-21-hidden-display.md` D6 | Show moves the running window. The restart stays as the fallback (D9). |
| `docs/specs/2026-11-21-hidden-display.md` D10 | Windows, macOS and GNOME get a hidden display through the live form. |
| `docs/specs/2026-12-10-agent-windows-without-frames.md` D4 | That row rejects a `show_profile` tool. D8 adds it, for Auto. |
| `docs/specs/2026-12-10-agent-windows-without-frames.md` Q2 | Answered: `launch_profile` follows the setting. |
| `docs/specs/archive/2026-12-16-profile-tab-bar.md` D6 | A hidden profile has no tab. A live Show adds the tab and makes it active, and a live Hide removes it. `show_profile` is the one agent call that takes the front, and only in Auto. |

### 1.5 Exclusions

- A change of the default of `POST /api/profiles/:id/launch`, the Python client or the Node client.
  They stay `visible`.
- An automatic show when an agent goes quiet. A slow agent looks the same as a finished one.
- A live picture of a hidden profile in the app.
- A hidden display for a profile on a server with no desktop session, beyond what exists today.
- A move of one window of a profile. A move takes every window of the profile.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | The setting `agentDisplay` is `hidden`, `auto` or `visible`. The default is `hidden` (2.2). | The user chose hidden as the default and asked for the three values. | A per-profile setting: the user asked for one in Settings. |
| D2 | An explicit `display` argument of `launch_profile` wins over the setting (2.2). | It is a default. | A forced setting: an agent could not follow "open it on my screen". |
| D3 | The engine takes its windows off the desktop in place. The process, the page and the GPU stay (2.3). | A restart loses page state and changes values. | A Wayland proxy between the engine and the desktop: Linux only, and more code. A streamed picture of the private screen: input lag and no native menus. |
| D4 | While off the desktop, the engine keeps drawing at the same rate and the page stays visible and focused as it was (2.3, 2.4). | An agent works in it. | The stock hide: the page reads `hidden` and stops. |
| D5 | The page refresh rate comes from the device and stays fixed for the session (2.5). | The monitor rate leaks, and it differs off the desktop. | The monitor rate. |
| D6 | `prefers-reduced-motion`, and its client hint, come from the device config (2.5). | The desktop setting of the host leaks. | The host setting. |
| D7 | A page keeps its size when the desktop gives its window less space. The page draws scaled until the person resizes the window (2.6). | A size change at the move is a value change. | A resize at the move. |
| D8 | Two agent tools, `show_profile` and `hide_profile` (2.7). | Auto needs an agent that decides when the person must see the window. | A guess by the core. |
| D9 | An engine without the live move keeps today's path: the private screen, and Show with a restart (2.8). | Old engine versions stay installed. | A refusal of every hidden launch on an old engine. |
| D10 | The new default ships only with an engine release that holds D3 to D7. | Otherwise each profile changes its values once, when it goes hidden. | The setting first. |

### 2.2 The setting (D1, D2)

`agentDisplay` is a core setting in `settingsStore.ts`, saved in the database. Settings, General
shows it below the MCP rows as a select with the label "Agent browser window".

| Value | Label | Hint | Agent launch with no `display` |
|---|---|---|---|
| `hidden` | Hidden | Agents work off screen. Press Show to see a profile. | Off the desktop. |
| `auto` | Auto | Agents work off screen and show the window when they need you. | Off the desktop. The agent may call `show_profile`. |
| `visible` | Visible | Agents open a window on your desktop. | On the desktop. |

A host that can give no hidden display opens such a launch visible. The tool reply then holds
`display: "visible"` and `displayReason` with the gap. The setting row shows the same reason. An
explicit `display: "hidden"` still fails with `display_unavailable`.

A bad value in `PATCH /api/settings` fails with 422 `invalid_setting`.

The board script is `docs/specs/assets/2026-12-16-agent-display-and-live-move-boards.py`.

| Today | Target |
|---|---|
| ![Settings General today](assets/2026-12-16-agent-display-and-live-move/today-settings-general.png) | ![Agent browser window, Hide and Show](assets/2026-12-16-agent-display-and-live-move/settings-and-tiles.svg) |

The row reuses `SettingRow` with a select. Hide is an item of `ProfileMenu`, which the tile and the
table share. The toasts reuse `useToasts`. No new component.

### 2.3 The live move (D3, D4)

The engine holds one state per browser process: on or off the desktop. The switch
`--antidetect-off-desktop` starts it off. The automation method `setDesktopPresence` with
`onDesktop` changes it, and replies with the new `onDesktop`.

| System | Off the desktop |
|---|---|
| Linux, Wayland | The window gives up its `xdg_toplevel`. The frame manager acknowledges frames with no commit. |
| Linux, X11 | The window is withdrawn. The client keeps its mapped state. The GPU process draws each frame and gives none to the X server, which paces a withdrawn window at about 57 frames per second. |
| Windows | The window is cloaked and leaves the taskbar and Alt+Tab. |
| macOS | The window is transparent, takes no mouse input and leaves Mission Control and the window cycle. The app has no Dock icon while every profile window is off. |

Every window of the profile follows the state: tabs windows, popups, menus, bubbles, permission
prompts and file dialogs. A window that opens while the state is off starts off the desktop, and a
native dialog waits for the return. On Linux two dialogs do not follow (Q3). An
open menu closes at a move. A bubble stays open.

A move changes no window activation inside the browser. A shown window comes to the front and takes
the focus, because a person asked for it. A window that `show_profile` shows comes to the front too.
A desktop can refuse the front. GNOME then puts the window behind the one in use, as it does for any
new window that no click opened.

The pointer leaves and enters a window when it goes and comes back. The page gets no mouse event from
that: the engine drops those crossings off the desktop and for 2 s after a move back.

### 2.4 What a page reads (D4)

A page gets no `focus`, `blur`, `resize`, `visibilitychange`, `freeze`, `pagehide`, media query or
screen change event from a move. `document.hasFocus()` keeps its value through the move. It changes
later, when the person clicks another window, as in any browser.

### 2.5 Values of the device (D5, D6)

| Field | Meaning | With no field |
|---|---|---|
| `screen.refreshRate` | The refresh rate of the device in Hz. | 60 |
| `media.prefersReducedMotion` | What the media query and `Sec-CH-Prefers-Reduced-Motion` read. | false |

The device catalog holds `refreshRate` per device, with its source. The engine host passes it as
`--antidetect-frame-rate`. The engine caps it at the fastest connected monitor when it starts, so a
page reads one rate on and off the desktop. With no monitor the cap does not apply.

### 2.6 A smaller desktop (D7)

A desktop can be smaller than the window of the claimed device. On the first placement after a
move, the engine keeps the page size and the outer window size that the page reads. It draws the
page scaled to fit, from the top left corner, as it already does for a page above the claimed
screen. The hold ends when the person resizes, maximizes or restores the window. The page then gets
a normal resize.

### 2.7 Tools, routes and controls (D8)

| Call | Result |
|---|---|
| `show_profile` (`profile`) | Moves the profile to the desktop. Returns `id`, `display`, `restarted`. |
| `hide_profile` (`profile`) | Moves it off the desktop. Returns `id`, `display`. |
| `POST /api/profiles/:id/show` | As today, live when the engine can. The reply adds `restarted`. |
| `POST /api/profiles/:id/hide` | New. Moves a running profile off the desktop. A hidden profile stays, with the same reply. |

| Case | Error |
|---|---|
| `show_profile` while `agentDisplay` is `hidden` | `show_not_allowed`. The message says that the person can press Show, or choose Auto in Settings. |
| `hide_profile` on a profile that no agent launched or showed | `not_agent_session`. A person opened that window. |
| A stop overtakes a show | `not_launched`. The profile stays stopped. |
| Either tool on a profile that does not run | `not_launched` |
| Hide on an engine without the live move | `engine_too_old`, with the version that has it. |
| Hide on a host with no hidden display | `display_unavailable` |
| The engine gives no answer in 10 s, or a wrong one | `display_failed`. The next show or hide asks the engine again. |

The app shows Show on a hidden running profile, as today. The overflow menu of a visible running
profile gets Hide. The summary of a profile, the running record and the restore set take the new
display after a move. A running window sync keeps its followers. The Python and Node clients get
`show` and `hide` on a running profile.

### 2.8 Which hidden form runs (D9)

| Host and engine | Hidden launch | Show |
|---|---|---|
| Desktop session, engine with the live move | Off the desktop, in place | Live |
| Desktop session on Linux with KWin, older engine | Private screen, as today | Restart |
| No desktop session (server, container) | Private screen, as today | `display_unavailable` |
| Other | Refused with `display_unavailable` | Not reached |

A desktop session is a `WAYLAND_DISPLAY` or `DISPLAY` in the core environment on Linux, and a
logged-in user session on Windows and macOS. The live form needs no `kwin_wayland`, `bwrap` or
`dbus-daemon`, and no `--password-store=basic`.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. No database migration. A missing `agentDisplay` row reads as `hidden`.
2. New optional device config fields, `screen.refreshRate` and `media.prefersReducedMotion`. A
   stored config with no field keeps working (2.5).
3. A new engine release for Linux, Windows and macOS. The release and the deploy wait for the
   user's word.

### 3.2 Documentation

`docs/architecture.md`, `contracts/src/engine-ipc.md`, `engine/channel.md`, `engine/README.md`, the
MCP tool descriptions and the two client READMEs.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Move loop | 20 moves off and back on a private desktop. No window stays on the desktop while off, and one is there after each return. |
| Page state | The same process and page. A half filled field, a counter and an open event stream live through the loop. |
| Values | About 45 values, such as screen, window, media queries, WebGL, WebGPU and canvas, equal before, off and on. |
| Events | The page log of 2.4 is empty after the loop. |
| Rate | A claimed rate reads within 5 percent on and off the desktop: 50 on a 60 Hz output, and 50, 90, 120 and 144 on a 144 Hz output. |
| Agent input off the desktop | A click, text, a scroll and a screenshot work. |
| New windows off the desktop | A select menu, a `window.open` popup, an extension popup and a file dialog stay off the desktop. |
| Drawing after a return | The page draws in each second after each of 12 returns, and a bubble that was open shows its content. |
| Fullscreen and maximize | Off the desktop and after the return, the page size is what the window gives. No page draws magnified. |
| Start off the desktop | No window appears. The first show changes no value. |
| Smaller desktop | A 1280 by 720 desktop and a larger claimed window. The page values stay. A resize by the person ends the hold. |
| App | Core, MCP, client and UI tests on the fake engine for each row of 2.2, 2.7 and 2.8. |

The gate is `bash tools/verify.sh`. The engine check is `desktop_presence` in
`engine/build/verify_automation.py`.

### 3.4 Live qualification

Each case runs on a private or virtual desktop where the system has one. None opens a window on a
desktop that a person uses without the person's word.

- **L1. KDE.** The engine on a private KWin, on Wayland and on X11, with both drawing backends.
- **L2. GNOME.** The engine on a headless GNOME Shell 50, with a virtual monitor at 60 and at
  144 Hz.
- **L3. Smaller desktop.** L1 and L2 on a 1280 by 720 output.
- **L4. Windows.** The engine on the Windows host.
- **L5. macOS.** The engine on the Apple silicon host.
- **L6. Real 144 Hz monitor.** One test profile on the GNOME machine's own desktop, with the
  person's word. BrowserStack cannot run a case: it offers its own browsers only.

### 3.5 Results

All runs are of 2026-12-16. The Linux engine is the CI build of `1cb2f28`. The rows of
`presence_probe.py` are the cases of 3.3.

| Case | Engine | Result |
|---|---|---|
| L1, KDE Wayland | `1cb2f28`, both backends | All 18 probe rows pass. |
| L1, KDE X11 | `1cb2f28`, both backends | All 18 rows pass with the restore limit of 3.6. |
| L1, product | `1cb2f28` | The app moves a running profile through the core: 24 of 24 checks on Wayland and on X11. |
| L1, older engine | the installed release | The fallback of 2.8: 17 of 17 checks. |
| L1, whole suite | `1cb2f28` | Headless 82 pass, 5 skip. Hidden on Vulkan 117 pass, 8 skip. Hidden on the default backend passes every check except the restore limit. |
| L2, GNOME | `1cb2f28` | Every check passes at 1920 by 1080 at 60 and 144 Hz, and at 1280 by 720, on Wayland and X11. |
| Rate | `b8e428f` | Claimed 60, 90, 120 and 144 on a virtual 144 Hz GNOME output: 16 of 16 within 5 percent. |
| L3, smaller desktop | `1cb2f28` | `smaller_desktop` passes on KDE and GNOME at 1280 by 720, on Wayland and X11. |
| L4, Windows | `e2c1f92` | The rows of R9 to R13, the 144 Hz rate run and the Windows desk rows pass, and `file_dialog` 10 of 10. `pickers` passes 3 of 3 once the check counts a held dialog that Windows keeps hidden with no move. Four rows skip, because the Windows desk takes no screenshot: `still_popup`, `page_fullscreen`, `window_maximize` and `larger_placement`. |
| L5, macOS | `1cb2f28` | 22 of 22 probe rows, 8 of 8 windowed checks, 10 of 10 headless checks. |
| L6, real 144 Hz monitor | `b8e428f` | A claim of 60 reads 59 to 60 frames per second, a claim of 120 reads 117 to 120 on the screen and 120 hidden. No value changed, and the page got no event. |
| Gate | `e2c1f92` | `bash tools/verify.sh` green at the landing on `main`. |

### 3.6 Risks

- **A window flashes on the desktop.** A new window maps before the state applies. The state is
  read inside the window's own show call, and the check counts windows.
- **A desktop crash or logout ends the browser.** The live form shares the desktop session. The
  private screen did not. A server keeps the private screen.
- **A restored window is a little larger on KDE with X11.** The check maximizes a window while it is
  hidden, shows it, hides it and shows it again. A restore then gives 12 by 22 pixels more than
  before (measured 2026-12-16). The moves change no size, and the page reads the size that the
  window has. GNOME, and KDE with Wayland, restore the exact size.
- **A native dialog escapes.** A portal file dialog is a window of another process. The agent
  upload path opens none. A dialog that a page opens while off is held until the move back.
- **A claimed rate above the monitor.** The cap of 2.5 gives the monitor rate.
- **Chromium moves the patched code.** `integrate.py` stops at a missing anchor.

### 3.7 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q3 | On Linux a native file dialog that is open at a hide stays on the desktop, because it is a window of another process. The screen share dialog of the desktop portal opens at once, also off the desktop. Is that right for the first version? | Yes. An agent uses neither, and the person who opened the dialog sees it. |
| Q2 | A window that another app fully covers reads `hidden` to its page on macOS. Off the desktop the page reads `visible`, so it gets one `visibilitychange`. Is that right? | Yes. An agent needs a page that runs. A window on the desktop that becomes uncovered gives the same event. |
| Q1 | May a test profile open on the GNOME machine's own monitor for L6, and on the Windows desktop for L4? | Answered 2026-12-16 by the user: yes to both (A2). |

## 4. Amendments

| ID | Amendment (user, 2026-12-16) |
|---|---|
| A1 | The smaller desktop, 144 Hz, GNOME, Windows and macOS are tested in this spec. |
| A2 | One test profile may open on the GNOME machine's own monitor and on the Windows desktop, for a few minutes. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| R1 | Settings holds `agentDisplay` with three values and the default `hidden`, and refuses another value with `invalid_setting`. | Core settings tests. | merged |
| R2 | The Settings screen shows the select of 2.2 with its hints, and the reason on a host with no hidden display. | UI test and a capture beside the board. | merged |
| R3 | `launch_profile` with no `display` follows the setting. An explicit `display` wins. A host with no hidden display opens visible and gives `displayReason`. | MCP and core tests. | merged |
| R4 | `show_profile` and `hide_profile` behave as 2.7, with each error code. | MCP and core tests. | merged |
| R5 | `POST /show` and `POST /hide` move a running profile live and report the display in the summary, the running record and the restore set. | Core route tests. | merged |
| R6 | The app offers Hide on a visible running profile and Show on a hidden one. | UI tests. | merged |
| R7 | The hidden form and Show follow the table of 2.8, the older engine included. | Core and engine-host tests. | merged |
| R8 | The Python and Node clients have `show` and `hide`. | Client contract suites. | merged |
| R9 | On Linux Wayland and X11, the move loop, page state, values and events of 3.3 pass. | `desktop_presence` on a compiled engine, and L1. | merged |
| R10 | Agent input and screenshots work off the desktop, and no new window reaches it. | `desktop_presence`. | merged |
| R11 | A start off the desktop shows no window, and the first show changes no value. | `desktop_presence`. | merged |
| R12 | The page rate equals the capped device rate on and off the desktop. | `desktop_presence` on a 60 Hz and a 144 Hz output. | merged |
| R13 | `prefers-reduced-motion` and its client hint follow the device config. | `desktop_presence` with reduced motion forced on the host. | merged |
| R14 | Each catalog device holds a refresh rate with a source. | Catalog checks. | merged |
| R15 | On a smaller desktop the page keeps its values, and a resize by the person ends the hold. | L3. | merged |
| R16 | The checks of R9 to R13 pass on GNOME. | L2 output. | merged |
| R17 | The checks of R9 to R13 pass on Windows. | L4 output. | merged |
| R18 | The checks of R9 to R13 pass on macOS. | L5 output. | merged |
| R19 | The documents of 3.2 describe the setting, the move and the new fields. | Doc review. | merged |
