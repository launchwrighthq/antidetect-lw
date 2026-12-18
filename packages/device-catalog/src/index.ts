// Public surface of @antidetect/device-catalog: the device, release and profile
// readers and the render step (spec docs/specs/2026-11-20-device-catalog-package.md,
// docs/specs/2026-11-20-hardware-leaks.md D12).

export * from "./types.ts";
export { DEFAULT_DATA_DIR } from "./dataDir.ts";
export { RELEASE_FIELDS, checkDeviceFile } from "./deviceFile.ts";
export { loadDevices } from "./devices.ts";
export { HOST_SIGNAL_FILE, checkHostSignalIds, checkHostSignals, loadHostSignals } from "./hostSignals.ts";
export { isOffered, loadLaunchDates } from "./launchDates.ts";
export { checkGpuProfile, checkOsKeyRules, checkOsProfile, gpuKey } from "./profileFile.ts";
export { gpuProfileFor, isComplete, loadProfiles, osKeyFor, profilesFor, type DeviceProfiles, type ProfileKeySource } from "./profiles.ts";
export { REFRESH_RATE_FILE, checkRefreshRateIds, checkRefreshRates, loadRefreshRates } from "./refreshRates.ts";
export { availableMajors, loadReleases, releaseFor } from "./releases.ts";
export { joinProfiles, releaseFields, render, tlsTemplateId, type ReleaseDevice, type ReleaseFields, type Webgl1Winner } from "./render.ts";
