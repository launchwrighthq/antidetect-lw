# Hardware leaks

Date: 2026-11-20
Status: in-progress - amendment A9 adds R9 to R11, built; the earlier rows are audited 26 of 26 rows done; the host results in `engine/build/hardware-probe/results/` pass 47 of 47 devices on each host.

A real-engine test on 2026-11-20 ran five catalog profiles through one probe page. Each profile
reported its own CPU threads, memory, platform, user agent, client hints, screen size and GPU name.
The values agreed in the page, in the three kinds of worker, in an iframe and in the HTTP headers.
Six signals still came from the host machine and gave the profile away. Three more surfaces had no
measured data at all.

This spec delivers, on a Linux, a Windows and a macOS engine host:

1. **A window that fits its claimed screen.** A desktop profile reports the claimed screen to CSS,
   keeps its window inside that screen, and reports the claimed pixel ratio.
2. **The real fonts of the claimed OS.** A profile sees only the fonts of its device file, drawn
   from the real font files of that OS, emoji included. Host fonts are invisible.
3. **The GPU of the claimed device.** WebGL1, WebGL2 and WebGPU report and enforce the measured
   limits, extensions, precision and adapter identity of the claimed GPU.
4. **The voices of the claimed OS.** `speechSynthesis` lists the measured voices of that OS.
5. **Phone plugins.** A phone profile reports no plugins and no PDF viewer.
6. **Measured OS and GPU data.** New catalog data, collected on BrowserStack, a Mac and a Windows
   machine, backs every new surface.
7. **A hardware check script.** One script runs the probe for catalog profiles against a compiled
   engine and fails on any leak.

## 1. Scope and current behavior

### 1.1 What the owner asked

The owner asked whether each profile reports its own hardware: a different CPU, screen and GPU.
The owner asked for an analysis with real tests, and then for a spec that fixes the leaks.

The owner's answers to the first draft are in section 4 as A1 to A3.

### 1.2 Acting accounts

| Account or host | Use | Authorization |
|---|---|---|
| BrowserStack Automate | Collect voices, WebGL, WebGPU and emoji data on real Windows, macOS and Android devices. | The owner asked for it (A2). The keys are `BROWSERSTACK_USERNAME` and `BROWSERSTACK_ACCESS_KEY`, passed with `ah env run`. No value is printed. |
| A Mac (Apple silicon) | Collect data with headless Chrome. Copy the macOS font files to the operator font store. | The owner asked for it (A2). |
| A Windows 11 machine | Collect data with headless Chrome. Copy the Windows font files to the operator font store. | The owner asked for it (A2). |
| A Linux host with a real GPU | Live runs L1 and L2. | Q2. |

### 1.3 Current implementation (local `main`)

| Area | Implemented | Gap |
|---|---|---|
| Screen values | `engine/build/integrate.py` hooks `screen.width`, `height`, `availWidth`, `availHeight`, `colorDepth` and the orientation to the device profile. | CSS media features (`device-width`, `device-height`) and the window geometry (`outerWidth`, `outerHeight`, `screenX`, `screenY`) read the real display. |
| Pixel ratio | The `antidetect_dpr` hook in `LocalFrame` returns `screen.devicePixelRatio` for a mobile config only. `content/browser/antidetect/mobile_emulation.cc` sends phone `DeviceEmulationParams` to each main frame widget. | A desktop profile reports the host ratio. |
| Window size | `app/core/src/profileWindow.ts` opens a desktop window maximized. | A maximized window is larger than a claimed screen that is smaller than the monitor. |
| Fonts | `engine/patches/0009-fonts.patch` holds a scaffold (`FontAllowed`, `FontList`) with `IMPLEMENT` blocks. `integrate.py` wires nothing. | Every profile sees the host fonts and draws with them. |
| WebGL | `integrate.py` spoofs the unmasked vendor and renderer, and noises `readPixels`. The device files hold WebGL1 `parameters`, `extensions` and `shaderPrecision`. | Nothing reads those fields. No WebGL2 data exists. Limits are not enforced. |
| WebGPU | Stock behavior. | A Linux host returns no adapter. A Windows or macOS host returns its real adapter. |
| Voices | `0014-misc.patch` scaffold only. No device file holds voices. | `getVoices()` lists the host voices. |
| Plugins | `0014-misc.patch` scaffold only. | A phone profile reports the 5 desktop PDF plugins. |
| Engine targets | `engine/build/build-target.sh` and CI build `linux-x64`. | No Windows or macOS engine is built. |
| Verify scripts | `verify-spoof.sh`, `verify-mobile-viewport.sh`, `verify-geolocation.sh`. | No script checks catalog profiles across surfaces, workers, iframes and headers. |

Measured with a Linux x64 engine build (Chrome 141.0.7390.54) on a Linux host:

| Leak | Reading |
|---|---|
| Window larger than screen | Headful in Xvfb 1920x1080, maximized. The MacBook Pro M3 profile reported screen 1512x982 and window outer 2048x1236. |
| CSS screen | `matchMedia("(device-width: 1512px)")` was false for the MacBook profile and true for the Galaxy S24 profile. |
| Desktop pixel ratio | 1 headless and the host ratio headful for every desktop profile. The device files claim 1.5 (XPS) and 2 (MacBook). |
| Fonts | All profiles found the host fonts, for example DejaVu Sans and Liberation Sans, and none of Segoe UI, Calibri, Helvetica Neue or Menlo. |
| WebGL limits | `MAX_TEXTURE_SIZE` 8192 and 35 extensions headless (SwiftShader), and the host GPU limits headful (Mesa). The device files claim 16384 and 35 (XPS), 16384 and 38 (MacBook), 8192 and 30 (Galaxy S24). |
| Phone plugins | The Galaxy S24 profile reported 5 plugins. Its device file holds 0. |
| WebGPU | `requestAdapter()` returned null for every profile. |

`navigator.webdriver` true and the `Accept-Language` value `en-US,en;q=0.9` were test artifacts
and stock behavior, not leaks.

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| `2026-11-17-antidetect-browser.md` 2.2, Fonts row | Built for Linux, Windows and macOS hosts by D4 to D6. |
| `2026-11-17-antidetect-browser.md` 2.2, Misc row (plugins, MIME types, voices) | Built by D10 and D11. |
| `2026-11-19-antidetect-app.md` D38 (a mobile config makes every tab a phone) | D1 adds the same emulation for a desktop config. D38 does not change. |
| `profileWindow.ts` rule "a desktop profile opens maximized" | D2: a desktop window opens at the claimed available screen size. |
| `2026-11-20-device-catalog-package.md` D6 (a device id keeps its values) | Kept. New data lives in OS profile and GPU profile files that render joins to a device (D12), so no device file changes. |
| `2026-11-20-device-catalog-package.md` D1 (one package, two readers) | Both readers join the new files. |

### 1.5 Exclusions

- No change to the HTTP, TLS or HTTP/2 fingerprint.
- No font file of Windows or macOS enters git, a wheel, an installer or a release (D5).
- No sound output for a spoofed voice. A spoken utterance runs its events with no audio (D11).
- No Android engine host.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | A desktop config gets device emulation on each main frame widget, as a phone config does: the claimed screen size, the claimed pixel ratio and a desktop screen type. The page area is capped at the claimed available screen (2.2). | The emulation path already makes CSS, window geometry and the pixel ratio agree for phones. It lives in the content layer, so it runs on every host OS. | Hook each surface one by one: each hook misses a path, such as an iframe or an image-set choice. |
| D2 | The core opens a desktop window at the claimed `availWidth` by `availHeight` (2.3). | That size gives a page area at the cap with no scaling on a large enough monitor. | Keep maximized: the page draws scaled with empty bands. |
| D3 | `devicePixelRatio`, the `resolution` media feature and `Sec-CH-DPR` report the claimed ratio for every config. A CSS pixel keeps the host size while the page fits (2.2). | A MacBook reports 2. The page must stay readable at the user's monitor scale. | Report the ratio to script only: the `resolution` query and `srcset` then disagree. |
| D4 | The engine draws text only from a private font set for the launch: the real font files of the claimed OS plus the redistributable faces that the device file lists. Each host builds it with its own font API: fontconfig on Linux, a DirectWrite font set on Windows, process-scope CoreText registration on macOS (2.4). | Real files give exact glyph metrics and the real emoji. Each OS loads fonts through a different API, so each host needs its own loader. | Metric-compatible look-alike fonts: a width table per font tells them apart (first-draft risk, removed by A3). |
| D5 | The Windows and macOS font files come from machines the operator owns: `tools/collect-os-fonts.sh` copies them from a Windows machine and a Mac into the operator font store `~/.antidetect-lw/fonts/<os-key>/`. They never enter a wheel or a public release. A separate font store holds them, and the server image and the one-file installer carry them (A7, A8). A host whose store lacks an OS still runs that OS's devices, and the Fonts machine check names the gap (2.4, 2.9, A4). | The files are licensed to the operator's machines, not to the project. The operator uses them on their own hosts. | Ship them in the app: that redistributes licensed fonts. |
| D6 | The renderer accepts a font family only when the device file lists it, or when it is a CSS generic family. The Local Font Access API lists only those families. On macOS, where system fonts cannot be unregistered, this allowlist hides them (2.4). | The private set can hold more faces than one device lists, and a macOS host keeps its system fonts. | Rely on the private font set alone. |
| D7 | WebGL1 and WebGL2 `getParameter`, `getShaderPrecisionFormat`, `getSupportedExtensions` and `getExtension` answer from the GPU profile (2.5). | Those are the measured values of the claimed GPU. | Answer from the host. |
| D8 | The engine enforces each claimed limit. A call above a claimed limit fails with the WebGL or WebGPU error that the real GPU gives (2.5, 2.6). | A reported limit that does not hold is a test a page can run. | Report without enforcing (first draft, removed by A3). |
| D9 | Every complete device runs on every host (A4). The core records the host GPU capabilities once per engine binary and checks the machine. Where the host meets a claim, the engine enforces the claim in full. Where it does not, the page still reads the claim, the real limit is the smaller of host and claim, and the machine check names the shortfall. A status bar shows the machine check (2.9). This replaces the strict rule of 2026-11-20 that removed such devices from the pool. | Measured 2026-11-20: no Linux GPU backend meets the claims of any catalog device, so the strict rule left a Linux host with 0 of 47 devices. Only an active test above the host limit can see the gap. | Keep the strict rule: a Linux host then runs no profile (the owner chose against it, A4). |
| D10 | `navigator.plugins`, `mimeTypes` and `pdfViewerEnabled` follow the device file (2.7). | Real phones report no plugins (BrowserStack, 2026-11-19). | Hide plugins on every profile. |
| D11 | `speechSynthesis.getVoices()` and the `voiceschanged` event list the voices of the OS profile, with their names, languages, `localService`, `default` and `voiceURI`. `speak()` runs the start, boundary and end events at a measured speaking rate, with no audio (2.7). | The voice list differs per OS and is a common fingerprint. A Linux host has no voices to give. | Map each voice to a host voice: a Linux host has none, and a Windows host would speak with the wrong voice. |
| D12 | The device catalog gains OS profile files `data/os/<os-key>.json` (voices, emoji font, generic family defaults) and GPU profile files `data/gpu/<gpu-key>.json` (WebGL1, WebGL2 and WebGPU data). Render joins them to a device by its platform version and its WebGL renderer. A device enters the random pool only when both profiles exist (2.8). | One GPU or OS has many devices. The device files stay unchanged under their locks. | Add the fields to each device file: every id would change. |
| D13 | WebGPU reports the GPU profile adapter `info`, `features` and `limits` on every host. Without WebGPU data, `requestAdapter()` returns null on every host (2.6). | A Windows or macOS host would otherwise show its real adapter. | Leave stock WebGPU on: it leaks the host GPU. |
| D14 | `engine/build/verify-hardware.sh <chrome>` runs the probe for catalog profiles, headless and headful, and fails on any leak of 1.3 or any surface of D1 to D13 that differs from the profile (2.10). On Windows and macOS it runs headless only. | One script keeps every surface fixed across engine changes. | Keep the scratch probe outside the repository. |
| D15 | Data collection runs a collector page in real Chrome on BrowserStack Automate, a Mac and a Windows machine. It waits for `voiceschanged` before it reads voices. Every value records its source, Chrome version and date (2.8). | The 2026-11-19 run read voices before they loaded and got empty lists. | Take values from public tables only: they name no method. |

### 2.2 Desktop emulation and pixel ratio (D1, D3)

The engine applies a desktop emulation to each primary main frame widget when
`navigator.userAgentData.mobile` is false and the config has a screen block. The emulation keeps
mouse input, a fine pointer and hover.

| Surface | Value under the emulation |
|---|---|
| `screen.width`, `screen.height`, avail sizes | The config values, as now. |
| `device-width`, `device-height` media features | `screen.width` and `screen.height`. |
| `devicePixelRatio`, `resolution`, `Sec-CH-DPR` | `screen.devicePixelRatio`, in every frame, a cross-site iframe included. |
| `outerWidth`, `outerHeight` | At most `availWidth` and `availHeight`. |
| `innerWidth`, `innerHeight` | The page area in CSS pixels, at most `availWidth` by `availHeight` minus the browser frame. |
| `screenX`, `screenY` | A position that keeps the window inside the available screen. |

The page area in CSS pixels equals the real page area at the host scale while it fits the cap. A
larger window lays the page out at the cap and draws it scaled to fit, from the top-left corner.

### 2.3 Window size (D2)

`profileWindow` gives a desktop profile the size `availWidth` by `availHeight` in screen pixels.
The window manager can clamp it on a smaller monitor. The user can still resize or maximize it, and
2.2 keeps the page inside the cap.

### 2.4 Fonts (D4, D5, D6)

| OS key family | Source of the files |
|---|---|
| `windows-10`, `windows-11` | `C:\Windows\Fonts` of a Windows machine, copied by `tools/collect-os-fonts.sh`. A Windows 10 profile uses the Windows 11 files, and D6 hides the families that Windows 10 lacks. |
| `macos-12` to `macos-15` | `/System/Library/Fonts` and `/Library/Fonts` of a Mac, copied the same way. The OS profile records the macOS version of the files. |
| `android-*` | AOSP fonts (Roboto, Noto, Droid), which are redistributable, from the AOSP source or the Debian packages. A vendor font with no redistributable file (for example SamsungOne) maps to the face that the measured width test of 2.8 found closest, and the OS profile records it as inferred. |
| `ubuntu-24.04` | The Ubuntu 24.04 font packages, which are redistributable. |

1. Every OS key, the redistributable ones included, has its files in the operator font store,
   filled by `tools/collect-os-fonts.sh`. No font file enters git. `engine/fonts/README.md` lists
   each source and its license. The core builds the private font set for each launch from the
   store. It holds only the families of the device file, plus the emoji face and the generic
   defaults of the OS profile.
2. Linux host: the core writes a `fonts.conf` in the profile folder that names only the set's
   folder, and starts the engine with `FONTCONFIG_FILE` set to it.
3. Windows host: the engine builds a DirectWrite custom font set from the file list that the core
   passes, and the browser-side font proxy serves that set instead of the system collection.
4. macOS host: the engine registers the set's files with process scope through CoreText. D6 hides
   every system family that the device file does not list.
5. Every host: the renderer refuses a family outside the device file, except a CSS generic family.
   `sans-serif`, `serif`, `monospace` and `system-ui` resolve to the OS profile defaults (for
   example Arial and Segoe UI on Windows, Helvetica and the system UI font on macOS, Roboto on
   Android).

### 2.5 WebGL (D7, D8)

| Call | Answer |
|---|---|
| `getParameter(p)`, `p` in the GPU profile for that context version | The profile value, in the WebGL type of `p`. |
| `getParameter(p)`, other `p` | The host value. |
| `getShaderPrecisionFormat(shader, type)` | The profile value. |
| `getSupportedExtensions()` | The profile list for that context version, in its order. |
| `getExtension(name)` outside that list | `null`. |
| A call above a claimed limit (texture size, renderbuffer size, viewport, uniform and attribute counts) | The `INVALID_VALUE` or `INVALID_OPERATION` that the WebGL specification gives for that limit. |

The same answers hold in a worker `OffscreenCanvas` and in an iframe.

### 2.6 WebGPU (D8, D13)

`requestAdapter()` returns an adapter whose `info`, `features` and `limits` are the GPU profile
values. `requestDevice()` refuses a required limit above the profile limit and a feature outside
the profile, with the WebGPU error of the specification. A Linux host turns WebGPU on for a profile
with WebGPU data. Without data, `requestAdapter()` returns null on every host.

### 2.7 Plugins and voices (D10, D11)

`navigator.plugins` and `mimeTypes` hold the device `plugins` and `mimeTypes` entries.
`pdfViewerEnabled` is true when the plugin list is not empty.

`getVoices()` returns the OS profile voices in their measured order, and the first call after a
page load returns the same list that a real browser of that OS returns at that point. `speak()`
fires `start`, `boundary` and `end` events with timing from the measured speaking rate.

### 2.8 Catalog data (D12, D15)

| File | Content | Join key |
|---|---|---|
| `data/os/<os-key>.json` | Voices, emoji family, generic family defaults, the expected first `getVoices()` length, sources. | A table in the package maps each device `platform` and `userAgentData.platformVersion` to an OS key. |
| `data/gpu/<gpu-key>.json` | WebGL1 and WebGL2 parameters, extensions and precision; WebGPU `info`, `features` and `limits`; sources. | The device `webgl.unmaskedRenderer`. |

The device files keep their WebGL1 data and their locks. When a GPU profile and a device file both
hold a WebGL1 value, render takes the device value. OS and GPU profile files are locked like device
files: a correction is a new file.

The collector page reads voices after `voiceschanged`, WebGL1 and WebGL2 data, WebGPU data, the
width of a fixed emoji and text set in each listed font, and the plugins. It runs on:

| Source | Covers |
|---|---|
| BrowserStack Automate | Windows 10, Windows 11, macOS 12 to 15, and the catalog Android phones. |
| A Mac | The `macos-desktop-m4` readings, in headless Chrome. |
| A Windows machine | The `windows-laptop-rtx4090` readings of its two GPUs, in headless Chrome. |

A catalog GPU that no run covers takes the profile of a measured GPU with the same vendor,
architecture family and graphics backend, for example an RTX 4060 Laptop on Direct3D from the RTX
4090 Laptop run. The file marks it inferred and names the measured GPU. ANGLE reports WebGL
capabilities per backend and vendor, and the GPU profile keeps only the WebGPU features and limits
that Chrome 141 exposes, read from its Dawn source. A GPU with no measured GPU of its family stays
without a profile, and its devices leave the random pool (D12). A public table with no named method
is not a source. On 2026-11-20 no public source had measured per-GPU WebGL2 or WebGPU values.

#### Public browser reports (A9)

A9 allows a public browser report where no BrowserStack run and no own machine can measure a
GPU. A public report is a source only when it meets every row of this bar:

| Field | Bar |
|---|---|
| Method | One submission of one real Chrome or Chromium run. An aggregate, a share per limit or a native driver dump is not a report. |
| GPU | The WebGL unmasked renderer string or the WebGPU adapter identity of that run. |
| Backend | The graphics backend or the driver, named in the renderer string or in the report. |
| Browser | The Chrome version of the run, major 135 to 150 for a desktop GPU. |
| Date | The date of the submission. |
| Trace | A stable URL of that one report. The raw report sits unchanged in `research/public-reports/`. |

A profile from a public report has `source.source` `public`, `source.url`, `source.inferred`
true and the Chrome version and date of the report. It holds only the values that the report
shows. A value that the report lacks comes from no other place, so a report without WebGL2 data
gives no profile. A virtual GPU report never enters a profile, as on BrowserStack.

A native driver database, such as the gpuinfo.org OpenGL reports, is evidence for a family
question only. It never supplies a profile value.

#### Database rows (A9)

The device database of a core holds rows that no catalog device file backs. The core joins such
a row to the OS profile and the GPU profile at read time, by the same keys as a catalog device:
`userAgentData.platform`, `platformVersion` and `model` give the OS key, and
`webgl.unmaskedRenderer` gives the gpu key. The row is complete when both profiles exist. The
database file does not change, so the join needs no data migration.

A row with `source` `generator` holds WebGL1 values that the generator wrote and no run measured.
For such a row the GPU profile `webgl` block replaces the WebGL1 parameters, extensions and
shader precision of the row. The two unmasked strings of the row stay. A row with `source`
`collector` or `import` keeps its own WebGL1 values, as a catalog device does.

A generated renderer string can name a real GPU in a form that no browser reports, for example
`Mali-G720 MC12` for the `Mali-G720-Immortalis MC12` of a Dimensity 9300+. Such a string gets no
GPU profile, so its rows stay not complete and stay out of the random pool. A complete row would
send a renderer that no real device sends. The raw run of the real GPU stays in `research/`.

### 2.9 Host compatibility (D5, D9)

At the first start of an engine binary, the core runs that binary headless once on a probe page and
stores the host capabilities: WebGL1 and WebGL2 limits and extensions, WebGPU limits and features,
and the operator font store contents. The app works on every host. The random pool holds every
complete device.

The record holds one entry per GPU backend that a launch can use on the host. On Linux, a device
with a WebGPU block launches with ANGLE on Vulkan, and any other device with ANGLE on GL ES. The
core probes both, and each check compares a device with the backend of its launch. Windows and
macOS have one backend.

The core turns the record into a list of machine checks. Each check has a name, a pass or fail
result and a plain explanation of what the machine lacks and what the profile does instead.

| Check | Passes when |
|---|---|
| Engine | The engine binary starts and answers the probe. |
| WebGL limits | The host meets the WebGL1 and WebGL2 limits of every complete device. |
| WebGL extensions | The host has every WebGL extension that a complete device claims. |
| WebGPU | WebGPU reaches a real GPU, not the software fallback, and meets the claimed limits and features. |
| Fonts | The operator font store holds every OS key of the catalog and every listed family. |
| Device data | Every catalog device has an OS profile and a GPU profile. |

A failed check names each shortfall and how many devices it touches. Every profile still launches.

The app window has a status bar along its bottom edge. It shows a small check mark when every
check passes. When one or more checks fail, it shows a small yellow warning icon with the number
of failed checks. A click on the icon opens a dialog that lists every check with its result. Each
check is collapsed, and a failed check is open by default.

### 2.10 Hardware check script (D14)

`engine/build/verify-hardware.sh <chrome>` serves a probe page on 127.0.0.1 and launches the engine
over the CDP pipe with the flags of a profile launch. It renders each device config with the device
catalog command line. It runs XPS 15 (Windows), Legion 5 (Windows), MacBook Pro 14 M3, iMac 24 M1
and Galaxy S24. It runs headless, and headful in `xvfb-run` on Linux. It never opens a window on a
user's desktop. It exits 1 on any surface that differs from the rendered profile.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. The app database gains one table, `host_capabilities`, created with `CREATE TABLE IF NOT
   EXISTS` in `contracts/db/app-schema.sql`. No existing table changes. A profile keeps its bound
   device id.
2. A desktop profile that opened maximized opens at its claimed screen size at its next launch.
3. The operator font store `~/.antidetect-lw/fonts/` is filled by `tools/collect-os-fonts.sh`. A
   store that lacks an OS fails the Fonts machine check, and never stops a profile.
4. The device catalog package version becomes 0.2.0. No release is made without the owner's word.

### 3.2 Documentation

- `engine/fonts/README.md`: the pack, each license, the operator font store and the collection tool.
- `engine/README.md`: the hardware check script and the host compatibility record.
- `packages/device-catalog/README.md`: OS and GPU profile files, the join and the pool rule.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Screen and window, Linux headful, Xvfb 1920x1080 | For each desktop profile, `outerWidth <= availWidth`, `outerHeight <= availHeight`, the `device-width` and `device-height` queries match, `screenX` and `screenY` keep the window on the claimed screen, before and after a maximize. |
| Pixel ratio | `devicePixelRatio`, the `resolution` query and `Sec-CH-DPR` equal the device value in the page and an iframe. |
| Readable size | For a desktop profile with the window at the claimed size, a 100 CSS px box measures the same physical pixels as with no profile, within 1 %. A phone page draws scaled to fit its window by D38, so the rule does not cover phones. |
| Fonts | Each profile finds every device font present and no font of another OS. The width of each test string in each device font equals the width measured on the real OS (2.8), within 0.5 px. |
| Emoji | The emoji widths and the emoji canvas shape match the measured OS values. |
| WebGL | Every GPU profile value appears in WebGL1, WebGL2, a worker and an iframe. A texture one above `MAX_TEXTURE_SIZE` fails with `INVALID_VALUE`. |
| WebGPU | The adapter `info`, `features` and `limits` equal the profile. A device request above a profile limit fails. A profile without data gets null. |
| Voices | `getVoices()` equals the OS profile list. A `speak()` call fires `start` and `end`. |
| Plugins | A phone reports 0, 0 and false. A desktop reports 5, 2 and true. |
| Host compatibility | On the SwiftShader host (limit 8192), a 16384 device stays in the random pool, the page reads 16384, and the WebGL limits machine check names the gap. |
| No regression | `verify-spoof.sh`, `verify-mobile-viewport.sh` and `verify-geolocation.sh` pass. |

The gate is `bash tools/verify.sh`. The engine checks run on each compiled engine. This document
renders with `ah spec render docs/specs/2026-11-20-hardware-leaks.md`.

### 3.4 Live qualification

- **L1. Real GPU Linux host.** `verify-hardware.sh` on a Linux host with a real GPU against the landed engine (Q2).
- **L2. Public detection pages.** One XPS and one MacBook profile open CreepJS and BrowserLeaks with
  no account. The run records the screen, font, WebGL, WebGPU and voice sections (Q2).
- **L3. Windows host.** `verify-hardware.sh` on a Windows machine against a Windows engine (Q3).
- **L4. macOS host.** `verify-hardware.sh` on a Mac against a macOS engine (Q4).

### 3.5 Risks

- **Font file versions.** A macOS 12 profile draws with the files of a newer macOS, and a Windows 10 profile
  with Windows 11 files. A glyph that changed between versions can differ. The width check of 3.3
  finds a difference in the measured test strings only.
- **Font licensing.** The Windows and macOS files are used only on the operator's own machines.
  D5 keeps them out of every shared output.
- **fontconfig alias rules.** Skia's fontconfig manager accepts a face only under some match rules.
  A private set that holds only real files with their real names avoids aliases for Windows and
  macOS families.
- **Silent voices.** A page that records the audio of `speak()` hears silence.
- **BrowserStack GPUs.** A BrowserStack desktop can run on a virtual GPU. The collector records the
  renderer string, and a virtual GPU result never enters a GPU profile.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q2 | May the new Linux engine run L1 and L2 on a Linux host with a real GPU? | Answered: yes. |
| Q3 | May the Windows engine build on a Windows machine, with the Chromium Windows toolchain and a Chromium sync of about 100 GB? | Answered: yes. |
| Q4 | Where may the macOS engine build? | Answered: on a separate build volume of a Mac. |

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: font isolation and every other fix must work on every engine host, Linux, Windows and macOS. |
| A2 | The owner decided: voices, the WebGL2 extension list and emoji are in scope. Research them and collect the data on BrowserStack, a Mac and a Windows machine. |
| A3 | The owner decided: remove the residual risks of the first draft. Fonts must have exact metrics and GPU limits must be enforced. |
| A4 | The owner decided: the host fit rule relaxes. The app works on every machine, uses the full claim where the machine can back it, and only informs where it cannot. A status bar at the bottom of the app shows a check mark when every machine check passes, or a yellow warning icon with the count of failed checks. A click opens a dialog that lists every check, collapsed, with the failed ones open. This is the default. |
| A5 | The owner decided: phone vendor faces with no free file come from a source phone, into the operator font store only. A Samsung phone with One UI 5.1 supplies SamsungOne, the Samsung number faces and Samsung Color Emoji. A Samsung profile gets a file where the source phone's measured widths or emoji shape match. OnePlus Sans and the One UI 6 and 7 SamsungOne stay known gaps until a matching source phone is available. |
| A6 | The owner decided: seven phone profiles keep a vendor-face gap. They are Galaxy S24, S24 Ultra, S25 and S25 Ultra (One UI 6 and 7 SamsungOne and Samsung emoji) and OnePlus 11R, 12R and 13R (OnePlus Sans). They stay in the random pool and draw the stand-in face. The hardware check marks their gap rows "accepted", and those rows do not fail a run. The Galaxy M32 thin face (Roboto Thin of One UI 3, 1.3 px narrower in one test string) is accepted too. The One UI 3 and 4 emoji is no gap: `android-11` and `android-12` serve the One UI 5.1 emoji face without Emoji 14.0 and later, so the Galaxy M32, S21, S22, S22 Plus and S22 Ultra draw U+1FAE0 from Noto Color Emoji at 59.89 px, as the phones do. |
| A7 | The owner decided: the server image of the core daemon bakes the whole operator font store, so a server host needs no manual font copy (server-no-gpu spec D10). |
| A8 | The owner decided: the Windows and macOS fonts become part of the repository, the one-file installer and the app release (one-file-installer spec D3). |
| A9 | The owner decided: every device with the warning "No measured GPU/OS data for this device" gets measured data where a source exists. BrowserStack and own hardware come first. Where neither can measure a GPU, a public browser report that meets the bar of 2.8 is a source. No generated database row is deleted: the core joins it to the profiles (2.8). A GPU with no source stays without a profile. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | A desktop profile reports the claimed screen to CSS media features and keeps its window geometry inside the claimed available screen, maximized or not. | `verify-hardware.sh` screen and window rows, Linux headful in Xvfb 1920x1080, before and after a maximize. | merged |
| D2 | A desktop profile window opens at the claimed available screen size. | A core test of the engine window size for a desktop config, and the headful run. | merged |
| D3 | Every profile reports the claimed pixel ratio to script, to the `resolution` query, to iframes and in `Sec-CH-DPR`, and a CSS pixel keeps the host size while the page fits. | `verify-hardware.sh` pixel-ratio rows and the 100 px box measure. | merged |
| D4 | On a Linux host, a profile draws text only from its private font set, with the real files of its OS, and sees no host font. | `verify-hardware.sh` font rows: every device font present, no host-only font present, test-string widths within 0.5 px of the measured OS values. | merged |
| D5 | Windows and macOS font files reach only the operator font store, and a host without an OS's files fails the Fonts machine check. | `tools/collect-os-fonts.sh` fills the store from a Mac and a Windows machine. `git ls-files` and the wheel hold no such file. A core test of the Fonts check. | merged |
| D6 | A profile finds only the families of its device file and the CSS generic families, in the page, a worker and the Local Font Access API. | `verify-hardware.sh` font rows for the five profiles. | merged |
| D7 | WebGL1 and WebGL2 answer from the GPU profile in every context. | `verify-hardware.sh` WebGL rows in WebGL1, WebGL2, a worker and an iframe. | merged |
| D8 | A WebGL or WebGPU call above a claimed limit fails as on the real GPU. | `verify-hardware.sh` limit rows. | merged |
| D9 | Every complete device stays in the random pool on every host, the engine enforces the smaller of host and claim, and the machine checks name each shortfall. | A core test with a recorded SwiftShader capability record: all complete devices are in the pool, and the checks list the shortfalls. | merged |
| R7 | The app status bar shows a check mark when every machine check passes, or a yellow warning icon with the count of failed checks, and a click opens a dialog with every check collapsed and the failed ones open. | UI tests for both states and the dialog. | merged |
| R8 | A profile passes Pixelscan's masking checks: a solid WebGL quad and solid 2D canvas fills read back exact, while a fingerprint drawing keeps a stable per-profile hash. | A probe row that repeats both Pixelscan checks, a canvas and WebGL hash row per profile, and one Pixelscan run. | merged |
| D10 | Plugins, MIME types and the PDF viewer flag follow the device file. | Galaxy S24 rows read 0, 0, false. XPS rows read 5, 2, true. | merged |
| D11 | `getVoices()` lists the OS profile voices, and `speak()` fires its events with no audio. | `verify-hardware.sh` voice rows for a Windows, a macOS and an Android profile. | merged |
| D12 | Every catalog device in the random pool has an OS profile and a GPU profile, and both readers join them. | Catalog tests in TypeScript and Python, and a pool test. | merged |
| D13 | WebGPU reports the GPU profile, and a profile without WebGPU data gets null, on every host where it runs. | `verify-hardware.sh` WebGPU rows, with a profile that has data and one without. | merged |
| D14 | The hardware check script fails on each leak of 1.3 and passes on the new engine. | The script exits 1 on the 2026-11-20 engine and 0 on the new one, with both outputs recorded. | merged |
| D15 | The OS and GPU profiles come from real Chrome runs on BrowserStack, a Mac and a Windows machine, or from a named measured source, with source, Chrome version and date. | The `source` field of each OS and GPU profile file, and the raw collector output in the package `research/` folder. | merged |
| R1 | The earlier engine checks still pass. | `verify-spoof.sh`, `verify-mobile-viewport.sh` and `verify-geolocation.sh` exit 0 on the new build. | merged |
| R2 | No font file enters git, and the font README names the source and license of each OS key. | `git ls-files` holds no font file. `engine/fonts/README.md` lists each OS key with its source and license. | merged |
| R3 | On the real GPU Linux host, the hardware check passes (L1). | The recorded output of that host. | deployed |
| R4 | Public detection pages show the claimed screen, fonts, GPU and voices for two profiles (L2). | The recorded CreepJS and BrowserLeaks sections. | proven |
| R5 | A Windows engine with every fix builds and passes the hardware check on a Windows machine (L3). | The build log and the recorded script output. | deployed |
| R6 | A macOS engine with every fix builds and passes the hardware check on a Mac (L4). | The build log and the recorded script output. | deployed |
| R9 | (A9) A database row with an OS profile and a GPU profile is complete, and its config carries the joined fields. No row leaves the database. | A core test with a generated row per case, and the incomplete count of a core on a copy of a populated device database, before and after. | built |
| R10 | (A9) Each GPU profile added after 2026-12-11 names a BrowserStack run, an own-hardware run or a public report that meets the bar of 2.8. | The `source` field of each new file in `data/gpu/`, the raw output in `research/`, and `gpu_profiles.py --check`. | built |
| R11 | (A9) The package README lists each device and database GPU that stays without a profile, with the reason and the source that would close it. | `packages/device-catalog/README.md`, section "The random pool". | built |
