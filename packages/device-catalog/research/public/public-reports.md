# Public browser reports

Date: 2026-12-11. Spec `docs/specs/2026-11-20-hardware-leaks.md`, amendment A9 and section 2.8.

A9 allows a public browser report as the source of a GPU profile when BrowserStack and the own
machines cannot measure the GPU. Section 2.8 gives the bar: one submission of one real Chrome run,
with the renderer, the backend, a Chrome version of major 135 to 150, a date and a stable URL.
This file lists each source that was read on 2026-12-11 and its result against that bar. No
source passed, so no GPU profile has `source.source` `public`.

## Sources

| Source | What one record holds | Result |
|---|---|---|
| `github.com/Vinyzu/chrome-fingerprints`, file `chrome_fingerprints/fingerprints.json.xz`, sha256 `e233604a18706c124ec42fcca6398822035217311636ebfcb96e7313aaa7b060`, one commit of 2023-12-07, GPL-3.0 | 10,000 Windows records. Each has the user agent, the full version, the WebGL1 and WebGL2 parameters, both extension lists, the shader precision, and the WebGPU info, features and limits. | Fails three rows: Chrome 118 and 119, no date per record, and no documented method. |
| `clearcotelabs/clearcote-profiles`, `itbrowser-net/undetectable-fingerprint-browser` | Copies of the Vinyzu file. The itbrowser file has the same sha256. | The same result. |
| `web3dsurvey.com` | Shares per limit, feature and vendor. Its terms say that raw samples are deleted after six months. | No record per submission. |
| `gpuinfo.org` | Vulkan, OpenGL and OpenGL ES reports of a native tool. It has no WebGL and no WebGPU database. | A driver database: evidence for a family question only. |
| Hugging Face `abhijitramesh/webgpu-bench-leaderboard` | 54 benchmark runs of May 2026 on Chrome 145 to 148, with the adapter vendor and architecture. | No limits, no features, no WebGL values. |
| `scrapfly/fingerprint-generator` | A model that was trained on fingerprints. | No record. |
| `ulixee/browser-profile-data` | BrowserStack profiles of Chrome 58 to about 103. | Too old, and cloud machines. |
| GitHub issue search and ten engine forums, for each wanted renderer string | Two issues with a renderer string: `brave/brave-browser` 55704 (Intel RPL-P on Mesa 26.0.6, Chromium 148) and `ryneches/hifuku` 2 (Mali-G715, Chrome 158). | No WebGL or WebGPU value set for a wanted GPU. |
| Web search for the RTX 3060 Linux OpenGL and the RX 6600 radeonsi strings with WebGL2 limit names | `pedrosousa13/aerie` issue 87 gives an RX 6600 OpenGL ES renderer string only. `volumeshaderbm.org` gives frame rates only. GFXBench and OpenBenchmarking give native OpenGL and Vulkan limits. | No browser report. The native limits are driver data. |

Not read: webglreport.com, browserleaks.com, CreepJS, amiunique.org and Kaggle. No conclusion
holds for them.

## Records per wanted GPU

Only the Vinyzu file holds a record for a wanted GPU. The locator of a record is its index in
the decompressed JSON array.

| GPU | Records | Dawn architecture in the records |
|---|---|---|
| `ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002504) Direct3D11 vs_5_0 ps_5_0, D3D11)` | 79 | `ampere` |
| `ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 Laptop GPU (0x000025A2) Direct3D11 vs_5_0 ps_5_0, D3D11)` | 7 | `ampere` |
| `ANGLE (AMD, AMD Radeon RX 7600 (0x00007480) Direct3D11 vs_5_0 ps_5_0, D3D11)` | 2 | `rdna-2`. The Dawn table of Chrome 141 gives `rdna-3` for `0x7480`. |
| `ANGLE (AMD, AMD Radeon (TM) Graphics (0x000015E7) Direct3D11 vs_5_0 ps_5_0, D3D11)` | 5 | `gcn-5`. The Dawn table of Chrome 141 gives `rdna-2` for `0x15E0`. |
| Linux desktop OpenGL (NVIDIA, AMD radeonsi, Mesa Intel), Intel Iris Plus on Metal, Adreno 735, Mali-G720 | 0 | |

The five records of device `0x15E7` write `Radeon (TM)` with a space. The catalog device
`lenovo-ideapad-slim-5-14abr8-win11` writes `Radeon(TM)` with no space. The device file is locked,
so this file only records the difference.

## What the records show

The records were compared with `research/chrome141/windows-11-rtx4090-laptop.json`, the Chrome
141 run of the RTX 4090 Laptop.

1. **A Chrome 118 or 119 record gives no Chrome 141 profile.** Every record lacks 6 WebGL1 and 12
   WebGL2 extensions of the Chrome 141 run, for example `EXT_clip_control` and
   `WEBGL_polygon_mode`. Seven WebGPU limits differ in every record, for example
   `maxTextureDimension2D` 8192 and 16384. The NVIDIA and the AMD records differ from the run in
   the same seven limits, so the Chrome version causes the difference.
2. **The NVIDIA `ampere` records agree with the `lovelace` run where both have a value.** 21
   WebGL1 and 49 WebGL2 parameters were compared. The two largest value sets of the RTX 3060
   records (48 and 26 of 79) equal the run in each parameter except `STENCIL_BITS`, which
   follows the context attributes of the collector. `MAX_SAMPLES` is 8 in every record and in
   the run. No record has an extension or a WebGPU feature that the run lacks.
3. **Some records are not clean.** 5 of the 79 RTX 3060 records and 1 of the 7 RTX 3050 Laptop
   records differ from the others by 1 in a limit, for example `MAX_VERTEX_UNIFORM_COMPONENTS`
   16379 and 16380. The file names no collection method, so such a record has no explanation.

Finding 2 is evidence for one family question: may the RTX 3050 Laptop and the RTX 3060 take
the RTX 4090 Laptop run? Section 2.8 of the spec asks for the same Dawn architecture, and the
two are `ampere`. The question stays open until a spec change widens the rule or a Chrome 141 run on
an `ampere` GPU exists.
