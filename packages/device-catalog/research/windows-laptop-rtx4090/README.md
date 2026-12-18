# windows-laptop-rtx4090 research data

Collected on 2026-11-20 from `windows-laptop-rtx4090`: a Windows 11 laptop with an NVIDIA RTX 4090
Laptop GPU and Intel UHD Graphics (0xA788), Google Chrome 157.0.8103.39. Chrome ran headless
(`--headless=new`) with a throwaway `--user-data-dir`. No window opened. Each file holds the probe
result shape of `engine/build/hardware-probe/README.md`, plus `source`, `host`,
`chromeVersion`, `date`, `method` and `gpuReachable` at the top.

| File | Method | Use it for |
|---|---|---|
| `windows-11-intel-uhd.json` | Logged-on session (`TASK=1`), default adapter. | Intel UHD WebGL1, WebGL2, WebGPU; OS values. |
| `windows-11-rtx4090-laptop.json` | Logged-on session, `--use-angle=d3d11 --use-adapter-luid=<high>,<low> --use-webgpu-power-preference=force-high-performance`. | RTX 4090 Laptop WebGL1, WebGL2, WebGPU. |
| `windows-11-session0.json` | From session 0, a background session. | GPU and font data only. |
| `voices-timing.json` | `collect/voices.html`, logged-on session. | The full voice list and `speak()` timing. |
| `voices-timing-session0.json` | `collect/voices.html`, session 0. | A record of the session 0 voice fault. |

## Commands

`collect/run-windows.sh` serves the page on the machine that runs it, so the Windows machine
needs no Python. The script opens the page through an ssh reverse tunnel. `WINDOWS_HOST` names
the ssh host of the Windows machine. The script sends PowerShell with `-EncodedCommand`, so the
remote login shell cannot expand `$_`.

```bash
WINDOWS_HOST=<host> TASK=1 research/windows-laptop-rtx4090/collect/run-windows.sh windows-11-intel-uhd --autoplay-policy=no-user-gesture-required
WINDOWS_HOST=<host> TASK=1 research/windows-laptop-rtx4090/collect/run-windows.sh windows-11-rtx4090-laptop --autoplay-policy=no-user-gesture-required \
  --use-angle=d3d11 --use-adapter-luid=<high>,<low> --use-webgpu-power-preference=force-high-performance
PAGE=voices WINDOWS_HOST=<host> TASK=1 research/windows-laptop-rtx4090/collect/run-windows.sh voices-timing --autoplay-policy=no-user-gesture-required
```

`TASK=1` starts Chrome through a one-shot `schtasks /IT` task in the logged-on session and deletes
the task after the run. The adapter LUID comes from `HKLM\SOFTWARE\Microsoft\DirectX\<adapter>\AdapterLuid`
and changes after a reboot. Chrome parses `--use-adapter-luid` as decimal `<high>,<low>`. The `method`
field of the files writes it as `0,0`.

## Findings

- GPU: reachable in both sessions. Chrome picks the Intel UHD by default. `--force_high_performance_gpu`
  changes nothing on Windows; the LUID switch selects the RTX 4090. Both report 35 WebGL1 and 32
  WebGL2 extensions. WebGPU: Intel `gen-12lp` with 21 features, NVIDIA `lovelace` with 22.
- WebGPU race: in session 0 the page `requestAdapter()` at load returned null, while the
  dedicated worker and a call 3 s later returned the Intel adapter.
- Voices, logged-on session: 24 in one run, 5 Microsoft voices first and then 19 Google voices.
  Two `voiceschanged` events came at 2 ms (19) and 5 ms (24). Three later runs listed only the 5
  Microsoft voices for 8 s. The first `getVoices()` returns 0. The default voice is
  `Microsoft David - English (United States)`.
- `Microsoft Irina` and `Microsoft Pavel` come from a Russian language pack on the measured machine. A
  stock en-US Windows 11 has `David`, `Mark` and `Zira`.
- Voices, session 0: one source only (5 Microsoft or 19 Google), and `speak()` with a Microsoft
  voice never ends. Do not use session 0 voice data.
- `speak()` with `Microsoft David`, logged-on session: "Hardware probe check." ends after about
  2.2 s; boundary events follow each word (`voices-timing.json`).
- Emoji: `Segoe UI Emoji`, shape hash `706d8bf6`, 807 inked pixels at 32 px.
- Fonts: 110 of the 329 catalog families are present. Generic families: `sans-serif` Arial,
  `serif` Times New Roman, `monospace` Consolas, `system-ui` Segoe UI, `cursive` Comic Sans MS,
  `fantasy` Impact.
- Plugins: the five PDF viewer entries, `pdfViewerEnabled` true.
- These runs cover Windows 11 only. Windows 10 voices and emoji come from BrowserStack.
