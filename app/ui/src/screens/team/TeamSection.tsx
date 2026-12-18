// The Team section of Settings, above Engine (team-sharing spec 2.3, 2.6, R109, board
// settings-team.svg): the server, the signed-in user and role, this machine with its key
// fingerprint and state, the recovery code, what the server can read, and the lists of
// TeamLists. With no team it offers Join and Create.

import { Fragment, useState } from "react";
import type { TeamStatusView } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { Button } from "../../ui/Button.tsx";
import { Banner, Chip, Section, SettingList, SettingRow, type Tone } from "../../ui/layout.tsx";
import { JoinTeamDialog, type JoinMode } from "./JoinTeamDialog.tsx";
import { RecoveryCodeDialog, RecoveryEntryDialog } from "./RecoveryDialogs.tsx";
import { useTeam } from "./TeamContext.tsx";
import { TeamLists } from "./TeamLists.tsx";
import { formatAgo, formatClock, pendingText, roleLabel } from "./teamFormat.ts";
import { useWrite } from "./useWrite.ts";

const TEAM_NOTE = "Share profiles with a team through a self-hosted server.";

type Step =
  | { kind: "none" }
  | { kind: "join"; mode: JoinMode }
  | { kind: "recovery-code"; code: string }
  | { kind: "recover" };

export function TeamSection() {
  const client = useCoreClient();
  const { status, setStatus, reload } = useTeam();
  const signOut = useWrite();
  const [step, setStep] = useState<Step>({ kind: "none" });
  const close = () => setStep({ kind: "none" });

  function joined(next: TeamStatusView, recoveryCode: string | null) {
    setStatus(next);
    setStep(recoveryCode ? { kind: "recovery-code", code: recoveryCode } : { kind: "none" });
  }

  const dialogs = (
    <Fragment key="team-dialogs">
      {step.kind === "join" ? (
        <JoinTeamDialog mode={step.mode} serverUrl={status.serverUrl} onJoined={joined} onClose={close} />
      ) : null}
      {step.kind === "recovery-code" ? <RecoveryCodeDialog code={step.code} onDone={close} /> : null}
      {step.kind === "recover" ? (
        <RecoveryEntryDialog
          onClose={close}
          onRecovered={(next) => {
            setStatus(next);
            close();
          }}
        />
      ) : null}
    </Fragment>
  );

  // A core that never enrolled a machine, such as after a failed Create, still offers both
  // paths. The key keeps an open dialog mounted when the state changes under it.
  if (status.state === "off" || (status.state === "signed_out" && status.machine === null)) {
    return (
      <Section title="Team" note={TEAM_NOTE}>
        <SettingList>
          <SettingRow label="Team server" description="Create a team, or join one with an invite.">
            <div className="actions">
              <Button onClick={() => setStep({ kind: "join", mode: "create" })}>Create a team</Button>
              <Button onClick={() => setStep({ kind: "join", mode: "join" })}>Join a team</Button>
            </div>
          </SettingRow>
        </SettingList>
        {dialogs}
      </Section>
    );
  }

  const signedIn = status.state !== "signed_out" && status.user !== null;
  const chip = machineChip(status);
  return (
    <Section title="Team" note={TEAM_NOTE}>
      <SettingList>
        <SettingRow label="Server" description="The team server this core syncs with.">
          <input className="input-address" aria-label="Team server" value={status.serverUrl ?? ""} readOnly />
        </SettingRow>
        <SettingRow
          label={signedIn ? "Signed in as" : "Signed out"}
          description={signedIn ? `${status.user!.email}, ${roleLabel(status.role ?? "viewer")}` : "Team profiles show read-only."}
        >
          {signedIn ? (
            <Button
              variant="quiet"
              disabled={signOut.busy}
              onClick={async () => {
                const next = await signOut.run(() => client.signOutTeam());
                if (next) setStatus(next);
                else reload();
              }}
            >
              Sign out
            </Button>
          ) : (
            <Button onClick={() => setStep({ kind: "join", mode: "signin" })}>Sign in</Button>
          )}
        </SettingRow>
        <SettingRow
          label="This machine"
          description={status.machine ? `${status.machine.name}, key ${status.machine.fingerprint}` : "Not enrolled yet."}
        >
          <Chip tone={chip.tone}>{chip.text}</Chip>
        </SettingRow>
        {status.role === "owner" ? (
          <SettingRow label="Recovery code" description="Shown once at team creation. Store it offline.">
            <Button variant="quiet" onClick={() => setStep({ kind: "recover" })}>
              Use recovery code
            </Button>
          </SettingRow>
        ) : null}
        <SettingRow label="What the server reads" description={<ServerReads />}>
          {null}
        </SettingRow>
      </SettingList>
      {signOut.error ? <Banner tone="danger">{signOut.error.message}</Banner> : null}
      {signedIn ? <TeamLists status={status} /> : null}
      {dialogs}
    </Section>
  );
}

// What the server can and cannot read (spec 2.6).
function ServerReads() {
  return (
    <>
      The server sees e-mails, roles, machine names, group and profile ids, sizes, times, lock state and log actions. It
      never sees cookies, storage, history, proxies, device configs, seeds, profile names, group names or notes.
    </>
  );
}

function machineChip(status: TeamStatusView): { tone: Tone; text: string } {
  switch (status.state) {
    case "online":
      return { tone: "ok", text: status.lastContactAt ? `online, ${formatAgo(status.lastContactAt)}` : "online" };
    case "offline":
      return { tone: "warn", text: status.lastContactAt ? `offline since ${formatClock(status.lastContactAt)}` : "offline" };
    case "pending_approval":
      return { tone: "warn", text: pendingText(status) };
    default:
      return { tone: "neutral", text: "signed out" };
  }
}
