// The "Create several" dialog (bulk-actions spec 2.11, D17, D18). It starts one createMany batch
// from a count, a name pattern, a group, a device rule, a locale, a proxy rule and notes.
// `device` uses the form of the CSV device cell (2.10): "" for random, a filter such as
// "os=Windows chrome=141", or a device id.

import { useMemo, useState } from "react";
import {
  DEFAULT_LOCALE_ID,
  NOTES_MAX_CHARS,
  BATCH_MAX_ITEMS,
  hasNumberSlot,
  nextFreeNumber,
  parseProxy,
  patternName,
  type NewProfileDevice,
} from "@antidetect/contracts";
import type { BatchDto, DeviceSummary, GroupRecord, LeaseProvider } from "../api/types.ts";
import { leaseProviders } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { useAsync } from "../app/useAsync.ts";
import { ProxyCountryField } from "../components/ProxyCountryField.tsx";
import { LocalePicker } from "../components/LocalePicker.tsx";
import { Button } from "../ui/Button.tsx";
import { Field, FieldGroup, Segmented, Switch } from "../ui/controls.tsx";
import { Banner } from "../ui/layout.tsx";
import { deviceFacets, filterDevices, majorVersion } from "./deviceFilter.ts";
import "./bulkDialogs.css";

export interface CreateSeveralDialogProps {
  // The group of the rail, the default group.
  groupId?: string | null;
  onStarted(batch: BatchDto): void;
  onCancel(): void;
}

type DeviceMode = "random" | "filter" | "device";
type ProxyMode = "none" | "list" | "provider";

interface DeviceRule {
  mode: DeviceMode;
  os: string | null;
  deviceClass: string | null;
  chrome: string | null;
  deviceId: string;
}

interface ProxyRule {
  mode: ProxyMode;
  listMode: "each" | "roundRobin";
  text: string;
  provider: LeaseProvider;
  country: string;
}

interface Sources {
  names: string[];
  groups: GroupRecord[];
  devices: DeviceSummary[];
  newProfileDevice: NewProfileDevice;
}

// The rule Random deals from the pool of the New profile device setting.
const RANDOM_LABEL: Record<NewProfileDevice, string> = {
  random: "Random",
  "random-desktop": "Random (desktop)",
  "random-mobile": "Random (mobile)",
};

const DEFAULT_PATTERN = "Profile {n}";

export function CreateSeveralDialog({ groupId = null, onStarted, onCancel }: CreateSeveralDialogProps) {
  const client = useCoreClient();
  const { state } = useAsync<Sources>(async () => {
    const [profiles, groups, devices, settings] = await Promise.all([
      client.listProfiles(),
      client.listGroups(),
      client.listDevices(),
      client.getSettings(),
    ]);
    return {
      names: profiles.map((profile) => profile.name),
      groups,
      devices,
      newProfileDevice: settings.newProfileDevice,
    };
  }, [client]);

  if (state.status === "loading") return <div className="screen-status">Loading profiles</div>;
  if (state.status === "error") return <Banner tone="danger">{state.error.message}</Banner>;
  const railGroup = state.data.groups.find((group) => group.id === groupId)?.name ?? "";
  return <CreateSeveralForm sources={state.data} initialGroup={railGroup} onStarted={onStarted} onCancel={onCancel} />;
}

interface FormProps {
  sources: Sources;
  initialGroup: string;
  onStarted(batch: BatchDto): void;
  onCancel(): void;
}

function CreateSeveralForm({ sources, initialGroup, onStarted, onCancel }: FormProps) {
  const client = useCoreClient();
  const [countText, setCountText] = useState("10");
  const [pattern, setPattern] = useState(DEFAULT_PATTERN);
  const [startText, setStartText] = useState<string | null>(null);
  const [group, setGroup] = useState(initialGroup);
  const [device, setDevice] = useState<DeviceRule>({ mode: "random", os: null, deviceClass: null, chrome: null, deviceId: "" });
  const [spread, setSpread] = useState(true);
  const [locale, setLocale] = useState(DEFAULT_LOCALE_ID);
  const [proxy, setProxy] = useState<ProxyRule>({ mode: "none", listMode: "each", text: "", provider: "iproyal", country: "US" });
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const count = toInteger(countText);
  const start = toInteger(startText ?? String(nextFreeNumber(pattern, sources.names)));
  const countError = count === null || count < 1 || count > BATCH_MAX_ITEMS ? `Use a number from 1 to ${BATCH_MAX_ITEMS}.` : null;
  const patternError = hasNumberSlot(pattern) ? null : "The pattern must hold {n}.";
  const startError = start === null || start < 1 ? "Use a number of 1 or more." : null;
  const proxyLines = proxyLinesOf(proxy.text);
  const proxyError = proxyRuleError(proxy, proxyLines, count ?? 0);
  const deviceError = device.mode === "device" && device.deviceId === "" ? "Pick a device." : null;
  const invalid = Boolean(countError || patternError || startError || proxyError || deviceError);
  const range = invalid ? null : nameRange(pattern, start!, count!);

  async function create() {
    if (invalid) return;
    setError(null);
    setBusy(true);
    try {
      const params = {
        count,
        namePattern: pattern,
        startNumber: start,
        group: group.trim() === "" ? null : group.trim(),
        device: deviceCell(device),
        spread,
        locale,
        proxy: proxyParam(proxy, proxyLines),
        notes: notes.trim() === "" ? null : notes,
      };
      onStarted(await client.startBatch({ action: "createMany", params }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setBusy(false);
    }
  }

  return (
    <div className="bulk-dialog">
      <div className="grid-2">
        <Field label="Count" error={countError}>
          <input type="number" aria-label="Count" min={1} max={BATCH_MAX_ITEMS} value={countText} onChange={(event) => setCountText(event.target.value)} />
        </Field>
        <Field label="Name pattern" error={patternError} hint="{n} takes the number.">
          <input type="text" aria-label="Name pattern" value={pattern} onChange={(event) => setPattern(event.target.value)} />
        </Field>
        <Field label="Start number" error={startError}>
          <input type="number" aria-label="Start number" min={1} value={startText ?? String(start ?? "")} onChange={(event) => setStartText(event.target.value)} />
        </Field>
        <Field label="Group" hint="An existing group or a new name. Empty is no group.">
          <input type="text" aria-label="Group" list="create-several-groups" value={group} onChange={(event) => setGroup(event.target.value)} />
          <datalist id="create-several-groups">
            {sources.groups.map((entry) => (
              <option key={entry.id} value={entry.name} />
            ))}
          </datalist>
        </Field>
      </div>
      {range ? <p className="bulk-range" aria-label="Names">{range}</p> : null}
      <DeviceRuleField
        devices={sources.devices}
        randomLabel={RANDOM_LABEL[sources.newProfileDevice]}
        rule={device}
        onChange={setDevice}
        error={deviceError}
      />
      <div className="bulk-switch-row">
        <Switch label="Spread devices" checked={spread} onChange={setSpread} disabled={device.mode === "device"} />
        <span>
          <span className="field-label">Spread devices</span>
          <span className="field-hint">Each device once before any repeats</span>
        </span>
      </div>
      <FieldGroup label="Locale">
        <LocalePicker value={locale} onChange={setLocale} />
      </FieldGroup>
      <ProxyRuleField rule={proxy} lines={proxyLines.length} count={count ?? 0} error={proxyError} onChange={setProxy} />
      <Field label="Notes" hint={`Optional, up to ${NOTES_MAX_CHARS} characters`}>
        <textarea aria-label="Notes" rows={2} maxLength={NOTES_MAX_CHARS} value={notes} onChange={(event) => setNotes(event.target.value)} />
      </Field>
      {error ? <Banner tone="danger">{error}</Banner> : null}
      <div className="bulk-actions">
        <Button onClick={onCancel}>Cancel</Button>
        <Button variant="primary" disabled={invalid || busy} onClick={() => void create()}>
          {busy ? "Starting" : `Create ${count ?? 0} profiles`}
        </Button>
      </div>
    </div>
  );
}

interface DeviceRuleFieldProps {
  devices: DeviceSummary[];
  randomLabel: string;
  rule: DeviceRule;
  error: string | null;
  onChange(rule: DeviceRule): void;
}

function DeviceRuleField({ devices, randomLabel, rule, error, onChange }: DeviceRuleFieldProps) {
  const complete = useMemo(() => devices.filter((device) => device.complete !== false), [devices]);
  const facets = deviceFacets(complete);
  const matches = filterDevices(complete, {
    os: rule.os,
    deviceClass: rule.deviceClass,
    chromeVersion: rule.chrome,
    freshness: "all",
    search: "",
  }).length;
  return (
    <FieldGroup label="Device" error={error}>
      <Segmented
        ariaLabel="Device rule"
        value={rule.mode}
        onChange={(mode) => onChange({ ...rule, mode: mode as DeviceMode })}
        options={[
          { value: "random", label: randomLabel },
          { value: "filter", label: "Filter" },
          { value: "device", label: "One device" },
        ]}
      />
      {rule.mode === "filter" ? (
        <div className="bulk-row">
          <RuleSelect label="OS" value={rule.os} options={facets.os} onChange={(os) => onChange({ ...rule, os })} />
          <RuleSelect label="Class" value={rule.deviceClass} options={facets.deviceClass} onChange={(deviceClass) => onChange({ ...rule, deviceClass })} />
          <RuleSelect label="Chrome" value={rule.chrome} options={facets.chromeVersion} onChange={(chrome) => onChange({ ...rule, chrome })} />
          <span className="field-hint">{matches} complete devices match</span>
        </div>
      ) : null}
      {rule.mode === "device" ? (
        <select aria-label="Device" value={rule.deviceId} onChange={(event) => onChange({ ...rule, deviceId: event.target.value })}>
          <option value="">Pick a device</option>
          {complete.map((device) => (
            <option key={device.id} value={device.id}>
              {device.deviceClass}, {device.os}, Chrome {majorVersion(device.chromeVersion)}
            </option>
          ))}
        </select>
      ) : null}
    </FieldGroup>
  );
}

interface RuleSelectProps {
  label: string;
  value: string | null;
  options: string[];
  onChange(value: string | null): void;
}

function RuleSelect({ label, value, options, onChange }: RuleSelectProps) {
  return (
    <label className="filter">
      <span>{label}</span>
      <select aria-label={`Device ${label}`} value={value ?? ""} onChange={(event) => onChange(event.target.value === "" ? null : event.target.value)}>
        <option value="">Any</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    </label>
  );
}

interface ProxyRuleFieldProps {
  rule: ProxyRule;
  lines: number;
  count: number;
  error: string | null;
  onChange(rule: ProxyRule): void;
}

function ProxyRuleField({ rule, lines, count, error, onChange }: ProxyRuleFieldProps) {
  return (
    <FieldGroup label="Proxy" error={error}>
      <Segmented
        ariaLabel="Proxy rule"
        value={rule.mode}
        onChange={(mode) => onChange({ ...rule, mode: mode as ProxyMode })}
        options={[
          { value: "none", label: "None" },
          { value: "list", label: "Pasted list" },
          { value: "provider", label: "Provider lease" },
        ]}
      />
      {rule.mode === "list" ? (
        <>
          <textarea
            aria-label="Proxy list"
            className="mono"
            rows={4}
            value={rule.text}
            placeholder="One proxy per line"
            onChange={(event) => onChange({ ...rule, text: event.target.value })}
          />
          <div className="bulk-row">
            <Segmented
              ariaLabel="Proxy list mode"
              value={rule.listMode}
              onChange={(listMode) => onChange({ ...rule, listMode: listMode as ProxyRule["listMode"] })}
              options={[
                { value: "each", label: "One each" },
                { value: "roundRobin", label: "Round robin" },
              ]}
            />
            <span className="field-hint">
              {lines} lines for {count} profiles.{rule.listMode === "roundRobin" ? " Round robin repeats them." : ""}
            </span>
          </div>
        </>
      ) : null}
      {rule.mode === "provider" ? (
        <div className="bulk-row">
          <select aria-label="Lease provider" value={rule.provider} onChange={(event) => onChange({ ...rule, provider: event.target.value as LeaseProvider })}>
            {leaseProviders.map((provider) => (
              <option key={provider} value={provider}>
                {provider}
              </option>
            ))}
          </select>
          <ProxyCountryField
            label="Lease country"
            ariaLabel="Lease country"
            value={rule.country}
            onChange={(country) => onChange({ ...rule, country })}
            query={{ provider: rule.provider }}
            allowAny={false}
          />
        </div>
      ) : null}
    </FieldGroup>
  );
}

function nameRange(pattern: string, start: number, count: number): string {
  const last = start + count - 1;
  return `${patternName(pattern, start, last)} to ${patternName(pattern, last, last)}`;
}

function toInteger(text: string): number | null {
  return /^\d+$/.test(text.trim()) ? Number(text.trim()) : null;
}

function proxyLinesOf(text: string): string[] {
  return text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0);
}

// The line number of a line that does not parse, never the line: it can hold a password.
function proxyRuleError(rule: ProxyRule, lines: string[], count: number): string | null {
  if (rule.mode !== "list") return null;
  if (lines.length === 0) return "Paste one proxy per line.";
  const bad = lines.findIndex((line) => !parseProxy(line).ok);
  if (bad >= 0) return `Line ${bad + 1} is not a proxy line.`;
  if (rule.listMode === "each" && lines.length < count) {
    return `${lines.length} lines for ${count} profiles. Add lines or pick Round robin.`;
  }
  return null;
}

function deviceCell(rule: DeviceRule): string {
  if (rule.mode === "device") return rule.deviceId;
  if (rule.mode === "random") return "";
  const keys: string[] = [];
  if (rule.os) keys.push(`os=${rule.os}`);
  if (rule.deviceClass) keys.push(`class=${rule.deviceClass}`);
  if (rule.chrome) keys.push(`chrome=${rule.chrome}`);
  return keys.join(" ");
}

function proxyParam(rule: ProxyRule, lines: string[]): Record<string, unknown> {
  if (rule.mode === "list") return { mode: rule.listMode, lines };
  if (rule.mode === "provider") return { mode: "provider", provider: rule.provider, country: rule.country };
  return { mode: "none" };
}
