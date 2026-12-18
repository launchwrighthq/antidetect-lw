// Antidetect LW device profile for the renderer (spec 2.2). It reads the device
// config from the --antidetect-device-config switch value through
// blink::antidetect::ReadDeviceConfig, and answers typed reads by dotted path. Each renderer
// surface hook reads its field here, so one config drives every faked surface in
// the process. It lives in blink platform because blink may depend on base, and
// core and modules may depend on platform, which avoids a components layer
// dependency the renderer is not allowed to take.

#ifndef THIRD_PARTY_BLINK_RENDERER_PLATFORM_ANTIDETECT_DEVICE_PROFILE_H_
#define THIRD_PARTY_BLINK_RENDERER_PLATFORM_ANTIDETECT_DEVICE_PROFILE_H_

#include <string>
#include <string_view>
#include <vector>

#include "base/no_destructor.h"
#include "base/values.h"
#include "third_party/blink/renderer/platform/platform_export.h"

namespace blink {
namespace antidetect {

// One parsed device config, read once from the command line at first use. Get()
// returns the process-global instance. An absent or malformed switch leaves it
// unloaded, and every typed read returns the caller's fallback, so a process
// with no config behaves exactly like stock Chromium.
class PLATFORM_EXPORT DeviceProfile {
 public:
  static const DeviceProfile& Get();

  bool loaded() const { return loaded_; }

  // The whole config, empty when unloaded, for a reader of
  // blink/public/common/antidetect such as ClaimedConnectionInfo.
  const base::DictValue& config() const { return config_; }

  // True when the config is loaded and holds a value at the dotted path. A
  // surface with an optional boolean, such as navigator.webdriver, reads Has
  // first so an absent key keeps the stock behavior and an explicit false
  // overrides it.
  bool Has(std::string_view path) const;

  std::string GetString(std::string_view path, const std::string& fallback) const;
  int GetInt(std::string_view path, int fallback) const;
  double GetDouble(std::string_view path, double fallback) const;
  bool GetBool(std::string_view path, bool fallback) const;
  std::vector<std::string> GetStringList(std::string_view path) const;

  // The JSON list at the path, or null when absent or not a list. The caller
  // reads each element, for example a client-hints brands list whose elements
  // are {brand, version} dicts, or a mediaDevices list of device dicts.
  const base::ListValue* GetList(std::string_view path) const;

  // The JSON object at the path, or null when absent or not an object, such
  // as the webgl.parameters map of a WebGL constant name to its value.
  const base::DictValue* GetDict(std::string_view path) const;

 private:
  friend class base::NoDestructor<DeviceProfile>;

  DeviceProfile();
  ~DeviceProfile();

  bool loaded_ = false;
  base::DictValue config_;
};

}  // namespace antidetect
}  // namespace blink

#endif  // THIRD_PARTY_BLINK_RENDERER_PLATFORM_ANTIDETECT_DEVICE_PROFILE_H_
