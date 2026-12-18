// The disk and the Bluetooth claim of a launch (host-signal-consistency spec 2.3,
// 2.6, D2, D6, D7). The engine computes the storage quota from storage.volumeBytes
// and answers navigator.bluetooth from bluetooth.adapterPresent, so neither
// reading comes from the host. The value depends on the canvas seed, the device
// and the claimed platform only, so a restored profile reads it on every machine.

import { createHash } from "node:crypto";
import { STORAGE_BLOCK_BYTES, type DeviceConfig } from "@antidetect/contracts";

// lo and hi: the share of the marketed disk size that the volume of the profile
// reports. Estimates with no measured source (spec Q2).
export interface PlatformHostSignals {
  capacityGB: readonly number[];
  adapterPresent: boolean;
  lo: number;
  hi: number;
}

// Keyed by navigator.userAgentData.platform. capacityGB and adapterPresent apply
// to a config with no block of its own: a devices.db row or an older transfer.
export const PLATFORM_HOST_SIGNALS: Readonly<Record<string, PlatformHostSignals>> = {
  Windows: { capacityGB: [512, 1000], adapterPresent: true, lo: 0.995, hi: 0.999 },
  macOS: { capacityGB: [256, 512], adapterPresent: true, lo: 0.99, hi: 0.999 },
  Linux: { capacityGB: [512, 1000], adapterPresent: false, lo: 0.97, hi: 0.999 },
  Android: { capacityGB: [128, 256], adapterPresent: true, lo: 0.85, hi: 0.93 },
};

const SEED_PREFIX = "antidetect-storage-volume:";
const BYTES_PER_GB = 1e9;

export function storageVolumeBytes(
  canvasSeed: string,
  capacityGB: readonly number[],
  band: Pick<PlatformHostSignals, "lo" | "hi">,
): number {
  if (capacityGB.length === 0) throw new Error("storage.capacityGB lists no disk size, so the profile has no volume size");
  const hash = createHash("sha256").update(`${SEED_PREFIX}${canvasSeed}`, "utf8").digest();
  const capacity = capacityGB[hash.readUInt32BE(0) % capacityGB.length]! * BYTES_PER_GB;
  const fraction = band.lo + ((band.hi - band.lo) * hash.readUInt32BE(4)) / 2 ** 32;
  return Math.floor((capacity * fraction) / STORAGE_BLOCK_BYTES) * STORAGE_BLOCK_BYTES;
}

export type HostSignalBlocks = Pick<DeviceConfig, "storage" | "bluetooth">;

// The blocks of `from` that `config` lacks, for a device copy that predates the
// blocks (spec 2.6). volumeBytes belongs to one launch and is never copied.
export function missingHostSignals(config: DeviceConfig, from: DeviceConfig): HostSignalBlocks {
  return {
    ...(!config.storage && from.storage ? { storage: { capacityGB: [...from.storage.capacityGB] } } : {}),
    ...(!config.bluetooth && from.bluetooth ? { bluetooth: { ...from.bluetooth } } : {}),
  };
}

// A claimed platform outside the table keeps the config as it is. The engine
// then reads the host, as its platform API table does for such a claim.
export function withHostSignals(config: DeviceConfig, canvasSeed: string): DeviceConfig {
  const platform = PLATFORM_HOST_SIGNALS[config.navigator.userAgentData.platform];
  if (!platform) return config;
  const capacityGB = config.storage?.capacityGB ?? [...platform.capacityGB];
  return {
    ...config,
    storage: { capacityGB, volumeBytes: storageVolumeBytes(canvasSeed, capacityGB, platform) },
    bluetooth: config.bluetooth ?? { adapterPresent: platform.adapterPresent },
  };
}
