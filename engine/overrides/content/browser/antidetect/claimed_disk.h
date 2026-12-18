// The disk size that the storage quota reads under a device config
// (docs/specs/2026-11-23-host-signal-consistency.md, D1). Chromium computes the
// quota of an origin from the total size of the volume that holds the profile,
// so a stock browser shows the host disk in navigator.storage.estimate().

#ifndef CONTENT_BROWSER_ANTIDETECT_CLAIMED_DISK_H_
#define CONTENT_BROWSER_ANTIDETECT_CLAIMED_DISK_H_

namespace storage {
class QuotaDeviceInfoHelper;
}  // namespace storage

namespace content::antidetect {

// The helper for storage::GetNominalDynamicSettings. Its total disk space is
// storage.volumeBytes of the device config. Without that value it is the
// stock helper, which reads the host disk. The core computes the value: this
// side does no arithmetic. Eviction keeps reading the real free space.
storage::QuotaDeviceInfoHelper* QuotaDiskHelper();

}  // namespace content::antidetect

#endif  // CONTENT_BROWSER_ANTIDETECT_CLAIMED_DISK_H_
