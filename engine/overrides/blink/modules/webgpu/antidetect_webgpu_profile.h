// The claimed WebGPU adapter of the device config (hardware-leaks spec D8,
// D13). With a config webgpu block, requestAdapter() reports its info,
// features and limits on every host, and requestDevice() refuses a limit or a
// feature beyond them. A config without the block gets a null adapter. A
// launch without a config keeps the host adapter.

#ifndef THIRD_PARTY_BLINK_RENDERER_MODULES_WEBGPU_ANTIDETECT_WEBGPU_PROFILE_H_
#define THIRD_PARTY_BLINK_RENDERER_MODULES_WEBGPU_ANTIDETECT_WEBGPU_PROFILE_H_

#include <cstdint>

#include "third_party/blink/renderer/modules/webgpu/gpu_supported_limits.h"
#include "third_party/blink/renderer/platform/wtf/text/wtf_string.h"
#include "third_party/blink/renderer/platform/graphics/gpu/webgpu_cpp.h"

namespace blink {

class GPUSupportedFeatures;

namespace antidetect {

// True when a config is loaded and has no webgpu block.
bool WebGPUHidden();

// Replaces each host adapter info field that the config claims.
void ApplyClaimedAdapterInfo(String& vendor,
                             String& architecture,
                             String& device,
                             String& description,
                             uint32_t& subgroup_min_size,
                             uint32_t& subgroup_max_size);

// webgpu.info.isFallbackAdapter of the config, false when absent, or `host`
// without a webgpu block.
bool ClaimedFallbackAdapter(bool host);

// The config feature set, or `host` without a webgpu block.
GPUSupportedFeatures* ClaimedFeatures(GPUSupportedFeatures* host);

// The canvas format of the claimed platform: rgba8unorm on Android.
wgpu::TextureFormat ClaimedCanvasFormat(wgpu::TextureFormat host);

// Writes each webgpu.limits value of the config into `limits`. Defined in
// gpu_supported_limits.cc, next to the SUPPORTED_LIMITS list.
void ApplyClaimedLimits(GPUSupportedLimits::ComboLimits* limits);

// The name of the first required limit that is better than its claim, or
// null. A max* limit is better above the claim, a min* alignment below it.
const char* RequiredLimitBeyondClaim(
    const GPUSupportedLimits::ComboLimits& required);

}  // namespace antidetect
}  // namespace blink

#endif  // THIRD_PARTY_BLINK_RENDERER_MODULES_WEBGPU_ANTIDETECT_WEBGPU_PROFILE_H_
