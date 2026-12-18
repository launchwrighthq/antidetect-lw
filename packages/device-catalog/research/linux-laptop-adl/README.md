# linux-laptop-adl research data

Collected on 2026-12-11 on `linux-laptop-adl`: a laptop with Ubuntu 26.04 LTS, an Intel Alder Lake-P GT2 Iris Xe iGPU (8086:46a6) and an NVIDIA RTX GPU.

| File | GPU and backend |
|---|---|
| `ubuntu-26.04-adl-gt2-chrome141-desktop-gl.json` | The Intel iGPU on desktop OpenGL 4.6 through GLX, with the Chrome 141 defaults: `ANGLE (Intel, Mesa Intel(R) Iris(R) Xe Graphics (ADL GT2), OpenGL 4.6)`, 38 WebGL1 and 35 WebGL2 extensions, no WebGPU adapter. |
| `ubuntu-26.04-adl-gt2-chrome141-desktop-gl-webgpu.json` | The same GPU with WebGPU turned on: Dawn Vulkan, `intel` / `gen-12lp`, 18 features. The WebGL values equal the first run. |

## Method

`engine/build/hardware-probe/run.py --collect` drives Chrome for Testing 141.0.7390.54 headless
(`--headless=new`). The `method` field of each file gives the flags. A wrapper sets them:

- `--use-gl=angle --use-angle=gl --enable-gpu --ignore-gpu-blocklist --no-sandbox`
- `__EGL_VENDOR_LIBRARY_FILENAMES=/usr/share/glvnd/egl_vendor.d/50_mesa.json`,
  `__GLX_VENDOR_LIBRARY_NAME=mesa`
- `DISPLAY` of an X server with GLX on the Intel iGPU, no `WAYLAND_DISPLAY`, no D-Bus session bus

ANGLE takes its GLX context from that X server. Headless Chrome maps no window. Xvfb does not
fit, because its GLX draws with `llvmpipe`, a virtual GPU. Ubuntu 26.04 sets
`kernel.apparmor_restrict_unprivileged_userns` 1, so Chrome for Testing aborts with "No usable
sandbox!" without `--no-sandbox`. The sandbox does not change a WebGL value.

The WebGPU run adds `--enable-features=WebGPUService,Vulkan
--disable-dawn-features=adapter_blocklist` and `VK_DRIVER_FILES=/usr/share/vulkan/icd.d/intel_icd.json`.

## The NVIDIA GPU

No run measured the NVIDIA GPU. With `__GLX_VENDOR_LIBRARY_NAME=nvidia` and the NVIDIA EGL vendor
file, Chrome logged `eglInitialize: Could not create a backing OpenGL context` (`--use-angle=gl`)
and `Failed to get system egl display` (`--use-angle=gl-egl`), and WebGL was null. ANGLE on an
NVIDIA GPU needs an NVIDIA kernel module and user libraries of the same version.

## Use

`data/gpu/angle-intel-mesa-intel-r-graphics-rpl-p-opengl-4-6.json` takes the first run, inferred.
`research/public/family-rule.md` section 10 gives the reason, and why the CML GT2 of the
generated database rows does not take it.
