#include "content/browser/antidetect/claimed_bluetooth.h"

#include "base/command_line.h"
#include "base/values.h"
#include "third_party/blink/public/common/antidetect/device_config.h"

namespace content::antidetect {

namespace {

using blink::mojom::WebBluetoothResult;

std::optional<bool> ReadClaimedAdapter() {
  std::optional<base::DictValue> config =
      blink::antidetect::ReadDeviceConfig(
          *base::CommandLine::ForCurrentProcess());
  if (!config) {
    return std::nullopt;
  }
  return config->FindBoolByDottedPath("bluetooth.adapterPresent");
}

}  // namespace

std::optional<bool> ClaimedBluetoothAdapter() {
  static const std::optional<bool> adapter = ReadClaimedAdapter();
  return adapter;
}

std::optional<WebBluetoothResult> ClaimedRequestDeviceResult(
    bool blocklisted,
    WebBluetoothResult allowed,
    bool host_has_low_energy) {
  std::optional<bool> adapter = ClaimedBluetoothAdapter();
  if (!adapter) {
    return std::nullopt;
  }
  if (blocklisted) {
    return WebBluetoothResult::
        REQUEST_DEVICE_WITH_BLOCKLISTED_UUID_OR_MANUFACTURER_DATA;
  }
  if (allowed != WebBluetoothResult::SUCCESS) {
    return allowed;
  }
  if (!*adapter) {
    return WebBluetoothResult::NO_BLUETOOTH_ADAPTER;
  }
  if (!host_has_low_energy) {
    return WebBluetoothResult::CHOOSER_CANCELLED;
  }
  return std::nullopt;
}

}  // namespace content::antidetect
