// The sign-in form (team-sharing spec 2.3, 2.4, board dialogs-join.svg). Join takes the server,
// the e-mail, the password, an invite code for a first sign-in and the machine name. Create
// takes the setup token of a new server instead of the invite code, makes the owner and answers
// the recovery code. Sign in has neither field. A wrong password shows one message under the
// password field (R102).

import { useState } from "react";
import type { TeamStatusView } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { Button } from "../../ui/Button.tsx";
import { Field } from "../../ui/controls.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { Banner } from "../../ui/layout.tsx";
import { useWrite } from "./useWrite.ts";

export type JoinMode = "join" | "create" | "signin";

export interface JoinTeamDialogProps {
  mode: JoinMode;
  serverUrl: string | null;
  onJoined(status: TeamStatusView, recoveryCode: string | null): void;
  onClose(): void;
}

const TITLES: Record<JoinMode, string> = { join: "Join a team", create: "Create a team", signin: "Sign in to the team" };

const CREDENTIAL_CODES = new Set(["invalid_credentials", "login_blocked", "invite_invalid", "unauthorized"]);

export function JoinTeamDialog({ mode, serverUrl, onJoined, onClose }: JoinTeamDialogProps) {
  const client = useCoreClient();
  const write = useWrite();
  const [server, setServer] = useState(serverUrl ?? "");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [secret, setSecret] = useState("");
  const [machineName, setMachineName] = useState("");
  const ready = [server, email, password, machineName].every((value) => value.trim().length > 0)
    && (mode !== "create" || secret.trim().length > 0);

  async function submit() {
    const credentials = { email: email.trim(), password, machineName: machineName.trim() };
    const serverUrl = server.trim();
    const result = await write.run(async (): Promise<{ status: TeamStatusView; recoveryCode: string | null }> => {
      if (mode === "create") return client.setupTeam({ ...credentials, serverUrl, setupToken: secret.trim() });
      if (mode === "join" && secret.trim().length > 0) {
        return { status: await client.joinTeam({ ...credentials, serverUrl, inviteCode: secret.trim() }), recoveryCode: null };
      }
      await client.connectTeam(serverUrl);
      return { status: await client.signInTeam(credentials), recoveryCode: null };
    });
    if (result) onJoined(result.status, result.recoveryCode);
  }

  const credentialError = write.error && write.error.code !== undefined && CREDENTIAL_CODES.has(write.error.code)
    ? passwordMessage(write.error.code, write.error.message)
    : null;
  const otherError = write.error && credentialError === null ? write.error.message : null;
  const title = TITLES[mode];

  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!ready || write.busy} onClick={submit}>
            {write.busy ? "Signing in" : mode === "create" ? "Create team" : "Sign in"}
          </Button>
        </>
      }
    >
      <form
        className="team-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) void submit();
        }}
      >
        <Field label="Server">
          <input value={server} placeholder="https://team.example" onChange={(e) => setServer(e.target.value)} />
        </Field>
        <Field label="E-mail">
          <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password" error={credentialError}>
          <input
            type="password"
            autoComplete={mode === "create" ? "new-password" : "current-password"}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        {mode === "join" ? (
          <Field label="Invite code">
            <input placeholder="Only for your first sign-in" value={secret} onChange={(e) => setSecret(e.target.value)} />
          </Field>
        ) : null}
        {mode === "create" ? (
          <Field label="Setup token" hint="The TEAM_SETUP_TOKEN of the new server.">
            <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} />
          </Field>
        ) : null}
        <Field label="This machine" hint="Other members see this name in the log.">
          <input value={machineName} onChange={(e) => setMachineName(e.target.value)} />
        </Field>
        {otherError ? <Banner tone="danger">{otherError}</Banner> : null}
      </form>
    </Dialog>
  );
}

function passwordMessage(code: string, message: string): string {
  if (code === "invalid_credentials") return "Wrong e-mail or password.";
  return message;
}
