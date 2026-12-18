# linux-laptop-arc research data

Collected on 2026-11-20 on `linux-laptop-arc`: a Linux laptop with an Ubuntu 24.04 based
distribution, an Intel Arrow Lake iGPU and an NVIDIA RTX GPU. The runs measure the Intel iGPU only.
No window opened.

| File | Browser |
|---|---|
| `ubuntu-24.04-arl-engine141.json` | The engine `out/linux-x64/chrome` (Chrome 141.0.7390.54) with no device config. |
| `ubuntu-24.04-arl-chrome149.json` | Stock Google Chrome 149.0.7827.196. |

## The 2026-12-11 runs

Two more runs used Chrome for Testing 141.0.7390.54 on 2026-12-11 (spec amendment A9). No window
opened.

| File | GPU and backend |
|---|---|
| `ubuntu-24.04-arl-chrome141-desktop-gl.json` | The Intel iGPU on desktop OpenGL 4.6 through GLX: `ANGLE (Intel, Mesa Intel(R) Graphics (ARL), OpenGL 4.6)`, 37 WebGL1 and 34 WebGL2 extensions. |
| `ubuntu-24.04-rtx5070ti-chrome141-gles.json` | The NVIDIA GPU on OpenGL ES 3.2 through EGL: `ANGLE (NVIDIA Corporation, NVIDIA GeForce RTX 5070 Ti Laptop GPU/PCIe/SSE2, OpenGL ES 3.2)`, 37 WebGL1 and 33 WebGL2 extensions. |

Each file gives its flags in `method`. The desktop OpenGL run has the renderer form of the Linux
catalog devices. The X server of the desktop OpenGL run draws on the Intel iGPU. A GLX context
on the NVIDIA GPU fails there with `BadMatch` in `X_GLXMakeCurrent`, so the NVIDIA GPU has no
desktop OpenGL run. Xvfb gives `llvmpipe` for GLX, which is a virtual GPU.

No GPU profile takes these runs. The Intel iGPU is `xe-lpg`, and the catalog Mesa GPUs are
`gen-12lp` (RPL-P) and `gen-9` (CML GT2). The NVIDIA GPU is `blackwell` on OpenGL ES, and the
catalog NVIDIA Linux GPUs are `lovelace` and `ampere` on desktop OpenGL.

## Method

Both runs use `engine/build/hardware-probe/run.py --collect` headless, inside
`xvfb-run -a -s "-screen 0 1920x1080x24"`. A wrapper script sets the flags and the environment:

- `--use-gl=angle --use-angle=gl-egl --enable-gpu --ignore-gpu-blocklist`
- `--enable-features=WebGPUService,Vulkan --disable-dawn-features=adapter_blocklist`
- `__EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/50_mesa.json`
- `VK_DRIVER_FILES=/usr/share/vulkan/icd.d/intel_icd.json`, so that WebGPU sees the Intel GPU
- `DISPLAY` of the Xvfb server, no `WAYLAND_DISPLAY`, no `DBUS_SESSION_BUS_ADDRESS`

Without a `DISPLAY`, the EGL back buffer fails and WebGL returns null. Without
`VK_DRIVER_FILES`, WebGPU picks the NVIDIA GPU (`blackwell`).

## Findings

- WebGL: `ANGLE (Intel, Mesa Intel(R) Graphics (ARL), OpenGL ES 3.2)`, 36 WebGL1 and 32 WebGL2
  extensions, `MAX_TEXTURE_SIZE` 16384.
- WebGPU: Dawn Vulkan, `intel` / `xe-lpg`, subgroup sizes 8 to 32, 16 features in Chrome 141.
- Chrome 141 and Chrome 149 differ on this GPU: `maxColorAttachmentBytesPerSample` 32 and 128,
  `maxInterStageShaderVariables` 28 and 16, `maxStorageBuffersPerShaderStage` 10 and 16, and
  WebGL2 `MAX_ELEMENT_INDEX` 4294967295 and 4294967294 (`research/public/family-rule.md`).
- The engine run carries the antidetect patches, with no device config. No stock Chrome 141 ran
  on this host to compare.

## Use

No catalog GPU takes these values. The one Linux Intel catalog GPU, `Mesa Intel(R) Graphics
(RPL-P), OpenGL 4.6`, is `gen-12lp` on desktop OpenGL. This GPU is `xe-lpg`, and the headless EGL
path gives OpenGL ES. The family rule needs the same architecture and backend.
