# macos-desktop-m4 research data

Collected on 2026-11-20 from `macos-desktop-m4`: an Apple M4 desktop Mac with macOS 26.5, Google
Chrome 157.0.8103.79. Chrome ran headless (`--headless=new`) with a throwaway `--user-data-dir`. No
window opened. Each file holds the probe result shape of `engine/build/hardware-probe/README.md`, plus
`source`, `host`, `chromeVersion`, `date`, `method` and `gpuReachable` at the top.

| File | Method | Use it for |
|---|---|---|
| `macos-26.5-apple-m4.json` | Probe auto mode. Chrome runs as a LaunchAgent in the `gui/501` domain. | Voices, WebGL1, WebGL2, WebGPU, emoji, font widths, plugins. |
| `macos-26.5-apple-m4-speak.json` | As above, plus `--autoplay-policy=no-user-gesture-required`. | `speak()` event timing. |
| `macos-26.5-background-session.json` | `run.py --collect` from a Background launchd session. | Do not use its voices (see below). |
| `voices-timing.json` | `research/windows-laptop-rtx4090/collect/voices.html` in the `gui/501` domain. | Voice list over 8 s, `speak()` boundary timing for two texts. |

## Commands

1. Copy the probe files and a JSON list of the catalog font families to `/tmp/hwprobe` on the Mac.
2. Start `python3 -I server.py 18765 --options options.json --save-dir res --once` there.
3. Write a LaunchAgent plist whose program is Chrome with `--headless=new`, a temp
   `--user-data-dir` and `http://127.0.0.1:18765/?auto=1&name=<name>`.
4. Run `launchctl bootstrap gui/501 <plist>`. The page posts its result, and the server exits.
5. Run `launchctl bootout gui/501/local.hwprobe.chrome`, stop the Chrome of that profile, and
   remove `/tmp/hwprobe`.

`launchctl asuser` needs root, so a LaunchAgent is the way into the logged-on session.

## Findings

- GPU: reachable. ANGLE Metal on the Apple M4: 39 WebGL1 and 36 WebGL2 extensions, WebGPU adapter
  `apple` / `metal-3` with 25 features. The background session and the `gui/501` domain give equal GPU data
  and equal font widths.
- Voices: 199 in the `gui/501` domain, 180 local macOS voices first and then 19 Google voices.
  The first `getVoices()` returns 0, and one `voiceschanged` follows after about 740 ms. The default
  voice is `Daniel` (en-GB). macOS takes the default voice from the system language.
- Voices from the background session are wrong: only the 19 Google network voices, with `Google Deutsch`
  as the default. The macOS voices need the logged-on session.
- Emoji: `Apple Color Emoji`, shape hash `f94f493a`, 661 inked pixels at 32 px.
- Fonts: of the 178 macOS families that catalog devices list, all but `Apple LiGothic` and
  `Apple LiSung` are present. macOS 26 keeps those two as on-demand assets that are not active.
- Plugins: the five PDF viewer entries, `pdfViewerEnabled` true.
- The macOS version is 26.5, not 12 to 15. Voice names, emoji glyphs and font files can differ on
  macOS 12 to 15. BrowserStack covers those versions.
