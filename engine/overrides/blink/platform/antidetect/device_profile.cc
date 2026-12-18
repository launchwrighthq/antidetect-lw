// Device profile loader for the renderer (spec 2.2). It reads the config once
// through ReadDeviceConfig and answers typed reads by dotted path.

#include "third_party/blink/renderer/platform/antidetect/device_profile.h"

#include <optional>
#include <utility>

#include "base/command_line.h"
#include "third_party/blink/public/common/antidetect/device_config.h"

namespace blink {
namespace antidetect {

namespace {

// Follow a dotted path such as "navigator.hardwareConcurrency" into the config.
// A missing segment, or a non-dict where a dict is needed, returns null.
const base::Value* FollowPath(const base::DictValue& root, std::string_view path) {
  const base::DictValue* node = &root;
  const base::Value* value = nullptr;
  size_t start = 0;
  while (true) {
    size_t dot = path.find('.', start);
    std::string_view part = dot == std::string_view::npos
                                ? path.substr(start)
                                : path.substr(start, dot - start);
    if (!part.empty()) {
      value = node->Find(part);
      if (!value) {
        return nullptr;
      }
      if (dot != std::string_view::npos) {
        node = value->GetIfDict();
        if (!node) {
          return nullptr;
        }
      }
    }
    if (dot == std::string_view::npos) {
      break;
    }
    start = dot + 1;
  }
  return value;
}

}  // namespace

DeviceProfile::DeviceProfile() {
  std::optional<base::DictValue> config =
      ReadDeviceConfig(*base::CommandLine::ForCurrentProcess());
  if (!config) {
    return;
  }
  config_ = std::move(*config);
  loaded_ = true;
}

DeviceProfile::~DeviceProfile() = default;

const DeviceProfile& DeviceProfile::Get() {
  static base::NoDestructor<DeviceProfile> instance;
  return *instance;
}

bool DeviceProfile::Has(std::string_view path) const {
  if (!loaded_) {
    return false;
  }
  return FollowPath(config_, path) != nullptr;
}

std::string DeviceProfile::GetString(std::string_view path,
                                     const std::string& fallback) const {
  if (!loaded_) {
    return fallback;
  }
  const base::Value* value = FollowPath(config_, path);
  const std::string* str = value ? value->GetIfString() : nullptr;
  return str ? *str : fallback;
}

int DeviceProfile::GetInt(std::string_view path, int fallback) const {
  if (!loaded_) {
    return fallback;
  }
  const base::Value* value = FollowPath(config_, path);
  return value ? value->GetIfInt().value_or(fallback) : fallback;
}

double DeviceProfile::GetDouble(std::string_view path, double fallback) const {
  if (!loaded_) {
    return fallback;
  }
  const base::Value* value = FollowPath(config_, path);
  return value ? value->GetIfDouble().value_or(fallback) : fallback;
}

bool DeviceProfile::GetBool(std::string_view path, bool fallback) const {
  if (!loaded_) {
    return fallback;
  }
  const base::Value* value = FollowPath(config_, path);
  return value ? value->GetIfBool().value_or(fallback) : fallback;
}

std::vector<std::string> DeviceProfile::GetStringList(std::string_view path) const {
  std::vector<std::string> out;
  if (!loaded_) {
    return out;
  }
  const base::Value* value = FollowPath(config_, path);
  const base::ListValue* list = value ? value->GetIfList() : nullptr;
  if (!list) {
    return out;
  }
  for (const base::Value& item : *list) {
    if (const std::string* str = item.GetIfString()) {
      out.push_back(*str);
    }
  }
  return out;
}

const base::ListValue* DeviceProfile::GetList(std::string_view path) const {
  if (!loaded_) {
    return nullptr;
  }
  const base::Value* value = FollowPath(config_, path);
  return value ? value->GetIfList() : nullptr;
}

const base::DictValue* DeviceProfile::GetDict(std::string_view path) const {
  if (!loaded_) {
    return nullptr;
  }
  const base::Value* value = FollowPath(config_, path);
  return value ? value->GetIfDict() : nullptr;
}

}  // namespace antidetect
}  // namespace blink
