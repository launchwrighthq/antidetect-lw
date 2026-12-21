// The Device and platform group (spec section 2.5, option 2, D23). It reads class
// first, then platform, then a hardware preset that fills the whole device config
// (R24, R25). The Advanced section shows every surface the preset set, with the
// CPU architecture (R26). The bound device row stays fixed after creation (D3),
// so edit mode changes only the preset, not the device binding. In create mode
// no pick is valid too: the core then assigns a random real device. Edit mode
// adds the Chrome version row (engine-version-updates D12, D13).

import { useMemo, useState } from "react";
import type { NewProfileDevice } from "@antidetect/contracts";
import type {
  AdvancedOverrides,
  DeviceClass,
  DeviceSummary,
  HardwarePreset,
} from "../../api/types.ts";
import { Button } from "../../ui/Button.tsx";
import { Field, Segmented, Switch } from "../../ui/controls.tsx";
import { Icon } from "../../ui/icons.tsx";
import { Banner, Section, SettingList, SettingRow } from "../../ui/layout.tsx";
import { HostFitWarning } from "../../components/HostFitWarning.tsx";
import type { EngineRowProps, GroupProps } from "./types.ts";

export interface DeviceGroupProps extends GroupProps {
  presets: HardwarePreset[];
  devices: DeviceSummary[];
  isEdit: boolean;
  // The random device kind that Save assigns when no device is picked.
  newProfileDevice: NewProfileDevice;
  // Set in edit mode only: a new profile starts on Latest.
  engineRow?: EngineRowProps;
}

const PLATFORMS: Record<DeviceClass, { value: string; label: string; disabled?: boolean }[]> = {
  desktop: [
    { value: "Windows", label: "Windows" },
    { value: "macOS", label: "macOS" },
    { value: "Linux", label: "Linux" },
  ],
  mobile: [
    { value: "Android", label: "Android" },
    { value: "iOS", label: "iOS", disabled: true },
  ],
};

const RANDOM_TEXT: Record<NewProfileDevice, { hint: string; button: string }> = {
  random: { hint: "No device picked. Save assigns a random real device.", button: "Use a random device" },
  "random-desktop": {
    hint: "No device picked. Save assigns a random desktop device.",
    button: "Use a random desktop device",
  },
  "random-mobile": {
    hint: "No device picked. Save assigns a random mobile device.",
    button: "Use a random mobile device",
  },
};

export function DeviceGroup({ draft, patch, presets, devices, isEdit, newProfileDevice, engineRow }: DeviceGroupProps) {
  const random = RANDOM_TEXT[newProfileDevice];
  const selected = useMemo(
    () => presets.find((preset) => preset.id === draft.options.hardwarePresetId) ?? null,
    [presets, draft.options.hardwarePresetId],
  );
  const [deviceClass, setDeviceClass] = useState<DeviceClass>(() => initialClass(draft, selected));
  const [platform, setPlatform] = useState<string>(() => initialPlatform(draft, selected, presets));

  const gallery = presets.filter((preset) => preset.class === deviceClass && preset.platform === platform);

  function changeClass(next: DeviceClass) {
    setDeviceClass(next);
    setPlatform(firstPlatform(next, presets));
  }

  function choosePreset(preset: HardwarePreset) {
    const next = { ...draft.options, hardwarePresetId: preset.id };
    if (isEdit) {
      patch({ options: next });
      return;
    }
    const device = matchDevice(preset, devices);
    patch({ options: next, deviceProfileId: device?.id ?? null, device });
  }

  function clearPick() {
    patch({
      options: { ...draft.options, hardwarePresetId: null, advancedOverrides: null },
      deviceProfileId: null,
      device: null,
    });
  }

  return (
    <Section title="Device and platform">
      {isEdit ? (
        <p className="eg-note">The bound device is fixed after creation. The preset sets the launch config.</p>
      ) : (
        <div className="eg-device-line">
          <Icon name="info" />
          <span>
            {draft.device === null
              ? random.hint
              : `Device: ${draft.device.os}, Chrome ${draft.device.chromeVersion}`}
          </span>
          {draft.options.hardwarePresetId !== null ? (
            <Button size="sm" variant="quiet" onClick={clearPick}>
              {random.button}
            </Button>
          ) : null}
        </div>
      )}

      {engineRow ? (
        <ChromeVersion
          {...engineRow}
          engineMajor={draft.options.engineMajor}
          onPick={(engineMajor) => patch({ options: { ...draft.options, engineMajor } })}
        />
      ) : null}

      <div className="eg-inline">
        <Segmented
          ariaLabel="Device class"
          value={deviceClass}
          onChange={(value) => changeClass(value as DeviceClass)}
          options={[
            { value: "desktop", label: "Desktop" },
            { value: "mobile", label: "Mobile" },
          ]}
        />
        <Segmented
          ariaLabel="Platform"
          value={platform}
          onChange={setPlatform}
          options={PLATFORMS[deviceClass]}
        />
      </div>

      <p className="field-label">Hardware preset</p>
      {gallery.length === 0 ? (
        <p className="eg-note">No preset for this platform yet.</p>
      ) : (
        <div className="eg-gallery">
          {gallery.map((preset) => (
            <PresetCard
              key={preset.id}
              preset={preset}
              selected={preset.id === draft.options.hardwarePresetId}
              onPick={() => choosePreset(preset)}
            />
          ))}
        </div>
      )}

      <HostFitWarning device={devices.find((device) => device.id === draft.options.hardwarePresetId)} />

      <Advanced
        preset={selected}
        overrides={draft.options.advancedOverrides}
        onOverrides={(next) => patch({ options: { ...draft.options, advancedOverrides: next } })}
      />
    </Section>
  );
}

// The Chrome version row, the forward-only note and the snapshot line (board
// editor-engine.svg). A major older than the profile data is a disabled option.
function ChromeVersion({
  engines,
  engine,
  restoring,
  onRestore,
  engineMajor,
  onPick,
}: EngineRowProps & { engineMajor: number | null; onPick(major: number | null): void }) {
  const majors = usableMajors(engines);
  const latest = majors[0] ?? null;
  const dataMajor = majorOf(engine.dataVersion);
  const tooOld = (major: number) => dataMajor !== null && major < dataMajor;
  const target = engineMajor ?? latest;
  const options = engineMajor !== null && !majors.includes(engineMajor) ? [...majors, engineMajor] : majors;
  const snapshotMajor = engine.snapshot ? majorOf(engine.snapshot.version) : null;

  return (
    <>
      <SettingList>
        <SettingRow
          label="Chrome version"
          description={
            engineMajor === null
              ? "Latest moves to each new Chrome at the next launch."
              : `Pinned. This profile stays on Chrome ${engineMajor}.`
          }
        >
          <select
            aria-label="Chrome version"
            value={engineMajor === null ? "latest" : String(engineMajor)}
            onChange={(event) => onPick(event.target.value === "latest" ? null : Number(event.target.value))}
          >
            <option value="latest" disabled={latest !== null && tooOld(latest)}>
              {latest === null ? "Latest" : `Latest (Chrome ${latest}${tooOld(latest) ? ", profile data is newer" : ""})`}
            </option>
            {options.map((major) => (
              <option key={major} value={String(major)} disabled={tooOld(major)}>
                {majorLabel(major, majors.includes(major), tooOld(major))}
              </option>
            ))}
          </select>
        </SettingRow>
      </SettingList>
      {dataMajor !== null && target !== null && target > dataMajor ? (
        <Banner tone="warn">
          <div className="setting-label">The next launch moves this profile's data to Chrome {target}.</div>
          <div className="setting-help">It cannot open in Chrome {dataMajor} again, except from the snapshot.</div>
        </Banner>
      ) : null}
      {engine.snapshot ? (
        <SettingList>
          <SettingRow
            label={`Snapshot from Chrome ${snapshotMajor ?? engine.snapshot.version}`}
            description={snapshotDescription(engine.snapshot.takenAt, snapshotMajor, dataMajor)}
          >
            <Button size="sm" disabled={restoring} onClick={onRestore}>
              {restoring ? "Restoring" : "Restore"}
            </Button>
          </SettingRow>
        </SettingList>
      ) : null}
    </>
  );
}

// The majors a profile can run on, newest first. A broken engine or one with no
// release file never launches, and an older point shares its major with the newest.
function usableMajors(engines: EngineRowProps["engines"]): number[] {
  const usable = engines.filter((entry) => entry.state !== "broken" && entry.state !== "no-device-data");
  return [...new Set(usable.map((entry) => entry.major))].sort((a, b) => b - a);
}

function majorOf(version: string | null): number | null {
  if (version === null) return null;
  const major = Number(version.split(".")[0]);
  return Number.isInteger(major) ? major : null;
}

function majorLabel(major: number, installed: boolean, tooOld: boolean): string {
  if (!installed) return `Chrome ${major} (not installed)`;
  return tooOld ? `Chrome ${major} (profile data is newer)` : `Chrome ${major}`;
}

function snapshotDescription(takenAt: string, snapshotMajor: number | null, dataMajor: number | null): string {
  const before =
    snapshotMajor !== null && dataMajor !== null && dataMajor > snapshotMajor
      ? ` before the first Chrome ${dataMajor} launch`
      : "";
  return `Taken ${takenAt.slice(0, 10)}${before}. Kept 30 days.`;
}

function PresetCard({
  preset,
  selected,
  onPick,
}: {
  preset: HardwarePreset;
  selected: boolean;
  onPick(): void;
}) {
  const config = preset.deviceConfig;
  return (
    <button
      type="button"
      aria-label={preset.label}
      aria-pressed={selected}
      className="eg-preset"
      onClick={onPick}
    >
      <span className="eg-preset-head">
        <Icon name={preset.class === "mobile" ? "phone" : "laptop"} />
        {selected ? <Icon name="check" /> : null}
      </span>
      <span className="eg-preset-label">{preset.label}</span>
      <span className="eg-preset-spec">
        {config.navigator.hardwareConcurrency} cores, {config.navigator.deviceMemory} GB,{" "}
        {config.screen.width} x {config.screen.height}
      </span>
    </button>
  );
}

// The Advanced section overrides any single device surface on top of the preset
// (R26). Each control starts at the preset value and writes its change into
// options.advancedOverrides; an untouched surface keeps the preset value. The
// architecture segmented reads "arm" or "x86" from the config and stores the
// same raw value, which applyAdvancedOverrides writes to userAgentData.
function Advanced({
  preset,
  overrides,
  onOverrides,
}: {
  preset: HardwarePreset | null;
  overrides: AdvancedOverrides | null;
  onOverrides(next: AdvancedOverrides): void;
}) {
  if (preset === null) {
    return (
      <details className="eg-advanced">
        <summary>Advanced</summary>
        <p className="eg-note">Pick a preset to read and override its surfaces.</p>
      </details>
    );
  }
  const config = preset.deviceConfig;
  const current = overrides ?? {};
  const arch = current.cpuArchitecture ?? config.navigator.userAgentData.architecture;

  function set(part: Partial<AdvancedOverrides>) {
    onOverrides({ ...current, ...part });
  }

  return (
    <details className="eg-advanced">
      <summary>Advanced</summary>
      <p className="eg-note">Each change overrides one preset value at launch. An untouched field keeps the preset value.</p>
      <Field label="CPU architecture">
        <Segmented
          ariaLabel="CPU architecture"
          value={arch.startsWith("arm") ? "ARM64" : "x86-64"}
          onChange={(value) => set({ cpuArchitecture: value === "ARM64" ? "arm" : "x86" })}
          options={[
            { value: "x86-64", label: "x86-64" },
            { value: "ARM64", label: "ARM64" },
          ]}
        />
      </Field>
      <div className="grid-2">
        <Field label="GPU vendor">
          <input
            aria-label="GPU vendor"
            value={current.webglUnmaskedVendor ?? config.webgl.unmaskedVendor}
            onChange={(event) => set({ webglUnmaskedVendor: event.target.value })}
          />
        </Field>
        <Field label="GPU renderer">
          <input
            aria-label="GPU renderer"
            value={current.webglUnmaskedRenderer ?? config.webgl.unmaskedRenderer}
            onChange={(event) => set({ webglUnmaskedRenderer: event.target.value })}
          />
        </Field>
        <Field label="CPU cores">
          <input
            aria-label="CPU cores"
            type="number"
            min={1}
            value={current.hardwareConcurrency ?? config.navigator.hardwareConcurrency}
            onChange={(event) => set({ hardwareConcurrency: Number(event.target.value) })}
          />
        </Field>
        <Field label="Device memory (GB)">
          <input
            aria-label="Device memory"
            type="number"
            min={1}
            value={current.deviceMemory ?? config.navigator.deviceMemory}
            onChange={(event) => set({ deviceMemory: Number(event.target.value) })}
          />
        </Field>
        <Field label="Touch points">
          <input
            aria-label="Touch points"
            type="number"
            min={0}
            value={current.maxTouchPoints ?? config.navigator.maxTouchPoints}
            onChange={(event) => set({ maxTouchPoints: Number(event.target.value) })}
          />
        </Field>
      </div>
      <SettingList>
        <SettingRow label="Motion sensors" description="Websites can read device motion and orientation.">
          <Switch
            label="Motion sensors"
            checked={current.sensorsAvailable ?? config.sensors.available}
            onChange={(next) => set({ sensorsAvailable: next })}
          />
        </SettingRow>
      </SettingList>
    </details>
  );
}

function initialClass(
  draft: DeviceGroupProps["draft"],
  selected: HardwarePreset | null,
): DeviceClass {
  if (selected) return selected.class;
  if (draft.device) return draft.device.formFactor === "mobile" ? "mobile" : "desktop";
  return "desktop";
}

function initialPlatform(
  draft: DeviceGroupProps["draft"],
  selected: HardwarePreset | null,
  presets: HardwarePreset[],
): string {
  if (selected) return selected.platform;
  if (draft.device) return platformFromOs(draft.device.os);
  return firstPlatform("desktop", presets);
}

function firstPlatform(deviceClass: DeviceClass, presets: HardwarePreset[]): string {
  const withPreset = PLATFORMS[deviceClass].find((entry) =>
    presets.some((preset) => preset.class === deviceClass && preset.platform === entry.value),
  );
  return (withPreset ?? PLATFORMS[deviceClass][0]!).value;
}

function platformFromOs(os: string): string {
  const lower = os.toLowerCase();
  if (lower.includes("mac")) return "macOS";
  if (lower.includes("android")) return "Android";
  if (lower.includes("ios") || lower.includes("iphone")) return "iOS";
  if (lower.includes("linux")) return "Linux";
  return "Windows";
}

function matchDevice(preset: HardwarePreset, devices: DeviceSummary[]): DeviceSummary | null {
  const byPlatform = devices.find(
    (device) =>
      device.formFactor === preset.class &&
      device.os.toLowerCase().includes(preset.platform.toLowerCase()),
  );
  if (byPlatform) return byPlatform;
  return devices.find((device) => device.formFactor === preset.class) ?? null;
}
