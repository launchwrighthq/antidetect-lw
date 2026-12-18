#include "content/browser/antidetect/config_location_provider.h"

#include <optional>
#include <string>

#include "base/command_line.h"
#include "base/logging.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "base/values.h"
#include "services/device/public/mojom/geolocation_internals.mojom.h"
#include "services/device/public/mojom/geoposition.mojom.h"
#include "third_party/blink/public/common/antidetect/device_config.h"

namespace content::antidetect {
namespace {

// Blink asks for the next fix after each one, so a getCurrentPosition() made
// while a watchPosition() runs waits for the next fix. A fix each second, as
// a phone GPS gives, keeps that wait short.
constexpr base::TimeDelta kFixInterval = base::Seconds(1);

using ProviderState = device::mojom::GeolocationDiagnostics::ProviderState;

struct ConfigFix {
  double latitude = 0;
  double longitude = 0;
  double accuracy = 0;
};

std::optional<ConfigFix> ParseConfigFix() {
  std::optional<base::DictValue> config =
      blink::antidetect::ReadDeviceConfig(
          *base::CommandLine::ForCurrentProcess());
  if (!config) {
    return std::nullopt;
  }
  const base::DictValue* geolocation = config->FindDict("geolocation");
  if (!geolocation) {
    return std::nullopt;
  }
  std::optional<double> latitude = geolocation->FindDouble("latitude");
  std::optional<double> longitude = geolocation->FindDouble("longitude");
  std::optional<double> accuracy = geolocation->FindDouble("accuracy");
  if (!latitude || !longitude || !accuracy || *latitude < -90 ||
      *latitude > 90 || *longitude < -180 || *longitude > 180 ||
      *accuracy < 0) {
    LOG(ERROR) << "antidetect: the device config geolocation needs latitude "
                  "in [-90, 90], longitude in [-180, 180] and accuracy >= 0, "
                  "the stock location provider stays";
    return std::nullopt;
  }
  return ConfigFix{*latitude, *longitude, *accuracy};
}

// Lives on the device service geolocation thread, like every provider.
class ConfigLocationProvider : public device::LocationProvider {
 public:
  explicit ConfigLocationProvider(const ConfigFix& fix) : fix_(fix) {}
  ~ConfigLocationProvider() override = default;

  void FillDiagnostics(device::mojom::GeolocationDiagnostics& diagnostics)
      override {
    diagnostics.provider_state = state_;
  }

  void SetUpdateCallback(
      const LocationProviderUpdateCallback& callback) override {
    callback_ = callback;
  }

  void StartProvider(bool high_accuracy) override {
    state_ = high_accuracy ? ProviderState::kHighAccuracy
                           : ProviderState::kLowAccuracy;
    MaybeStartFixes();
  }

  void StopProvider() override {
    state_ = ProviderState::kStopped;
    timer_.Stop();
  }

  const device::mojom::GeopositionResult* GetPosition() override {
    return result_.get();
  }

  // The LocationProvider contract: no fix before the user grants a site.
  void OnPermissionGranted() override {
    permission_granted_ = true;
    MaybeStartFixes();
  }

 private:
  void MaybeStartFixes() {
    if (state_ == ProviderState::kStopped || !permission_granted_ ||
        timer_.IsRunning()) {
      return;
    }
    ReportFix();
    timer_.Start(FROM_HERE, kFixInterval, this,
                 &ConfigLocationProvider::ReportFix);
  }

  // Altitude, heading and speed keep their mojom sentinels, which blink
  // reports as null.
  void ReportFix() {
    auto position = device::mojom::Geoposition::New();
    position->latitude = fix_.latitude;
    position->longitude = fix_.longitude;
    position->accuracy = fix_.accuracy;
    position->timestamp = base::Time::Now();
    result_ = device::mojom::GeopositionResult::NewPosition(std::move(position));
    if (callback_) {
      callback_.Run(this, result_.Clone());
    }
  }

  const ConfigFix fix_;
  ProviderState state_ = ProviderState::kStopped;
  bool permission_granted_ = false;
  LocationProviderUpdateCallback callback_;
  device::mojom::GeopositionResultPtr result_;
  base::RepeatingTimer timer_;
};

}  // namespace

std::unique_ptr<device::LocationProvider> CreateConfigLocationProvider() {
  static const std::optional<ConfigFix> fix = ParseConfigFix();
  if (!fix) {
    return nullptr;
  }
  return std::make_unique<ConfigLocationProvider>(*fix);
}

}  // namespace content::antidetect
