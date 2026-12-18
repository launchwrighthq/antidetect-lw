// The release fields of a launch come from the engine that runs it
// (engine-version-updates D14, 2.10). The release file of the engine major gives
// the user agent, the brands, the plugins and the TLS template; the engine's own
// full version replaces the Chrome and Chromium versions.

import type { Brand, DeviceConfig } from "@antidetect/contracts";
import {
  availableMajors,
  loadReleases,
  PLATFORMS,
  releaseFields,
  releaseFor,
  type Platform,
  type ReleaseSet,
} from "@antidetect/device-catalog";
import type { InstalledEngine } from "./engineStore.ts";

// The brands whose full version is the engine's own. The GREASE entry keeps
// the version of the release file.
const ENGINE_BRANDS = new Set(["Google Chrome", "Chromium"]);

let cached: ReleaseSet | null = null;

// The release files ship inside the device-catalog package, so one read serves the process.
function releases(): ReleaseSet {
  cached ??= loadReleases();
  return cached;
}

export function releaseMajors(): number[] {
  return availableMajors(releases());
}

export function releaseFullVersion(major: number): string {
  return releaseFor(releases(), major).fullVersion;
}

function platformOf(config: DeviceConfig): Platform {
  const platform = config.navigator.userAgentData.platform;
  if ((PLATFORMS as readonly string[]).includes(platform)) return platform as Platform;
  throw new Error(
    `the device config claims userAgentData.platform "${platform}", which no Chrome release file covers; expected one of ${PLATFORMS.join(", ")}`,
  );
}

function withEngineVersion(list: readonly Brand[], version: string): Brand[] {
  return list.map((entry) => (ENGINE_BRANDS.has(entry.brand) ? { ...entry, version } : entry));
}

export function applyEngineRelease(config: DeviceConfig, engine: InstalledEngine): DeviceConfig {
  const release = releaseFor(releases(), engine.major);
  const userAgentData = config.navigator.userAgentData;
  const fields = releaseFields(
    {
      id: `${userAgentData.platform} ${userAgentData.model}`.trim(),
      platform: platformOf(config),
      class: userAgentData.mobile ? "mobile" : "desktop",
      architecture: userAgentData.architecture,
    },
    release,
  );
  return {
    ...config,
    chromeVersion: engine.version,
    navigator: {
      ...config.navigator,
      userAgent: fields.userAgent,
      appVersion: fields.appVersion,
      userAgentData: {
        ...userAgentData,
        brands: fields.brands,
        fullVersionList: withEngineVersion(fields.fullVersionList, engine.version),
      },
    },
    plugins: fields.plugins,
    mimeTypes: fields.mimeTypes,
    tls: fields.tls,
  };
}
