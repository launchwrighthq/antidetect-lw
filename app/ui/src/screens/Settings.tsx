// The settings screen (spec sections 2.6, 3.1). Stacked section cards, top to bottom:
// General (start at login, MCP, the agent browser window, device freshness, data locations),
// Profiles (window mode, launches at once, statuses, tags, trash retention; one-window D1, organisation spec 2.12,
// bulk-actions D4), Warm-up (warm-up spec 2.11), Backups (profile-backup-transfer spec 2.14,
// 2.15), Team (team-sharing spec 2.15, above Engines) and Engines (engine-version-updates D17).
// Save settings saves the draft fields of every card at once. Window mode, the new profile
// device, launches at once, the status and tag lists, the site lists and the engines save on
// their own. Long lists fold under a summary row. Lease recovery sits between Profiles and Warm-up.

import { useState } from "react";
import { CoreApiError } from "../api/client.ts";
import type { AppSettings } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { useAsync } from "../app/useAsync.ts";
import { Button } from "../ui/Button.tsx";
import { Banner, Empty, PageHeader, Section, SettingList } from "../ui/layout.tsx";
import { useToasts } from "../ui/ToastProvider.tsx";
import { EngineList } from "./EngineList.tsx";
import { BulkLaunchRow } from "./settings/BulkLaunchRow.tsx";
import { WindowModeRow } from "./settings/WindowModeRow.tsx";
import { NewProfileDeviceRow } from "./settings/NewProfileDeviceRow.tsx";
import { GeneralSection, type GeneralFields } from "./settings/GeneralSection.tsx";
import { LeaseRecoverySection, leaseRecoveryErrors, type LeaseRecoveryFields } from "./settings/LeaseRecoverySection.tsx";
import { MAX_RETENTION_DAYS, OrganisationRows } from "./settings/OrganisationSection.tsx";
import { BackupSettings, backupErrors, backupFields, type BackupFields } from "./BackupSettings.tsx";
import { WarmupSites } from "./WarmupSites.tsx";
import { TeamSection } from "./team/TeamSection.tsx";
import "./settings/settings.css";

export function Settings() {
  const client = useCoreClient();
  const { state, reload } = useAsync<AppSettings>(() => client.getSettings(), [client]);

  if (state.status === "loading") return <div className="screen-status">Loading settings</div>;
  if (state.status === "error") {
    return (
      <div className="screen-status">
        <Empty
          title="Could not read the settings."
          text={state.error.message}
          actions={
            <Button variant="primary" onClick={reload}>
              Retry
            </Button>
          }
        />
      </div>
    );
  }
  return <SettingsForm initial={state.data} />;
}

function SettingsForm({ initial }: { initial: AppSettings }) {
  const client = useCoreClient();
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const toasts = useToasts();
  // A 422 invalid_setting names the field the core refused (profile-backup-transfer spec 2.13).
  const [invalid, setInvalid] = useState<string | null>(null);
  const [showErrors, setShowErrors] = useState(false);
  const errors = backupErrors(backupFields(draft));

  const retentionValid =
    Number.isInteger(draft.trashRetentionDays) &&
    draft.trashRetentionDays >= 0 &&
    draft.trashRetentionDays <= MAX_RETENTION_DAYS;
  const recoveryValid = Object.keys(leaseRecoveryErrors(draft)).length === 0;

  async function save() {
    if (!retentionValid || !recoveryValid) return;
    setInvalid(null);
    if (Object.keys(errors).length > 0) {
      setShowErrors(true);
      return;
    }
    setSaving(true);
    try {
      const saved = await client.updateSettings({
        freshnessWindowDays: draft.freshnessWindowDays,
        mcpEnabled: draft.mcpEnabled,
        mcpListenAddress: draft.mcpListenAddress,
        agentDisplay: draft.agentDisplay,
        torSocksEndpoint: draft.torSocksEndpoint.trim(),
        autostart: draft.autostart,
        trashRetentionDays: draft.trashRetentionDays,
        warmupConcurrency: draft.warmupConcurrency,
        leaseRecovery: draft.leaseRecovery,
        leaseRecoverySeconds: draft.leaseRecoverySeconds,
        leaseRecoveryMaxSeconds: draft.leaseRecoveryMaxSeconds,
        leaseLaunchRecovery: draft.leaseLaunchRecovery,
        ...backupFields(draft),
        backupFolder: draft.backupFolder.trim(),
        exportFolder: draft.exportFolder.trim(),
      });
      setDraft(saved);
      setShowErrors(false);
      toasts.show({ tone: "ok", text: "Settings saved" });
    } catch (caught) {
      if (caught instanceof CoreApiError && caught.code === "invalid_setting") setInvalid(caught.message);
      else toasts.show({ tone: "danger", text: caught instanceof Error ? caught.message : String(caught) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="page settings">
      <PageHeader
        title="Settings"
        help="Save settings keeps the changes of every section. Lists save each change at once."
        actions={
          <Button variant="primary" disabled={saving || !retentionValid || !recoveryValid} onClick={save}>
            {saving ? "Saving" : "Save settings"}
          </Button>
        }
      />
      {invalid ? <Banner tone="danger">{invalid}</Banner> : null}

      <GeneralSection fields={draft} onChange={(patch: Partial<GeneralFields>) => setDraft({ ...draft, ...patch })} />

      <Section title="Profiles" note="How profiles show and launch, and the statuses, tags and trash that sort profiles.">
        <SettingList>
          <WindowModeRow initial={initial.windowMode} />
          <NewProfileDeviceRow initial={initial.newProfileDevice} />
          <BulkLaunchRow initial={initial.bulkLaunchConcurrency} />
          <OrganisationRows
            retentionDays={draft.trashRetentionDays}
            onRetentionDays={(days) => setDraft({ ...draft, trashRetentionDays: days })}
          />
        </SettingList>
      </Section>

      <LeaseRecoverySection
        fields={draft}
        onChange={(patch: Partial<LeaseRecoveryFields>) => setDraft({ ...draft, ...patch })}
      />

      <Section title="Warm-up" note="The robot browses sites of the profile country before you use a profile.">
        <WarmupSites
          concurrency={draft.warmupConcurrency}
          onConcurrencyChange={(next) => setDraft({ ...draft, warmupConcurrency: next })}
        />
      </Section>

      <BackupSettings
        fields={backupFields(draft)}
        errors={showErrors ? errors : {}}
        onChange={(patch: Partial<BackupFields>) => setDraft({ ...draft, ...patch })}
      />

      <TeamSection />

      <Section title="Engines" note="Each profile runs on the latest engine or on the version it pins.">
        <EngineList
          onError={(text) => toasts.show({ tone: "danger", text })}
          onNotice={(text) => toasts.show({ tone: "ok", text })}
        />
        <p className="section-note">New engines come from the release routine. Install one with tools/engine-install.sh.</p>
      </Section>
    </div>
  );
}
