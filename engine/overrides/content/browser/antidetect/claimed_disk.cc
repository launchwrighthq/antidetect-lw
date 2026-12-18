#include "content/browser/antidetect/claimed_disk.h"

#include <cstdint>
#include <optional>

#include "base/command_line.h"
#include "base/files/file_path.h"
#include "base/no_destructor.h"
#include "base/values.h"
#include "storage/browser/quota/quota_device_info_helper.h"
#include "storage/browser/quota/quota_settings.h"
#include "third_party/blink/public/common/antidetect/device_config.h"

namespace content::antidetect {

namespace {

class ClaimedDisk : public storage::QuotaDeviceInfoHelper {
 public:
  explicit ClaimedDisk(int64_t volume_bytes) : volume_bytes_(volume_bytes) {}

  int64_t AmountOfTotalDiskSpace(const base::FilePath& path) const override {
    return volume_bytes_;
  }

 private:
  const int64_t volume_bytes_;
};

// The JSON reader gives a number above the int range as a double. A volume
// size is a multiple of 4096 below 2^53, so the double holds it exactly.
std::optional<int64_t> ClaimedVolumeBytes() {
  std::optional<base::DictValue> config =
      blink::antidetect::ReadDeviceConfig(
          *base::CommandLine::ForCurrentProcess());
  if (!config) {
    return std::nullopt;
  }
  std::optional<double> bytes =
      config->FindDoubleByDottedPath("storage.volumeBytes");
  if (!bytes || *bytes < 1) {
    return std::nullopt;
  }
  return static_cast<int64_t>(*bytes);
}

}  // namespace

storage::QuotaDeviceInfoHelper* QuotaDiskHelper() {
  static const std::optional<int64_t> volume_bytes = ClaimedVolumeBytes();
  if (!volume_bytes) {
    return storage::GetDefaultDeviceInfoHelper();
  }
  static base::NoDestructor<ClaimedDisk> claimed_disk(*volume_bytes);
  return claimed_disk.get();
}

}  // namespace content::antidetect
