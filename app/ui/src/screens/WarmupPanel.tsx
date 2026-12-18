// The warm-up progress panel (warm-up spec 2.11, D15). One row per profile
// with its progress and counters, Pause, Resume and Stop per profile and for
// the plan, and the event log of the selected profile. The panel reads the
// plan again every WARMUP_POLL_MS while it is open. A missed session stays
// missed and shows in the row and the log (Q1).

import { useCallback, useEffect, useState } from "react";
import type { WarmupEvent, WarmupPlanDetail, WarmupProfileProgress, WarmupSession } from "@antidetect/contracts";
import type { CoreClient } from "../api/client.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { toError } from "../app/useAsync.ts";
import { Button } from "../ui/Button.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { Banner, Chip, type Tone } from "../ui/layout.tsx";
import { Progress } from "../ui/Progress.tsx";

export const WARMUP_POLL_MS = 5000;

export interface WarmupPanelProps {
  planId: string;
  profileId?: string;
  onClose(): void;
}

type RowState = "running" | "paused" | "scheduled" | "done" | "stopped";

const ROW_TONE: Record<RowState, Tone> = {
  running: "ok",
  paused: "warn",
  scheduled: "neutral",
  done: "ok",
  stopped: "neutral",
};

function rowState(plan: WarmupPlanDetail, progress: WarmupProfileProgress): RowState {
  if (progress.paused) return "paused";
  const own = plan.sessions.filter((session) => session.profileId === progress.profileId);
  if (own.some((session) => session.state === "running" || session.state === "claimed")) return "running";
  if (progress.done >= progress.total) return "done";
  if (plan.state !== "active") return "stopped";
  return "scheduled";
}

function missedSessions(plan: WarmupPlanDetail, profileId: string): WarmupSession[] {
  return plan.sessions.filter((session) => session.profileId === profileId && session.state === "missed");
}

function words(code: string): string {
  return code.replace(/_/g, " ");
}

function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
}

function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
}

function nextText(state: RowState, progress: WarmupProfileProgress): string {
  if (state === "running") return "Running now";
  if (state === "paused") return "Paused";
  if (progress.nextAt === null) return state === "done" ? "Finished" : "None";
  return formatWhen(progress.nextAt);
}

export function WarmupPanel({ planId, profileId, onClose }: WarmupPanelProps) {
  const client = useCoreClient();
  const [plan, setPlan] = useState<WarmupPlanDetail | null>(null);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [selected, setSelected] = useState<string | null>(profileId ?? null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setPlan(await client.getWarmupPlan(planId));
    } catch (caught) {
      setError(toError(caught).message);
    }
  }, [client, planId]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), WARMUP_POLL_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    let active = true;
    client
      .listProfiles()
      .then((profiles) => {
        if (active) setNames(new Map(profiles.map((profile) => [profile.id, profile.name])));
      })
      .catch((caught: unknown) => {
        if (active) setError(toError(caught).message);
      });
    return () => {
      active = false;
    };
  }, [client]);

  async function act(run: () => Promise<unknown>) {
    setError(null);
    setBusy(true);
    try {
      await run();
      await refresh();
    } catch (caught) {
      setError(toError(caught).message);
    } finally {
      setBusy(false);
    }
  }

  const nameOf = (id: string) => names.get(id) ?? id;
  const shown = selected ?? plan?.profileIds[0] ?? null;
  const active = plan?.state === "active";

  return (
    <Dialog
      title="Warm-up progress"
      wide
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Close</Button>
          <Button disabled={!active || busy} onClick={() => act(() => client.pauseWarmupPlan(planId))}>
            Pause all
          </Button>
          <Button variant="danger" disabled={!active || busy} onClick={() => act(() => client.stopWarmupPlan(planId))}>
            Stop plan
          </Button>
        </>
      }
    >
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {plan === null ? (
        <p className="muted">Loading the plan</p>
      ) : (
        <>
          <p className="muted">
            Warm-up of {plan.profileIds.length} {plan.profileIds.length === 1 ? "profile" : "profiles"}, started{" "}
            {formatWhen(plan.createdAt)}. Plan {plan.state}.
          </p>
          <ProgressTable
            plan={plan}
            nameOf={nameOf}
            selected={shown}
            busy={busy}
            onSelect={setSelected}
            onPause={(id) => act(() => client.pauseWarmupPlan(planId, id))}
            onResume={(id) => act(() => client.resumeWarmupPlan(planId, id))}
            onStop={(id) => act(() => client.stopWarmupPlan(planId, id))}
          />
          {shown === null ? null : (
            <EventLog
              key={shown}
              client={client}
              planId={planId}
              profileId={shown}
              profileName={nameOf(shown)}
              missed={missedSessions(plan, shown)}
            />
          )}
        </>
      )}
    </Dialog>
  );
}

interface ProgressTableProps {
  plan: WarmupPlanDetail;
  nameOf(id: string): string;
  selected: string | null;
  busy: boolean;
  onSelect(id: string): void;
  onPause(id: string): void;
  onResume(id: string): void;
  onStop(id: string): void;
}

function ProgressTable({ plan, nameOf, selected, busy, onSelect, onPause, onResume, onStop }: ProgressTableProps) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead>
          <tr>
            <th>Profile</th>
            <th>Progress</th>
            <th>Next session</th>
            <th>Built so far</th>
            <th>Last stop</th>
            <th>State</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {plan.progress.map((progress) => {
            const name = nameOf(progress.profileId);
            const state = rowState(plan, progress);
            const missed = missedSessions(plan, progress.profileId).length;
            const open = state === "running" || state === "scheduled" || state === "paused";
            return (
              <tr key={progress.profileId} data-testid={`warmup-row-${progress.profileId}`} data-tone={ROW_TONE[state]}>
                <td>
                  <Button variant="quiet" size="sm" aria-pressed={selected === progress.profileId} onClick={() => onSelect(progress.profileId)}>
                    {name}
                  </Button>
                </td>
                <td>
                  <Progress value={progress.done} max={progress.total} label={`${name} sessions`} />
                  <span>
                    {progress.done}/{progress.total}
                  </span>
                  {missed > 0 ? <Chip tone="warn">{missed} missed</Chip> : null}
                </td>
                <td>{nextText(state, progress)}</td>
                <td>
                  {progress.minutes} min, {progress.distinctHosts} sites, {progress.cookieCount ?? 0} cookies
                </td>
                <td>{progress.lastStopReason === null ? "None" : words(progress.lastStopReason)}</td>
                <td>
                  <Chip tone={ROW_TONE[state]}>{state}</Chip>
                </td>
                <td>
                  {state === "paused" ? (
                    <Button size="sm" variant="primary" disabled={busy} aria-label={`Resume ${name}`} onClick={() => onResume(progress.profileId)}>
                      Resume
                    </Button>
                  ) : (
                    <Button size="sm" disabled={busy || !open} aria-label={`Pause ${name}`} onClick={() => onPause(progress.profileId)}>
                      Pause
                    </Button>
                  )}
                  <Button size="sm" variant="quiet" disabled={busy || !open} aria-label={`Stop ${name}`} onClick={() => onStop(progress.profileId)}>
                    Stop
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

interface EventLogProps {
  client: CoreClient;
  planId: string;
  profileId: string;
  profileName: string;
  missed: WarmupSession[];
}

function EventLog({ client, planId, profileId, profileName, missed }: EventLogProps) {
  const [events, setEvents] = useState<WarmupEvent[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (after: string | null) => {
      setLoading(true);
      setError(null);
      try {
        const page = await client.listWarmupEvents(planId, after === null ? { profileId } : { profileId, after });
        setEvents((current) => (after === null ? page.events : [...current, ...page.events]));
        setCursor(page.cursor);
      } catch (caught) {
        setError(toError(caught).message);
      } finally {
        setLoading(false);
      }
    },
    [client, planId, profileId],
  );

  useEffect(() => {
    void load(null);
  }, [load]);

  return (
    <section aria-label={`Log of ${profileName}`}>
      <h3>Log: {profileName}</h3>
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {missed.map((session) => (
        <p key={session.id} className="muted">
          Day {session.day} missed: the session was due {formatWhen(session.dueAt)} and its window ended.
        </p>
      ))}
      {!loading && events.length === 0 ? <p className="muted">No events yet.</p> : null}
      {events.length > 0 ? (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Kind</th>
                <th>Host</th>
                <th>Path</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {events.map((event) => (
                <tr key={event.id} data-kind={event.kind}>
                  <td>{formatClock(event.at)}</td>
                  <td>{event.kind}</td>
                  <td>{event.host ?? ""}</td>
                  <td>{event.path ?? ""}</td>
                  <td>
                    {event.detail ?? ""}
                    {event.kind === "stop" && event.hasScreenshot ? (
                      <>
                        {" "}
                        <a href={client.warmupScreenshotUrl(event.id)} target="_blank" rel="noreferrer">
                          View screenshot
                        </a>
                      </>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {cursor !== null ? (
        <Button size="sm" disabled={loading} onClick={() => void load(cursor)}>
          {loading ? "Loading" : "Load more"}
        </Button>
      ) : null}
    </section>
  );
}
