// The Bluetooth adapter that navigator.bluetooth reads under a device config
// (docs/specs/2026-11-23-host-signal-consistency.md, D4). A stock browser
// answers getAvailability() and requestDevice() from the host adapter.

#ifndef CONTENT_BROWSER_ANTIDETECT_CLAIMED_BLUETOOTH_H_
#define CONTENT_BROWSER_ANTIDETECT_CLAIMED_BLUETOOTH_H_

#include <optional>

#include "third_party/blink/public/mojom/bluetooth/web_bluetooth.mojom.h"

namespace content::antidetect {

// bluetooth.adapterPresent of the device config, or nullopt when the launch
// has no config or the config has no such value.
std::optional<bool> ClaimedBluetoothAdapter();

// The answer of requestDevice() that needs no host adapter, or nullopt when
// the stock chooser code decides. `blocklisted` and `allowed` are the two
// checks that the stock chooser runs before it reads the adapter, so their
// errors stay first. A claim without an adapter answers as a host without
// one. A claimed adapter on a host without Low Energy answers as a chooser
// that the user closed.
std::optional<blink::mojom::WebBluetoothResult> ClaimedRequestDeviceResult(
    bool blocklisted,
    blink::mojom::WebBluetoothResult allowed,
    bool host_has_low_energy);

}  // namespace content::antidetect

#endif  // CONTENT_BROWSER_ANTIDETECT_CLAIMED_BLUETOOTH_H_
