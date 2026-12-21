// The profile editor (spec section 2.5, D22). A left sub-nav splits the settings
// into Identity, Device and platform, Proxy, Automation, Extensions and Self-test, one group
// per option the user listed. A saved profile also gets Cookies after Extensions
// (cookie-import-export spec 2.12). The shell loads the profile and its lookups, holds
// one draft, and renders the active group. A name is enough to save: with no
// device picked, the create request leaves deviceProfileId out and the core
// assigns a random real device. A new profile starts on the status at position 0
// (organisation spec 2.4). Save calls the daemon and returns the summary. The
// domain proxies go after the profile, and a refusal keeps the editor open (tab-and-domain-proxy
// spec 2.10). Every prop after onCancel is optional.

import { useMemo, useState } from "react";
import { PROFILE_PALETTE, localeById, profileColor } from "@antidetect/contracts";
import type {
  AppSettings,
  CoreHealth,
  CreateProfileRequest,
  DeviceSummary,
  EngineDto,
  GroupRecord,
  HardwarePreset,
  ProfileDetail,
  ProfileEngine,
  ProfileSummary,
  ProxyCheckResult,
  StatusRecord,
  TagRecord,
  TagRef,
  UpdateProfileRequest,
} from "../api/types.ts";
import { defaultProfileOptions } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { matchLocale } from "../app/localeMatch.ts";
import { useAsync } from "../app/useAsync.ts";
import { NO_DOMAIN_EDITS, saveDomainRules } from "../app/domainRules.ts";
import { warningText } from "../app/proxyRuleText.ts";
import { useProxyRules } from "../app/useProxyRules.ts";
import { proxyProblem, proxyRecordToInput } from "../app/proxyDraft.ts";
import {
  emptySourceDraft,
  sourceDraftFromRecord,
  sourceForSave,
  sourceProblem,
} from "../app/proxySourceDraft.ts";
import { Button } from "../ui/Button.tsx";
import { Banner, PageHeader, Section } from "../ui/layout.tsx";
import { ProfileAvatar } from "../ui/ProfileAvatar.tsx";
import { useToasts } from "../ui/ToastProvider.tsx";
import { SelfTestPanel } from "./SelfTestPanel.tsx";
import { IdentityGroup } from "./editor/IdentityGroup.tsx";
import { DeviceGroup } from "./editor/DeviceGroup.tsx";
import { ProxyGroup } from "./editor/ProxyGroup.tsx";
import { AutomationGroup } from "./editor/AutomationGroup.tsx";
import { ExtensionsGroup } from "./editor/ExtensionsGroup.tsx";
import { CookiesGroup } from "./editor/CookiesGroup.tsx";
import { LocaleStatus } from "./editor/LocaleStatus.tsx";
import { NOTES_LIMIT } from "./editor/IdentityGroup.tsx";
import { startPagesForSave } from "./editor/StartPagesField.tsx";
import {
  effectiveLocaleId,
  followProxyRegion,
  initialRegionMode,
  knownTimeZone,
  proxyExit,
  regionOverrides,
  regionProblem,
} from "./editor/region.ts";
import type { EditorDraft, EditorSection } from "./editor/types.ts";
import "./editor/editor.css";

export interface ProfileEditorProps {
  profileId: string | null;
  onSaved(summary: ProfileSummary): void;
  // stored: a save reached the profile before the core refused its domain proxies.
  onCancel(stored: boolean): void;
  // The group selected in the rail, for a new profile (marketplace spec 2.8). The user can change it.
  groupId?: string | null;
  // The shared-set warning opens the home filtered to these profiles (extensions spec 2.12).
  onShowProfiles?(profileIds: string[]): void;
  onOpenLibrary?(): void;
}

interface EditorData {
  groups: GroupRecord[];
  presets: HardwarePreset[];
  devices: DeviceSummary[];
  settings: AppSettings;
  statuses: StatusRecord[];
  tags: TagRecord[];
  health: CoreHealth;
  profile: ProfileDetail | null;
  // Read in edit mode only, for the Chrome version row.
  engines: EngineDto[];
}

type ShellSection = EditorSection | "cookies";

const SECTIONS: { id: ShellSection; label: string; savedOnly?: boolean }[] = [
  { id: "identity", label: "Identity" },
  { id: "device", label: "Device & platform" },
  { id: "proxy", label: "Proxy" },
  { id: "automation", label: "Automation" },
  { id: "extensions", label: "Extensions" },
  { id: "cookies", label: "Cookies", savedOnly: true },
  { id: "self-test", label: "Self-test" },
];

export function ProfileEditor({ profileId, onSaved, onCancel, groupId = null, onShowProfiles, onOpenLibrary }: ProfileEditorProps) {
  const client = useCoreClient();
  const { state } = useAsync<EditorData>(
    async () => {
      const [groups, presets, devices, settings, health, statuses, tags, profile, engines] = await Promise.all([
        client.listGroups(),
        client.listPresets(),
        client.listDevices(),
        client.getSettings(),
        client.getHealth(),
        client.listStatuses(),
        client.listTags(),
        profileId ? client.getProfile(profileId) : Promise.resolve(null),
        profileId ? client.listEngines() : Promise.resolve([]),
      ]);
      return { groups, presets, devices, settings, health, statuses, tags, profile, engines };
    },
    [client, profileId],
  );

  if (state.status === "loading") return <div className="screen-status">Loading editor</div>;
  if (state.status === "error") {
    return (
      <div className="screen-status">
        <Banner tone="danger">{state.error.message}</Banner>
      </div>
    );
  }

  return (
    <EditorForm
      profileId={profileId}
      groupId={groupId}
      data={state.data}
      onSaved={onSaved}
      onCancel={onCancel}
      onShowProfiles={onShowProfiles}
      onOpenLibrary={onOpenLibrary}
    />
  );
}

interface EditorFormProps {
  profileId: string | null;
  groupId: string | null;
  data: EditorData;
  onSaved(summary: ProfileSummary): void;
  onCancel(stored: boolean): void;
  onShowProfiles?(profileIds: string[]): void;
  onOpenLibrary?(): void;
}

function EditorForm({ profileId, groupId, data, onSaved, onCancel, onShowProfiles, onOpenLibrary }: EditorFormProps) {
  const client = useCoreClient();
  const [draft, setDraft] = useState<EditorDraft>(() => initialDraft(data.profile, data.statuses, data.groups, groupId));
  // Tags created in this editor join the picker list before the next load.
  const [tags, setTags] = useState<TagRef[]>(data.tags);
  const [section, setSection] = useState<ShellSection>("identity");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The last proxy check of this session. The proxy form clears it on an edit.
  const [check, setCheck] = useState<ProxyCheckResult | null>(null);
  // The stored engine state. A snapshot restore changes it without a reload.
  const [engine, setEngine] = useState<ProfileEngine | null>(data.profile?.engine ?? null);
  const [savedEngineMajor, setSavedEngineMajor] = useState(() => draft.options.engineMajor);
  const [restoring, setRestoring] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  // Set when the profile is saved and its domain proxies are not. A new profile is then in edit mode.
  const [stored, setStored] = useState<ProfileSummary | null>(null);
  const savedId = profileId ?? stored?.id ?? null;
  const isEdit = savedId !== null;
  const rules = useProxyRules(savedId);
  const [ruleError, setRuleError] = useState<string | null>(null);
  const toasts = useToasts();
  const savedProxy = data.profile?.proxy ?? null;
  const exit = proxyExit(draft.proxySource.source, draft.proxy, savedProxy, check);
  const localeId = effectiveLocaleId(draft, data.profile);
  const locale = localeId === null ? null : localeById(localeId);
  const timezone = knownTimeZone(draft, locale, exit);

  // A new profile has no id yet, so its automatic color is unknown until the save.
  const autoColor = savedId ? profileColor(savedId, null) : PROFILE_PALETTE[0]!;
  const problem = useMemo(() => draftProblem(draft), [draft]);
  const canSave = draft.name.trim().length > 0 && problem === null;

  function patch(part: Partial<EditorDraft>) {
    setDraft((current) => followProxyRegion({ ...current, ...part }));
  }

  async function createTag(name: string): Promise<TagRef> {
    const created = await client.createTag({ name });
    const tag = { id: created.id, name: created.name, color: created.color };
    setTags((current) => [...current, tag].sort((a, b) => a.name.localeCompare(b.name)));
    return tag;
  }

  async function save() {
    if (!canSave) return;
    setError(null);
    setRuleError(null);
    setSaving(true);
    try {
      const summary =
        savedId !== null
          ? await client.updateProfile(savedId, toUpdate(draft, savedEngineMajor))
          : await client.createProfile(toCreate(draft));
      if (await saveRules(summary)) onSaved(summary);
      else setSaving(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setSaving(false);
    }
  }

  // False when the core refused the list. The draft then keeps every change.
  async function saveRules(summary: ProfileSummary): Promise<boolean> {
    try {
      for (const { rule, exitCountry, warnings } of await saveDomainRules(client, summary.id, draft.domainRules)) {
        for (const warning of warnings) {
          const { head, text } = warningText(warning, "sites", exitCountry, timezone);
          toasts.show({ key: `${warning}:${rule.id}`, tone: "warn", text: `${rule.domains.join(", ")}: ${head} ${text}` });
        }
      }
      return true;
    } catch (caught) {
      setStored(summary);
      // The core puts a new profile with no group in the default group.
      patch({ groupId: summary.groupId });
      setRuleError(caught instanceof Error ? caught.message : String(caught));
      rules.reload();
      return false;
    }
  }

  // Puts the snapshot back; the core pins the profile to the snapshot's major (D13).
  async function restoreSnapshot() {
    if (profileId === null || engine === null) return;
    setError(null);
    setNotice(null);
    setRestoring(true);
    try {
      const restored = await client.restoreEngineSnapshot(profileId);
      setEngine({ ...engine, mode: "pinned", major: restored.major, dataVersion: restored.version, snapshot: null });
      setSavedEngineMajor(restored.major);
      patch({ options: { ...draft.options, engineMajor: restored.major } });
      setNotice(`Restored the snapshot from Chrome ${restored.version}. The profile now pins Chrome ${restored.major}.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setRestoring(false);
    }
  }

  return (
    <div className="page editor">
      <PageHeader
        title={isEdit ? draft.name.trim() || "Unnamed profile" : "New profile"}
        help={
          <>
            {isEdit ? "Edit profile" : "A name is enough. Every other setting has a safe default."}
            {locale ? (
              <LocaleStatus
                locale={locale}
                match={draft.options.tor ? { state: "tor" } : matchLocale(locale, exit.hasProxy, exit.country)}
                onUseLocale={(id) => patch({ options: { ...draft.options, locale: id } })}
              />
            ) : null}
          </>
        }
        media={
          savedId !== null ? (
            <ProfileAvatar
              id={savedId}
              name={draft.name}
              color={draft.color.length > 0 ? draft.color : null}
              size="lg"
            />
          ) : undefined
        }
        actions={
          <>
            <Button onClick={() => onCancel(stored !== null)}>Cancel</Button>
            <Button variant="primary" disabled={!canSave || saving} onClick={save}>
              {saving ? "Saving" : "Save"}
            </Button>
          </>
        }
      />
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {ruleError ? (
        <Banner tone="danger">
          <p>The profile is saved. No change of its domain proxies is saved, and the changes stay in the list below Proxy:</p>
          <p>{ruleError}</p>
        </Banner>
      ) : null}
      {notice ? <Banner tone="ok">{notice}</Banner> : null}
      {problem ? <Banner tone="warn">{problem}</Banner> : null}

      <div className="eg-shell">
        <nav className="eg-nav" aria-label="Editor sections">
          {SECTIONS.filter((entry) => isEdit || !entry.savedOnly).map((entry) => (
            <button
              key={entry.id}
              type="button"
              aria-current={entry.id === section}
              className="eg-nav-item"
              onClick={() => setSection(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </nav>

        <fieldset className="eg-body" aria-label="Profile settings" disabled={saving}>
          {section === "identity" ? (
            <IdentityGroup
              draft={draft}
              patch={patch}
              groups={data.groups}
              isEdit={isEdit}
              autoColor={autoColor}
              localeId={localeId}
              locale={locale}
              exit={exit}
              statuses={data.statuses}
              tags={tags}
              onCreateTag={createTag}
            />
          ) : null}
          {section === "device" ? (
            <DeviceGroup
              draft={draft}
              patch={patch}
              presets={data.presets}
              devices={data.devices}
              isEdit={isEdit}
              newProfileDevice={data.settings.newProfileDevice}
              engineRow={
                engine === null
                  ? undefined
                  : { engines: data.engines, engine, restoring, onRestore: restoreSnapshot }
              }
            />
          ) : null}
          {section === "proxy" ? (
            <ProxyGroup
              draft={draft}
              patch={patch}
              profileId={savedId}
              saved={savedProxy}
              check={check}
              onCheckResult={setCheck}
              timezone={timezone}
              rules={rules}
            />
          ) : null}
          {section === "automation" ? (
            <AutomationGroup
              draft={draft}
              patch={patch}
              mcpListenAddress={data.settings.mcpListenAddress}
              cdp={data.profile?.cdp ?? null}
              running={(data.profile?.display ?? null) !== null}
              engine={data.health.engine}
              extensionAutomationEngine={data.profile?.extensionAutomationEngine ?? null}
            />
          ) : null}
          {section === "extensions" ? (
            <ExtensionsGroup
              profileId={savedId}
              profileName={(data.profile ?? stored)?.name ?? draft.name}
              groupName={data.groups.find((group) => group.id === (data.profile ?? stored)?.groupId)?.name ?? null}
              display={data.profile?.display ?? null}
              onOpenPrivacy={() => setSection("identity")}
              onShowProfiles={onShowProfiles}
              onOpenLibrary={onOpenLibrary}
            />
          ) : null}
          {section === "cookies" && savedId !== null ? (
            <CookiesGroup profileId={savedId} profileName={(data.profile ?? stored)?.name ?? draft.name} />
          ) : null}
          {section === "self-test" ? (
            <Section
              title="Self-test"
              note={savedId ? undefined : "Save the profile first to run a self-test."}
            >
              {savedId ? <SelfTestPanel profileId={savedId} /> : null}
            </Section>
          ) : null}
        </fieldset>
      </div>
    </div>
  );
}

// railGroupId is the group of a new profile. A group that no longer exists gives no group.
function initialDraft(
  profile: ProfileDetail | null,
  statuses: StatusRecord[],
  groups: GroupRecord[],
  railGroupId: string | null,
): EditorDraft {
  if (profile === null) {
    const first = [...statuses].sort((a, b) => a.position - b.position)[0];
    return {
      name: "",
      groupId: groups.some((group) => group.id === railGroupId) ? railGroupId : null,
      color: "",
      notes: "",
      status: first?.id ?? "new",
      tags: [],
      deviceProfileId: null,
      device: null,
      proxy: null,
      proxySource: emptySourceDraft(),
      domainRules: NO_DOMAIN_EDITS,
      regionMode: "locale",
      regionPicked: false,
      timezoneOverride: "",
      geoLat: "",
      geoLon: "",
      options: defaultProfileOptions(),
    };
  }
  return {
    name: profile.name,
    groupId: profile.groupId,
    color: profile.color ?? "",
    notes: profile.notes ?? "",
    status: profile.status,
    tags: profile.tags,
    deviceProfileId: profile.deviceProfileId,
    device: profile.device,
    proxy: proxyRecordToInput(profile.proxy),
    proxySource: sourceDraftFromRecord(profile.proxy),
    domainRules: NO_DOMAIN_EDITS,
    regionMode: initialRegionMode(profile),
    regionPicked: true,
    timezoneOverride: profile.timezoneOverride ?? "",
    geoLat: profile.geoOverride ? String(profile.geoOverride.lat) : "",
    geoLon: profile.geoOverride ? String(profile.geoOverride.lon) : "",
    // A profile saved before start pages existed has no list yet. The engine state
    // is the source of the pin, so a core that leaves the field out of options
    // still fills the row.
    options: {
      ...profile.options,
      startPages: profile.options.startPages ?? [],
      formFill: profile.options.formFill ?? true,
      engineMajor: profile.engine.mode === "pinned" ? profile.engine.major : null,
    },
  };
}

// The first reason the draft cannot be saved, shown above the editor because the
// field that holds it can sit in a group that is not open.
function draftProblem(draft: EditorDraft): string | null {
  if (draft.notes.length > NOTES_LIMIT) return "Notes can hold 10,000 characters at most.";
  const proxy = proxyDraftProblem(draft);
  if (proxy && !draft.options.tor) return `${proxy} Fix it in Proxy.`;
  return regionProblem(draft);
}

function proxyDraftProblem(draft: EditorDraft): string | null {
  return draft.proxySource.source === "static" ? proxyProblem(draft.proxy) : sourceProblem(draft.proxySource);
}

// TOR hides the proxy settings, so an unfinished proxy cannot block the save. The save
// then leaves the proxy out, and the core keeps the stored one.
function proxyField(draft: EditorDraft): Pick<UpdateProfileRequest, "proxy"> {
  if (draft.options.tor && proxyDraftProblem(draft) !== null) return {};
  return { proxy: sourceForSave(draft.proxySource, draft.proxy) };
}

function toCreate(draft: EditorDraft): CreateProfileRequest {
  return {
    name: draft.name.trim(),
    ...(draft.deviceProfileId !== null ? { deviceProfileId: draft.deviceProfileId } : {}),
    // Left out with no group: the core then picks the default group.
    ...(draft.groupId !== null ? { groupId: draft.groupId } : {}),
    color: draft.color.length > 0 ? draft.color : null,
    notes: draft.notes.trim().length > 0 ? draft.notes.trim() : null,
    status: draft.status,
    tagIds: draft.tags.map((tag) => tag.id),
    ...proxyField(draft),
    options: optionsForSave(draft),
    ...regionOverrides(draft),
  };
}

function optionsForSave(draft: EditorDraft) {
  return { ...draft.options, startPages: startPagesForSave(draft.options.startPages) };
}

// engineMajor goes only when the pick changed: a pin to an engine removed since
// would otherwise refuse every later save of the profile.
function toUpdate(draft: EditorDraft, savedEngineMajor: number | null): UpdateProfileRequest {
  const engineMajor = draft.options.engineMajor;
  return {
    ...(engineMajor !== savedEngineMajor ? { engineMajor } : {}),
    name: draft.name.trim(),
    groupId: draft.groupId,
    color: draft.color.length > 0 ? draft.color : null,
    notes: draft.notes.trim().length > 0 ? draft.notes.trim() : null,
    status: draft.status,
    tagIds: draft.tags.map((tag) => tag.id),
    ...proxyField(draft),
    options: optionsForSave(draft),
    ...regionOverrides(draft),
  };
}
