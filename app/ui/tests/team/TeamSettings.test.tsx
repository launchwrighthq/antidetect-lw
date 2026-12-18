// R109: the Team section of Settings (board settings-team.svg), its join form, the refused
// sign-in, the recovery code step and the machine approval with the key fingerprint.

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { CoreApiError } from "../../src/api/client.ts";
import { Settings } from "../../src/screens/Settings.tsx";
import { keyFingerprint } from "../../src/screens/team/keyFingerprint.ts";
import { TEAM_OFF } from "../../src/screens/team/TeamContext.tsx";
import { makeFakeClient } from "../fakeClient.ts";
import { findToast } from "../toastQueries.ts";
import { renderTeam } from "./renderTeam.tsx";
import { agentTokens, ALICE_KEY, memberStatus, ownerStatus, teamGroups, teamMachines, teamMembers } from "./teamFixtures.ts";

function ownerClient() {
  return makeFakeClient({
    getTeamStatus: vi.fn(async () => ownerStatus()),
    listTeamMembers: vi.fn(async () => teamMembers()),
    listTeamMachines: vi.fn(async () => teamMachines()),
    listTeamGroups: vi.fn(async () => teamGroups()),
    listAgentTokens: vi.fn(async () => agentTokens()),
  });
}

describe("Settings Team section (R109)", () => {
  it("shows server, user, role, machine and state above Engines", async () => {
    renderTeam(<Settings />, ownerClient());

    const server = await screen.findByLabelText("Team server");
    expect(server).toHaveValue("https://team.example.com");
    expect(server).toHaveAttribute("readonly");
    expect(screen.getByText("owner@example.com, Owner")).toBeInTheDocument();
    expect(screen.getByText("laptop, key 4F2A 91C0 7DE3 0B55 1A2B 3C4D")).toBeInTheDocument();
    expect(screen.getByText(/^online, \d+ s ago$/)).toHaveAttribute("data-tone", "ok");
    expect(screen.getByText(/never sees cookies/)).toBeInTheDocument();

    const headings = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
    expect(headings.indexOf("Team")).toBeLessThan(headings.indexOf("Engines"));
  });

  it("lists the members with role, groups and machine count, and the machines", async () => {
    renderTeam(<Settings />, ownerClient());

    const table = await screen.findByRole("table");
    const bob = within(table).getByText("bob@example.com").closest("tr")!;
    expect(within(bob).getByLabelText("Role of bob@example.com")).toHaveValue("member");
    expect(within(bob).getByText("Sales (member), Ads (viewer)")).toBeInTheDocument();
    const owner = within(table).getByText("owner@example.com").closest("tr")!;
    expect(within(owner).getByText("Owner")).toBeInTheDocument();
    expect(within(owner).getByText("All groups")).toBeInTheDocument();
    expect(within(owner).getByText("2")).toBeInTheDocument();

    const machines = screen.getByRole("list", { name: "Machines" });
    const alice = within(machines).getByRole("listitem", { name: "alice-laptop" });
    expect(within(alice).getByText("waiting for approval")).toHaveAttribute("data-tone", "warn");
    expect(within(alice).getByRole("button", { name: "Approve" })).toBeInTheDocument();
    const laptop = within(machines).getByRole("listitem", { name: "laptop" });
    expect(within(laptop).getByText("approved")).toBeInTheDocument();

    const tokens = screen.getByRole("list", { name: "Agent tokens" });
    expect(within(tokens).getByText("Member, Sales")).toBeInTheDocument();
  });

  it("changes a role from the members table", async () => {
    const client = ownerClient();
    renderTeam(<Settings />, client);

    fireEvent.change(await screen.findByLabelText("Role of bob@example.com"), { target: { value: "admin" } });
    await waitFor(() => expect(client.updateTeamMember).toHaveBeenCalledWith("u-bob", { role: "admin" }));
    expect(await findToast("bob@example.com is now Admin")).toHaveAttribute("data-tone", "ok");
  });

  it("shows a refused role change as a danger toast", async () => {
    const client = ownerClient();
    client.updateTeamMember = vi.fn(async () => {
      throw new CoreApiError(403, "Only the owner changes an admin role.", "forbidden_role");
    });
    renderTeam(<Settings />, client);

    fireEvent.change(await screen.findByLabelText("Role of bob@example.com"), { target: { value: "admin" } });
    expect(await findToast("Only the owner changes an admin role.")).toHaveAttribute("data-tone", "danger");
  });

  it("hides the members table and Invite from a member", async () => {
    const client = ownerClient();
    client.getTeamStatus = vi.fn(async () => memberStatus());
    renderTeam(<Settings />, client);

    expect(await screen.findByText("bob@example.com, Member")).toBeInTheDocument();
    await screen.findByRole("list", { name: "Machines" });
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Invite" })).not.toBeInTheDocument();
    expect(client.listTeamMembers).not.toHaveBeenCalled();
  });

  it("approves a machine after showing the 6-group fingerprint", async () => {
    const client = ownerClient();
    renderTeam(<Settings />, client);

    const alice = await screen.findByRole("listitem", { name: "alice-laptop" });
    fireEvent.click(within(alice).getByRole("button", { name: "Approve" }));
    const dialog = await screen.findByRole("dialog", { name: "Approve alice-laptop?" });
    const expected = await keyFingerprint(ALICE_KEY);
    expect(expected.split(" ")).toHaveLength(6);
    await waitFor(() => expect(within(dialog).getByLabelText("Key fingerprint")).toHaveTextContent(expected.replaceAll(" ", "")));

    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(client.approveTeamMachine).toHaveBeenCalledWith("m-alice"));
  });

  it("revokes another machine after a confirm, offers no Revoke for this machine, and hides revoked ones", async () => {
    const client = ownerClient();
    const old = { ...teamMachines()[1]!, id: "m-old", name: "old-box", revokedAt: "2026-11-21T10:00:00Z" };
    client.listTeamMachines = vi.fn(async () => [...teamMachines(), old]);
    renderTeam(<Settings />, client);

    const machines = await screen.findByRole("list", { name: "Machines" });
    expect(within(machines).queryByRole("listitem", { name: "old-box" })).not.toBeInTheDocument();
    expect(within(within(machines).getByRole("listitem", { name: "laptop" })).queryByRole("button", { name: "Revoke" })).not.toBeInTheDocument();
    fireEvent.click(within(within(machines).getByRole("listitem", { name: "linux-desktop" })).getByRole("button", { name: "Revoke" }));
    const dialog = await screen.findByRole("dialog", { name: "Revoke linux-desktop?" });
    expect(client.revokeTeamMachine).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Revoke" }));
    await waitFor(() => expect(client.revokeTeamMachine).toHaveBeenCalledWith("m-desktop"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Revoke linux-desktop?" })).not.toBeInTheDocument());
  });

  it("asks the server for no list while offline", async () => {
    const client = ownerClient();
    client.getTeamStatus = vi.fn(async () => ownerStatus({ state: "offline" }));
    renderTeam(<Settings />, client);

    expect(await screen.findByText("Members, machines and agent tokens show when the team server answers.")).toBeInTheDocument();
    expect(client.listTeamMembers).not.toHaveBeenCalled();
    expect(client.listTeamMachines).not.toHaveBeenCalled();
    expect(client.listTeamGroups).not.toHaveBeenCalled();
    expect(client.listAgentTokens).not.toHaveBeenCalled();
  });

  it("shows an agent token secret once after creation", async () => {
    const client = ownerClient();
    renderTeam(<Settings />, client);

    fireEvent.click(await screen.findByRole("button", { name: "New token" }));
    const dialog = await screen.findByRole("dialog", { name: "New agent token" });
    fireEvent.change(within(dialog).getByLabelText(/^Name/), { target: { value: "worker-desktop" } });
    fireEvent.click(within(dialog).getByLabelText("Sales"));
    fireEvent.click(within(dialog).getByRole("button", { name: "Create token" }));

    expect(await within(dialog).findByLabelText("Agent token")).toHaveTextContent("avp_tok1_xxxx");
    expect(client.createAgentToken).toHaveBeenCalledWith({ name: "worker-desktop", roleCap: "member", groupIds: ["tg-sales"], expiresInDays: 90 });
  });

  it("makes a one-time invite code with a role", async () => {
    const client = ownerClient();
    renderTeam(<Settings />, client);

    fireEvent.click(await screen.findByRole("button", { name: "Invite" }));
    const dialog = await screen.findByRole("dialog", { name: "Invite a member" });
    fireEvent.change(within(dialog).getByLabelText(/^Role/), { target: { value: "viewer" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create invite" }));
    expect(await within(dialog).findByLabelText("Invite code")).toHaveTextContent("INVITE-CODE");
    expect(client.createTeamInvite).toHaveBeenCalledWith("viewer");
  });
});

describe("Join and recovery dialogs (board dialogs-join.svg)", () => {
  function fillJoin(dialog: HTMLElement, inviteCode = "") {
    fireEvent.change(within(dialog).getByLabelText("Server"), { target: { value: "https://team.example.com" } });
    fireEvent.change(within(dialog).getByLabelText("E-mail"), { target: { value: "bob@example.com" } });
    fireEvent.change(within(dialog).getByLabelText("Password"), { target: { value: "correct horse" } });
    fireEvent.change(within(dialog).getByLabelText("Invite code"), { target: { value: inviteCode } });
    fireEvent.change(within(dialog).getByLabelText(/This machine/), { target: { value: "laptop" } });
  }

  it("offers Join and Create with no team, and joins with an invite code", async () => {
    const client = makeFakeClient({ joinTeam: vi.fn(async () => memberStatus()) });
    renderTeam(<Settings />, client);

    fireEvent.click(await screen.findByRole("button", { name: "Join a team" }));
    const dialog = await screen.findByRole("dialog", { name: "Join a team" });
    fillJoin(dialog, "INV-123");
    fireEvent.click(within(dialog).getByRole("button", { name: "Sign in" }));

    await waitFor(() =>
      expect(client.joinTeam).toHaveBeenCalledWith({
        email: "bob@example.com",
        password: "correct horse",
        machineName: "laptop",
        serverUrl: "https://team.example.com",
        inviteCode: "INV-123",
      }),
    );
    expect(await screen.findByText("bob@example.com, Member")).toBeInTheDocument();
  });

  it("shows one message under the password for a refused sign-in", async () => {
    const client = makeFakeClient({
      signInTeam: vi.fn(async () => {
        throw new CoreApiError(401, "invalid credentials", "invalid_credentials");
      }),
    });
    renderTeam(<Settings />, client);

    fireEvent.click(await screen.findByRole("button", { name: "Join a team" }));
    const dialog = await screen.findByRole("dialog", { name: "Join a team" });
    fillJoin(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Sign in" }));

    expect(await within(dialog).findByText("Wrong e-mail or password.")).toBeInTheDocument();
    expect(client.signInTeam).toHaveBeenCalled();
  });

  it("closes the recovery code step only after the last 4 characters match", async () => {
    const client = makeFakeClient({
      setupTeam: vi.fn(async () => ({ recoveryCode: "K7QF2M9XHD4TW8RNB3PZ6CJ5QA", status: ownerStatus() })),
    });
    renderTeam(<Settings />, client);

    fireEvent.click(await screen.findByRole("button", { name: "Create a team" }));
    const form = await screen.findByRole("dialog", { name: "Create a team" });
    fireEvent.change(within(form).getByLabelText("Server"), { target: { value: "https://team.example.com" } });
    fireEvent.change(within(form).getByLabelText("E-mail"), { target: { value: "owner@example.com" } });
    fireEvent.change(within(form).getByLabelText("Password"), { target: { value: "owner pass" } });
    fireEvent.change(within(form).getByLabelText(/Setup token/), { target: { value: "setup-1" } });
    fireEvent.change(within(form).getByLabelText(/This machine/), { target: { value: "laptop" } });
    fireEvent.click(within(form).getByRole("button", { name: "Create team" }));

    const step = await screen.findByRole("dialog", { name: "Save the recovery code" }, { timeout: 5000 });
    expect(within(step).getByLabelText("Recovery code")).toHaveTextContent("K7QF2M9XHD4TW8RNB3PZ6CJ5QA");
    const saved = within(step).getByRole("button", { name: "I saved the code" });
    expect(saved).toBeDisabled();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.getByRole("dialog", { name: "Save the recovery code" })).toBeInTheDocument();

    fireEvent.change(within(step).getByLabelText(/Type its last 4 characters/), { target: { value: "XXXX" } });
    expect(saved).toBeDisabled();
    fireEvent.change(within(step).getByLabelText(/Type its last 4 characters/), { target: { value: "j5qa" } });
    expect(within(step).getByText("Matches. You can close this step.")).toBeInTheDocument();
    expect(saved).toBeEnabled();
    fireEvent.click(saved);
    expect(screen.queryByRole("dialog", { name: "Save the recovery code" })).not.toBeInTheDocument();
    expect(client.setupTeam).toHaveBeenCalledWith({
      email: "owner@example.com",
      password: "owner pass",
      machineName: "laptop",
      serverUrl: "https://team.example.com",
      setupToken: "setup-1",
    });
    expect(await screen.findByText("owner@example.com, Owner")).toBeInTheDocument();
  });

  it("keeps the Create dialog, its error and the Create path after a refused setup", async () => {
    const connected = { ...TEAM_OFF, state: "signed_out" as const, serverUrl: "https://team.example.com" };
    const client = makeFakeClient({
      setupTeam: vi.fn(async () => {
        client.getTeamStatus = vi.fn(async () => connected);
        throw new CoreApiError(410, "the team server already has an owner", "setup_done");
      }),
    });
    const view = renderTeam(<Settings />, client);

    fireEvent.click(await screen.findByRole("button", { name: "Create a team" }));
    const form = await screen.findByRole("dialog", { name: "Create a team" });
    fireEvent.change(within(form).getByLabelText("Server"), { target: { value: "https://team.example.com" } });
    fireEvent.change(within(form).getByLabelText("E-mail"), { target: { value: "owner@example.com" } });
    fireEvent.change(within(form).getByLabelText("Password"), { target: { value: "owner pass" } });
    fireEvent.change(within(form).getByLabelText(/Setup token/), { target: { value: "setup-1" } });
    fireEvent.change(within(form).getByLabelText(/This machine/), { target: { value: "laptop" } });
    fireEvent.click(within(form).getByRole("button", { name: "Create team" }));

    expect(await within(form).findByText("the team server already has an owner")).toBeInTheDocument();
    expect(client.connectTeam).not.toHaveBeenCalled();
    view.unmount();
    renderTeam(<Settings />, client);
    expect(await screen.findByRole("button", { name: "Create a team" })).toBeInTheDocument();
  });

  it("recovers the keys with the recovery code and shows the new state (R108)", async () => {
    const client = ownerClient();
    const pendingMachine = { ...ownerStatus().machine!, approved: false };
    client.getTeamStatus = vi.fn(async () => ownerStatus({ state: "pending_approval", machine: pendingMachine }));
    client.recoverTeam = vi.fn(async () => ({ groups: 2, status: ownerStatus() }));
    renderTeam(<Settings />, client);

    expect(await screen.findByText("waiting for approval")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Use recovery code" }));
    const dialog = await screen.findByRole("dialog", { name: "Use the recovery code" });
    fireEvent.change(within(dialog).getByLabelText("Recovery code"), { target: { value: "k7qf-2m9x-hd4t-w8rn-b3pz-6cj5-qa" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Recover keys" }));

    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Use the recovery code" })).not.toBeInTheDocument());
    expect(client.recoverTeam).toHaveBeenCalledWith("K7QF2M9XHD4TW8RNB3PZ6CJ5QA");
    expect(screen.getByText("owner@example.com, Owner")).toBeInTheDocument();
    expect(screen.getByText(/^online, \d+ s ago$/)).toBeInTheDocument();
  });

  it("tells an approved machine with no group key apart from one that waits for approval", async () => {
    const client = ownerClient();
    client.getTeamStatus = vi.fn(async () => memberStatus({ state: "pending_approval", grants: {} }));
    renderTeam(<Settings />, client);
    expect(await screen.findByText("approved, no group key yet")).toHaveAttribute("data-tone", "warn");
  });

  it("signs a signed-out core in with a dialog that has no invite field", async () => {
    const signedOut = memberStatus({ state: "signed_out", user: null, role: null });
    const client = makeFakeClient({
      getTeamStatus: vi.fn(async () => signedOut),
      signInTeam: vi.fn(async () => memberStatus()),
    });
    renderTeam(<Settings />, client);

    fireEvent.click(await screen.findByRole("button", { name: "Sign in" }));
    const dialog = await screen.findByRole("dialog", { name: "Sign in to the team" });
    expect(within(dialog).getByLabelText("Server")).toHaveValue("https://team.example.com");
    expect(within(dialog).queryByLabelText("Invite code")).not.toBeInTheDocument();
    expect(within(dialog).queryByLabelText(/Setup token/)).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("E-mail"), { target: { value: "bob@example.com" } });
    fireEvent.change(within(dialog).getByLabelText("Password"), { target: { value: "correct horse" } });
    fireEvent.change(within(dialog).getByLabelText(/This machine/), { target: { value: "laptop" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Sign in" }));

    await waitFor(() =>
      expect(client.signInTeam).toHaveBeenCalledWith({ email: "bob@example.com", password: "correct horse", machineName: "laptop" }),
    );
    expect(client.connectTeam).toHaveBeenCalledWith("https://team.example.com");
  });

  it("keeps the no-team Settings when the core has no team routes", async () => {
    const client = makeFakeClient({
      getTeamStatus: vi.fn(async () => {
        throw new CoreApiError(404, "Not Found");
      }),
    });
    renderTeam(<Settings />, client);
    expect(await screen.findByRole("button", { name: "Join a team" })).toBeInTheDocument();
    expect(TEAM_OFF.state).toBe("off");
  });
});
