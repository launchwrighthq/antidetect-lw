# Hidden display: profiles on an invisible screen

Date: 2026-11-21
Status: implemented - 20 of 20 rows done, landed as `feat(core): launch a profile on a hidden display`

An agent drives a profile through the HTTP API and the MCP server. Today every launch opens a
browser window on the user's desktop, so agent work covers the user's screen. Headless Chrome and
Xvfb hide the window but change the GPU fingerprint. This spec delivers:

1. **Hidden launch.** `POST /api/profiles/:id/launch` with `{"display": "hidden"}` runs the
   profile on a private screen that no person sees. The engine draws on the same GPU as a visible
   launch, on both GPU backends.
2. **Display state.** The profile list and the focus route report whether a running profile is
   visible or hidden. The focus route never shows a hidden profile.
3. **Show.** `POST /api/profiles/:id/show` and a Show button on the tile restart a hidden profile
   visible, with its cookies and tabs.

## 1. Scope and current behavior

### 1.1 What the owner asked

A profile does all its work on an invisible screen, so the user of the machine does not see its
window. The owner chose a truly invisible screen.

The constraints: no headless Chrome, no
Xvfb, the real GPU, a screen size that matches the device, both backends, the `display` field on
the launch route, the display in `GET /api/profiles`, a working `screenshot`, and a Show action
that restarts the profile visible and keeps its cookies.

Two answers of the owner add these rules:

- The HTTP API launches hidden profiles. No MCP launch tool is needed.
- `/focus` on a hidden profile does not show it or restart it visible. It returns the state, or
  an error code that a caller can read.
- A launch with no `display` field keeps today's behavior (visible), so a current caller keeps
  working with no change.

### 1.2 Acting accounts

The caller is a script. It starts, focuses and stops profiles over HTTP and drives a running
profile over MCP. The target host runs Linux with a KWin compositor and can have an iGPU that
drives the display and a discrete GPU that renders on demand. No live case in this spec uses a
real account.

### 1.3 Current implementation (local `main`)

| Area | Implemented | Gap |
|---|---|---|
| Launch route | `app/core/src/httpApi.ts` posts `/api/profiles/:id/launch` with no body to `CoreApi.launchProfile`. | No display choice. |
| Engine spawn | `app/engine-host/src/engineHost.ts` spawns the engine with the core's environment, so the window goes to the user's `WAYLAND_DISPLAY`. | No private screen. |
| GPU backends | `engineCommand.ts` picks `default` (ANGLE on GL ES) or `vulkan`. `vulkanDriver.ts` keeps Vulkan on the GPU that drives a connected display. | Nothing pins a compositor to a GPU. |
| Window size | `app/core/src/profileWindow.ts` sizes the first window from the device screen. | No screen of that size exists for a hidden launch. |
| Profile list | `ProfileSummary.tileStatus` is `idle`, `launching`, `running` or `paused`. | No display field. |
| Focus route | `POST /api/profiles/:id/focus` sets the focused session for MCP calls. It moves no window. | Its reply holds only `id`. |
| UI tile | `app/ui/src/screens/ProfileTile.tsx` shows the status chip and Launch or Stop. | No hidden state, no Show. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| `docs/specs/2026-11-20-agent-control-real-engine.md` section 2.12 (focus route) | The focus reply adds `display`. The route still moves no window. |
| `docs/specs/2026-11-20-agent-control-real-engine.md` section 2.13 (tabs) | No change. Tab tools work the same in a hidden session. |

### 1.5 Exclusions

- No MCP launch tool. The consumer launches over HTTP only.
- No headless Chrome and no Xvfb for a profile launch.
- No GNOME, Windows or macOS hidden display in this spec (Q1).
- No move of a live window between screens. Show restarts the engine.
- No stored per-profile display preference. Each launch names its display.
- No "Launch hidden" control in the app UI (Q2).

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | A hidden launch starts one private `kwin_wayland --virtual` per session, then the engine on its socket (2.2). | KWin is on the host, renders to memory and opens no window. | Headless Chrome and Xvfb change the GPU fingerprint. One shared compositor cannot give each device its own screen size. |
| D2 | The engine runs with `--ozone-platform=wayland` on the private compositor, on both backends (2.3). | Measured: both backends draw on the GPU at 60 frames per second there. | Xwayland inside the private compositor: the probe failed to start there, and it adds a process. |
| D3 | The compositor sees only the DRM nodes of the display GPU, through `bwrap` (2.3). | The engine takes the compositor's GPU. KWin picks the first render node it opens, which can be the discrete GPU node. | `KWIN_DRM_DEVICES`: the virtual backend ignores it. A Mesa-only `__EGL_VENDOR_LIBRARY_FILENAMES`: KWin's EGL failed and the engine fell back to software compositing. |
| D4 | The private screen is the device screen, grown to fit the first window, at scale 1 (2.4). | `window.screen` and the viewport stay those of a visible launch. | `--scale` set to the device pixel ratio: the engine reported a pixel ratio of 1 and a doubled screen. |
| D5 | The display of a session lives in the session manager. A launch with no `display` is visible (2.5). | The display ends with the session. The consumer keeps working with no change. | A stored per-profile display: the consumer chooses per launch. |
| D6 | Show stops the hidden engine and launches it visible on the same profile folder (2.6). | A Wayland window cannot move to another compositor. The folder keeps cookies and tabs. | Mirroring the private screen into a desktop window: the user then sees an image, not a window. |
| D7 | The focus route keeps its meaning and adds `display` to its reply (2.5). | A caller needs a focus that never shows a hidden profile. | A focus that restarts a hidden profile visible. |
| D8 | The compositor runs with a private session bus and private `XDG_CONFIG_HOME` and `XDG_CACHE_HOME` (2.2). | Measured: KWin writes `kwinoutputconfig.json` and `kglobalshortcutsrc`. The user's desktop config must not change. | The user's config folder. |
| D9 | The engine gets `WAYLAND_DISPLAY` as the absolute socket path and no `DISPLAY` (2.2). | With no `WAYLAND_DISPLAY`, Chrome opens `wayland-0`, the user's desktop. | Inheriting the core's display variables. |
| D10 | A host with no `kwin_wayland`, `bwrap` or `dbus-daemon`, or a host that is not Linux, refuses a hidden launch with `display_unavailable` (2.7). | The caller reads one error code and the missing tool. | A silent fallback to a visible launch: a window would cover the user's work. |
| D12 | Every stop of a real engine on Linux and Windows first calls the engine's `close` method and waits 5 s for the exit. SIGTERM, then SIGKILL, stay the fallback (2.6). | Measured: a SIGTERM exits in 0.04 s and loses the cookies of the last 30 s, for a visible restart too. Show and "log in visibly, then work hidden" need those cookies. | SIGTERM to the browser alone: the cookie was still lost. macOS keeps the app running with no window, so there the signal stays. |
| D11 | A hidden launch needs `--password-store=basic` in the core engine args, which visible launches also get. Without it, the launch refuses with `display_unavailable` (2.7). | The private bus has no keyring, so a hidden engine keeps the cookie key in the basic store. A visible launch with KWallet writes cookies that a hidden launch cannot decrypt. | The user's session bus for the engine: a portal or a wallet prompt would open on the user's desktop. |

### 2.2 The private compositor (D1, D8, D9)

A hidden launch runs these steps before the engine starts:

1. Find the display GPU with `displayGpuVendor()` (`app/engine-host/src/vulkanDriver.ts`). Map
   it to its `/dev/dri/cardN` and `/dev/dri/renderDN` nodes through `/sys/class/drm`.
2. Make a run folder for the session in the per-user socket folder
   (`$XDG_RUNTIME_DIR/antidetect-lw`, mode 0700). It holds the private `config` and `cache`
   folders and the compositor log.
3. Start a private session bus with `engine/build/private-bus.conf` semantics: no service
   activation, no desktop variable.
4. Start the compositor:

   ```
   bwrap --dev-bind / / --tmpfs /dev/dri --dev-bind <card> <card> --dev-bind <render> <render> -- \
     kwin_wayland --virtual --no-lockscreen --no-global-shortcuts --no-kactivities \
       --socket antidetect-hidden-<id> --width <W> --height <H>
   ```

   Its environment has no `DISPLAY`, no `WAYLAND_DISPLAY` and no `DBUS_SESSION_BUS_ADDRESS` of the
   user. It has the private bus, `XDG_CONFIG_HOME` and `XDG_CACHE_HOME`.
5. Wait for the socket `$XDG_RUNTIME_DIR/antidetect-hidden-<id>`, 10 s at most. On timeout, stop
   the compositor and fail the launch with `display_failed` and the last log lines.
6. Start the engine with `WAYLAND_DISPLAY=<absolute socket path>`, the private bus,
   `--ozone-platform=wayland`, and no `DISPLAY`. Every other switch is that of a visible launch.

The compositor stops after the engine exits, for every cause: a stop, a crash, a failed launch,
a core shutdown. When the compositor dies first, the engine loses its display and exits, and the
session ends as an engine exit does today. The private bus and the run folder go with the
compositor.

### 2.3 The GPU (D2, D3)

The engine draws on the GPU of the compositor it connects to. KWin's virtual backend takes the
first render node it can open. On a host with an iGPU that drives the display and a discrete GPU,
that can be the discrete node, while the desktop and the host probe use the iGPU. `bwrap` gives the compositor a `/dev/dri` with only the display
GPU's two nodes. The engine itself keeps the full `/dev/dri`. The vulkan backend keeps its
`VK_LOADER_DRIVERS_SELECT` filter.

Measured on a Linux host with an iGPU and a discrete GPU, page `file://` blank:

| Launch | GPU that renders WebGL | WebGL values | WebGPU adapter | Frames per second |
|---|---|---|---|---|
| Hidden, default, compositor unpinned | discrete GPU | differ from the host probe | none | 60 |
| Hidden, default, compositor pinned | iGPU | equal the host probe | none | 60 |
| Hidden, vulkan, compositor pinned | iGPU | equal the host probe | the iGPU | 60 |

The pinned hidden rows report GPU compositing `enabled`. The headless vulkan probe form reports
`disabled_software` and WebGL `enabled_readback`, so the hidden launch is closer to a visible one
than the probe form. The discrete render node with the iGPU compositor, and the iGPU node with
the discrete compositor, both gave no WebGL context.

### 2.4 Screen size (D4)

The output width is the larger of `screen.width` and the first window width. The output height
is the larger of `screen.height` and the first window height. `profileWindow()` gives the first
window size: `availWidth` by `availHeight` for a desktop device, and `screen.width` by
`availHeight` plus the browser frame for a mobile device. The scale is 1. The engine spoofs the
device pixel ratio and the `screen` values from the device config, as on a visible launch.

Measured 2026-11-21: a 1920 by 1080 output gave `screen` 1920 by 1080 and an outer window of 1920
by 1080. A screenshot through the automation endpoint returned a 1920 by 993 page.

### 2.5 The API (D5, D7)

| Route | Body | Result |
|---|---|---|
| `POST /api/profiles/:id/launch` | none, `{}` or `{"display": "visible"}` | Today's visible launch. Reply `{sessionId, display: "visible"}`. |
| `POST /api/profiles/:id/launch` | `{"display": "hidden"}` | Hidden launch. Reply `{sessionId, display: "hidden"}`. |
| `POST /api/profiles/:id/launch` | another `display` value | 422, code `invalid_display`. |
| `POST /api/profiles/:id/launch` | any, profile running | 409, code `already_running`, with `display` of the running session. |
| `POST /api/profiles/:id/focus` | none | 200 `{id, display}`. A hidden profile stays hidden. 409 `not_launched` when idle. |
| `POST /api/profiles/:id/show` | none | See 2.6. |
| `GET /api/profiles`, `GET /api/profiles/:id` | none | Each summary adds `display`: `"visible"` or `"hidden"` while a session runs, `null` otherwise. |

The MCP tools do not change. A tool call on a hidden profile works as on a visible one, the
`screenshot` tool included.

### 2.6 Show (D6)

| Profile state | Show does |
|---|---|
| Running hidden | Stops the session, waits for the engine to exit, then launches visible on the same profile folder. Reply `{sessionId, display: "visible"}`. |
| Running visible | Nothing. Reply `{sessionId, display: "visible"}` of the running session. |
| Idle | Launches visible. |
| Launching or being deleted | 409, as a launch. |

A stop first calls the engine's `close` method, which shuts the windows as a person does, so the
browser writes its cookies and its session (D12). `--restore-last-session` reopens the tabs. When
the visible launch fails after the stop, the reply is the launch error and the profile is idle.

The app tile shows a running hidden profile with the status chip "Running" and a second chip
"Hidden". Its foot holds Show next to Stop.

### 2.7 Unsupported hosts (D10, D11)

A hidden launch fails with 422, code `display_unavailable`, in these cases. The message names the
gap. A visible launch on such a host works as today.

| Gap | Message names |
|---|---|
| The host is not Linux | the platform |
| `XDG_RUNTIME_DIR` is not set | the variable |
| No `kwin_wayland`, `bwrap` or `dbus-daemon` on `PATH` | the tool |
| No display GPU in `/sys/class/drm` | the missing GPU |
| `ANTIDETECT_ENGINE_ARGS` lacks `--password-store=basic` | the switch |

A core that runs with `--password-store=basic` shares one cookie key between its visible and hidden
launches.

### 2.8 Tile mockup

The board script `docs/specs/assets/2026-11-21-hidden-display-boards.py` draws the target. The
Today picture is a headless capture of the shipped tile with `display: "visible"`. That branch of
the tile markup does not change. The Built picture is the same capture with `display: "hidden"`.

| Today | Target | Built |
|---|---|---|
| ![A running visible tile: status chip, Stop](assets/2026-11-21-hidden-display/today-tile-running.png) | ![The board: a visible and a hidden running tile, pins on the Hidden chip and Show](assets/2026-11-21-hidden-display/tile-running.svg) | ![The built hidden tile: Hidden chip, Stop and Show](assets/2026-11-21-hidden-display/built-tile-running-hidden.png) |

| Element | Component | Note |
|---|---|---|
| "Hidden" chip | `Chip` of `app/ui/src/ui/layout.tsx`, tone `neutral` | Shown when `tileStatus` is `running` and `display` is `hidden`. |
| Show button | `Button` of `app/ui/src/ui/Button.tsx`, `secondary`, size `sm` | Next to Stop. It raises `onShow`; `ProfileList` posts `/show` and re-reads the list. |
| Eye glyph | New `eye` entry in `app/ui/src/ui/icons.tsx` | The kit had no glyph for "show". It uses the 16-unit grid and the 1.5 px stroke. |
| Status chip, Stop, overflow menu | Unchanged | A visible running tile has no new element. |

## 3. Delivery and validation

### 3.1 Migration and configuration

1. No database migration. The display lives in the session manager.
2. No new core config key. The core finds `kwin_wayland` and `bwrap` on `PATH`.
3. The contracts gain `LaunchDisplay = "visible" | "hidden"`, `display` on the launch reply and
   on `ProfileSummary`, and the error codes `invalid_display`, `already_running`,
   `display_unavailable` and `display_failed`.

### 3.2 Documentation

- `docs/architecture.md`: the hidden launch, the compositor lifecycle, the GPU pin, the show
  route and the focus reply.
- `app/ui` copy: the "Hidden" chip and the Show button.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Launch body | No body and `{"display":"visible"}` give the visible command; `{"display":"hidden"}` gives the hidden one; another value gives 422 `invalid_display`. |
| Hidden command | The compositor runs under `bwrap` with only the display GPU nodes, a private bus and private config folders. The engine gets the absolute `WAYLAND_DISPLAY`, `--ozone-platform=wayland` and no `DISPLAY`. |
| Output size | Desktop and mobile device configs give the output sizes of 2.4. |
| Lifecycle | After a stop, a crash of the engine, a failed launch and `stopAll`, no compositor process and no run folder remain. A compositor exit ends the session. |
| Profile list | `display` is `hidden`, `visible` or `null` per session state. |
| Focus | A hidden profile's focus reply holds `display: "hidden"` and starts no process. |
| Show | Hidden: one stop, then one visible launch on the same folder. Visible: no process change. Idle: one visible launch. |
| Unsupported host | No `kwin_wayland`, no `bwrap`, or `process.platform` not `linux`: 422 `display_unavailable` naming the gap. |
| Engine check | `engine/build/verify-automation.sh <chrome> --hidden` runs the automation checks on a private compositor, both backends. |

The gate is `bash tools/verify.sh`. The page renders with `ah spec render`.

### 3.4 Live qualification

- **L1. Hidden agent run on a Linux host.** The core with the real engine launches a test profile
  hidden, on each backend. An agent navigates to a local page, takes a screenshot, uploads a file
  with `set_input_files`, and stops. The core's own `WAYLAND_DISPLAY` is a decoy private
  compositor that stands for the user's desktop. Evidence: the upload result, and the count of
  connections to the decoy socket, which must not grow during the hidden session.
- **L2. Fingerprint match.** The self-test of a hidden launch passes. Its WebGL renderer, WebGL
  parameters, extension lists and WebGPU adapter equal the host probe record of the same backend.
  `screen` equals the device config.
- **L3. Show keeps the session.** A hidden test profile sets a cookie on a local page. Show
  restarts it visible on a private desktop; the cookie and the tab are there.

No live case uses a real account.

Measured on a Linux host with the local engine, two throwaway profiles (a Windows desktop device
on the vulkan backend and an Android device on the default backend), local page only:

| Case | Desktop device | Mobile device |
|---|---|---|
| Hidden launch, `display` in the summary, focus reply | 200, `hidden`, `{id, display: "hidden"}` | same |
| Second launch while running | 409 `already_running`, `display: "hidden"` | same |
| Navigate, screenshot | status 200, PNG returned | same |
| `set_input_files` | page read `upload.txt:22` | same |
| Self-test | score 100, config consistency pass | same |
| `screen` and pixel ratio in the page | 1920 by 1080, 1 | 412 by 915, 2.625 |
| Show, then the summary | 200 `visible`, `visible` | same |
| Compositors and run folders after stop | none | none |

| Show case (mobile device, 3 s after the cookie) | Result |
|---|---|
| Connections to the decoy desktop: idle, during hidden, after Show | 1, 1, 4 |
| Connections to the hidden compositor during the hidden session | 4 |
| Tab after Show | the local page, restored |
| Cookie after Show, before the D12 fix | lost, also on a visible stop and launch |
| Cookie after Show, with the D12 fix | `hiddenlive=1` |

`verify-automation.sh --hidden`: default backend 52 passed and 4 skipped, local engine. Vulkan backend: every check passed and 4 skipped, on a build with the `frame_recorder.cc`
fix below. Before that fix, `load_state` timed out on vulkan: a subframe navigation that finished
after its page was replaced stayed in the pending set. The skipped checks need X11 window state:
`page_focus`, `long_gesture_hold`, `covered_window` and `one_window_lane`.

### 3.5 Risks

- **The engine opens on the user's desktop.** A wrong `WAYLAND_DISPLAY` makes Chrome fall back to
  `wayland-0`. The core sets the absolute path, checks the socket before the engine starts, and a
  check asserts the engine environment.
- **The compositor changes the user's desktop config.** It runs with private config and cache
  folders and a private bus. A check asserts the environment.
- **Another GPU after a driver or cable change.** `displayGpuVendor()` runs at each launch. The
  self-test and the host probe catch a mismatch.
- **Memory.** Each hidden session adds one compositor process and its resident memory.
- **KWin changes its flags.** The core reads the exit code and the log. `display_failed` carries
  the last log lines.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Does a GNOME host (no `kwin_wayland`) need hidden launches? It would use `gnome-shell --headless --virtual-monitor`. | No. A GNOME host refuses with `display_unavailable`. |
| Q2 | Does the app UI need a "Launch hidden" control? | No. Hidden launches come from the API; the UI shows the state and Show. |

## 4. Amendments

| ID | Amendment |
|---|---|
| | None yet. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| R1 | A launch with no body, `{}` or `{"display":"visible"}` behaves as today and replies `display: "visible"`. | Core route tests. | merged |
| R2 | `{"display":"hidden"}` starts a private compositor and the engine on it; another value gives 422 `invalid_display`. | Core and engine-host tests. | merged |
| R3 | The hidden compositor runs with a private bus, private config and cache folders, and only the display GPU's DRM nodes. | Engine-host command and environment test. | merged |
| R4 | The hidden engine gets the absolute `WAYLAND_DISPLAY`, `--ozone-platform=wayland`, no `DISPLAY`, and otherwise the switches of a visible launch. | Engine-host command test. | merged |
| R5 | The private screen has the size of 2.4 at scale 1. | Unit test with a desktop and a mobile device. | merged |
| R6 | No compositor process or run folder outlives its session after a stop, an engine crash, a failed launch or a core shutdown; a compositor exit ends the session. | Engine-host lifecycle tests. | merged |
| R7 | `GET /api/profiles` and `GET /api/profiles/:id` report `display` per session state. | Core route test. | merged |
| R8 | The focus route on a hidden profile replies `{id, display: "hidden"}` and starts or stops no process. | Core route test. | merged |
| R9 | A launch of a running profile gives 409 `already_running` with its `display`. | Core route test. | merged |
| R10 | Show restarts a hidden profile visible on the same profile folder, is a no-op on a visible one, and launches an idle one visible. | Core tests. | merged |
| R11 | A host that is not Linux, or lacks `kwin_wayland` or `bwrap`, refuses a hidden launch with 422 `display_unavailable` naming the gap. | Core test with a stubbed host. | merged |
| R12 | The tile shows a running hidden profile with a "Hidden" chip and a Show button that calls the show route. | UI component test. | merged |
| R13 | The engine automation checks pass on a private compositor on both backends. | `verify-automation.sh --hidden` output on a Linux host with KWin. | merged |
| R14 | A hidden agent run navigates, takes a screenshot and uploads a file, and adds no window to the user's desktop. | L1 evidence. | merged |
| R15 | A hidden launch's self-test passes and its GPU values equal the host probe record of the same backend. | L2 evidence. | merged |
| R16 | Show keeps the profile's cookies and tabs. | L3 evidence. | merged |
| R17 | `docs/architecture.md` describes the hidden launch, the show route and the focus reply. | Doc review. | merged |
| R19 | A stop of a real engine on Linux asks the engine to close its windows first, so a cookie set 3 s before the stop is there at the next launch. | Engine-host test and the L3 table. | merged |
| R20 | `readLoadState` reports idle after a subframe navigation that finished after its page was replaced. | `verify-automation.sh --hidden --backend vulkan` passes `load_state`. | merged |
| R18 | A hidden launch refuses with 422 `display_unavailable` when the core engine args lack `--password-store=basic`. | Engine-host test. | merged |
