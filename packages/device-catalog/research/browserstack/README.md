# BrowserStack research data

Measured device data for spec `docs/specs/2026-11-20-hardware-leaks.md` (amendment A2, decision
D15). The run took place on 2026-11-20 on BrowserStack Automate, one session at a time. 32 sessions
ran, one per OS version and one per catalog phone. All 32 returned every probe section. No session failed and no session ran twice.

## The 2026-12-11 run

One more session ran on 2026-12-11 for amendment A9 of the spec: `samsung-galaxy-tab-s10-plus-android15`,
a Samsung Galaxy Tab S10 Plus (SM-X826B, MediaTek Dimensity 9300+) with Android 15 and Chrome
152.0.7977.54. Its renderer is `ANGLE (ARM, Mali-G720-Immortalis MC12, OpenGL ES 3.2)`, and its
WebGPU adapter reports `arm` and `gen-5`. No GPU profile takes it: the generated database rows write `Mali-G720 MC12`, a renderer
that no browser reports (`research/public/family-rule.md` section 9).

The BrowserStack device list on that day holds Google Pixel, Samsung Galaxy, Motorola Moto G71 5G
and OnePlus R phones and Samsung tablets only. No device on it has an Adreno 735. The Windows
desktops still draw with SwiftShader, so no session ran on them.

## Sessions

`targets.json` lists the 32 targets. The phone names and Android versions come from the `source`
field of each `data/devices/*android*.json` file. Each result is `<name>.json` in this folder.

| Group | Sessions | Chrome | GPU |
|---|---|---|---|
| Windows | `windows-10`, `windows-11` | 141.0.7390.55 | SwiftShader (virtual) |
| macOS | `macos-12`, `macos-13` | 141.0.7390.55 | Intel UHD Graphics 630 (Metal) |
| macOS | `macos-14`, `macos-15` | 141.0.7390.55 | Apple M1 (Metal) |
| Android | 23 phones | 152.0.7977.54 | Real phone GPU |
| Android | `samsung-galaxy-s21-android12`, `samsung-galaxy-s22-ultra-android12` | 114.0.5735.130 | Real phone GPU |
| Android | `samsung-galaxy-s23-android13` | 149.0.7827.160 | Real phone GPU |

## Chrome version choice

The engine claims Chrome 141. On 2026-11-20 the BrowserStack browser list offered Chrome 130 to 150
on Windows 10, Windows 11 and macOS 12 to 15, and 159 beta on most of them. Chrome 141.0 is on
that list for each desktop OS, so each desktop session asks for `browserVersion` 141.0 and gets
141.0.7390.55. A real Android device runs the Chrome that is installed on it. BrowserStack takes no
`browserVersion` for a real device, so the phone sessions record the version they found.

## Virtual GPU

`windows-10` and `windows-11` draw with `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device
(Subzero) (0x0000C0DE)), SwiftShader driver)`. They have `virtualGpu: true` and
`gpuReachable: false`, and their WebGPU adapter is null. Their WebGL and WebGPU values must not
become a GPU profile. Their voices, font widths, emoji, plugins and speak timing still count. Every
other session drew on a real GPU.

## File shape

Each file starts with `source`, `chromeVersion`, `date`, `method` and `gpuReachable`. Then it holds
`chromeChoice`, `target`, `osKey`, `sessionId`, the browser capabilities, `renderer`, `virtualGpu`,
`fontsMeasured` (the catalog font families of that OS family), `result` and `wallSeconds`. The
committed files hold zeros in place of the BrowserStack session id. `result` has the shape of the
probe result in `engine/build/hardware-probe/README.md`, without the iframe, worker and header
sections. `result.speak` also holds `chars`, `defaultVoice`, and `elapsedTime`, `charIndex`,
`charLength` and `name` per event.

`gpuReachable` is true when the WebGL renderer is a real GPU. A phone can have a real GPU and a null
WebGPU adapter.

## Method

A session loads `https://example.com/` and runs `common.js` and `page.js` of
`engine/build/hardware-probe` through WebDriver `execute/async`.

1. Voices: the first `getVoices()` length at script start, then `voicesInfo` of `page.js`. It reads
   the list after 5 s with no `voiceschanged` event, 15 s after the start at most. `events` holds the
   time and list length of each event.
2. WebGL1 and WebGL2 parameters, extensions, shader precision, limits and the unmasked renderer.
3. WebGPU adapter `info`, `features` and `limits`, and the device request at and above the limit.
4. Emoji widths at 48 px, emoji face presence, `resolvesTo` and the shape of the first emoji.
5. Test-string widths at 48 px for each catalog font family of the OS family, and the generic
   families.
6. Plugins, MIME types and `pdfViewerEnabled`.
7. A WebDriver click on a page button calls `speak()` at volume 0 with an 83-character sentence.
   The click gives the user activation, and every session got the `start` and `end` events.

## Findings for the catalog data

| Topic | Finding |
|---|---|
| First `getVoices()` | 0 in all 32 sessions. |
| Windows voices | 3 voices, default `Microsoft David - English (United States)`, on Windows 10 and 11. |
| macOS voices | 48 on macOS 12 (default `Alex`), 157 on 13 and 14, 190 on 15 (default `Samantha`). |
| Google voices | No desktop session lists the 19 Google network voices. ChromeDriver starts Chrome with `--test-type=webdriver`, and Chromium 141 then skips the component extension that holds them (`chrome/browser/extensions/component_loader.cc`). The OS profiles add them after the platform voices; `research/tools/os_profiles.py` gives the evidence. |
| Android voices | The list follows the Google speech services version of the phone, not only the Android version. The default voice is always the first voice of the list. See the table below. |
| Windows emoji | Both have `Segoe UI Emoji`. The Windows 10 face lacks U+1F972 and U+1FAE0, which measure 36 px there, so `resolvesTo` is empty on Windows 10. |
| macOS emoji | `Apple Color Emoji` on macOS 12 to 15, with one shape hash, `f94f493a`. |
| Android emoji | Chrome on Android does not match an emoji face by family name, so `resolvesTo` is empty. The widths and shape hash tell the faces apart: see the table below. |
| Android fonts | Chrome on Android finds no family by the names `Roboto`, `Noto Sans` or `SamsungOne`. It finds the `fonts.xml` aliases, such as `arial`, `helvetica` and `sans-serif-monospace`. |
| Speak | Windows and macOS fire `start`, `boundary` events and `end`. Android fires `start` and `end` only, with `end` after 4.7 to 6.6 s. |
| Plugins | 5 plugins, 2 MIME types and `pdfViewerEnabled` true on every desktop. 0 on every phone. |
| Renderer string | Chrome 152 on Android reports `ANGLE (<vendor>, <GPU>, OpenGL ES 3.2)`. Chrome 114 and 149 report the bare GPU name, such as `Mali-G78`. |
| WebGPU on Android | Null adapter on Android 11, on the Galaxy S21 and S22 family, and on the Galaxy S24 (Xclipse 940). |

### Android voices and emoji per phone

| OS key | Phones | Voices | Default | Emoji width, shape hash |
|---|---|---|---|---|
| `android-11` | Moto G71 5G | 54 | `Bangla Bangladesh` | 59.89 px, `eb915222` |
| `android-11` | Galaxy M32 | 11 | `German Germany` | 56.35 px, `9c7896a5` |
| `android-12` | Pixel 6 | 55 | `Bangla Bangladesh` | 59.89 px, `eb915222` |
| `android-12` | Galaxy S21, S22, S22 Plus, S22 Ultra | 59 | `Bulgarian Bulgaria` | 56.34 to 56.35 px, `9c7896a5` |
| `android-13` | Pixel 7, Pixel 7 Pro, OnePlus 11R | 59 | `Bulgarian Bulgaria` | 59.77 px, `483f99e2` |
| `android-13` | Galaxy S23, S23 Ultra | 59 | `Bulgarian Bulgaria` | 56.35 px, `4a3665d8` |
| `android-14` | Pixel 8, Pixel 8 Pro | 64 | `Bulgarian Bulgaria` | 59.77 px, `483f99e2` |
| `android-14` | OnePlus 12R | 73 | `Bulgarian Bulgaria` | 59.77 px, `483f99e2` |
| `android-14` | Galaxy S24, S24 Ultra | 64 | `Bulgarian Bulgaria` | 56.35 px, `ea92448c` |
| `android-15` | Pixel 9, 9 Pro, 9 Pro XL | 73 | `Bulgarian Bulgaria` | 59.77 px, `483f99e2` |
| `android-15` | OnePlus 13R | 88 | `Assamese India` | 59.77 px, `483f99e2` |
| `android-15` | Galaxy S25, S25 Ultra | 88 | `Assamese India` | 56.35 px, `ea92448c` |
| `android-16` | Pixel 10, 10 Pro, 10 Pro XL | 92 | `Assamese India` | 59.77 px, `483f99e2` |

The emoji width is the width of U+1F600 at 48 px. A Samsung phone draws a different emoji face from
the Google, OnePlus and Motorola phones of the same Android version. One OS key therefore has more
than one emoji face and more than one voice list.

## Run it

Run each command alone from the worktree root. The env engine resolves `.env` in the main checkout.

```bash
python3 .claude/agent-harness/bin/ah env run .env --require BROWSERSTACK_USERNAME --require BROWSERSTACK_ACCESS_KEY -- node packages/device-catalog/research/tools/browserstack_collect.mjs plan
python3 .claude/agent-harness/bin/ah env run .env --require BROWSERSTACK_USERNAME --require BROWSERSTACK_ACCESS_KEY -- node packages/device-catalog/research/tools/browserstack_collect.mjs run packages/device-catalog/research/browserstack/targets.json packages/device-catalog/research/browserstack
```

`run` skips a target whose `<name>.json` exists, so a second run continues after a failure.
`failures.log` lists the targets that failed. `--only a,b` runs the named targets. A desktop target
can set `browserVersion`, and the default is 141.0. `script <out.js> windows` writes the page script
for a local check with no session.
