// The one reader of the --antidetect-device-config switch value, for the
// browser and every child process (hardware-leaks spec D1 to D13). The value
// is the config JSON, or "z:" and the base64 of the gzip of that JSON, which
// keeps a large config under the 32767-character Windows command line.

#ifndef THIRD_PARTY_BLINK_PUBLIC_COMMON_ANTIDETECT_DEVICE_CONFIG_H_
#define THIRD_PARTY_BLINK_PUBLIC_COMMON_ANTIDETECT_DEVICE_CONFIG_H_

#include <optional>
#include <string>

#include "base/command_line.h"
#include "base/values.h"
#include "third_party/blink/public/common/common_export.h"

namespace blink::antidetect {

inline constexpr char kDeviceConfigSwitch[] = "antidetect-device-config";
inline constexpr char kCompactConfigPrefix[] = "z:";

// The config JSON text, as UTF-8. Empty when the switch is absent, or when a
// compact value does not decode, which also logs an error.
BLINK_COMMON_EXPORT std::string DecodeDeviceConfigSwitch(
    const base::CommandLine& command_line);

// The config object, or nullopt when the switch is absent, does not decode or
// is not a JSON object.
BLINK_COMMON_EXPORT std::optional<base::DictValue> ReadDeviceConfig(
    const base::CommandLine& command_line);

}  // namespace blink::antidetect

#endif  // THIRD_PARTY_BLINK_PUBLIC_COMMON_ANTIDETECT_DEVICE_CONFIG_H_
