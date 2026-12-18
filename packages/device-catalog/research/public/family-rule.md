# GPU family rule

Date: 2026-11-20. Source tree: a Chromium 141.0.7390.54 checkout (`chromium/src`).

Spec `docs/specs/2026-11-20-hardware-leaks.md` 2.8 lets a catalog GPU with no run take the profile
of a measured GPU with the same vendor, architecture family and graphics backend. This file checks
that rule against the Chromium 141 source, field by field. `research/tools/gpu_profiles.py` applies
it and writes `data/gpu/`.

## 1. Measured GPUs

Every desktop GPU profile comes from a Chrome 141 run. Chrome for Testing 141.0.7390.54 and the
BrowserStack Chrome 141.0.7390.55 have the engine major, so a run needs no version filter. The
phone GPU profiles come from runs on other Chrome versions (section 8).

| GPU | Run | Host | Backend |
|---|---|---|---|
| Apple M4 | `research/chrome141/macos-26.5-apple-m4.json` | `macos-desktop-m4`, macOS 26.5 | ANGLE Metal, Dawn Metal |
| Apple M1 | `research/browserstack/macos-14.json`, `macos-15.json` | BrowserStack, macOS 14.3 and 15.4 | ANGLE Metal, Dawn Metal |
| Intel UHD 630, `gen-9` | `research/browserstack/macos-12.json`, `macos-13.json` | BrowserStack, macOS 12.5.1 and 13.4.1 | ANGLE Metal, Dawn Metal |
| NVIDIA RTX 4090 Laptop (0x2717) | `research/chrome141/windows-11-rtx4090-laptop.json` | `windows-laptop-rtx4090`, Windows 11 | ANGLE D3D11, Dawn D3D12 |
| Intel UHD (0xA788), `gen-12lp` | `research/chrome141/windows-11-intel-uhd.json` | `windows-laptop-rtx4090`, Windows 11 | ANGLE D3D11, Dawn D3D12 |
| Intel Arrow Lake-S (0x7D67), `xe-lpg` | `research/linux-laptop-arc/ubuntu-24.04-arl-engine141.json` | `linux-laptop-arc`, Ubuntu 24.04 based | ANGLE OpenGL ES (EGL), Dawn Vulkan |
| Intel Iris Xe ADL GT2 (0x46A6), `gen-12lp` | `research/linux-laptop-adl/ubuntu-26.04-adl-gt2-chrome141-desktop-gl.json` | `linux-laptop-adl`, Ubuntu 26.04 | ANGLE desktop OpenGL 4.6 (GLX), no WebGPU adapter |

## 2. Why the Chrome 157 runs are not used

The round-1 runs (`research/macos-desktop-m4/`, `research/windows-laptop-rtx4090/`) used Chrome
157. A name filter on their values does not give Chrome 141 values. Two runs on one GPU show it.

| GPU | Field | Chrome 157 or 149 | Chrome 141 |
|---|---|---|---|
| Apple M4 | `subgroupMinSize`, `subgroupMaxSize` | 32, 32 | 4, 64 |
| Apple M4 | WebGL2 `MAX_UNIFORM_BUFFER_BINDINGS`, `MAX_COMBINED_UNIFORM_BLOCKS` | 32, 32 | 24, 24 |
| Apple M4 | WebGL2 `MAX_VERTEX_UNIFORM_BLOCKS`, `MAX_FRAGMENT_UNIFORM_BLOCKS` | 16, 16 | 12, 12 |
| Apple M4 | WebGL2 `MAX_COMBINED_VERTEX_UNIFORM_COMPONENTS` and the fragment one | 69632 | 53248 |
| Apple M4 | `maxBufferSize` | 4294967292 | 4294967296 |
| All three | `maxSampledTexturesPerShaderStage` | 48 | 16 |
| RTX 4090, Intel UHD | `subgroupMaxSize` | 32, 16 | 128 |
| RTX 4090, Intel UHD | `maxStorageBuffersPerShaderStage` | 16 | 10 |
| Arrow Lake, Vulkan, Chrome 149 | `maxColorAttachmentBytesPerSample`, `maxInterStageShaderVariables` | 128, 16 | 32, 28 |
| Arrow Lake, GLES, Chrome 149 | WebGL2 `MAX_ELEMENT_INDEX` | 4294967294 | 4294967295 |

The Windows WebGL1 and WebGL2 values are equal in Chrome 157 and 141. The Chrome 157 files stay as
research data only.

## 3. The Chrome 141 filter

`gpu_profiles.py` keeps only the names below. On the Chrome 141 runs it drops nothing, and it fails
when a run is not Chrome 141.

| Surface | Names | Source |
|---|---|---|
| WebGPU features | 18: `core-features-and-limits`, `depth-clip-control`, `depth32float-stencil8`, `texture-compression-bc`, `texture-compression-bc-sliced-3d`, `texture-compression-etc2`, `texture-compression-astc`, `texture-compression-astc-sliced-3d`, `timestamp-query`, `indirect-first-instance`, `shader-f16`, `rg11b10ufloat-renderable`, `bgra8unorm-storage`, `float32-filterable`, `float32-blendable`, `clip-distances`, `dual-source-blending`, `subgroups` | `gpu/command_buffer/service/webgpu_decoder_impl.cc` `IsFeatureExposed`; `third_party/dawn/src/dawn/native/Features.cpp` (`FeatureState::Stable`); `PhysicalDevice.cpp` `ValidateFeatureSupportedWithToggles` hides an `Experimental` feature without `allow_unsafe_apis` |
| WebGPU limits | The 31 attributes of `gpu_supported_limits.idl` without the four `[RuntimeEnabled=WebGPUCompatibilityMode]` ones. `maxImmediateSize` does not exist in 141. | `third_party/blink/renderer/modules/webgpu/gpu_supported_limits.idl`; `runtime_enabled_features.json5` gives `WebGPUCompatibilityMode` the status `experimental` |
| WebGPU info | `vendor`, `architecture`, `device`, `description`, `subgroupMinSize`, `subgroupMaxSize`, `isFallbackAdapter` | `gpu_adapter_info.idl`; `gpu_adapter.cc` `CreateAdapterInfoForAdapter` |
| WebGL extensions | The `RegisterExtension` calls of `webgl_rendering_context.cc` (39) and `webgl2_rendering_context.cc` (40), without the three `kDraftExtension` ones | `third_party/blink/renderer/modules/webgl/`; the timer query extensions need `enable_webgl_timer_query_extensions`, which `gpu/config/gpu_driver_bug_list.json` entry 256 turns on for every OS but Android |

Chrome 157 adds `atomic-vec2u-min-max`, `subgroup-size-control`, `texture-compression-unaligned`
and `maxImmediateSize`. Chrome 141 holds `primitive-index`, `texture-component-swizzle` and
`texture-formats-tier1` and `tier2`, but Dawn marks them `Experimental`, so a page does not see them.

## 4. Limit tiers

Chrome 141 buckets the WebGPU adapter limits into tiers. `webgpu_decoder_impl.cc` sets
`tiered_adapter_limits_` unless `--disable-dawn-features=tiered_adapter_limits` is given, and
`AdapterBase::UpdateLimits` (`dawn/native/Adapter.cpp`) then calls `ApplyLimitTiers`
(`dawn/native/Limits.cpp`). Each limit group drops to the best tier that all its limits reach.
`NormalizeLimits` then clamps to the constants of `dawn/common/Constants.h`, for example
`kMaxSampledTexturesPerShaderStage` 16 and `kMaxStorageBuffersPerShaderStage` 10. Two GPUs whose
raw limits reach the same tiers report equal limits.

## 5. The basis per field

| Field | Chromium 141 source | Transfers |
|---|---|---|
| WebGL1 and WebGL2 parameters, extensions and precision, D3D11 | `third_party/angle/src/libANGLE/renderer/d3d/d3d11/renderer11_utils.cpp` `GenerateCaps` takes most values from the D3D feature level and `CheckFormatSupport`. `InitializeFeatures` adds vendor rules: `skipVSConstantRegisterZero` on NVIDIA gives `MAX_VERTEX_UNIFORM_VECTORS` 4095, Intel gets 4096. `MAX_SAMPLES` comes from the driver multisample support: 8 on the RTX 4090, 16 on the Intel UHD. | Yes, within one vendor and architecture on feature level 11_1. |
| The same, Metal | `third_party/angle/src/libANGLE/renderer/metal/DisplayMtl.mm` `initializeExtensions`, `initializeTextureCaps`, `initializeFeatures`, and `mtl_format_table_autogen.mm`. The highest family they check is Apple7 (and Mac1, Mac2). M1, M1 Pro, M2, M2 Pro, M3 and M4 are Apple7 to Apple9, so every check gives the same answer. | Yes, for Apple silicon. |
| The same, desktop OpenGL or OpenGL ES (Linux) | `third_party/angle/src/libANGLE/renderer/gl/renderergl_utils.cpp` `GenerateCaps` reads every limit with `glGetIntegerv` and every extension from the driver string. `InitializeFeatures` keys on vendor, GPU generation and driver version. | No. The values follow the Mesa driver, the GPU generation and the GL or GLES backend. |
| WebGPU features, D3D12 | `dawn/native/d3d12/PhysicalDeviceD3D12.cpp` `InitializeSupportedFeaturesImpl` asks the driver for the shader model, 16-bit shader ops, wave ops and format support. | Yes, within one vendor driver and architecture. |
| WebGPU features, Metal | `dawn/native/metal/PhysicalDeviceMTL.mm` `InitializeSupportedFeaturesImpl` checks Apple6, Apple7 and Mac2, which every Apple silicon Mac has. Two answers are device queries: `supportsBCTextureCompression` and `IsGPUCounterSupported` (`timestamp-query`). | Yes. The two device queries come from the one Apple GPU driver; no per-GPU source confirms them. |
| WebGPU limits, D3D12 | `PhysicalDeviceD3D12.cpp` `InitializeSupportedLimitsImpl`: D3D12 constants, the resource binding tier, and `maxBufferSize` = `kAssumedMaxBufferSize` (2 GiB). Then the tiers of section 4. | Yes. |
| WebGPU limits, Metal | `PhysicalDeviceMTL.mm` `InitializeSupportedLimitsImpl` reads the `kMTLLimits` row of `GetMTLGPUFamily`, which returns `Mac2` for every Apple silicon Mac. | Yes, except two fields. |
| `maxBufferSize`, `maxStorageBufferBindingSize`, Metal | Both are `[MTLDevice maxBufferLength]` (`dawn/native/metal/BufferMTL.mm` `QueryMaxBufferLength`), a device value that the family does not fix. | No. The inferred Apple profiles leave both out. |
| `webgpu.info` `vendor`, `architecture` | D3D12: `third_party/dawn/src/dawn/gpu_info.json` by vendor and device id (Nvidia `0x2600`, `0x2700`, `0x2800` are `lovelace`; Intel `0x4600`, `0x9A00`, `0xA700` are `gen-12lp`). Metal: `PhysicalDeviceMTL.mm` `InitializeVendorArchitectureImpl` gives `metal-3` on macOS 13 or later and `common-3` on macOS 12. | Not copied. Each profile takes the identity of its own GPU from `research/public/<gpu-key>.json`, and the script refuses one outside the measured family. |
| `subgroupMinSize`, `subgroupMaxSize` | D3D12: `PhysicalDeviceD3D12.cpp` sets the minimum to the driver `WaveLaneCountMin` and the maximum to 128. `D3D12RelaxMinSubgroupSizeTo8` (on for `gen-12lp`) lowers the minimum to 8 in `Adapter.cpp` `APIGetInfo`. Metal: `PhysicalDeviceMTL.mm` sets 4 and 64. | Yes. |
| `isFallbackAdapter` | False for a hardware adapter. | Yes. |
| `check` (limit errors) | The WebGL and WebGPU validation in Blink and Dawn, from the limits above. | Yes, with the limits. |

## 6. Families

| Catalog GPU | Measured GPU | Result |
|---|---|---|
| Apple M4 | Apple M4 | Measured. |
| Apple M1 Pro, M2, M2 Pro, M3 | Apple M4 | Inferred, without the two Metal buffer limits. |
| Apple M1 | Apple M1 | Measured on macOS 14 and 15. Its macOS 12 device gets the `osOverrides` entry `macos-12` with the architecture `common-3`, inferred. No run measured an M1 on macOS 12. |
| RTX 4060 Laptop (0x28A0, 0x28E0), RTX 4070 Laptop, RTX 4070 SUPER | RTX 4090 Laptop | Inferred. |
| RTX 3050 Laptop, RTX 3060 | none | No profile. They are `ampere`; the measured NVIDIA GPU is `lovelace`. |
| Iris Xe 0x46A6, 0x46A8, 0x9A49, 0xA7A0, 0xA7A1 | Intel UHD 0xA788 | Inferred. All are `gen-12lp`. |
| Mesa Intel RPL-P, OpenGL 4.6 (Linux) | Iris Xe ADL GT2 | Inferred (section 10). |
| AMD Radeon (TM) 0x15E7, RX 7600, RX 6600 (Linux) | none | No profile. No AMD GPU was measured. |
| Intel Iris Plus, Metal (macOS) | none | No profile. Dawn gives it `gen-11`. The only Intel GPU measured on Metal, the BrowserStack Intel UHD 630, is `gen-9`, another family, so its values do not transfer. No catalog device has an Intel UHD 630. |
| RTX 4060 desktop, OpenGL 4.5 (Linux) | none | No profile. No NVIDIA GPU on Linux OpenGL was measured. |
| Every phone GPU (Adreno, Mali, Xclipse, PowerVR) | The same GPU in a catalog phone | Inferred for Chrome 141 from the BrowserStack run of the phone (section 8). |

## 7. Risks

- The Apple runs used macOS 26.5. The catalog Apple devices claim macOS 13 to 15. A Metal driver
  answer, such as a counter set or `MAX_SAMPLES`, can differ on an older macOS.
- The Windows runs used one driver version per vendor. A device query of an older driver can give
  another feature or `MAX_SAMPLES`. Two Windows 10 devices (Iris Xe 0x9A49 and 0xA7A1) take
  Windows 11 values.
- An inferred Apple profile has no `maxBufferSize` and no `maxStorageBufferBindingSize`. The
  engine then reports the host values for those two limits.
- The four NVIDIA desktop device files hold WebGL1 `MAX_VERTEX_UNIFORM_VECTORS` 4096, and the RTX
  4090 Laptop run gives 4095 in WebGL1 and WebGL2. The device value wins in WebGL1, so these
  devices report 4096 in WebGL1 and 4095 in WebGL2. `gpu_profiles.py` prints each such line as
  `mismatch:`.
- The M1 `macos-12` override changes only the Dawn architecture. Dawn Metal features and limits
  on macOS 12 were not measured on an M1.

## 8. Phone GPUs

Source: `research/browserstack/` (2026-11-20). Every catalog phone ran its installed Chrome:
152.0.7977.54 on 23 phones, 149.0.7827.160 on the Galaxy S23 and 114.0.5735.130 on the Galaxy S21
and S22 Ultra. No phone ran Chrome 141.

### Rule

1. `gpu_profiles.py` groups the catalog phones of one renderer by OS key (`data/os-keys.json`).
2. Each OS key takes the run with the newest Chrome among its phones. On a tie, it takes the
   first device id.
3. The top-level values come from the OS key whose run has the newest Chrome, then the most
   phones. Each other OS key with other values is an `osOverrides` entry.
4. The section 3 filter keeps the WebGL extensions and the WebGPU features and limits of Chrome
   141. A parameter that the run answered with `null` is left out.
5. `webgpu.info` vendor and architecture come from `research/public/<gpu-key>.json`. The PowerVR
   D-Series gets `""`: Chrome 152 reports `d-series`, and the Dawn table of Chrome 141
   (`third_party/dawn/src/dawn/gpu_info.json`) has no D-Series entry.
6. A run before Chrome 121 has no WebGPU on Android, so its OS key keeps the top-level `webgpu`.
   The Galaxy S21 entry of `mali-g78` is the one case.

### Results

| GPU key | Top level | `osOverrides` |
|---|---|---|
| `mali-g78` | Pixel 6, `android-12` | `android-12-samsung`: Galaxy S21, Chrome 114, `webgl`, `webgl2`, `check` |
| `mali-g710` | Pixel 7, `android-13` | none |
| `mali-g715` | Pixel 9, `android-15` | `android-14`: Pixel 8, `webgl2`, `webgpu` |
| `mali-g57-mc3` | Galaxy M32, `android-11-samsung`, no WebGPU | none |
| `adreno-tm-619` | Moto G71 5G, `android-11`, no WebGPU | none |
| `adreno-tm-730` | OnePlus 11R, `android-13` | none |
| `adreno-tm-740` | Galaxy S23 Ultra, `android-13-samsung` | `android-14-oneplus`: OnePlus 12R, `webgl`, `webgl2`, `check` |
| `adreno-tm-750` | Galaxy S24 Ultra, `android-14-samsung` | `android-15-oneplus`: OnePlus 13R, `webgpu` |
| `adreno-tm-830` | Galaxy S25, `android-15-samsung` | none |
| `angle-samsung-xclipse-920-on-vulkan-1-1-179` | Galaxy S22, `android-12-samsung`, no WebGPU | none |
| `angle-samsung-xclipse-940-on-vulkan-1-3-231` | Galaxy S24, `android-14-samsung`, no WebGPU | none |
| `powervr-d-series-dxt-48-1536` | Pixel 10, `android-16` | none |

The Chrome 152 and 149 runs drop the WebGPU features `primitive-index`, `subgroup-size-control`,
`texture-component-swizzle`, `texture-formats-tier1` and `texture-formats-tier2`, and the limits
`maxImmediateSize` and the four `maxStorage*In*Stage` limits.

### The command decoder

`ui/gl/features.gni` builds Chrome for Android with the validating command decoder, and
`ui/gl/gl_features.cc` turns `DefaultPassthroughCommandDecoder` off by default in Chrome 141.
`testing/variations/fieldtrial_testing_config.json` holds a field trial that turns it on for
Android. The validating decoder reports the bare driver renderer, such as `Adreno (TM) 740`. The
passthrough decoder runs ANGLE and reports `ANGLE (Qualcomm, Adreno (TM) 740, OpenGL ES 3.2)`.
The device files hold the bare form. The Chrome 152 runs used the passthrough decoder, and the
Chrome 149 and 114 runs used the validating decoder.

Some WebGL limits differ between the two decoders on one GPU. The Galaxy S23 (Chrome 149) and the
S23 Ultra (Chrome 152) both have an Adreno 740:

| Value | S23, validating | S23 Ultra, passthrough |
|---|---|---|
| `MAX_VERTEX_ATTRIBS` | 32 | 16 |
| `MAX_COMBINED_TEXTURE_IMAGE_UNITS` | 96 | 48 |
| WebGL2 `MAX_UNIFORM_BUFFER_BINDINGS` | 84 | 72 |
| WebGL1 extensions | 5 fewer, for example no `EXT_clip_control` | |

### Risks

- A phone profile carries passthrough limits from Chrome 152, while the device file claims the
  validating renderer string. A Chrome 141 phone outside the field trial reports the validating
  limits.
- Two phones have their own run on another Chrome than the run of their GPU profile. The device
  WebGL1 value wins in render, so their device files take the WebGL1 parameters and extensions of
  the profile run, and WebGL1 and WebGL2 agree. The keys below keep the profile run value, not the
  value of the phone's own run.

| Device | Its run | Profile run | WebGL1 keys that differ from its run |
|---|---|---|---|
| `samsung-galaxy-s22-ultra-android12` | Chrome 114 | Galaxy S22, Chrome 152 | `MAX_COMBINED_TEXTURE_IMAGE_UNITS`, `MAX_FRAGMENT_UNIFORM_VECTORS`, `MAX_VERTEX_UNIFORM_VECTORS`, `SUBPIXEL_BITS` |
| `samsung-galaxy-s23-android13` | Chrome 149 | Galaxy S23 Ultra, Chrome 152 | `MAX_COMBINED_TEXTURE_IMAGE_UNITS`, `MAX_VERTEX_ATTRIBS` |

- Every Android device file holds WebGL1 `MAX_DRAW_BUFFERS` and `MAX_COLOR_ATTACHMENTS` 8. The
  2026-11-20 runs list no `WEBGL_draw_buffers` in WebGL1, and `getParameter` gives `null` for both.

## 9. GPUs of generated database rows (2026-12-11)

Spec amendment A9 gives a device database row the join of a catalog device. On 2026-12-11 a test
core holds 24 generated rows with six renderers. No catalog device has five of them.

| Renderer of the rows | Rows | Result |
|---|---|---|
| `ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)` | 6 | The Apple M2 profile of section 6. |
| `ANGLE (ARM, Mali-G720 MC12, OpenGL ES 3.2)` | 2 | No profile. The BrowserStack run of a Galaxy Tab S10 Plus measured this GPU, and it reports `Mali-G720-Immortalis MC12`. No browser reports the generated string. The rows also claim a Pixel 9 and a Galaxy S24 (`SM-S921B`), which have no Mali-G720. |
| `ANGLE (Qualcomm, Adreno (TM) 735, OpenGL ES 3.2)` | 3 | No profile. No phone with an Adreno 735 is on the BrowserStack device list, and `public-reports.md` found no public record. The rows claim a Pixel 9, which has a Mali-G715. |
| `ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)` | 5 | No profile. `ampere`, as the catalog RTX 3060 of section 6. The public records of `public-reports.md` are Chrome 118 and 119. |
| `ANGLE (NVIDIA Corporation, NVIDIA GeForce RTX 3060/PCIe/SSE2, OpenGL 4.6)` | 3 | No profile. No run measured an `ampere` GPU on Linux OpenGL (section 10). |
| `ANGLE (Intel, Mesa Intel(R) UHD Graphics (CML GT2), OpenGL 4.6)` | 5 | No profile. CML GT2 is Gen9.5, Dawn `gen-9`. The measured Mesa GPUs are `gen-12lp` and `xe-lpg`, other families. |

### Why the Adreno 735 takes no Adreno 7xx run

Dawn 141 puts the Adreno 730, 740 and 750 in one architecture, `adreno-7xx`. The measured runs of
that family differ, so the family fixes no values. Each run used Chrome 152.0.7977.54.

| Run | `MAX_TEXTURE_SIZE` | WebGL1, WebGL2 extensions | WebGPU features | `maxBufferSize` |
|---|---|---|---|---|
| Adreno 730, OnePlus 11R, Android 13 | 4096 | 25, 22 | 16 | 1073741824 |
| Adreno 740, Galaxy S23 Ultra, Android 13 | 4096 | 32, 29 | 16 | 2147483648 |
| Adreno 740, OnePlus 12R, Android 14 | 8192 | 32, 29 | 16 | 2147483648 |
| Adreno 750, Galaxy S24 Ultra, Android 14 | 8192 | 32, 30 | 17 | 2147483648 |

The values follow the driver build of each phone, as on Linux OpenGL (section 5). An Adreno 735
profile needs a run on an Adreno 735.

### The `linux-laptop-arc` runs of 2026-12-11

`research/linux-laptop-arc/ubuntu-24.04-arl-chrome141-desktop-gl.json` measures the Arrow Lake
iGPU on desktop OpenGL 4.6, the backend of the Linux catalog devices. It is `xe-lpg`, so the
`gen-12lp` RPL-P and the `gen-9` CML GT2 do not take it. `research/linux-laptop-arc/README.md`
says why the NVIDIA GPU of that host has no desktop OpenGL run.

## 10. The `linux-laptop-adl` runs (2026-12-11)

`research/linux-laptop-adl/README.md` gives the method. Chrome for Testing 141.0.7390.54 ran
headless on the Intel Iris Xe (Alder Lake-P GT2, 8086:46A6) through GLX, the backend of the Linux catalog
devices. Its renderer is `ANGLE (Intel, Mesa Intel(R) Iris(R) Xe Graphics (ADL GT2), OpenGL 4.6)`.

### Mesa Intel RPL-P takes the ADL GT2 run

| Check | ADL GT2 (measured) | RPL-P (catalog) |
|---|---|---|
| Vendor and driver | Intel, Mesa `iris` | Intel, Mesa `iris` |
| Graphics generation | Gen12 (Xe-LP) GT2 | Gen12 (Xe-LP) GT2, the graphics of Alder Lake-P in a Raptor Lake-P part |
| Dawn architecture | `gen-12lp`, measured by the WebGPU run | `gen-12lp` for `0xA7A0` (`gpu_info.json`) |
| Backend | ANGLE desktop OpenGL 4.6 through GLX | ANGLE desktop OpenGL 4.6 |
| WebGPU | No adapter in Chrome 141 on Linux | The same |

Section 5 says that the Linux OpenGL values follow the Mesa driver, the GPU generation and the
backend. All three agree, so the profile is inferred from the ADL GT2 run. Each WebGL1 parameter of
the device file that the run also reports has the same value. The WebGPU run with
`--enable-features=WebGPUService,Vulkan` gives the same WebGL1 and WebGL2 values as the run
without it.

Risk: the run used the Mesa of Ubuntu 26.04. The catalog device claims Ubuntu 24.04, which ships
an older Mesa. A newer Mesa can add a GL extension, and ANGLE then can add a WebGL extension.

### The NVIDIA GPU of `linux-laptop-adl` gives no run

Chrome logged `eglInitialize: Could not create a backing OpenGL context` with `--use-angle=gl`,
and `Failed to get system egl display` with `--use-angle=gl-egl`. WebGL was null in both runs.
ANGLE on an NVIDIA GPU needs an NVIDIA kernel module and user libraries of the same version.

A run on an `ampere` GPU would allow the generated `RTX 3060/PCIe/SSE2` rows to take it. The
desktop GA106 (`0x2503`, `0x2504`) and the mobile GA106M (`0x2520`) are both Dawn `ampere`, on the
same NVIDIA driver and the same backend. The profile would be inferred, as the two cards differ in
clocks and memory size.
