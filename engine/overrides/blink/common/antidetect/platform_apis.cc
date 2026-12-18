#include "third_party/blink/public/common/antidetect/platform_apis.h"

#include <limits>
#include <string_view>

#include "base/notreached.h"

namespace blink::antidetect {

namespace {

enum class ClaimedOs { kWindows, kMacOS, kAndroid, kLinux };

std::optional<ClaimedOs> ClaimedOsOf(const base::DictValue& config) {
  const std::string* platform =
      config.FindStringByDottedPath("navigator.userAgentData.platform");
  if (!platform) {
    return std::nullopt;
  }
  if (*platform == "Windows") {
    return ClaimedOs::kWindows;
  }
  if (*platform == "macOS") {
    return ClaimedOs::kMacOS;
  }
  if (*platform == "Android") {
    return ClaimedOs::kAndroid;
  }
  if (*platform == "Linux") {
    return ClaimedOs::kLinux;
  }
  return std::nullopt;
}

bool Column(const PlatformApi& api, ClaimedOs os) {
  switch (os) {
    case ClaimedOs::kWindows:
      return api.windows;
    case ClaimedOs::kMacOS:
      return api.mac_os;
    case ClaimedOs::kAndroid:
      return api.android;
    case ClaimedOs::kLinux:
      return api.linux_os;
  }
  NOTREACHED();
}

bool Claims(const base::DictValue& config, std::string_view feature) {
  std::optional<ClaimedOs> os = ClaimedOsOf(config);
  if (!os) {
    return false;
  }
  for (const PlatformApi& api : kPlatformApis) {
    if (feature == api.feature) {
      return Column(api, *os);
    }
  }
  return false;
}

}  // namespace

std::vector<std::pair<std::string, bool>> ClaimedPlatformApis(
    const base::DictValue& config) {
  std::vector<std::pair<std::string, bool>> features;
  std::optional<ClaimedOs> os = ClaimedOsOf(config);
  if (!os) {
    return features;
  }
  for (const PlatformApi& api : kPlatformApis) {
    features.emplace_back(api.feature, Column(api, *os));
  }
  return features;
}

std::optional<std::vector<std::string>> ClaimedBarcodeFormats(
    const base::DictValue& config) {
  if (!Claims(config, "BarcodeDetector")) {
    return std::nullopt;
  }
  // services/shape_detection: the Vision symbologies that the macOS provider
  // maps, and the fixed list of the Android provider. Both sort by the mojom
  // BarcodeFormat order.
  if (ClaimedOsOf(config) == ClaimedOs::kMacOS) {
    return std::vector<std::string>{
        "aztec",  "code_128", "code_39", "code_93", "data_matrix", "ean_13",
        "ean_8",  "itf",      "pdf417",  "qr_code", "upc_e"};
  }
  return std::vector<std::string>{
      "aztec", "code_128", "code_39", "code_93", "codabar", "data_matrix",
      "ean_13", "ean_8",   "itf",     "pdf417",  "qr_code", "upc_a",
      "upc_e"};
}

std::optional<ClaimedConnection> ClaimedConnectionInfo(
    const base::DictValue& config) {
  if (!Claims(config, "NetInfoDownlinkMax")) {
    return std::nullopt;
  }
  ClaimedConnection connection;
  const std::string* type = config.FindStringByDottedPath("networkInfo.type");
  connection.type = type ? *type : "wifi";
  // net::NetworkChangeNotifier::GetMaxBandwidthMbpsForConnectionSubtype: an
  // Android Wi-Fi or Ethernet link has subtype unknown, so +Infinity. A
  // cellular link takes the LTE value.
  double fallback = std::numeric_limits<double>::infinity();
  if (connection.type == "none") {
    fallback = 0;
  } else if (connection.type == "cellular") {
    fallback = 100;
  }
  connection.downlink_max =
      config.FindDoubleByDottedPath("networkInfo.downlinkMax").value_or(fallback);
  return connection;
}

}  // namespace blink::antidetect
