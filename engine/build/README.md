# Engine build scripts

The scripts a build host runs to produce one signed engine payload per target
(spec 2.9, D14). Run them on a prepared host with depot_tools on PATH and
`CHROMIUM_SRC` set. Nothing here compiles in this repository; the scripts drive a
build on a separate host with the hardware named in `../README.md`.

| Script | Step |
|---|---|
| `fetch-depot-tools.sh` | Clone depot_tools and print the PATH line. |
| `sync-chromium.sh` | Fetch and sync the checkout to the pinned tag. |
| `apply-series.sh` | Copy `common.gni` into the tree and apply the patch series. |
| `gn-gen.sh <target>` | Write `out/<target>/args.gn` and run `gn gen`. |
| `ninja-build.sh <target>` | Compile the target with ninja. |
| `sign.sh <target>` | Sign the output for the target OS. |
| `build-target.sh <target>` | Run every step above in order for one target. |
| `apply-series.sh --report <file>` | Apply every patch that applies, and write one `"edit": "patch"` entry per refused patch to `<file>`. Exit 1 when a patch was refused. |
| `integrate.py` | Apply the renderer, embedder, extension-hiding and user-extension hooks to the patched tree. The step `integrate_automation_endpoint` holds the automation methods, `loadExtensions` among them (`integrate_automation_load_extensions`). The step `integrate_proxy_routes` holds the proxy rules of tabs and domains. CI runs it after `apply-series.sh`. The first broken anchor stops the run. |
| `integrate.py --report <file> [--only <step>]` | Run every edit and append each failure to the JSON array in `<file>`: `file`, `edit`, `marker`, `reason` and `anchor`. Exit 1 when the array holds an entry. `--only` runs one `integrate_*` step and repeats. |
| `release_watch.py` | The release routine of the engine version updates spec: `plan`, `watch`, `issue-body`, `schedule`, `draft-release` and `publish`. `engine-release-watch.yml` runs it on a manual dispatch; its daily schedule stays off while `ENGINE_RELEASE_SCHEDULE` is unset (spec amendment A2). |
| `verify-release.sh <chrome> <major>` | Read real Google Chrome, the engine with a rendered Linux device and the engine with no config in a private Xvfb, and compare the brands, the order, the GREASE entry and the versions with `chrome-<major>.json`. CI runs it after the `linux-x64` compile. |
| `release_compare.py` | The comparator of `verify-release.sh`. |
| `release_draft.py` | Draft `chrome-<major>.json` from reading A and the previous release file. `release_watch.py draft-release` calls it. |
| `release_publish.py attach` | Add one green target to the draft release `engine-v<version>`: the tarball, its `SHA256SUMS` line, `engine-<target>.json` and `checks-<target>.json`. |
| `release_publish.py check <version>` | Print the publish refusals of a downloaded draft. `release_watch.py publish` runs the same gate, then turns the draft final. |
| `brand.py [--check]` | Copy the browser icon from `engine/branding/theme/` into the tree. CI runs it after `integrate.py`. |
| `verify-spoof.sh <chrome>` | Prove each fingerprint surface on a compiled binary. |
| `verify-hardware.sh <chrome> [--devices id,id]` | Run the hardware leak test: launch each catalog device as the core does, headless and headful in a private Xvfb display, and compare each surface with the device config. The row groups are navigator, screen, fonts, emoji, WebGL, WebGPU, voices, plugins, platform APIs, masking and noise. Five rows come from the fingerprint-consistency spec 2.5: rectangle APIs agree, supplied pixels read back, page and worker canvas agree, canvas noise is live, and pointer types follow the device. After the devices, the case `desktop-touch-synthetic` runs the Dell XPS 15 config with `maxTouchPoints` 10, because no catalog desktop device has a touch screen. `hardware-probe/README.md` lists every row. |
| `verify-hide-extensions.sh <chrome>` | Prove `--antidetect-hide-extensions` on a compiled binary (spec R40, R41). |
| `verify-user-extensions.sh <chrome> [--shot-dir <dir>]` | Prove user extensions on a compiled binary (profile-extensions spec R2, D9, D10, R12, D13, R18 to R21). It loads the MV3 fixture of `fixtures/user-extension/` (versions 1.0 and 2.0 with one manifest `key`) with `--load-extension` into temp profiles, on a private Xvfb display with a private session bus. It checks the load with Enhanced Safe Browsing on, data across an omitting launch, an update and a rollback, `--antidetect-remove-extension-data`, the tab list, no DevTools port, `navigator.webdriver` and the extension traffic through a recording proxy. The r19 check saves a screenshot of a windowed engine for a person to read at live case L2. The `live_load` check (extensions-marketplace spec D6, R10) calls the `loadExtensions` method on an engine that started with no extension. It reads the page mark in a new tab, writes data, restarts with `--load-extension` of the same folder and reads the data back. `user_extensions_probe.py` holds the checks. |
| `verify-mobile-viewport.sh <chrome> [--headful]` | Prove the phone viewport and touch input of a mobile config at two window sizes (spec D38, R63). |
| `verify-geolocation.sh <chrome> [--headful]` | Prove that a config `geolocation` field answers `navigator.geolocation` in every frame with no Google location request, and that no field keeps the stock result. |
| `verify-automation.sh <chrome> [--headful]` | Run the engine automation checks of the agent-control spec on a private Xvfb display with openbox and a private session bus. `proxy_route_probe.py` holds the `proxy_routes_*` checks of the tab-and-domain-proxy spec, and `fake_proxy.py` their proxies. |
| `verify-automation.sh <chrome> --hidden [--backend default\|vulkan]` | Run the same checks on a private `kwin_wayland --virtual` screen with the GPU on (`private_compositor.py`, hidden-display spec 2.2, 2.3). The compositor runs under `bwrap` with only the display GPU's DRM nodes, a private bus and private config and cache folders. The engines get the absolute `WAYLAND_DISPLAY` and no `DISPLAY`. The run skips by name `page_focus`, `long_gesture_hold`, `covered_window` and `one_window_lane`, which read or drive X11 window state. |
| `cdp-eval.py <chrome> <url> <expr>` | Evaluate one expression over the CDP pipe; `--cdp-headful` and `--cdp-tap=X,Y` for the verify scripts. |
| `lib.sh` | Shared helpers: the pinned tag and the target matrix. Source only. |
| `CHROMIUM_TAG` | The pinned Chromium tag. |

## Inputs

- `CHROMIUM_SRC` names the `src/` checkout. Every script reads it. A missing
  value stops the script with the fix named.
- `build/CHROMIUM_TAG` holds the pinned tag. `sync-chromium.sh` checks it out.
- `ANTIDETECT_OUT_DIR` names the build folder under `CHROMIUM_SRC` for `gn-gen.sh` and
  `ninja-build.sh`. The default is `out/<target>`. A release build on a host that holds a dev
  build in `out/<target>` sets another folder, such as `out/linux-x64-release`.
- `NINJA_JOBS` sets the parallel job count of `ninja-build.sh`. Without it, autoninja picks one.
- The target name is one of `linux-x64`, `linux-arm64`, `win-x64`, `mac-arm64`,
  `win-arm64`, `android-arm64`.

## Tests

`python3 -m unittest discover -s engine/build/tests -p 'test_*.py'` runs the tests of the
release routine with no Chromium tree. `tools/verify.sh` runs them. The report mode tests run
`integrate.py --only` on the small trees in `tests/fixtures/integrate/`. `test_proxy_route_table.py` compiles the
route table of the engine with the host C++ compiler. `test_fake_proxy.py` checks the fake origins
of `proxy_route_probe.py`.

## Signing (spec 3.1)

`sign.sh` signs the output per OS: Authenticode on Windows, a Developer ID and
notarization on macOS, a detached signature on Linux, and apksigner on Android.
It reads every credential from the environment and prints no secret. The
variable names are in the script header. The build host supplies the values; no
key is written into this tree.

## One target per CI job

CI builds one target per job (spec 2.9 step 3). `build-target.sh <target>` is the
per-job entry point. Set `SKIP_SYNC=1` to reuse a synced tree across jobs on one
host.
