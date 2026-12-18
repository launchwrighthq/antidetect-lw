// The warm-up dialog (warm-up spec 2.11, D15, board dialog-warmup.svg). It lists the profiles in
// the given order with the locale and exit flags of POST /api/warmup/check, edits the plan draft,
// and re-runs the check when the draft changes. Start stays off while one profile fails a gate
// or the draft fails validateWarmupPlan. A 422 profiles_refused reply shows as refusal lines.

import { useEffect, useMemo, useState } from "react";
import { localeById } from "@antidetect/contracts";
import { CoreApiError } from "../api/client.ts";
import type { ProfileSummary, WarmupGateCode, WarmupPlan, WarmupSiteListSummary, WarmupVerdict } from "../api/types.ts";
import { validateWarmupPlan, WARMUP_THEMES } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { useAsync } from "../app/useAsync.ts";
import { Button } from "../ui/Button.tsx";
import { Field, FieldGroup, Segmented, Switch } from "../ui/controls.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { Flag } from "../ui/Flag.tsx";
import { Banner, Chip, Section, SettingList, SettingRow } from "../ui/layout.tsx";
import { ProfileAvatar } from "../ui/ProfileAvatar.tsx";
import { defaultWarmupDraft, draftSummary, draftToRequest, toggleTheme, type WarmupDraft } from "./warmupDraft.ts";
import { WarmupHelpButton } from "./WarmupHelp.tsx";

// A short pause, so typing in a number field sends one check, not one per key.
const CHECK_DELAY_MS = 250;

export interface WarmupDialogProps {
  profileIds: string[];
  onClose(): void;
  onStarted(plan: WarmupPlan): void;
}

interface DialogData {
  profiles: ProfileSummary[];
  lists: WarmupSiteListSummary[];
}

const gateText: Record<WarmupGateCode, string> = {
  no_proxy: "The profile has no proxy. Add a proxy of the locale country.",
  tor_unsupported: "TOR changes the exit country. Turn TOR off.",
  proxy_failed: "The proxy check found no working exit.",
  geo_mismatch: "The exit country does not match the locale country.",
  no_site_list: "No site list exists for the locale country.",
  display_unavailable: "This machine cannot run a hidden session. Choose Visible.",
  self_test_failed: "The self-test config check fails. Fix the profile first.",
  already_warming: "The profile is in another warm-up plan.",
};

export function WarmupDialog({ profileIds, onClose, onStarted }: WarmupDialogProps) {
  const client = useCoreClient();
  const { state } = useAsync<DialogData>(async () => {
    const [profiles, lists] = await Promise.all([client.listProfiles(), client.listWarmupSiteLists()]);
    return { profiles, lists };
  }, [client]);
  const [draft, setDraft] = useState<WarmupDraft>(defaultWarmupDraft);
  const request = useMemo(() => draftToRequest(profileIds, draft), [profileIds, draft]);
  const validation = useMemo(() => validateWarmupPlan(request), [request]);
  const requestKey = JSON.stringify(request);
  const [verdicts, setVerdicts] = useState<WarmupVerdict[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    if (!validation.ok) {
      setChecking(false);
      return;
    }
    let active = true;
    setChecking(true);
    const timer = setTimeout(() => {
      client
        .checkWarmup(request)
        .then((reply) => {
          if (!active) return;
          setVerdicts(reply.profiles);
          setProblem(null);
        })
        .catch((error: unknown) => {
          if (active) setProblem(`The check failed: ${messageOf(error)}`);
        })
        .finally(() => {
          if (active) setChecking(false);
        });
    }, CHECK_DELAY_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
    // requestKey stands for request, which is a new object on every draft change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, requestKey, validation.ok]);

  async function start() {
    setStarting(true);
    setProblem(null);
    try {
      onStarted(await client.createWarmupPlan(request));
    } catch (error) {
      const refused = refusedVerdicts(error);
      if (refused) setVerdicts(refused);
      else setProblem(`The plan was not created: ${messageOf(error)}`);
    } finally {
      setStarting(false);
    }
  }

  const allPass = verdicts !== null && profileIds.every((id) => verdicts.find((entry) => entry.profileId === id)?.ok === true);
  const canStart = state.status === "ready" && validation.ok && allPass && !checking && !starting;
  const fieldError = (field: string) => (!validation.ok && validation.field === field ? validation.message : null);
  const patch = (part: Partial<WarmupDraft>) => setDraft((current) => ({ ...current, ...part }));
  const count = profileIds.length;

  return (
    <Dialog
      title={`Warm up ${count} ${count === 1 ? "profile" : "profiles"}`}
      wide
      onClose={onClose}
      footer={
        <div className="actions">
          <WarmupHelpButton />
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!canStart} onClick={start}>
            Start warm-up
          </Button>
        </div>
      }
    >
      {state.status === "loading" ? <p className="muted">Loading profiles</p> : null}
      {state.status === "error" ? <Banner tone="danger">{state.error.message}</Banner> : null}
      {state.status === "ready" ? (
        <>
          <ProfileRows profileIds={profileIds} profiles={state.data.profiles} verdicts={verdicts} checking={checking} />
          <SitesSection draft={draft} patch={patch} lists={userListsFor(profileIds, state.data)} themesError={fieldError("themes")} />
          <ScheduleSection draft={draft} patch={patch} fieldError={fieldError} />
          <ActionsSection draft={draft} patch={patch} noVideo={profilesWithoutVideo(profileIds, state.data, draft)} />
          <DisplaySection draft={draft} patch={patch} />
          <p className="muted">{draftSummary(draft, count)}</p>
        </>
      ) : null}
      {problem ? <Banner tone="danger">{problem}</Banner> : null}
    </Dialog>
  );
}

function ProfileRows(props: { profileIds: string[]; profiles: ProfileSummary[]; verdicts: WarmupVerdict[] | null; checking: boolean }) {
  return (
    <Section title="Profiles">
      <SettingList>
        {props.profileIds.map((id) => (
          <ProfileRow
            key={id}
            id={id}
            profile={props.profiles.find((entry) => entry.id === id)}
            verdict={props.verdicts?.find((entry) => entry.profileId === id)}
            checking={props.checking}
          />
        ))}
      </SettingList>
    </Section>
  );
}

function ProfileRow({ id, profile, verdict, checking }: { id: string; profile: ProfileSummary | undefined; verdict: WarmupVerdict | undefined; checking: boolean }) {
  const name = profile?.name ?? id;
  const localeCountry = verdict?.localeCountry ?? localeCountryOf(profile);
  const exitCountry = verdict?.exitCountry ?? null;
  const refused = verdict !== undefined && !verdict.ok;
  const chip = verdict === undefined || checking ? <Chip>Checking</Chip> : refused ? <Chip tone="danger">Refused</Chip> : <Chip tone="ok">Ready</Chip>;
  return (
    <div className="setting-row" aria-label={name} role="group">
      <div className="setting-text">
        <span className="setting-label actions">
          <ProfileAvatar id={id} name={name} color={profile?.color ?? null} size="sm" />
          {name}
        </span>
        {refused ? <span className="field-error">{refusalText(verdict)}</span> : null}
      </div>
      <div className="setting-control actions">
        <span className="actions" aria-label={`Locale ${localeCountry ?? "unknown"}`}>
          Locale <Flag country={localeCountry} /> {localeCountry ?? "?"}
        </span>
        <span className="actions" aria-label={`Exit ${exitCountry ?? "unknown"}`}>
          Exit <Flag country={exitCountry} /> {exitCountry ?? "?"}
        </span>
        {chip}
      </div>
    </div>
  );
}

interface DraftProps {
  draft: WarmupDraft;
  patch(part: Partial<WarmupDraft>): void;
}

function SitesSection({ draft, patch, lists, themesError }: DraftProps & { lists: WarmupSiteListSummary[]; themesError: string | null }) {
  return (
    <Section title="Sites" note="The built-in list of each profile's country, plus a user list of that country.">
      <Field label="User list">
        <select value={draft.siteListId ?? ""} onChange={(event) => patch({ siteListId: event.target.value === "" ? null : event.target.value })}>
          <option value="">None</option>
          {lists.map((list) => (
            <option key={list.id} value={list.id}>
              {list.name} ({list.country}, {list.siteCount} sites)
            </option>
          ))}
        </select>
      </Field>
      <FieldGroup label="Themes" error={themesError}>
        <div className="actions">
          {WARMUP_THEMES.map((theme) => {
            const on = draft.themes.includes(theme);
            return (
              <Button key={theme} size="sm" variant={on ? "primary" : "secondary"} aria-pressed={on} onClick={() => patch({ themes: toggleTheme(draft.themes, theme) })}>
                {theme}
              </Button>
            );
          })}
        </div>
      </FieldGroup>
      <SettingList>
        <SettingRow label="Add global sites" description="Up to 30% of the direct visits.">
          <Switch label="Add global sites" checked={draft.global} onChange={(global) => patch({ global })} />
        </SettingRow>
      </SettingList>
    </Section>
  );
}

function ScheduleSection({ draft, patch, fieldError }: DraftProps & { fieldError(field: string): string | null }) {
  return (
    <Section title="Schedule">
      <div className="grid-2">
        <Field label="Minutes a day" hint="5 to 120" error={fieldError("minutesPerDay")}>
          <input type="number" min={5} max={120} value={draft.minutesPerDay} onChange={(event) => patch({ minutesPerDay: event.target.value })} />
        </Field>
        <Field label="Days" hint="1 to 30" error={fieldError("days")}>
          <input type="number" min={1} max={30} value={draft.days} onChange={(event) => patch({ days: event.target.value })} />
        </Field>
        <Field label="From" error={fieldError("window.start")}>
          <input type="time" value={draft.windowStart} onChange={(event) => patch({ windowStart: event.target.value })} />
        </Field>
        <Field label="To" error={fieldError("window.end") ?? fieldError("window")}>
          <input type="time" value={draft.windowEnd} onChange={(event) => patch({ windowEnd: event.target.value })} />
        </Field>
      </div>
      <FieldGroup label="First session">
        <Segmented
          ariaLabel="First session"
          options={[
            { value: "now", label: "Now" },
            { value: "window", label: "Tomorrow" },
          ]}
          value={draft.startNow ? "now" : "window"}
          onChange={(next) => patch({ startNow: next === "now" })}
        />
      </FieldGroup>
    </Section>
  );
}

const bannerHints: Record<WarmupDraft["cookieBanners"], string> = {
  accept: "The robot accepts every cookie banner.",
  reject: "The robot rejects every cookie banner.",
  mixed: "Mixed accepts on about 7 sites of 10.",
};

function ActionsSection({ draft, patch, noVideo }: DraftProps & { noVideo: string[] }) {
  const videoHint = draft.video && noVideo.length > 0 ? `${noVideo.join(", ")}: no site list holds a video site, so the robot watches no video.` : undefined;
  return (
    <Section title="Actions" note="The robot never signs in, buys or posts.">
      <SettingList>
        <SettingRow label="Search on a search engine">
          <Switch label="Search on a search engine" checked={draft.search} onChange={(search) => patch({ search })} />
        </SettingRow>
        <SettingRow label="Watch a video" description={videoHint}>
          <Switch label="Watch a video" checked={draft.video} onChange={(video) => patch({ video })} />
        </SettingRow>
      </SettingList>
      <FieldGroup label="Cookie banners" hint={bannerHints[draft.cookieBanners]}>
        <Segmented
          ariaLabel="Cookie banners"
          options={[
            { value: "accept", label: "Accept" },
            { value: "reject", label: "Reject" },
            { value: "mixed", label: "Mixed" },
          ]}
          value={draft.cookieBanners}
          onChange={(next) => patch({ cookieBanners: next as WarmupDraft["cookieBanners"] })}
        />
      </FieldGroup>
    </Section>
  );
}

function DisplaySection({ draft, patch }: DraftProps) {
  const hint = draft.display === "hidden" ? "Hidden runs off screen. Nothing opens on your desktop." : "Visible opens a window on your desktop for each session.";
  return (
    <Section title="Display">
      <FieldGroup label="Display" hint={hint}>
        <Segmented
          ariaLabel="Display"
          options={[
            { value: "hidden", label: "Hidden" },
            { value: "visible", label: "Visible" },
          ]}
          value={draft.display}
          onChange={(next) => patch({ display: next as WarmupDraft["display"] })}
        />
      </FieldGroup>
    </Section>
  );
}

function localeCountryOf(profile: ProfileSummary | undefined): string | null {
  if (profile === undefined || profile.locale === null) return null;
  return localeById(profile.locale)?.country ?? null;
}

// The user lists whose country is the locale country of a listed profile.
function userListsFor(profileIds: string[], data: DialogData): WarmupSiteListSummary[] {
  const countries = new Set(profileIds.map((id) => localeCountryOf(data.profiles.find((entry) => entry.id === id))));
  return data.lists.filter((list) => !list.builtIn && countries.has(list.country));
}

// The names of the profiles whose session lists hold no video site of a kept
// theme (2.6.2): the built-in list of the locale country, the user list of that
// country and the global list when the draft keeps it on.
function profilesWithoutVideo(profileIds: string[], data: DialogData, draft: WarmupDraft): string[] {
  const byId = new Map(data.lists.map((list) => [list.id, list]));
  const picked = draft.siteListId === null ? undefined : byId.get(draft.siteListId);
  const hasVideo = (list: WarmupSiteListSummary | undefined) => list !== undefined && list.videoThemes.some((theme) => draft.themes.includes(theme));
  return profileIds.flatMap((id) => {
    const profile = data.profiles.find((entry) => entry.id === id);
    const country = localeCountryOf(profile);
    const lists = [country === null ? undefined : byId.get(`builtin:${country}`), picked?.country === country ? picked : undefined, draft.global ? byId.get("builtin:global") : undefined];
    return lists.some(hasVideo) ? [] : [profile?.name ?? id];
  });
}

function refusalText(verdict: WarmupVerdict): string {
  if (verdict.message) return verdict.message;
  return verdict.code ? gateText[verdict.code] : "The profile fails a warm-up gate.";
}

function refusedVerdicts(error: unknown): WarmupVerdict[] | null {
  if (!(error instanceof CoreApiError) || error.code !== "profiles_refused") return null;
  const profiles = error.fields.profiles;
  return Array.isArray(profiles) ? (profiles as WarmupVerdict[]) : null;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
