# Antidetect LW engine

The engine is a forked Chromium, built to present as Google Chrome (spec 2.2,
2.9, 2.10; D1, D5, D11, D14, D16). This tree holds the source of truth a build
host runs: the pinned base, the gn arguments, the patch series and the build
scripts. It does not hold a compiled binary, and nothing here claims to compile.
A build runs on a separate host with the hardware below.

## Layout

| Path | Holds |
|---|---|
| `build/CHROMIUM_TAG` | The pinned Chromium tag. The one fact the product pins to (spec 2.9). |
| `args/` | One gn args file per target, plus the shared `common.gni` (spec D14, D16). |
| `patches/` | The numbered patch series, one patch per surface group (spec 2.2). |
| `build/` | The scripts that fetch, sync, apply, build and sign. |
| `channel.md` | The device-config injection and the private automation endpoint. |
| `fake-engine/` | The reference engine that answers the same IPC contract for tests. |
| `patchtest/` | The test that validates the series, the args and the tag. |

## Hardware a build needs

A Chromium build is large. One target needs:

- About 100 GB of free disk for the checkout, the dependencies and the output.
- 16 GB of RAM at least; 32 GB or more shortens the link step.
- Many CPU cores. A build time scales with the core count.
- A fast network for the first `fetch` of the source (tens of GB).

A compile cache (reclient or siso) shortens a rebuild (spec 2.9 step 3). The
cross builds (linux-arm64, win-arm64, android-arm64) build from an x64 host with
the packaged toolchain, so one host can produce several targets.

## Build steps

The scripts live in `build/`. Run them in order on a prepared host. Each reads
the pinned tag from `build/CHROMIUM_TAG` and the target from the matrix in
`build/lib.sh`. The targets are `linux-x64`, `linux-arm64`, `win-x64`,
`mac-arm64`, `win-arm64` and `android-arm64` (spec D14).

1. Fetch depot_tools and add it to PATH:

   ```
   engine/build/fetch-depot-tools.sh
   export PATH="$HOME/depot_tools:$PATH"
   ```

2. Point `CHROMIUM_SRC` at the checkout to create:

   ```
   export CHROMIUM_SRC="$HOME/chromium/src"
   ```

3. Build one target end to end:

   ```
   engine/build/build-target.sh linux-x64
   ```

   `build-target.sh` runs the steps in order: `sync-chromium.sh` syncs the
   pinned tag, `apply-series.sh` applies the patch series and copies `common.gni`
   into the tree, `gn-gen.sh` writes `out/<target>/args.gn` and runs `gn gen`,
   `ninja-build.sh` compiles, and `sign.sh` signs the output.

4. Complete the IMPLEMENT edits. Each patch lands the override unit as new files
   and names the one call-site edit into the existing Chromium file in an
   IMPLEMENT block. Apply those edits on the pinned tag, where the real
   surrounding lines exist (spec 2.9 step 4). `apply-series.sh` prints the
   reminder after it applies the series.

5. Build the Android target with the apk ninja target:

   ```
   NINJA_TARGETS=chrome_public_apk engine/build/build-target.sh android-arm64
   ```

## Present as Google Chrome (D16)

The build enables Chrome's codecs (`proprietary_codecs`, `ffmpeg_branding`) and
loads the Widevine CDM through the component updater, not a bundled binary. The
`args/README.md` holds the gn arguments and the Google API keys the component
updater needs. The engine presents the Chrome user-agent and brand through the
patch series, not through the branded build, because the branded build needs
Google's internal repository.

## Hardware surfaces

`build/integrate.py` wires these surfaces of `docs/specs/2026-11-20-hardware-leaks.md` into the
tree. Each one reads the device config of `--antidetect-device-config`. A launch without a
config keeps stock behavior. The code is Blink or content code with no per-OS branch, except the
WebGPU switch below, so the same hooks build for the Linux, Windows and macOS targets.

### Config switch

The browser forwards `--antidetect-device-config` to each renderer unchanged. Every read goes
through `blink::antidetect::ReadDeviceConfig` in `third_party/blink/common/antidetect/`
(override `overrides/blink/common/antidetect/device_config.cc`). It reads the value as UTF-8 and
accepts two forms:

| Form | Value | Who sends it |
|---|---|---|
| Plain | The config JSON. | The core below 8192 characters, and the check scripts. Raw UTF-8 also works. |
| Compact | `z:` and the base64 of the gzip of the JSON. | The core above 8192 characters (`deviceConfigSwitchValue` in `app/engine-host/src/engineCommand.ts`). |

The core escapes every non-ASCII character as `\uXXXX`, so the switch is ASCII on every host. A
Windows command line holds 32767 characters, and the renderer command line holds the switch too.
On 2026-11-20 the largest catalog config at Chrome 141, `macbook-pro-14-m4-2024-macos15`, is
36568 characters of JSON and 8890 in the compact form.

| Surface | Config fields | Hook |
|---|---|---|
| Screen, window and pixel ratio (D1, D3) | `screen` | `content/browser/antidetect/mobile_emulation.cc` sends a desktop emulation: the claimed screen and ratio, the real page area capped at the claimed available screen minus the browser frame, scaled to fit when capped. `screen_metrics_emulator.cc` keeps the window rect inside the available screen. `LocalFrame::DevicePixelRatio`, the `device-width` and `device-height` media features and the navigation `Sec-CH-DPR` header read the config in every frame. |
| WebGL1 and WebGL2 (D7, D8) | `webgl`, `webgl2` | `modules/webgl/antidetect_webgl_profile.cc`. `getParameter` answers the claim in the JavaScript type of the stock answer. Extensions are the claimed list minus the host-only ones, in claimed order. The cached limits are min(host, claim), so a call above a claim fails. A program above the claimed uniform vectors or samplers of a stage fails to link. Without `webgl2`, a WebGL2 context reads the WebGL1 limits and precision and keeps the host extensions. |
| WebGPU (D8, D13) | `webgpu` | `modules/webgpu/antidetect_webgpu_profile.cc`. The adapter reports the claimed `info`, `features` and `limits`. `requestDevice` rejects a limit beyond the claim with `OperationError` and a feature outside it with `TypeError`. Without `webgpu`, `requestAdapter()` resolves null. On a Linux host, `chrome_main_delegate.cc` adds `--enable-features=WebGPUService,Vulkan` and `--disable-dawn-features=adapter_blocklist` for a config with `webgpu`. With Vulkan, Dawn finds the real GPU, and WebGL keeps the ANGLE GL ES backend. Without a Vulkan driver, Dawn gives the SwiftShader adapter. |
| Plugins (D10) | `plugins`, `mimeTypes` | `modules/plugins/dom_plugin_array.cc`. Each plugin carries every config MIME type. `pdfViewerEnabled` is true when the list is not empty. |
| Voices (D11) | `voices`, `voiceTiming.charsPerSecond` | `modules/speech/antidetect_speech.cc`. The first `getVoices()` returns an empty list and one `voiceschanged` follows with the config voices. A config without `voices` keeps an empty list. With a config, the window never connects to the browser speech service, so no host voice list replaces the claim. `speak()` fires `start`, a `boundary` per word and `end` at the claimed rate (14 characters per second when absent), with no audio. |

| Canvas and WebGL readback noise (R8) | `noiseSeeds.canvas`, `noiseSeeds.webgl` | `platform/antidetect/noise.cc`, `MaybeNoiseDistinctPixels`, called from `MaybeNoiseSnapshot` in `core/canvas_interventions/canvas_interventions_helper.cc` and after `ReadPixels` in `modules/webgl/webgl_rendering_context_base.cc`. A pixel changes only when each of its 4 neighbours holds other bytes. It moves one color byte by one, and alpha never changes. Text, gradients and antialiased edges get a per-profile change. A flat fill and its hard edge read back exact, so Pixelscan's red-quad `readPixels` hash and its 14 solid canvas blocks pass. Chrome's own `NoisePixels` gives a flat fill one new color, so it runs only without a canvas seed. |

The engine never raises a limit above the host. A claim above the host still reads as the claim,
the real limit is the smaller of host and claim, and the machine checks name the shortfall (D9).

### Host capability record (D9)

At the first start of an engine binary, the core runs `runHostProbe` of
`app/core/src/hostProbe.ts`. It starts the binary headless once per GPU backend, with no device
config and no window, over the CDP pipe, and evaluates a page that a loopback server gives. A
launch picks its backend with `launchGpuBackend` of `app/engine-host/src/engineCommand.ts`. On
Linux a config with `webgpu` launches with ANGLE on Vulkan (`LINUX_VULKAN_ANGLE_FEATURES`), and
any other config with ANGLE on GL ES. The flags come from `hostProbeArgs`, so each probe gets what
a profile launch of that backend gets:

| Host and backend | Probe flags beyond the launch flags |
|---|---|
| Linux, `default` | `--use-angle=gl-egl`, the GL ES backend of a headful launch. |
| Linux, `vulkan` | `--use-angle=vulkan --disable-vulkan-surface`: without them a headless browser draws on SwiftShader. The launch switch `VulkanFromANGLE,DefaultANGLEVulkan` and the three WebGPU switch values that the engine adds for a config with `webgpu`: `WebGPUService` and `Vulkan` in `--enable-features`, `adapter_blocklist` in `--disable-dawn-features`. |
| Windows, macOS | None. One backend. |

The record holds the browser version and, per backend, the WebGL1 and WebGL2 `MAX_` and
`ALIASED_` parameters and extensions, and the WebGPU adapter features and limits. The top-level
fields hold the `default` backend, and `vulkan` holds the other one on Linux. A record of an older
`HOST_PROBE_VERSION` is probed again, so no fit reads a record without the `vulkan` backend. The
core stores it in the `host_capabilities` table of `contracts/db/app-schema.sql`, under the engine
path, modification time and size. A rebuilt binary gets a new probe, and the row of the older
build goes. `deviceFit` in `app/core/src/deviceFit.ts` compares each device claim with the record
of the backend that its launch uses and with the operator font store. Every complete device stays in the random pool, and the machine checks list
each shortfall (D9, spec 2.9).

Dawn picks the adapter by power preference. With no preference, Chrome takes the high-performance
GPU on AC power and the low-power GPU on battery. On a Linux laptop with two GPUs, the two
preferences can give two adapters with different vendors, architectures and feature lists.

### Hardware check script (D14)

`build/verify-hardware.sh <chrome>` checks a compiled engine against catalog profiles. It reads the
host record with the core's own `runHostProbe`. It renders each device config with the catalog
command line, and launches the engine with the flags, font set and environment of a core launch
(`build/hardware-probe/launch-plan.ts`). A probe page then reads every surface in the page, two
iframes and three kinds of worker. The script prints one row per surface and exits 1 on any row
that differs from the config, the measured OS reference or a spec rule:

- the screen, the window geometry before and after a maximize, the pixel ratio and the readable size;
- the font families, the test-string widths, the generic families and the emoji;
- the WebGL1, WebGL2 and WebGPU values and limits;
- the voices, a silent `speak()`, the plugins and the MIME types;
- the presence of each platform API and the outcome of each claimed call (Platform APIs below);
- Pixelscan's two masking checks, and the canvas and WebGL fingerprint hashes with the same and
  with another noise seed (R8);
- the host fit of each device. A `hostfit` row is expected on a host that the device exceeds, and does not fail the run.

The default devices are `dell-xps-15-9530-win11`, `lenovo-legion-5-16irx9-win11`,
`macbook-pro-14-m3-2023-macos15`, `imac-24-m1-2021-macos14` and `samsung-galaxy-s24-android14`.

On Linux it runs each device headless, and headful in a private Xvfb display at 1920x1080. It never
opens a window on the user's desktop. Run `pnpm install` once in the repository first, because
`launch-plan.ts` runs with the `tsx` of `app/core`:

```bash
engine/build/verify-hardware.sh <chromium src>/out/linux-x64/chrome
engine/build/verify-hardware.sh <chrome> --devices macbook-pro-14-m4-2024-macos15 --headless-only --keep /tmp/hw
```

Xvfb changes what each backend draws on: on a Linux host with an NVIDIA GPU, GL draws on SwiftShader and Vulkan on the
NVIDIA GPU. GL on SwiftShader needs `--enable-unsafe-swiftshader`, which the engine adds to every
launch (`integrate_software_webgl_fallback`). Without it, Chromium 159 blocklists the llvmpipe GL
of Xvfb and gives no WebGL context. The headful runs take a second host record from a headful probe in Xvfb. `--engine-arg A` (or `--engine-arg=A`) passes one
`ANTIDETECT_ENGINE_ARGS` value of the core to every launch, the box baseline browser included. A
host that needs `--no-sandbox` passes `--engine-arg --no-sandbox`. `--ascii-config` re-sends the config as plain ASCII JSON. It is a diagnostic only, and its
PASS is not a D14 pass.

A Windows host has no POSIX pipe for CDP. `build/hardware-probe/run_windows.py` runs on this
machine. It starts the engine headless on the Windows host over ssh with `--remote-debugging-port`
on 127.0.0.1, forwards that port and the page server, and removes every temp file at the end.
`compare.py` then prints the rows:

```bash
python3 -I engine/build/hardware-probe/run_windows.py --out xps.result.json --config xps.json \
  --host <ssh host> --host-record host.json --chrome 'C:\path\to\engine\chrome.exe' \
  --remote-font-store 'C:\Users\<user>\.antidetect-lw\fonts'
python3 -I engine/build/hardware-probe/compare.py --config xps.json --result xps.result.json --label xps-windows
```

`build/hardware-probe/README.md` lists every row, the OS reference files and the verdicts.

### Fonts (D4, D6)

The core writes the private font set of a launch and passes it as
`--antidetect-font-set=<file>`: `{"osKey", "files", "families"}`. The files sit in one OS folder
of the operator font store, beside its `manifest.json`. On a Linux host the core also sets
`FONTCONFIG_FILE` to a `fonts.conf` that names only the set. `integrate_fonts()` in
`build/integrate.py` applies the hooks below.

| Host | Part | Hook |
|---|---|---|
| Every host | Renderer allowlist | `platform/antidetect/font_policy.cc`. `FontFallbackList` skips a system family that the config does not list. The emoji face, the generic defaults, their Blink alternate names (Arial and Helvetica, Times and Times New Roman, Courier and Courier New) and `system-ui` stay allowed. Web fonts are not affected. |
| Every host | Generic families | `FontSelector::FamilyNameFromSettings` returns `genericFonts` for `serif`, `sans-serif`, `monospace`, `cursive` and `fantasy`. The default font is the serif default on a desktop and the sans-serif default on a phone. `system-ui` reads `genericFonts.systemUi`. |
| Every host | Emoji | `FontCache::FallbackFontForCharacter` tries `emojiFamily` first for an emoji presentation character. |
| Every host | `document.fonts.check`, `local()`, Local Font Access | `IsPlatformFamilyMatchAvailable` follows the allowlist. A `local()` unique-name match of an unlisted family fails. `queryLocalFonts()` lists only allowed families, and a phone config has no `queryLocalFonts`. |
| Every host | Manifest aliases | `content/browser/antidetect/font_set.cc` reads the set and its manifest, and passes `--antidetect-font-aliases` to each renderer: each listed family to the other names of its file. A family that the host backend does not know by its listed name, such as the Android `fonts.xml` name `sans-serif-thin`, resolves through them. |
| Linux | Instance families | `components/services/font/antidetect_named_instance.cc`. A family such as `Segoe UI Variable Display` or `Sitka Banner` resolves to the named instance of the variable font whose style holds the last word. |
| Windows | DirectWrite proxy | `content/browser/antidetect/font_set_win.cc`. `DWriteFontProxyImpl` serves a collection built from the set's files instead of the system collection. Not compiled yet (spec Q3). |
| macOS | CoreText | `platform/antidetect/font_set_mac.mm` registers the set's files with process scope in each renderer, from `--antidetect-font-files`. `renderer.sb` lets the renderer read the store folder (`ANTIDETECT_FONT_DIR`). `system-ui` matches `genericFonts.systemUi` before the host system font. Not compiled yet (spec Q4). |

A launch without `--antidetect-font-set` and without a `fonts` list keeps the stock behavior. A
font set file that the browser cannot read stops the launch, because the page would otherwise
draw with the host fonts.

### Platform APIs

Chrome 141 exposes some web APIs on one OS and not on another. A Linux build has no
`navigator.share`, and CreepJS counts that as a headless sign. With a config, each renderer sets
the Blink runtime features of `kPlatformApis` in
`overrides/blink/public/common/antidetect/platform_apis.h` to the column of the claimed
`navigator.userAgentData.platform`. It does so after content applies its defaults and the command
line, on every host OS. A launch without a config keeps the stock state. `integrate_platform_apis()`
in `build/integrate.py` applies the hooks, and refuses a feature name that
`runtime_enabled_features.json5` lacks.

| API (probe key) | Windows | macOS | Android | Linux | Blink feature |
|---|---|---|---|---|---|
| `navigator.share`, `canShare` | yes | yes | yes | no | `WebShare` |
| `navigator.bluetooth` | yes | yes | yes | no | `WebBluetooth` |
| `BarcodeDetector` | no | yes | yes | no | `BarcodeDetector` |
| `Notification.prototype.image` | yes | no | yes | yes | `NotificationContentImage` |
| `screenPixelRatio` track setting (no cheap probe) | yes | yes | no | no | `CapturedSurfaceResolution` |
| `navigator.contacts` | no | no | yes | no | `ContactsManager`, `ContactsManagerExtraProperties` |
| `ContentIndex` | no | no | yes | no | `ContentIndex` |
| `connection.type`, `downlinkMax` | no | no | yes | no | `NetInfoDownlinkMax` |
| `getDigitalGoodsService` | no | no | yes | no | `DigitalGoods`, `DigitalGoodsV2_1` |
| `NDEFReader` | no | no | yes | no | `WebNFC` |
| `window.orientation`, `onorientationchange` | no | no | yes | no | `OrientationEvent` |
| `HTMLInputElement.capture` | no | no | yes | no | `MediaCapture` |
| `new Notification()` | yes | yes | no (TypeError) | yes | `NotificationConstructor` |
| `SharedWorker` | yes | yes | no | yes | `SharedWorker` |
| `navigator.hid` | yes | yes | no | yes | `WebHID` |
| `queryLocalFonts` | yes | yes | no | yes | `FontAccess` |
| `getDisplayMedia`, `CaptureController`, `setCaptureHandleConfig` | yes | yes | no | yes | `GetDisplayMedia`, `CaptureController`, `CapturedSurfaceControl`, `CaptureHandle` |
| `documentPictureInPicture` | yes | yes | no | yes | `DocumentPictureInPictureAPI` |
| `PressureObserver` | yes | yes | no | yes | `ComputePressure` |
| `registerProtocolHandler` | yes | yes | no | yes | `NavigatorContentUtils` |
| `HTMLMediaElement.sinkId`, `setSinkId` | yes | yes | no | yes | `AudioOutputDevices` |
| `Summarizer`, `Translator`, `LanguageDetector` | yes | yes | no | yes | `AISummarizationAPI`, `TranslationAPI`, `LanguageDetectionAPI` |
| `EyeDropper` | yes | yes | no | no (Wayland session) | `EyeDropperAPI` |

These APIs have one state on every claimed OS, so the engine leaves them alone and the probe only
guards them: `serial`, `usb`, `IdleDetector`, `windowControlsOverlay`, `getInstalledRelatedApps`,
`setAppBadge`, `launchQueue`, `showOpenFilePicker`, `getScreenDetails`, `keyboard`,
`webkitSpeechRecognition` and `managed` exist everywhere. `createHandwritingRecognizer` exists on
ChromeOS only.

A claimed API whose backend the host lacks answers as the claimed OS does in its common case. It
never leaves a promise pending, and never asks for an interface without a binder, which kills the
renderer:

| Call | Host gap | Answer |
|---|---|---|
| `navigator.share()` | No share sheet on Linux. | `content/browser/antidetect/platform_api_stubs.cc` binds a `ShareService` that cancels: `AbortError` "Share canceled". Blink rejects a call without a user activation first with `NotAllowedError`. |
| `getDigitalGoodsService()` | Only Android and ChromeOS bind `DigitalGoodsFactory`. | The stub answers `kUnsupportedContext`: `OperationError` "unsupported context", as Chrome Android outside a Trusted Web Activity. |
| `navigator.contacts.select()` | No contact picker off Android. | `ContactsManagerImpl` resolves an empty list, as when the user closes the picker. |
| `BarcodeDetector` | The Linux and Windows Chromium backend lists no format and drops the detector. | `getSupportedFormats()` gives the claimed OS list (macOS: 11 Vision formats, Android: 13 formats). `detect()` resolves an empty list. |
| `NDEFReader.scan()`, `write()`, `makeReadOnly()` | No NFC binder off Android. | The desktop NFC permission is always blocked, so Blink rejects with `NotAllowedError` and never binds NFC. |
| `connection.type`, `downlinkMax` | The host link. | `networkInfo.type` (default `wifi`) and `networkInfo.downlinkMax` (default the Chrome value: `Infinity` for Wi-Fi, 100 for cellular, 0 for none). |
| `navigator.bluetooth` | Linux reads BlueZ over the system bus. The host may have no adapter. | `content/browser/antidetect/claimed_bluetooth.cc`: `getAvailability()` answers `bluetooth.adapterPresent`. A claim without an adapter rejects `requestDevice()` with `NotFoundError` "Bluetooth adapter not available.". A claimed adapter on a host without one rejects with `NotFoundError` "User cancelled the requestDevice() chooser.". A config without the block reads the host. `requestDevice()` needs a user activation. |

### Storage quota

`integrate_host_signals()` in `build/integrate.py` gives the quota settings a disk helper
(`content/browser/antidetect/claimed_disk.cc`) that returns `storage.volumeBytes` of the config
as the volume size. Chromium then computes the quota as for a real disk: the pool is 0.8 of the
volume, and the quota of one origin is 0.75 of the pool. `navigator.storage.estimate()`,
`webkitTemporaryStorage`, `StorageBucket.estimate()` and the `QuotaExceededError` limit all read
it. The usage, the eviction and the storage pressure stay stock and read the host disk. A config
without `storage.volumeBytes` keeps the host volume. The core sets the value per profile
(`app/core/src/storageVolume.ts`, `docs/specs/2026-11-23-host-signal-consistency.md` 2.3).

### Desktop presence and display signals

`docs/specs/archive/2026-12-16-agent-display-and-live-move.md` moves a running browser off the desktop
and back with no restart. `integrate_desktop_presence()` copies the state
(`ui/base/antidetect/desktop_presence.cc`) and calls `integrate(tree)` of one module per system:
`build/presence_linux.py` (Wayland and X11), `build/presence_win.py` and `build/presence_mac.py`.
`integrate_claimed_display_signals()` holds the common edits: the frame rate of
`--antidetect-frame-rate`, capped at the fastest monitor, on a timer source on every system, and
`prefers-reduced-motion` from `media.prefersReducedMotion`. `engine/channel.md` "Desktop presence"
gives the behavior. `build/presence_probe.py` checks it on a private desktop.

## Network capture

`integrate_automation_network()` in `build/integrate.py` wires the capture of
`docs/specs/2026-11-20-browser-client-api.md` (D1, D2). It runs only with
`--antidetect-ipc-socket`. `contracts/src/engine-ipc.md` holds the methods and the limits.

| Part | Hook |
|---|---|
| Loader proxy | `ChromeContentBrowserClient::WillCreateURLLoaderFactory` appends a `CaptureFactory` to each navigation, document, worker, service worker and prefetch factory. It goes after the stock interceptors and before the network-bound proxy, which must stay last. |
| Capture sequence | `automation/network_capture.h`: the factories, the loaders, the body tees, the ring and the response waits share one `USER_BLOCKING` thread-pool sequence. |
| Wire headers | A matched request gets a `devtools_request_id` that starts `adx-`. `NetworkServiceDevToolsObserver::OnRawRequest` and `OnRawResponse` hand those headers to `content/browser/antidetect/automation_wire_headers.cc` before they look for a DevTools agent. |

With nothing armed, the proxy hands the page's loader and client pipes to the next factory
unchanged. `build/verify-automation.sh` runs the capture cases of `build/capture_probe.py`,
and `--only timing_ab` prints the Resource Timing A/B numbers with the date.

## Proxy routes

`integrate_proxy_routes()` gives a tab and a domain a proxy of their own
(`docs/specs/2026-12-16-tab-and-domain-proxy.md`). `channel.md` "Proxy routes" names the code of
each part. `build/verify-automation.sh <chrome> --only proxy_routes_order,proxy_routes_webrtc` runs
two of the fifteen `proxy_routes_*` checks of `build/proxy_route_probe.py`. The step edits the network
service, so a rebase checks these facts first:

- Each request path still carries `network_restrictions_id`.
- `DoResolveProxy` is still the only place where a stream job picks its proxy.
- `P2PSocketManager` still makes each WebRTC socket.

## Frames, load state, cookie write and dialogs

`integrate_automation_frames()` and `integrate_automation_dialogs()` wire D5 to D8 of the same
spec. They also run only with `--antidetect-ipc-socket`.

| Part | Hook |
|---|---|
| Frame boxes | `automation/frame_layout.cc`. An out-of-process frame takes its view bounds less the root view origin. Each parent frame runs one isolated-world script for the content box and the CSS visibility of each owner element. `listFrames`, frame screenshots and the snapshot share these boxes. |
| Frame events, load state | `automation/frame_recorder.cc`, a `WebContentsObserver` that `AttachAutomationRecorder` adds next to the page recorder. |
| Cookie write | `automation/cookie_write_methods.cc`: `SetCanonicalCookie` and `DeleteCanonicalCookie` on the browser-process cookie manager. |
| Dialogs | `Browser::GetJavaScriptDialogManager` returns `automation/dialog_manager.cc`, which answers a dialog of the driven tab per policy or gives it to the stock `TabModalDialogManager`. |

Rules that the contract leaves open:

- `visible` is false also when the owner element or an ancestor has `visibility: hidden` or
  `opacity: 0`, or the parent frame is not visible.
- An owner element in a closed shadow root is not found. Its frame keeps its box when it runs
  out of process, and has no box when it runs in the parent process.
- A main-frame navigation that ends with `ERR_ABORTED` does not fail `waitForLoadState`: a newer
  navigation replaced it, and the wait goes on.
- An HTTP error status with an empty body commits Chrome's error page. `navigate` and the load
  state count it as a committed document with its `status`.
- The dialog policy applies to the driven tab only. A dialog of another tab goes to the stock
  manager.

`build/verify-automation.sh` runs the cases of `build/page_probe.py`: frame boxes, evaluate and
screenshot in a cross-origin frame, load state and navigation count across a link click, the
navigate status, the cookie write, the dialog policy and the drag gesture.

## Rebase cadence (D11)

A base-version bump moves the engine to a newer Chrome stable tag. A routine does it for each
new stable major (`docs/specs/2026-11-22-engine-version-updates.md`, 2.2 to 2.6). A delayed
rebase leaves the engine on an old version, which is itself a signal.

### The routine

1. `.github/workflows/engine-release-watch.yml` runs when the user starts it by hand
   (`workflow_dispatch`). Its 06:00 UTC schedule, and the 07:30 UTC schedule of
   `engine-release-publish.yml`, do no work while the repository variable
   `ENGINE_RELEASE_SCHEDULE` is not `on`. The variable stays unset (spec amendment A2).
   `build/release_watch.py plan` reads the Linux and Windows stable channels and the chromiumdash
   schedule, and picks the newest version of a qualifying major that both channels list.
2. For a new version, the routine creates the branch `engine-release/<version>` from
   `origin/main` with `build/CHROMIUM_TAG` set to the version.
3. The apply check syncs the tag and runs `apply-series.sh --report rebase-report.json`, then
   `integrate.py --report rebase-report.json`, `brand.py --check` and `gn-gen.sh linux-x64`.
4. The routine opens or updates the issue `Engine release <version>` (label `engine-release`).
   Its body holds one row per report entry and the resolve steps.
5. When the apply check passes, the routine dispatches `engine-build.yml` for every target at the
   branch commit. `linux-x64` runs the gating checks and gates the release. Each green target
   attaches to the draft release `engine-v<version>`.
6. After the landing, `engine-release-publish.yml` runs `release_watch.py publish <version>`.

### The report

`rebase-report.json` is a JSON array with one entry per failed edit:

```json
{"file": "content/browser/renderer_host/render_process_host_impl.cc",
 "edit": "insert_after", "marker": "antidetect-device-config",
 "reason": "anchor not found", "anchor": "static const char* const kSwitchNames[] = {\n"}
```

`edit` is `insert_after`, `replace_once`, `copy_override`, `check`, `step` (a step that stopped
on an error) or `patch` (a patch that `git apply` refused, `file` names the patch). `reason` is
`anchor not found`, `anchor found <N> times`, `target missing` or the error text.

### Resolve steps

1. Check out `engine-release/<version>` on a host with a Chromium tree. Never use a tree that
   another session builds in.
2. Sync the tag: `CHROMIUM_SRC=<tree> engine/build/sync-chromium.sh`, then `apply-series.sh`.
3. Run `python3 engine/build/integrate.py --report /tmp/report.json`. For each entry, find the
   new form of the anchor in the Chromium file and fix the edit in `build/integrate.py`, or fix
   the unit in `overrides/`. A hook must stay in the same function. A hook that compiles in the
   wrong place leaks a real value.
4. Rerun `integrate.py --report` on a freshly synced tree until the array is empty.
5. When the major is new, write its release file with
   `release_watch.py draft-release <major> --reading reading-a.json`. Reading A comes from
   `verify-release.sh <chrome> <major> --out-dir <dir>`. Replace inferred values with a
   measurement when one exists.
6. Push to the branch. The push reruns the apply check and the build.
7. When the build and every gating check pass, land the branch with `lw-land`. The routine never
   merges. The hardware check runs by hand on a Windows machine, in Windows or in WSL, with
   the user's go (spec amendment A3). Its result file goes to
   `build/hardware-probe/results/<date>-<os>-<version>.txt`. `<os>` is the OS of the machine:
   `linux`, `windows` or `macos`.

### Publish

`release_watch.py publish <version>` refuses, and names the item, when the built commit is not an
ancestor of `origin/main`, when `checks-linux-x64.json` lacks a gating check or holds a failure,
or when a tarball does not match `SHA256SUMS`. A `verify-hardware` result can also come from the
TOTALS line of the results file on `origin/main`. `tools/engine-install.sh <version|latest>`
installs a published engine into the engine store of a machine.

## Validate the series without a build

The `patchtest` package checks the series, the args and the tag without a
Chromium checkout:

```
cd engine/patchtest && node --test
```

It confirms the series lists every patch in order, each patch is a well-formed
new-file diff that git apply accepts, and the gn args carry the Chrome codecs and
the component-updater Widevine settings. The pinned-tree apply runs only when
`CHROMIUM_SRC` and depot_tools are present, and skips with a clear message
otherwise. A skipped test is not a pass.
