#include "third_party/blink/renderer/modules/webgpu/antidetect_webgpu_profile.h"

#include <optional>
#include <string>

#include "base/values.h"
#include "third_party/blink/renderer/bindings/modules/v8/v8_gpu_feature_name.h"
#include "third_party/blink/renderer/modules/webgpu/gpu_supported_features.h"
#include "third_party/blink/renderer/platform/antidetect/device_profile.h"
#include "third_party/blink/renderer/platform/heap/garbage_collected.h"

namespace blink::antidetect {

namespace {

const base::DictValue* ClaimedInfo() {
  return DeviceProfile::Get().GetDict("webgpu.info");
}

void ReplaceString(const base::DictValue& info,
                   const char* key,
                   String& field) {
  if (const std::string* value = info.FindString(key)) {
    field = String::FromUtf8(*value);
  }
}

void ReplaceSize(const base::DictValue& info,
                 const char* key,
                 uint32_t& field) {
  if (std::optional<int> value = info.FindInt(key); value && *value >= 0) {
    field = static_cast<uint32_t>(*value);
  }
}

}  // namespace

bool WebGPUHidden() {
  const DeviceProfile& profile = DeviceProfile::Get();
  return profile.loaded() && !profile.GetDict("webgpu");
}

void ApplyClaimedAdapterInfo(String& vendor,
                             String& architecture,
                             String& device,
                             String& description,
                             uint32_t& subgroup_min_size,
                             uint32_t& subgroup_max_size) {
  const base::DictValue* info = ClaimedInfo();
  if (!info) {
    return;
  }
  ReplaceString(*info, "vendor", vendor);
  ReplaceString(*info, "architecture", architecture);
  ReplaceString(*info, "device", device);
  ReplaceString(*info, "description", description);
  ReplaceSize(*info, "subgroupMinSize", subgroup_min_size);
  ReplaceSize(*info, "subgroupMaxSize", subgroup_max_size);
}

bool ClaimedFallbackAdapter(bool host) {
  const base::DictValue* info = ClaimedInfo();
  if (!info) {
    return host;
  }
  return info->FindBool("isFallbackAdapter").value_or(false);
}

GPUSupportedFeatures* ClaimedFeatures(GPUSupportedFeatures* host) {
  const base::ListValue* claimed =
      DeviceProfile::Get().GetList("webgpu.features");
  if (!claimed) {
    return host;
  }
  auto* features = MakeGarbageCollected<GPUSupportedFeatures>();
  for (const base::Value& item : *claimed) {
    const std::string* name = item.GetIfString();
    if (!name) {
      continue;
    }
    if (std::optional<V8GPUFeatureName> feature =
            V8GPUFeatureName::Create(String::FromUtf8(*name))) {
      features->AddFeatureName(*feature);
    }
  }
  return features;
}

wgpu::TextureFormat ClaimedCanvasFormat(wgpu::TextureFormat host) {
  const DeviceProfile& profile = DeviceProfile::Get();
  if (!profile.loaded()) {
    return host;
  }
  return profile.GetString("navigator.userAgentData.platform", "") == "Android"
             ? wgpu::TextureFormat::RGBA8Unorm
             : wgpu::TextureFormat::BGRA8Unorm;
}

}  // namespace blink::antidetect
