# Chrome 141 GPU runs

Collected on 2026-11-20 with Chrome for Testing 141.0.7390.54, the version of the engine. The
binaries came from `storage.googleapis.com/chrome-for-testing-public` into a temp folder and were
removed after the runs. Chrome ran headless with a throwaway profile. No window opened. Every
GPU profile in `data/gpu/` comes from one of these files (`research/public/family-rule.md`).

| File | Host | Method |
|---|---|---|
| `macos-26.5-apple-m4.json` | `macos-desktop-m4`, Apple M4, macOS 26.5 | `run.py --collect` from a background session. |
| `windows-11-intel-uhd.json` | `windows-laptop-rtx4090`, Windows 11 | `research/windows-laptop-rtx4090/collect/run-windows.sh` with `TASK=1`, the Chrome path changed to Chrome for Testing, default adapter. |
| `windows-11-rtx4090-laptop.json` | `windows-laptop-rtx4090` | As above, plus `--use-angle=d3d11 --use-adapter-luid=<high>,<low> --use-webgpu-power-preference=force-high-performance`. |

## Use

Use these files for WebGL1, WebGL2 and WebGPU only. The macOS run comes from a background session, so
its voices are the 19 Google network voices and not the macOS voices (`research/macos-desktop-m4/README.md`).
The OS profiles keep their round-1 sources.

## Findings

- WebGL1 and WebGL2 on Windows equal the Chrome 157 runs of `research/windows-laptop-rtx4090/`.
- WebGL2 on the Apple M4 differs from Chrome 157 in six uniform limits, for example
  `MAX_UNIFORM_BUFFER_BINDINGS` 24 in Chrome 141 and 32 in Chrome 157.
- WebGPU: 18 features on the Apple M4, 15 on each Windows GPU. Subgroup sizes are 4 to 64 on
  Metal, 32 to 128 on the RTX 4090 Laptop and 8 to 128 on the Intel UHD.
