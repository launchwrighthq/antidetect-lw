# Hardware probe

The probe page reads every hardware surface of spec `docs/specs/2026-11-20-hardware-leaks.md`
in a page, two iframes and three kinds of worker. It is the check page of
`engine/build/verify-hardware.sh` and the collector page for the catalog research data (D15).

| File | Role |
|---|---|
| `probe.html`, `page.js` | The page. `window.__probe({fonts})` returns the result object. |
| `frame.html` | The iframe page. The page loads it same-origin and cross-site (`localhost` and `127.0.0.1` swapped). |
| `common.js` | The sections that a page, an iframe and a worker share. |
| `platform-apis.js` | The presence of each platform API, and `window.__platformCall(name)` for one call of a claimed API. |
| `masking.js`, `masking_checks.py` | Spec R8: `window.__masking()` repeats Pixelscan's two masking checks and draws a canvas and a WebGL fingerprint twice. `masking_checks.py` gives its rows. |
| `consistency.js`, `consistency_checks.py` | Spec `docs/specs/2026-11-23-fingerprint-consistency.md` 2.5: four rectangle APIs on one box, the pointer types, and the canvas readings of `common.js` on a page canvas. `window.__textDrawing(font)` draws the text again. `consistency_checks.py` gives the rows. |
| `worker.js`, `sw.js` | The dedicated and shared worker entry, and the service worker. |
| `server.py` | Serves the files on 127.0.0.1, records the request headers, saves posted results. |
| `run.py` | Launches one browser over the CDP pipe and writes the result JSON. |
| `launch-plan.ts` | Builds a profile launch with the core's own code: `buildRealEngineCommand`, `profileWindow`, `launchFontSet`, `deviceFit`, and the host record of `runHostProbe`. |
| `cdp.py` | The CDP clients: the pipe (`run.py`) and a standard-library WebSocket (`run_windows.py`). |
| `box.py` | The readable-size measure: a 100 CSS px box in a `Page.captureScreenshot` PNG. |
| `run_windows.py` | Runs the probe against a `chrome.exe` on a Windows host over ssh. |
| `run_mac.py` | Runs the probe against an engine on a macOS host over ssh, for a host without Node. |
| `checks.py`, `gpu_checks.py`, `platform_checks.py`, `compare.py` | Compare one result with its device config and the OS reference, one row per surface. `platform_checks.py` holds the platform API table of Chrome 141 per OS. |
| `stock-widths.json`, `stock_widths.py` | The widths of a stock OS font file that the research machine did not draw, and the tool that measures them. |

## Check a compiled engine

```bash
engine/build/verify-hardware.sh <chrome> [--devices id,id] [--headful-only|--headless-only] \
  [--reference-dir DIR] [--font-store DIR] [--engine-arg A]... [--ascii-config] [--keep DIR]
```

The script needs `pnpm install` in the repository, because `launch-plan.ts` runs with the `tsx` of
`app/core`. It runs these steps:

1. It reads the host record of the binary with the core's `runHostProbe`, as the app does for D9.
   On Linux the record holds the default backend (ANGLE on GL ES) and the vulkan backend (ANGLE
   on Vulkan, which a config with a `webgpu` block launches with). Xvfb changes what each backend
   draws on, so the headful runs take a second record from a headful probe in Xvfb
   (`launch-plan.ts host --mode headful`).
2. It renders each device config with the catalog command line.
3. `launch-plan.ts plan` writes the font set as a launch does: `antidetect-font-set.json`, and on
   Linux the link folder and `fonts.conf` with the generic and alias rules. It returns the engine
   flags of `buildRealEngineCommand` without `--antidetect-ipc-socket`, `FONTCONFIG_FILE`, the OS
   key, the GPU backend of the launch, and the `deviceFit` of the device against the record of
   that backend. The config switch carries an empty `noiseSeeds.rects`, from the core's
   `withRectNoiseOff`, as a profile launch does (fingerprint-consistency spec D1).
4. `run.py` launches the engine with those flags and that environment. A headless run adds the
   GPU flags of the host probe for that backend (on Linux `--use-angle=gl-egl`, or
   `--use-angle=vulkan --disable-vulkan-surface`), so it draws on the GPU of the host record. It runs the probe page, measures the box, and launches a browser with no profile at the
   same window size for the box baseline.
5. `compare.py` prints one row per surface.

`--engine-arg` passes one `ANTIDETECT_ENGINE_ARGS` value of the core to the probe and the launch.
The default run launches the engine with the flags of the core. `--ascii-config` is a diagnostic
only: it escapes the non-ASCII characters of the config switch, which the core does not do. Its
verdict line says so, and its PASS is not a D14 pass. The default font store is
`~/.antidetect-lw/fonts`.

| Verdict | Meaning |
|---|---|
| `ok` | The surface equals the config, the OS reference or the spec rule. |
| `FAIL` | The surface differs. The script exits 1. |
| `hostfit` | The surface differs, and the `deviceFit` shortfalls of the device on this host name every key of the row. D9 expects it, so the script does not fail. |
| `nodata` | The data to compare with does not exist yet. |
| `info` | A reading with no rule, such as the canvas hash. |

A `[rule]` row compares with a spec rule because the config has no data for that surface, for
example the WebGL1 limits in a WebGL2 context. The readable-size row compares the box in device
pixels with the no-profile box, within 1 %. It covers desktop profiles only (spec 3.3). A phone
gets an `info` row, and `run.py` skips its box baseline. The voice rows read the list 5 s after
the last `voiceschanged` event, at most 15 s after the page load.

The `platform` rows compare each `platformApis` key with Chrome 141 of the claimed OS
(`platform_checks.py`, the same table as `engine/README.md`, Platform APIs). Each claimed call
must settle as on that OS with no user at the sheet or picker, for example `share` rejects with
`AbortError` and `contacts` resolves `[]`. Chrome 141 on Android has no `SharedWorker`, so a phone
profile has no shared-worker rows.

The storage and Bluetooth rows come from `docs/specs/2026-11-23-host-signal-consistency.md`,
section 2.8 (`host_signal_checks.py`). `launch-plan.ts plan` gives the config the `storage` and
`bluetooth` blocks of a profile launch with the same canvas seed (`app/core/src/storageVolume.ts`),
and names them in `hostSignals`. A launch without a block fails each row of that block.

| Row | Fails when |
|---|---|
| `storage quota`, `(temporary)`, `(bucket)` | `navigator.storage.estimate()`, `webkitTemporaryStorage.queryUsageAndQuota()` or `StorageBucket.estimate()` gives another quota than Chromium computes from `storage.volumeBytes`: the volume times 0.8, truncated, times 0.75, truncated. |
| `call bluetoothAvailability` | `getAvailability()` does not resolve to `bluetooth.adapterPresent`. |
| `call bluetoothRequestDevice` | With `adapterPresent` false, the call does not reject with `NotFoundError` "Bluetooth adapter not available.". With `adapterPresent` true, it neither rejects with `NotFoundError` "User cancelled the requestDevice() chooser." (a host without an adapter) nor waits at the chooser (a host with one). |

The Bluetooth rows run for a Windows, macOS or Android claim, which has `navigator.bluetooth`. To
check a host without an adapter on Linux, run the script with
`DBUS_SYSTEM_BUS_ADDRESS=unix:path=/nonexistent`: the engine then reaches no BlueZ.

The `face that differs from the page (<scope>)` rows compare the WebGL face of each iframe and
worker with the page: the extensions in order, every parameter, the shader precision and the
enforced limits. A host shortfall shows in every scope alike, so these rows are never `hostfit`.

The masking rows (spec R8) repeat the two checks of Pixelscan's fingerprint page. `run.py` reads
`window.__masking()` in the probe launch and in two more launches of the profile: one with the
same noise seeds and one with other seeds.

| Row | Fails when |
|---|---|
| `red quad readPixels reads back exact (noNoise)` | The SHA-256 of a `readPixels` of Pixelscan's solid red WebGL quad (256 x 24) differs from the exact quad. A row before it checks that the exact quad hash is Pixelscan's fixed hash. |
| `solid blocks read back exact, 2 runs (canvasTest)` | A pixel of the 14 solid 5 x 5 blocks differs after `getImageData`, directly or after a `toDataURL` round trip, or the two runs give two data URLs. |
| `<surface>: two runs equal`, `same seed relaunch equal` | A fingerprint hash changes within a page or between two launches with one seed. |
| `<surface>: another seed differs` | Other noise seeds give the same hash, so the noise is not per profile. |

The surfaces are `canvas dataUrl` and `canvas imageData` (text, emoji, arcs, a gradient, a shadow
and a blend mode) and `webgl readPixels` (a triangle with one color per vertex).

The consistency rows come from `docs/specs/2026-11-23-fingerprint-consistency.md`, section 2.5.
They run for every device, headless and headful. The expected values come from that spec and the
device config, so a stock Chrome passes the `rects` and `canvas` rows with no noise.

| Row | Fails when |
|---|---|
| `rectangle APIs agree: <API>` | A fixed 200 by 50 px box at 100, 100 does not read exactly `[100, 100, 200, 50]`. There is one row for each of `getBoundingClientRect`, `getClientRects`, `Range.getBoundingClientRect` and `IntersectionObserver`. |
| `supplied pixels read back (page)`, `(worker)` | One of 1024 distinct opaque pixels differs between `putImageData` and `getImageData`, on a page canvas or on an `OffscreenCanvas` in the dedicated worker. |
| `page and worker canvas agree (<font>)` | One text drawing gives two SHA-256 values of its `getImageData` bytes: one on a page canvas and one on an `OffscreenCanvas` in the dedicated worker. An empty drawing fails too. |
| `supplied pixels after a same-size reset (page)`, `(worker)` | One of the 1024 pixels differs when the canvas held text before a reset with `canvas.width = canvas.width`. A reset canvas holds only the supplied pixels. |
| `supplied pixels drawn under composite copy (page)`, `(worker)` | One of the 1024 pixels differs after `drawImage` of an `ImageBitmap` of them with `globalCompositeOperation = "copy"`. A composite operation alone is no noise trigger. |
| `canvas noise is live: two reads equal` | The second and the third `getImageData` read of one canvas differ. The first read is left out: stock Chrome moves a GPU page canvas to the CPU at the second read, and its first read differs from the later ones (8 pixels by 1 on Chrome 149 with ANGLE GL). |
| `pixels that differ, first read against second` | More than 100 pixels of that first read differ from the second. On a Linux host with ANGLE GL, the engine gives 0 to 22 with a canvas seed and 23 without one, and Chrome 149 gives 8. A noise that differs between the GPU and the CPU snapshot gave 730 to 813. |
| `canvas noise is live: same seed relaunch equal` | The first read of the text drawing changes between two launches with one seed. |
| `canvas noise is live: another seed differs` | A launch with other noise seeds gives the same text drawing. |
| `pointer types follow the device: <reading>` | `(any-pointer: fine)`, `(any-pointer: coarse)`, `(any-hover: hover)`, `(hover)` or `'ontouchstart' in window` differs from the table below. |

| Device config | `any-pointer: fine` | `any-pointer: coarse` | `any-hover: hover` | `hover` | `ontouchstart` |
|---|---|---|---|---|---|
| Desktop, `maxTouchPoints` 0 | true | false | true | true | false |
| Desktop, `maxTouchPoints` above 0 | true | true | true | true | false |
| Mobile | false | true | false | false | true |

The text drawing is 30 ASCII characters at 20 px on a 240 by 60 canvas. Its font is the first
family of the device font list that the page has, so the page and the worker draw one named face.
The two seed rows use the two relaunches of the masking rows: `run.py` calls
`window.__textDrawing(font)` there with the font of the probe launch. A result of `run_windows.py`
or `run_mac.py` has no relaunch, and its two relaunch rows read `nodata`.

## OS reference data

The font, generic-family and emoji rows compare with a real Chrome run of the claimed OS, from
`packages/device-catalog/research/`:

| OS key | Reference file |
|---|---|
| `windows-10`, `windows-11` | `windows-laptop-rtx4090/windows-11-intel-uhd.json` (Windows 11, Chrome 157, headless) |
| `macos-12` to `macos-15` | `macos-desktop-m4/macos-26.5-apple-m4.json` (macOS 26.5, Chrome 157, headless) |
| `android-11` to `android-16` and the vendor keys | The BrowserStack run that `check.fontWidths` of the OS profile names, for example `browserstack/samsung-galaxy-s24-android14.json` for `android-14-samsung` (real phone, Chrome 114 to 152). An Android key with no such run has no reference, and its rows name the reason. |
| `ubuntu-24.04` | None yet. The rows compare with the rendered config, or read `nodata`. |

The reference run decides which device families a profile must show. The font rows of each frame
are these:

| Row | Fails when |
|---|---|
| `device families present` | A listed family that the reference shows present is absent in the engine. |
| `families the real OS lacks absent` | A listed family that the reference shows absent is present in the engine. On the macOS reference these are `Apple LiGothic` and `Apple LiSung`, on the Windows reference `HoloLens MDL2 Assets`. The device files are locked, so the check follows the real OS. |
| `known gap: <reason>` | A family of `KNOWN_GAP_FAMILIES` in `checks.py` is absent, or its widths differ. The store has no file for it. The row fails D4 and D6, and the summary lists it on its own. No family is a known gap now. |
| `accepted gap: vendor face, spec A6` | Never. The row lists each family of `ACCEPTED_GAP_FAMILIES` that is absent or whose widths differ, and the summary lists it on its own. |
| `device families, no OS reference` | Never (`nodata`). A listed family that the reference does not cover, or every family of an OS key with no reference. |
| `other-OS families absent` | A fixed family of another OS that the device does not list is present. |

The widths of `Franklin Gothic Medium` on a Windows profile come from `stock-widths.json`, not
from the reference run. A stock Windows 11 device draws that family from
`C:\Windows\Fonts\framd.ttf`, and so does the engine from the font store.
`stock_widths.py` gives the widths of a font file: the HarfBuzz advances at 48 px with no hinting.
It reproduces the reference widths of Arial, Calibri, Segoe UI, Times New Roman and Consolas
exactly. The entry records the SHA-256 of the measured `framd.ttf`. The replacement applies only
to the research reference, not to a `--reference-dir` file.

The widths of `PingFang HK`, `PingFang SC` and `PingFang TC` on a macOS profile also come from
`stock-widths.json`. The macOS 26 reference run draws them from `PingFangUI.ttc`, a variable
`hvgl` face: 655.58 and 1308.42 px. The BrowserStack runs `research/browserstack/macos-12.json`,
`macos-14.json` and `macos-15.json` measured 650.784 and 1297.872 px. These equal the
`stock_widths.py` widths of `PingFang.ttc` of the macOS 15 font asset, the file that the engine
draws from the store (`engine/fonts/README.md`, PingFang).

```bash
uv run --no-project --with uharfbuzz python -I stock_widths.py ~/.antidetect-lw/fonts/windows-11/framd.ttf
uv run --no-project --with uharfbuzz python -I stock_widths.py ~/.antidetect-lw/fonts/macos-15/PingFang.ttc --index 3
```

A generic family passes when its test-string widths equal the reference widths within 0.5 px. With
no reference, it passes when it resolves to the `genericFonts` family of the config, or to a listed
family.

An Android vendor face with no file in the font store gives `accepted gap: vendor face, spec A6`
rows: the user accepted each face of the table below (spec A6). They do not fail a run, and the
summary lists them on their own. A family of `KNOWN_GAP_FAMILIES` or a shape hash of
`KNOWN_GAP_EMOJI_SHAPES` in `checks.py` gives `known gap` rows, which fail D4 and D6. Both sets are
empty. The faces of a source phone that `tools/collect-os-fonts.sh` adds from
`~/.antidetect-lw/fonts-extra/` cover SamsungOne on Android 12 and 13, RobotoNum3 and the Samsung
emoji of One UI 3 to 5.

| Face | Families or rows | Evidence |
|---|---|---|
| SamsungOne | `sec` on Android 14 and 15 | 663.36 px and 1256.64 px against 661.05 px and 1229.16 px for Roboto (Galaxy S24, S25). |
| OnePlus Sans | `sys-sans-en` on Android 13 to 15 | 663.89 px and 1237.68 px (OnePlus 11R), 663.89 px and 1237.01 px (OnePlus 12R), 620.45 px and 1163.33 px (OnePlus 13R). |
| Samsung Roboto Thin of One UI 3 | `sans-serif-thin` widths on the Galaxy M32 (Android 11) | 663.09 px for test string 1 against 661.78 px for stock Android 11 (Moto G71) and the engine. Test string 2 is 1194.12 px on both. Neither AOSP nor the source phone has the face. |
| Samsung emoji of One UI 6 and 7 | Emoji widths and shape, shape hash `ea92448c` | The source phone face inks 909 pixels where One UI 6 and 7 ink 941. |

The Samsung emoji of One UI 3 and 4 (shape hash `9c7896a5`, Galaxy M32, S21 and S22) is no gap.
Those phones lack U+1FAE0 and draw it from Noto Color Emoji at 59.89 px. On `android-11` and
`android-12` the store serves the source phone face without the emoji of Emoji 14.0 and later
(`engine/fonts/README.md`), so the engine draws U+1FAE0 from Noto too.

`--reference-dir DIR` replaces the reference of an OS key with `DIR/<os-key>.json` when that file
exists.

## Check a Windows host

`run.py` needs POSIX file descriptors for the CDP pipe. `run_windows.py` runs Chrome headless on
the Windows host with `--remote-debugging-port` on 127.0.0.1. One ssh session forwards that port to
this machine and the page server to the Windows host. A PowerShell script there starts Chrome with a
temp profile, stops it when the probe ends, and removes every temp file.

```bash
python3 -I run_windows.py --out stock.json --host <ssh host>
python3 -I run_windows.py --out xps.result.json --config xps.json --host <ssh host> --host-record host.json \
  --chrome 'C:\path\to\engine\chrome.exe' --remote-font-store 'C:\Users\<user>\.antidetect-lw\fonts'
python3 -I compare.py --config xps.json --result xps.result.json --label xps-windows
```

The first command probes the stock Chrome with no profile. The host record of a Windows engine
is the `host_capabilities` row of the core on that host, or `launch-plan.ts host` where Node runs. A Windows command line holds at most 32767
characters, so `run_windows.py` refuses a longer config. The box baseline does not run there.

## Check a macOS host

`run.py` needs `launch-plan.ts`, and a macOS host may have no Node. `run_mac.py` makes the plan here for
`darwin`, with the files of `--remote-font-store`. It starts the engine headless on the host with
`--remote-debugging-port`, over the same tunnel as `run_windows.py`. A bash script there removes
the temp profile when the probe ends. The box baseline and the masking relaunches do not run.

```bash
python3 -I run_mac.py --out mbp.result.json --config mbp.json --host <ssh host> --host-record host.json \
  --chrome /path/to/Chromium.app/Contents/MacOS/Chromium --remote-dir /path/to/tmp \
  --remote-font-store /path/to/.antidetect-lw/fonts
```

## Collect on real Chrome

With Python on the host (Linux, macOS):

```bash
python3 -I run.py --chrome "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --out macos-26.json --collect --catalog-fonts
```

`--catalog-fonts` measures the union of all catalog device font families. Copy that list to a
host without the repository with `--fonts FILE` (a JSON list). The run is headless unless you pass
`--headful`. `run.py` needs a POSIX host, because the CDP pipe uses file descriptors 3 and 4.

With a browser only (a Windows host with no Python), serve the page from this machine and open it
through an SSH reverse tunnel:

```bash
python3 -I server.py 18765 --options fonts.json --save-dir results --once
ssh -R 18765:127.0.0.1:18765 <ssh host> "<chrome.exe> --headless=new --user-data-dir=<tmp> http://127.0.0.1:18765/?auto=1&name=windows-11"
```

`fonts.json` holds `{"fonts": [...]}`. The page posts its result to `/result`, and the server
saves it as `results/<name>.json`, then exits. Stop the remote Chrome after that. On BrowserStack, open the same URL through BrowserStack Local,
or call `window.__probe({fonts})` from the driver. `speak()` needs a user activation: a driver
that cannot give one gets the `not-allowed` error in `speak.events`. The utterance runs at volume 0.

## Result shape

Each section that throws holds `{error}` instead of its fields.

| Key | Content |
|---|---|
| `navigator`, `high` | Navigator values and the high-entropy client hints of the page. |
| `screen` | `screen.*`, `devicePixelRatio`, inner and outer size, `screenX`/`screenY`, and the media features `mqDeviceWidth`, `mqDeviceHeight`, `mqWidth` (px, by a `min-` search), `mqResolution` (dppx), `pointer`, `hover`, `colorGamut`. |
| `afterMaximize` | `run.py --maximize` only: `method` (`windowState`, or `bounds` with no window manager), the window `bounds` and `screen` again. |
| `fonts` | `presence` (family to boolean, width test against three generic bases), `otherOs` (the fixed 24 other-OS families, 6 per OS), `widths` (each listed family to the widths of `testStrings` at 48 px), `generics` (each CSS generic to its widths and the present listed families with equal widths). |
| `emoji` | `emoji` (the fixed set), `widths` at 48 px, `presence` of the emoji faces, `resolvesTo` (the present faces that draw the emoji), `shape` (`hash` and `inked` pixels of the first emoji at 32 px). |
| `webgl`, `webgl2` | `parameters` (constant name to value, plus `UNMASKED_VENDOR_WEBGL` and `UNMASKED_RENDERER_WEBGL`; null when the context has no such constant), `extensions` in order, `shaderPrecision` (`<SHADER>.<TYPE>` to `{rangeMin, rangeMax, precision}`), `limits` (per limit: `limit`, `atLimit` and `aboveLimit` GL error names; `clampedTo` for the viewport; `aboveLimitLinks` for uniform vectors). |
| `webgpu` | `present` (navigator.gpu exists), `adapter` (null, or `info`, `features`, `limits`), `deviceAtLimit`, `deviceAboveLimit` (`ok` or the error name), `missingFeature`, `deviceMissingFeature`. |
| `voices` | `firstCall` (the length of the first `getVoices()`), `voiceschanged`, `events` (`ms` and list `length` of each `voiceschanged`), `waitedMs`, `voices` (`name`, `lang`, `localService`, `default`, `voiceURI`). |
| `speak` | `events` (`type`, `ms`, `error`) and `timedOut`. |
| `plugins` | Plugin names, MIME types and `pdfViewerEnabled`. |
| `localFontAccess` | `typeof queryLocalFonts` and the `local-fonts` permission state. No prompt. |
| `platformApis` | Each key of `PLATFORM_API_TESTS` in `platform-apis.js` to true or false, plus `connectionType` and `downlinkMaxValue` as strings. `notificationConstructor` is null when the notification permission is granted, so the probe never shows a notification. |
| `platformCalls` | `run.py` and `run_windows.py` only. The outcome (`resolved` with `value`, `rejected` with `name` and `message`, or `timeout` after 5 s) of each call of a present API: `share`, `digitalGoods`, `contacts`, `barcodeFormats`, `barcodeDetect`, `nfcScan`, `bluetoothAvailability`, `bluetoothRequestDevice`, each with a fresh user activation, and `shareNoActivation` without one. A `timeout` fails its row, except for `bluetoothRequestDevice` with a claimed adapter. |
| `storage` | `quota` of `navigator.storage.estimate()`, `temporaryQuota` of `webkitTemporaryStorage.queryUsageAndQuota()` and `bucketQuota` of `StorageBucket.estimate()` for the bucket `hardware-probe`. |
| `iframe`, `crossSiteIframe` | `navigator`, `screen`, a WebGL1 and WebGL2 summary (`renderer`, `MAX_TEXTURE_SIZE`, `extensionCount`, `extensionHash`, and `face` in the `webgl` shape), the plugin count and `fonts`. |
| `dedicatedWorker` | `navigator`, `high`, the WebGL summaries, `webglFull` and `webgl2Full` (the `webgl` shape), `webgpu`, `fonts`, and `suppliedPixels`, `suppliedAfterReset`, `suppliedComposite` and `textDrawing` in the shape of `consistency`. |
| `sharedWorker`, `serviceWorker` | `navigator`, `high` and the WebGL summaries. |
| `headers` | The request headers per path on 127.0.0.1 (`/`, `/echo`, `/frame.html`), and per host and path on another host. |
| `canvasHash`, `audioHash`, `battery`, `mediaDevices` | As named. |
| `masking`, `maskingSameSeed`, `maskingOtherSeed` | `redQuad` (`hash`, `exactHash`, `pixelscanHash`, `changedBytes`), `solidBlocks` (`exact`, `sameDataUrl`, `urlHash`), `canvas` (two runs of `dataUrl` and `imageData`) and `webgl` (two `readPixels` hashes). The last two come from `run.py --config` only. |
| `consistency` | `rects` (each of `getBoundingClientRect`, `getClientRects`, `rangeGetBoundingClientRect` and `intersectionObserver` as `[x, y, width, height]`), `pointerTypes` (`anyPointerFine`, `anyPointerCoarse`, `anyHover`, `hover`, `ontouchstart`), `suppliedPixels`, `suppliedAfterReset` and `suppliedComposite` (each `pixels`, `differing`) and `textDrawing` (`font`, `fontPresent`, `inked` pixels, and `reads`, the SHA-256 of three `getImageData` reads, and `firstReadDrift`, the pixels that differ between the first two). |
| `textDrawingSameSeed`, `textDrawingOtherSeed` | `run.py --config` only: `textDrawing` of the page in the two relaunches. |
| `box`, `boxBaseline` | `run.py --config` with a desktop config only: the 100 CSS px box in device pixels (`width`, `height`, `screenshot` size, `page` inner size and ratio), with the profile and with no profile. |
| `browserVersion`, `launch` | `run.py` and `run_windows.py` only: `Browser.getVersion`, the launch mode, window manager, flags without the config, `env`, `configSwitchAscii`, and with a config the `osKey`, `fit`, `fontSet` and `hostSignals` of `launch-plan.ts`. |
