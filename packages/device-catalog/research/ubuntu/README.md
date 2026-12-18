# Ubuntu research data

Collected on 2026-11-20 on `linux-laptop-arc` (`research/linux-laptop-arc/README.md`): an Ubuntu
24.04 (noble) based distribution with a non-GNOME desktop.
Google Chrome 149.0.7827.196 ran headless with no D-Bus session bus. No window opened.

| File | Method |
|---|---|
| `ubuntu-24.04-chrome149.json` | `run.py --collect --fonts <catalog family list>` |
| `voices-timing.json` | `research/windows-laptop-rtx4090/collect/voices.html` through a local server |

## Measured

- Voices: the 19 Google network voices, `localService` false, `Google Deutsch` marked default. One
  `voiceschanged` comes at about 2 ms. Chrome on Linux lists no speech-dispatcher voice unless it
  starts with `--enable-speech-dispatcher`, which is off by default.
- `speak()` with a Google voice fires `start` and `end` and sends the text to Google.
- Emoji: `Noto Color Emoji` (package `fonts-noto-color-emoji` 2.047-0ubuntu0.24.04.1, the noble
  version), shape hash `eb915222`, 897 inked pixels at 32 px.
- Fonts: every one of the 39 families that the Ubuntu catalog devices list is present. Generic
  families: `sans-serif` Liberation Sans (Arial), `serif` Liberation Serif (Times New Roman),
  `monospace` DejaVu Sans Mono.
- Plugins: the five PDF viewer entries, `pdfViewerEnabled` true.

## Inferred or not measured

- The values come from an Ubuntu 24.04 based distribution, not from a stock Ubuntu 24.04 image. The
  font packages and fontconfig rules are the noble ones, but this host also has `Noto Sans` and
  five Noto script families that the catalog lists do not hold.
- Chrome is 149, not the catalog Chrome version.
- GPU: not measured. Headless Chrome here uses SwiftShader, so its WebGL and WebGPU values do not
  count. Ubuntu GPU profiles come from other sources.
