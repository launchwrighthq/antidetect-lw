// Antidetect LW geolocation. A device config with a `geolocation` object
// {latitude, longitude, accuracy} answers navigator.geolocation with that fix
// in every frame. The fix comes from the browser-process location provider,
// so no network location request leaves the browser. The site still asks for
// the permission as stock. A config without the field and a launch without a
// config keep the stock provider.

#ifndef CONTENT_BROWSER_ANTIDETECT_CONFIG_LOCATION_PROVIDER_H_
#define CONTENT_BROWSER_ANTIDETECT_CONFIG_LOCATION_PROVIDER_H_

#include <memory>

#include "services/device/public/cpp/geolocation/location_provider.h"

namespace content::antidetect {

// The fixed-position provider of --antidetect-device-config, or null when the
// config has no valid `geolocation` object.
std::unique_ptr<device::LocationProvider> CreateConfigLocationProvider();

}  // namespace content::antidetect

#endif  // CONTENT_BROWSER_ANTIDETECT_CONFIG_LOCATION_PROVIDER_H_
