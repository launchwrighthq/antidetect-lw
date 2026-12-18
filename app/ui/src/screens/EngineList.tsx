// The installed engines of the Settings screen (engine-version-updates D15, D16, D17,
// board settings-engines.svg). One row per engine: the version, the target and the use
// counts, the state chip, the behind stable chip, and Remove for a removable engine.

import { useState } from "react";
import type { EngineDto, EngineState } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { useAsync } from "../app/useAsync.ts";
import { Button } from "../ui/Button.tsx";
import { Chip, SettingList, SettingRow, type Tone } from "../ui/layout.tsx";

export interface EngineListProps {
  onError(message: string): void;
  onNotice(message: string): void;
}

// removable has no chip: the Remove button says it.
const stateChips: Partial<Record<EngineState, { label: string; tone: Tone }>> = {
  latest: { label: "latest", tone: "ok" },
  pinned: { label: "pinned", tone: "neutral" },
  fallback: { label: "fallback", tone: "neutral" },
  replaced: { label: "replaced", tone: "neutral" },
  broken: { label: "broken", tone: "danger" },
  "no-device-data": { label: "no device data", tone: "warn" },
};

export function EngineList({ onError, onNotice }: EngineListProps) {
  const client = useCoreClient();
  const { state, reload } = useAsync<EngineDto[]>(() => client.listEngines(), [client]);

  if (state.status === "loading") return <p className="section-note">Loading engines</p>;
  if (state.status === "error") {
    return (
      <p className="section-note">
        Could not read the engines: {state.error.message}{" "}
        <Button size="sm" onClick={reload}>
          Retry
        </Button>
      </p>
    );
  }
  if (state.data.length === 0) {
    return <p className="section-note">No engine is installed.</p>;
  }

  async function remove(engine: EngineDto) {
    try {
      await client.removeEngine(engine.version);
      onNotice(`Removed Chrome ${engine.version}`);
      reload();
    } catch (caught) {
      onError(caught instanceof Error ? caught.message : String(caught));
    }
  }

  return (
    <SettingList>
      {state.data.map((engine) => (
        <EngineRow key={engine.version} engine={engine} onRemove={() => remove(engine)} />
      ))}
    </SettingList>
  );
}

function EngineRow({ engine, onRemove }: { engine: EngineDto; onRemove(): void }) {
  const [confirming, setConfirming] = useState(false);
  const chip = stateChips[engine.state];
  const removable = engine.state === "removable" || engine.state === "replaced";
  return (
    <SettingRow label={`Chrome ${engine.version}`} description={engineDescription(engine)}>
      {chip ? <Chip tone={chip.tone}>{chip.label}</Chip> : null}
      {engine.behindStable ? <Chip tone="warn">behind stable</Chip> : null}
      {removable && !confirming ? (
        <Button size="sm" onClick={() => setConfirming(true)}>
          Remove
        </Button>
      ) : null}
      {removable && confirming ? (
        <>
          <Button size="sm" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
          <Button size="sm" variant="danger" aria-label={`Remove Chrome ${engine.version}`} onClick={onRemove}>
            Remove
          </Button>
        </>
      ) : null}
    </SettingRow>
  );
}

export function engineDescription(engine: EngineDto): string {
  if (engine.state === "no-device-data") return `No device data for Chrome ${engine.major}. No profile launches on it.`;
  if (engine.state === "broken") return `${engine.target}. The manifest or the binary hash is wrong, so it never launches.`;
  const origin = engine.source === "env" ? "From ANTIDETECT_ENGINE_PATH." : `Installed ${engine.installedAt.slice(0, 10)}.`;
  return [engine.target + ".", origin, engineUsage(engine)].join(" ");
}

function engineUsage(engine: EngineDto): string {
  const parts: string[] = [];
  if (engine.profilesOnLatest > 0) parts.push(`${count(engine.profilesOnLatest, "profile")} on Latest.`);
  if (engine.profilesPinned > 0) {
    parts.push(`${count(engine.profilesPinned, "profile")} ${engine.profilesPinned === 1 ? "pins" : "pin"} it.`);
  }
  if (engine.running > 0) parts.push(`${count(engine.running, "session")} running.`);
  return parts.length > 0 ? parts.join(" ") : "No profile uses it.";
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}
