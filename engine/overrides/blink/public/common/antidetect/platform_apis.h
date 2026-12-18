// The web APIs whose availability in Chrome 141 differs per OS. A launch with
// a device config sets each Blink runtime feature of the table to the column of
// the claimed navigator.userAgentData.platform, on every host OS. The values
// come from runtime_enabled_features.json5, content/child/runtime_features.cc,
// chrome_content_renderer_client.cc and chrome_browser_field_trials.cc of
// Chromium 141.0.7390.54. engine/README.md lists each API and its probe row.

#ifndef THIRD_PARTY_BLINK_PUBLIC_COMMON_ANTIDETECT_PLATFORM_APIS_H_
#define THIRD_PARTY_BLINK_PUBLIC_COMMON_ANTIDETECT_PLATFORM_APIS_H_

#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/values.h"
#include "third_party/blink/public/common/common_export.h"

namespace blink::antidetect {

struct PlatformApi {
  const char* feature;  // The name in runtime_enabled_features.json5.
  bool windows;
  bool mac_os;
  bool android;
  bool linux_os;
};

// integrate.py checks that each name exists in runtime_enabled_features.json5.
inline constexpr PlatformApi kPlatformApis[] = {
    // Feature                          Windows macOS  Android Linux
    {"WebShare",                          true,  true,  true,  false},
    {"WebBluetooth",                      true,  true,  true,  false},
    {"BarcodeDetector",                   false, true,  true,  false},
    {"CapturedSurfaceResolution",         true,  true,  false, false},
    {"NotificationContentImage",          true,  false, true,  true},
    {"ContactsManager",                   false, false, true,  false},
    {"ContactsManagerExtraProperties",    false, false, true,  false},
    {"ContentIndex",                      false, false, true,  false},
    {"NetInfoDownlinkMax",                false, false, true,  false},
    {"DigitalGoods",                      false, false, true,  false},
    {"DigitalGoodsV2_1",                  false, false, true,  false},
    {"WebNFC",                            false, false, true,  false},
    {"OrientationEvent",                  false, false, true,  false},
    {"MediaCapture",                      false, false, true,  false},
    {"NotificationConstructor",           true,  true,  false, true},
    {"SharedWorker",                      true,  true,  false, true},
    {"WebHID",                            true,  true,  false, true},
    {"FontAccess",                        true,  true,  false, true},
    {"GetDisplayMedia",                   true,  true,  false, true},
    {"CaptureController",                 true,  true,  false, true},
    {"CapturedSurfaceControl",            true,  true,  false, true},
    {"CaptureHandle",                     true,  true,  false, true},
    {"DocumentPictureInPictureAPI",       true,  true,  false, true},
    {"ComputePressure",                   true,  true,  false, true},
    {"NavigatorContentUtils",             true,  true,  false, true},
    {"AudioOutputDevices",                true,  true,  false, true},
    {"AISummarizationAPI",                true,  true,  false, true},
    {"TranslationAPI",                    true,  true,  false, true},
    {"LanguageDetectionAPI",              true,  true,  false, true},
    // Chrome turns kEyeDropper off on a Wayland session, the Ubuntu default.
    {"EyeDropperAPI",                     true,  true,  false, false},
};

// The feature name and state of each table row for the claimed platform, or
// an empty list when the config claims no platform of the table.
BLINK_COMMON_EXPORT std::vector<std::pair<std::string, bool>>
ClaimedPlatformApis(const base::DictValue& config);

// The barcode formats that BarcodeDetector.getSupportedFormats() gives on the
// claimed platform, in the order of Chrome 141, or nullopt when the claim has
// no BarcodeDetector.
BLINK_COMMON_EXPORT std::optional<std::vector<std::string>>
ClaimedBarcodeFormats(const base::DictValue& config);

// navigator.connection.type and downlinkMax for a claim that exposes them:
// networkInfo.type, default "wifi", and networkInfo.downlinkMax, default the
// Chrome value for that type (Mbps). nullopt when the claim hides them.
struct ClaimedConnection {
  std::string type;
  double downlink_max;
};
BLINK_COMMON_EXPORT std::optional<ClaimedConnection> ClaimedConnectionInfo(
    const base::DictValue& config);

}  // namespace blink::antidetect

#endif  // THIRD_PARTY_BLINK_PUBLIC_COMMON_ANTIDETECT_PLATFORM_APIS_H_
