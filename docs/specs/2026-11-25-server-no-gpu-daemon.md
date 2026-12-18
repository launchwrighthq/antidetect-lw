# Server daemon: a hidden launch with no GPU, and a container image

Date: 2026-11-25
Status: draft

Status note: built and proven on 2026-11-25. Three facts the build settled, narrower or wider than
the first text. First, a container shows the host GPU in `/sys/class/drm` but has no `/dev/dri` node,
so the no-GPU test also treats a node that `/sys` names but `/dev` lacks as no GPU (2.2). Second, the
software path uses no `bwrap` at all: the private bus runs `dbus-daemon` directly and the compositor
runs `kwin_wayland` directly, so the container needs no user namespace, no added capability and no
seccomp change (2.7). Third, the image strips the `CAP_SYS_NICE` file capability from `kwin_wayland`
(a non-root exec under `no_new_privs` fails otherwise) and installs `qt6-wayland` for the engine's Qt
UI (2.4). The hardware probe `verify-hardware.sh` forces the `gl-egl` ANGLE backend, so it needs a GPU
and does not run on a no-GPU host; `verify-spoof.sh` gained a WebGL limit and extension check that
proves the same on a no-GPU host (2.3, R8).

A server host can run the core on a Linux machine with no GPU and no `/dev/dri`, under Docker
Compose, with several client containers that share one core daemon. Two things block that today. A hidden launch needs a display GPU and refuses a host that has none. The
daemon ships only as an Electron app, binds `127.0.0.1`, and has no container image. This spec
delivers:

1. **A hidden launch with no GPU.** On a host with no DRM render node, `POST /api/profiles/:id/launch`
   with `{"display": "hidden"}` draws in software. The WebGL and canvas surfaces still answer from the
   device profile, so the page sees the profile's unmasked vendor, renderer, limits and extensions,
   never `SwiftShader` or `llvmpipe`. A host with a GPU keeps today's behaviour.
2. **A server container image of the core daemon.** The image holds Node 22, the core daemon, the
   pinned Linux engine, the software compositor and base fonts. `ANTIDETECT_HOST` lets the daemon
   listen on `0.0.0.0` inside the container. `ANTIDETECT_DATA_DIR` sits on a mounted volume, and the
   process runs as a non-root user with no privileged mode. `GET /api/health` answers `ok` only when
   the engine can launch.

## 1. Scope and current behavior

### 1.1 What the user asked

The owner asked for profiles on Linux servers with no GPU and no `/dev/dri`, run by Docker Compose,
with one daemon for several clients. Two needs follow.

1. **A hidden launch on a host with no GPU.** On a host with no DRM render node, the hidden launch
   draws in software. The WebGL and canvas surfaces keep answering from the device profile (patches
   0005 and 0006). The repository's own checks prove it in an environment with no GPU, such as a
   container without `/dev/dri`. A host with a GPU keeps today's behaviour.
2. **A server container image of the core daemon.** It holds Node 22, the core daemon, the pinned
   Linux engine, the compositor and the fonts the profiles need. `ANTIDETECT_HOST` lets the daemon
   listen on `0.0.0.0:4765`, and the default stays `127.0.0.1`. `ANTIDETECT_DATA_DIR` sits on a
   mounted volume. The process runs as non-root with no privileged mode. The docs name each
   capability or seccomp setting and the shared-memory size. `GET /api/health` answers `ok` when the
   engine can launch. A build script tags the image by version and prints its digest.

### 1.2 Acting accounts

The caller is a client service. It launches, drives and stops profiles over the HTTP API under
`/api` and the Python client `antidetect_client`. It reaches the daemon by its Compose service name
on port 4765. The host is a Linux machine with no `/dev/dri`. Several client containers can share
one daemon container. No live case in this spec
uses a real account.

### 1.3 Current implementation (before this spec)

| Area | Implemented | Gap |
|---|---|---|
| No-GPU detection | `displayGpuNodes()` (`app/engine-host/src/displayGpuNodes.ts`) returns `null` when no card has a render node. | A null then refuses the launch. |
| Hidden launch refusal | `hiddenDisplayTools()` (`hiddenDisplay.ts`) throws `HiddenDisplayUnavailableError` with "no display GPU ... in /sys/class/drm". | No software path. |
| Compositor command | `compositorCommand()` pins the display GPU's two DRM nodes with `bwrap --dev-bind`. | Needs nodes that a no-GPU host lacks. |
| Engine command | `buildRealEngineCommand()` keeps the GPU on; `onWayland()` adds `--ozone-platform=wayland`. | No software-GL switch for a no-GPU host. |
| WebGL and canvas spoof | Patches 0005 and 0006 report vendor, renderer, parameters, extensions and seeded noise from the device profile. `verify-spoof.sh` proves it headless with `--disable-gpu --enable-unsafe-swiftshader`. | Not proven through the hidden launch on a no-GPU host. |
| Daemon entry | `app/core/src/main.ts` reads `ANTIDETECT_DATA_DIR`, `ANTIDETECT_PORT`, `ANTIDETECT_ENGINE_DIR`, `ANTIDETECT_ENGINE_PATH`, `ANTIDETECT_ENGINE_ARGS`. | It never reads a bind host; `resolveConfig` defaults `host` to `127.0.0.1`. |
| Bind host | `resolveConfig()` (`config.ts`) takes `input.host`. | No env var sets it. |
| Health route | `GET /api/health` returns `{status: "ok", engine}` always (`httpApi.ts:244`). | It does not check that an engine can launch. |
| Engine store | `tools/engine-install.sh <version> --target linux-x64` fetches `engine-v<version>` from `launchwrighthq/antidetect-lw` into `<store>/<version>/`. | No container bakes it. |
| Container image | `app/team-server/deploy/Dockerfile` ships the team server only. | No image ships the core daemon or the engine. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| `docs/specs/2026-11-21-hidden-display.md` D10 (a host with no display GPU refuses with `display_unavailable`) | A host with no DRM render node no longer refuses. It renders the hidden launch in software. The other refusal reasons stay (not Linux, no `XDG_RUNTIME_DIR`, no compositor tool, no `--password-store=basic`). |
| `docs/specs/2026-11-21-hidden-display.md` 2.3 (the GPU pin) | A no-GPU host skips the `bwrap` DRM pin and runs the compositor and engine in software. A host with a render node keeps the pin. |
| `docs/specs/2026-11-22-engine-version-updates.md` (the engine store, `tools/engine-install.sh`) | The container bakes one pinned Linux engine into a store folder outside the data volume. |
| `docs/specs/2026-11-23-fingerprint-consistency.md`, hardware-leaks (patches 0005, 0006; `ClaimedParameter`) | No change. The spec proves the same override holds on a no-GPU host. |

### 1.5 Exclusions

- No change to a host with a GPU. The pinned-GPU hidden launch stays exactly as it is.
- No headless Chrome for a profile launch. The no-GPU path keeps a real Wayland compositor, so the
  window, the user-agent and the ozone platform match a GPU hidden launch.
- No WebGPU on a no-GPU host in this spec. A profile with a `webgpu` block reports the software
  adapter the engine finds, or none (Q1).
- No push to origin and no push of the image to a registry.
- No orchestration of the client containers. This spec ships the daemon image; Compose is the
  consumer's.
- No Windows or macOS server image.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | When `displayGpuNodes()` returns `null`, the hidden launch takes a software path instead of refusing (2.2). A host with a render node keeps today's pinned-GPU path. | A server host can lack `/dev/dri`. The branch point is the one signal that already splits the two hosts. | A new config flag: the host state already tells the two apart, and a flag drifts from the hardware. |
| D2 | The software path starts `kwin_wayland --virtual` with no `bwrap` GPU pin, and forces software rendering with `KWIN_COMPOSE=Q` and Mesa `llvmpipe` (2.2). | It reuses the compositor, lifecycle and screen-size code of the GPU path, so one launch flow serves both. | A second compositor (weston, cage) for the no-GPU host: two flows to keep. It stays the measured fallback if KWin cannot start without a render node. |
| D3 | On the software path the engine draws WebGL with ANGLE SwiftShader (`--disable-gpu --enable-unsafe-swiftshader`), and keeps `--ozone-platform=wayland` (2.3). | SwiftShader gives a software WebGL context with no GPU, as `verify-spoof.sh` already uses. | A GPU switch with no GPU: the engine gets no context and the page loses WebGL. |
| D4 | Patches 0005 and 0006 are unchanged. `getParameter` reports the profile's claimed vendor, renderer, limits and extensions through `ClaimedParameter`; the `min(host, claim)` clamp limits only internal draw validation (2.3). | The page reads the profile on every host, so it never sees SwiftShader or `llvmpipe`. | A new no-GPU override: the override already answers from the profile. |
| D5 | The container runs `app/core` `src/main.ts` on Node 22 directly, not the Electron shell (2.4). | The shell opens a window; a server has no display. The daemon is the one process the consumer needs. | The Electron shell in the container: it needs a desktop and ships megabytes the server never runs. |
| D6 | `main.ts` reads `ANTIDETECT_HOST` and passes it to `resolveConfig`. The default stays `127.0.0.1`; the container sets `0.0.0.0` (2.5). | Client containers reach the daemon by service name, which needs a non-loopback bind. The default keeps a desktop daemon on loopback. | Always `0.0.0.0`: a desktop daemon would then listen on the network. |
| D7 | The pinned Linux engine sits in a baked store at `ANTIDETECT_ENGINE_DIR=/opt/antidetect/engines`, outside the data volume (2.4). | A mount at `<dataRoot>` hides a store under it. A separate path keeps the engine after a volume mount. | The engine under `<dataRoot>/engines`: the volume mount would hide it, and every host would re-fetch it. |
| D8 | `GET /api/health` answers `200 {status: "ok"}` only when a usable engine resolves, else `503 {status: "degraded"}` naming the gap (2.6). | The consumer waits for `ok` before it sends work, so `ok` must mean the engine can launch. | The always-`ok` route: a client would send a launch that fails. |
| D9 | The container runs as a non-root user with no privileged mode. The engine uses its user-namespace sandbox through a documented seccomp profile, or `--no-sandbox` where the kernel blocks unprivileged user namespaces (2.7). | The task forbids privileged mode and asks for the sandbox cost. | Privileged mode: it drops the isolation the container is for. |
| D10 | The image bakes the font store at `ANTIDETECT_FONT_STORE=/opt/antidetect/fonts`, outside the data volume (2.4, A1). | A server host then runs every OS's devices with no manual step. A path outside `/data` survives the volume mount, as D7 does for the engine. | The store on the mounted volume: every new host needs a 1.9 GB copy by hand. |

### 2.2 The software compositor (D1, D2)

`hiddenDisplayTools()` reads `host.gpuNodes()` once, then checks the node exists in `/dev`. A
container shows the host GPU in `/sys/class/drm` but has no `/dev/dri` node, so a node that `/sys`
names but `host.exists` does not find is also no GPU. A null result, or a named node that `/dev`
lacks, takes the software path. The result splits the two paths.

| Host | Compositor command and environment |
|---|---|
| A render node exists (GPU) | Today's command: `bwrap --dev-bind / / --tmpfs /dev/dri --dev-bind <card> <card> --dev-bind <render> <render> -- kwin_wayland --virtual ...`. Unchanged. |
| No render node (no GPU) | `kwin_wayland --virtual --no-lockscreen --no-global-shortcuts --no-kactivities --socket <name> --width W --height H`, with no `bwrap` and no DRM bind. The environment adds `KWIN_COMPOSE=Q`, `LIBGL_ALWAYS_SOFTWARE=1`, `GALLIUM_DRIVER=llvmpipe`, on top of the private bus and the private `XDG_CONFIG_HOME`, `XDG_CACHE_HOME` and `XDG_STATE_HOME`. |

Every other step stays as the hidden-display spec sets it: the private session bus, the private config,
cache and state folders, the socket wait of 10 s, the engine's absolute `WAYLAND_DISPLAY`, and the
teardown that removes the run folder after the engine exits. The screen size comes from `profileWindow()`
as today. `hiddenDisplayTools()` still refuses a host that is not Linux, has no `XDG_RUNTIME_DIR`, lacks a
compositor tool, or whose engine args miss `--password-store=basic`. Only the "no display GPU" refusal
becomes the software path.

The build measures whether `kwin_wayland --virtual` starts with no DRM render node and the software
environment above. When it cannot, the fallback is a wlroots headless compositor (`cage` or `wlheadless-run`
with `WLR_BACKENDS=headless` and `WLR_RENDERER=pixman`). The measured choice and its log go in a Status note.

### 2.3 Software WebGL and the spoof surfaces (D3, D4)

On the software path the engine adds `--disable-gpu --enable-unsafe-swiftshader` to the switches that a
GPU hidden launch gets, and keeps `--ozone-platform=wayland`. ANGLE then draws WebGL with SwiftShader in the
GPU process.

The page never reads SwiftShader. `WebGLRenderingContextBase::getParameter` returns
`antidetect::ClaimedParameter(..., GetHostParameter(...))` (patch 0005, `integrate.py`
`integrate_webgl_profile`), so the reported `UNMASKED_VENDOR_WEBGL`, `UNMASKED_RENDERER_WEBGL`, the `MAX_`
and `ALIASED_` parameters, the extension list and the shader precision come from the device profile's
`webgl` block. The `min(host, claim)` clamp (`claimed_limit`) lowers only the cached limit that Blink
validates a draw call against, so a draw above the software renderer's real limit fails, but the reported
value stays the profile's claim. Canvas and WebGL readback keep their seeded per-profile noise (patch 0006,
`noiseSeeds`).

The default backend serves the no-GPU path. `launchGpuBackend()` returns `vulkan` only for a config with a
`webgpu` block; on a no-GPU host that path falls back to the software adapter or none (Q1), and no spoof
surface in this spec depends on it.

Measured proof runs in an environment with no `/dev/dri` (the container of need 2, or `bwrap --tmpfs
/dev/dri`):

- `engine/build/verify-spoof.sh <engine>` passes. It launches with `--disable-gpu
  --enable-unsafe-swiftshader`. The WebGL unmasked vendor and renderer, the `MAX_TEXTURE_SIZE`, the
  extension count, the canvas hash, the WebGL readback hash and the audio sum read the config. The
  baseline run with no config reads the host value, which with no GPU is SwiftShader, so a spoofed
  value that differs proves the config drives it. The spec adds the `MAX_TEXTURE_SIZE` and extension
  count checks, so verify-spoof proves the limit and the extension list, not only the renderer.
- `engine/build/verify-hardware.sh` is a GPU-host tool: its probe forces the `gl-egl` ANGLE backend,
  which gives no context with no GPU, so the check does not run on a no-GPU host. The no-GPU proof of
  the limits and extensions is the verify-spoof check above and the live hidden launch (L2).

### 2.4 The container image (D5, D7)

The image is a two-stage build from the repository root, after the team-server pattern.

1. A Node 22 build stage runs `pnpm --filter @antidetect/core --prod deploy` into `/out`, so the runtime
   stage holds the core and its workspace dependencies with no dev dependencies and no source of other apps.
2. The runtime stage is `node:22-trixie-slim` plus the OS packages the launch needs: the KDE virtual
   compositor (`kwin-wayland`), the Qt wayland platform plugin (`qt6-wayland`, for the engine's Qt
   Linux UI), `bubblewrap`, `dbus`, Mesa software rendering (`libgl1-mesa-dri`, `libglx-mesa0`,
   `libegl-mesa0`), `fontconfig` and base fonts (`fonts-dejavu-core`, `fonts-liberation2`,
   `fonts-noto-core`, `fonts-noto-color-emoji`), and the engine's shared-library closure. The stage
   strips the `CAP_SYS_NICE` file capability from `kwin_wayland` with `setcap -r`, because a non-root
   exec of a file-capability binary under `no_new_privs` fails with `EPERM`. It sets `LANG=C.UTF-8`
   for Qt.
3. The pinned Linux engine installs into `/opt/antidetect/engines/<version>/` at build time, from the
   `engine-v<version>` release of `launchwrighthq/antidetect-lw`, target `linux-x64`, verified against
   `SHA256SUMS`. The image sets `ANTIDETECT_ENGINE_DIR=/opt/antidetect/engines`.
   The font store, every `<os-key>/` folder with its `manifest.json`, copies into
   `/opt/antidetect/fonts/` from the `fonts` build context, owned by the daemon user, because the
   Windows files are mode 0600. The image sets `ANTIDETECT_FONT_STORE=/opt/antidetect/fonts`, and
   `main.ts` passes it to `resolveConfig`; unset, the store stays `<dataRoot>/fonts`. The build
   script takes `--font-store <dir>`, default `ANTIDETECT_FONT_STORE` or `~/.antidetect-lw/fonts`,
   and refuses a store with no OS folder or a folder with no `manifest.json` (D10).
4. The image sets `ANTIDETECT_HOST=0.0.0.0`, `ANTIDETECT_DATA_DIR=/data`,
   `ANTIDETECT_ENGINE_ARGS=--no-sandbox --password-store=basic` (the hidden launch needs the basic store;
   the sandbox choice is 2.7), and creates a non-root user that owns `/data` and `/opt/antidetect`.
5. `CMD` runs `node_modules/.bin/tsx src/main.ts`. The core creates `app.db`, `devices.db` and any missing
   folder under `/data` on first start.

The engine version the image bakes is a build argument (`ENGINE_VERSION`), and the build script tags the
image `antidetect-core:<engine-version>` and prints the image digest. The UI is not in the image; the
consumer uses `/api` only.

### 2.5 The bind host (D6)

`main.ts` reads `ANTIDETECT_HOST` and passes it to `resolveConfig({ host })`. `resolveConfig` already
defaults `host` to `127.0.0.1`, so an unset variable keeps today's loopback bind. The container sets
`0.0.0.0`. The MCP host keeps its own default and is off unless `ANTIDETECT_MCP_ENABLED=true`.

### 2.6 Health readiness (D8)

| Engine state | `GET /api/health` |
|---|---|
| A usable engine resolves (`store.latest()` is `ok`, or `ANTIDETECT_ENGINE_PATH` reads a version) | `200 {status: "ok", engine: "real"}` |
| No usable engine, only the fake engine, or a broken store | `503 {status: "degraded", engine, reason}` naming the gap |

The route reads the engine store the core already built. It starts no engine process, so the check stays
cheap for the consumer's readiness loop. A core that runs the fake engine for tests answers `degraded`,
because a client drives real sites and must not launch the fake engine.

### 2.7 Sandbox, capabilities and shared memory (D9)

The container runs as a non-root user and avoids privileged mode. The software hidden launch uses no
`bwrap`: the private bus runs `dbus-daemon` directly and the compositor runs `kwin_wayland` directly,
so the launch needs no user namespace, no added Linux capability and no seccomp change. The container
runs with Docker's default seccomp. The run command documents:

- **Shared memory.** `--shm-size=2g`. Chromium writes shared buffers to `/dev/shm`; the Docker default of
  64 MB crashes a renderer. The alternative is `ANTIDETECT_ENGINE_ARGS` with `--disable-dev-shm-usage`,
  which writes to disk and is slower.
- **The engine sandbox.** The default `ANTIDETECT_ENGINE_ARGS` carries `--no-sandbox`, because Debian 13
  under Docker's default seccomp blocks the unprivileged user namespace the Chromium sandbox clones.
  This is the run the spec proves. To keep the Chromium sandbox, run with
  `--security-opt seccomp=<chrome-seccomp.json>` and a host that allows unprivileged user namespaces
  (`sysctl kernel.unprivileged_userns_clone=1` where the kernel gates it), drop `--no-sandbox`, and add
  no Linux capability and no privileged mode. This affects the engine's own sandbox only, not the
  compositor, which uses no `bwrap`.
- **The compositor capability.** The image strips `CAP_SYS_NICE` from `kwin_wayland` with `setcap -r`.
  A non-root exec of a file-capability binary under Docker's `no_new_privs` fails with `EPERM`. The
  virtual software backend does not need the capability.

The run command is `docker run --rm --shm-size=2g -p 4765:4765 -v antidetect-data:/data antidetect-core:<version>`.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. No database migration. The display state lives in the session manager, as the hidden-display spec sets.
2. `app/core/src/main.ts` reads `ANTIDETECT_HOST`. `config.ts` is unchanged (it already takes `host`).
3. `app/engine-host/src/hiddenDisplay.ts` gains the software compositor branch and its environment.
   `engineCommand.ts` adds the software-GL switches on the no-GPU hidden path.
4. `GET /api/health` reads the engine store and answers `503` when no usable engine resolves.
5. New files: `app/core/deploy/Dockerfile`, `app/core/deploy/Dockerfile.dockerignore`, and
   `tools/build-core-image.sh` that takes `ENGINE_VERSION`, builds, tags and prints the digest and size.

### 3.2 Documentation

- `docs/architecture.md`: the no-GPU software path under "The hidden launch", the server image, the
  `ANTIDETECT_HOST` bind and the health readiness.
- `README.md`: the `ANTIDETECT_HOST` row and the server image run command.
- `app/core/deploy/README.md`: the build command, the image size, the env keys, the volume, the port, the
  shm size and the sandbox options.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| No-GPU branch | `startHiddenDisplay` with `gpuNodes()` null builds the software compositor command: no `bwrap`, no DRM bind, `KWIN_COMPOSE=Q` and the Mesa software environment. The private bus runs `dbus-daemon` directly, with no `bwrap`. |
| Container detection | A node that `/sys` names but `host.exists` does not find in `/dev` takes the software path, as a container does. |
| GPU branch unchanged | `gpuNodes()` with a card and a render node that exists builds today's `bwrap` pinned command, byte for byte. |
| Software engine switches | A hidden launch on a no-GPU host adds `--disable-gpu --enable-unsafe-swiftshader` and keeps `--ozone-platform=wayland`; a GPU hidden launch does not add them. |
| Refusals kept | Not Linux, no `XDG_RUNTIME_DIR`, no `kwin_wayland`, or engine args without `--password-store=basic` still refuse with `display_unavailable`. |
| Bind host | `main.ts` with `ANTIDETECT_HOST=0.0.0.0` resolves `host` `0.0.0.0`; unset resolves `127.0.0.1`. |
| Health degraded | A core over a store with no usable engine answers `503 {status: "degraded"}`; a core with a usable engine answers `200 {status: "ok"}`. |

The gate is `bash tools/verify.sh`. The page renders with `ah spec render`.

### 3.4 Live qualification

- **L1. The spoof check with no GPU.** In an environment with no `/dev/dri`, `verify-spoof.sh <engine>`
  exits 0, both on the host (`bwrap --tmpfs /dev/dri`) and inside the container.
- **L2. WebGL limit and extensions with no GPU.** The verify-spoof WebGL limit and extension checks pass:
  with the config the page reports the config `MAX_TEXTURE_SIZE` and extension count; the baseline with no
  config reports the SwiftShader value. The live hidden launch reads the same from a catalog profile.
- **L3. A hidden launch on a no-GPU host.** The core in the container launches a throwaway profile with
  `{"display": "hidden"}`, reads `UNMASKED_RENDERER_WEBGL`, `MAX_TEXTURE_SIZE` and the extension count, and
  stops. The reported values equal the profile's, and no compositor process or run folder outlives the
  session.
- **L4. The image.** `tools/build-core-image.sh` builds `antidetect-core:<version>`, prints the digest and
  the size. `docker run` as a non-root user with the volume answers `GET /api/health` `ok`.

No live case uses a real account.

Measured 2026-11-25, engine `141.0.7390.54`, image `antidetect-core:141.0.7390.54` from the local
component build, in a container with no `/dev/dri`:

| Case | Result |
|---|---|
| verify-spoof.sh, no `/dev/dri` (host bwrap and in the container) | all surfaces read the config; exit 0 |
| verify-spoof WebGL, with config vs baseline | `MAX_TEXTURE_SIZE` 4096 vs 8192 (SwiftShader); extension count 3 vs 35; renderer `Acme Radeon 9000` vs `ANGLE (Google, ... SwiftShader driver)` |
| Hidden launch of a Windows profile | 200, `display: "hidden"`; `dbus-daemon` and `kwin_wayland --virtual` run directly, no `bwrap`; the gpu-process runs `--enable-unsafe-swiftshader` |
| The page's WebGL on that hidden profile | renderer `ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 Laptop GPU ... D3D11)`, `MAX_TEXTURE_SIZE` 16384, 32 WebGL1 extensions, all equal to the profile config; no SwiftShader or llvmpipe |
| After stop | no compositor or engine process; the run folder is empty |
| `GET /api/health` | `200 {status:"ok",engine:"real"}`; the fake engine answers `503 {status:"degraded"}` |
| Container user, bind | non-root `uid 10001`; the daemon logs `core service on http://0.0.0.0:4765` |
| Image | the build script printed the digest; content size 1,077,167,279 bytes (1.08 GB; the dev component-build engine dominates it, a stripped release engine is smaller) |

### 3.5 Risks

- **KWin in software.** `kwin_wayland --virtual` starts with no `/dev/dri` under `KWIN_COMPOSE=Q` and
  Mesa `llvmpipe` (measured 2026-11-25), so the wlroots fallback is not needed. Two container needs
  surfaced: the image strips `CAP_SYS_NICE` from `kwin_wayland` (`no_new_privs` blocks the non-root exec
  otherwise), and it installs `qt6-wayland` for the engine's Qt Linux UI.
- **The software draw headroom.** The `min(host, claim)` clamp lowers the cached draw limit to the software
  renderer's real limit, so a page that allocates a texture above it gets a WebGL error, while the reported
  value stays the profile's. This is a functional gap, not a fingerprint leak, and the device list already
  shows it as a shortfall.
- **The engine at build time.** `tools/build-core-image.sh` stages the engine, from `--engine-version`
  (the `engine-v<version>` release through `gh`) or `--engine-dir` (a local component build). The engine
  rides the build context, so the image build needs no secret.
- **The `--no-sandbox` default.** It drops the Chromium sandbox. The spec documents the seccomp alternative
  that keeps it. The compositor path uses no `bwrap`, so it needs no user namespace.
- **Shared memory.** Too small a `/dev/shm` crashes a renderer. The run command sets `--shm-size=2g`.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Does a profile with a `webgpu` block need WebGPU on a no-GPU server, through Mesa `lavapipe`? | No. The software adapter answers if present, else the page has no WebGPU. |
| Q2 | Does the image bake the per-OS spoof font sets, or does the operator mount the font store on the volume? | Answered by A1: the image bakes them (D10). |
| Q3 | Does the daemon image also serve the built UI for an operator, or `/api` only? | `/api` only. The consumer drives it over the API. |

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: the image bakes the whole font store, so no host needs a manual font copy. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| R1 | A hidden launch on a host with no DRM render node starts a software compositor and the engine on it, instead of refusing. | Engine-host unit test: `gpuNodes()` null builds the software command with no `bwrap` and the Mesa software environment. | merged |
| R2 | A host with a render node keeps today's `bwrap` pinned-GPU compositor command and environment, unchanged. | Engine-host unit test asserts the pinned command byte for byte. | merged |
| R3 | The engine on the no-GPU hidden path gets `--disable-gpu --enable-unsafe-swiftshader` and keeps `--ozone-platform=wayland`; a GPU hidden launch gets neither software switch. | Engine-command unit test for both paths. | merged |
| R4 | The hidden launch still refuses a host that is not Linux, has no `XDG_RUNTIME_DIR` or compositor tool, or whose engine args miss `--password-store=basic`, with `display_unavailable`. | Engine-host unit test with stubbed hosts. | merged |
| R5 | `main.ts` reads `ANTIDETECT_HOST`; set to `0.0.0.0` the core binds `0.0.0.0`, unset it binds `127.0.0.1`. | Config resolution unit test, and a live bind in L4. | merged |
| R6 | `GET /api/health` answers `200 {status:"ok"}` only when a usable engine resolves, else `503 {status:"degraded"}` naming the gap. | Core route test over a store with and without a usable engine. | merged |
| R7 | `verify-spoof.sh` passes in an environment with no `/dev/dri`: the WebGL vendor, renderer, canvas hash and readback hash read the device config, never `SwiftShader` or `llvmpipe`. | L1 output, on the host and in the container. | built |
| R8 | On a no-GPU host the reported WebGL `MAX_TEXTURE_SIZE` and extension list read the config, not the software renderer. | `verify-spoof.sh` `MAX_TEXTURE_SIZE` and extension-count checks (config 4096 and 3 vs SwiftShader 8192 and 35), and the live hidden-launch reading (L2). | built |
| R9 | The core in the container launches a profile with `{"display":"hidden"}` on a no-GPU host, the page reports the profile's unmasked renderer, limits and extensions, and no compositor or run folder outlives the session. | L3 evidence. | built |
| R10 | The Dockerfile and `tools/build-core-image.sh` build `antidetect-core:<version>` with Node 22, the core daemon, the pinned Linux engine at `/opt/antidetect/engines`, the compositor and base fonts; the script prints the image digest and size. | L4 digest and size. | built |
| R11 | `docker run` as a non-root user, no privileged mode, with the documented shm size and the mounted `/data` volume, answers `GET /api/health` `ok`. | L4 health body and the run command. | built |
| R12 | `docs/architecture.md`, `README.md` and `app/core/deploy/README.md` describe the no-GPU hidden path, the server image, the `ANTIDETECT_HOST` bind, the health readiness, the env keys, the volume, the port, the shm size and the sandbox options. | Doc review. | merged |
| R13 | The image holds the font store at `/opt/antidetect/fonts` with every OS folder of the build host's store, readable by the daemon user, and with no volume holding `/data/fonts` the Fonts machine check of the running container lists the same shortfalls as the build host's store. | Config unit test for `ANTIDETECT_FONT_STORE`, and L4: the folder list in the image and the machine-check body. | built |
