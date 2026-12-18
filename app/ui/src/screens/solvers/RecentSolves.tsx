// The Recent solves section (captcha-solvers spec 2.10, D10): the newest rows of
// solver_events with time, profile, site, kind, solver, outcome and duration.

import { SOLVER_LABELS, type SolverEvent } from "@antidetect/contracts";
import { Chip, Dot, Empty, Section } from "../../ui/layout.tsx";
import { durationText, KIND_LABELS, OUTCOME_LABELS, OUTCOME_TONES, timeText } from "./solverText.ts";

export const RECENT_SOLVES_LIMIT = 50;

export interface ProfileLabel {
  name: string;
  color: string | null;
}

export interface RecentSolvesProps {
  events: SolverEvent[];
  // Profile id to its name and color; a deleted profile shows its id.
  profiles: ReadonlyMap<string, ProfileLabel>;
}

export function RecentSolves({ events, profiles }: RecentSolvesProps) {
  return (
    <Section
      title="Recent solves"
      note={`The last ${RECENT_SOLVES_LIMIT} attempts on this computer. Rows older than 30 days are deleted.`}
    >
      {events.length === 0 ? (
        <Empty title="No captcha seen yet." text="Each attempt of a solver shows here." />
      ) : (
        <div className="table-wrap">
          <table className="table solver-events" aria-label="Recent solves">
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Profile</th>
                <th scope="col">Site</th>
                <th scope="col">Captcha</th>
                <th scope="col">Solver</th>
                <th scope="col">Outcome</th>
                <th scope="col" className="num">
                  Duration
                </th>
              </tr>
            </thead>
            <tbody>
              {events.map((event) => (
                <EventRow key={event.id} event={event} profile={profiles.get(event.profileId)} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Section>
  );
}

function EventRow({ event, profile }: { event: SolverEvent; profile: ProfileLabel | undefined }) {
  return (
    <tr>
      <td className="mono">{timeText(event.at)}</td>
      <td>
        <span className="solver-profile">
          {profile?.color ? <Dot color={profile.color} /> : null}
          {profile?.name ?? event.profileId}
        </span>
      </td>
      <td className="mono">{event.host}</td>
      <td>{KIND_LABELS[event.kind]}</td>
      <td className={event.solverId === null ? "muted" : undefined}>
        {event.solverId === null ? "None" : SOLVER_LABELS[event.solverId]}
      </td>
      <td>
        <Chip tone={OUTCOME_TONES[event.outcome]} title={event.errorCode ?? undefined}>
          {OUTCOME_LABELS[event.outcome]}
        </Chip>
      </td>
      <td className="num">{durationText(event.durationMs)}</td>
    </tr>
  );
}
