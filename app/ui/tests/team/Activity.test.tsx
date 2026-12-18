// R304: the Activity screen of activity.svg lists events with decrypted names, filters by
// profile, user, machine, action and date, shows both times of a late event, and gives the CSV
// to owners and admins only.

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ActivityQuery } from "../../src/api/types.ts";
import { Activity } from "../../src/screens/Activity.tsx";
import { formatClock, formatDateTime } from "../../src/screens/team/teamFormat.ts";
import { makeFakeClient } from "../fakeClient.ts";
import { renderTeam } from "./renderTeam.tsx";
import { activityEvents, memberStatus, ownerStatus, teamMachines, teamMembers } from "./teamFixtures.ts";

function activityClient(status = ownerStatus()) {
  return makeFakeClient({
    getTeamStatus: vi.fn(async () => status),
    listActivity: vi.fn(async (query: ActivityQuery) => ({
      events: activityEvents().filter(
        (event) =>
          (!query.user || event.userId === query.user)
          && (!query.machine || event.machineId === query.machine)
          && (!query.action || event.action === query.action),
      ),
      cursor: null,
    })),
    activityCsvUrl: vi.fn((query: ActivityQuery) => `/api/activity.csv?${new URLSearchParams(query as Record<string, string>)}`),
  });
}

// Picks the option that shows text, as a user does, and sends its value.
function choose(label: string, text: string): void {
  const select = screen.getByLabelText(label);
  const option = within(select).getByRole<HTMLOptionElement>("option", { name: text });
  fireEvent.change(select, { target: { value: option.value } });
}

function bodyRows(): HTMLElement[] {
  return within(screen.getByRole("table")).getAllByRole("row").slice(1);
}

describe("Activity screen (R304)", () => {
  it("lists events with user, machine, action, decrypted profile name and detail", async () => {
    renderTeam(<Activity />, activityClient());

    expect(await screen.findByRole("heading", { name: "Activity" })).toBeInTheDocument();
    await waitFor(() => expect(bodyRows()).toHaveLength(5));
    const first = bodyRows()[0]!;
    expect(within(first).getByText(formatDateTime("2026-11-22T14:31:00"))).toBeInTheDocument();
    expect(within(first).getByText("alice@example.com")).toBeInTheDocument();
    expect(within(first).getByText("linux-desktop")).toBeInTheDocument();
    expect(within(first).getByText("profile.launched")).toBeInTheDocument();
    expect(within(first).getByText("Seller-DE-02")).toBeInTheDocument();
    expect(within(first).getByText("hidden, revision 18 downloaded")).toBeInTheDocument();
    expect(within(bodyRows()[1]!).getByText("user, revision 18 uploaded, 41 MB")).toBeInTheDocument();
    expect(within(bodyRows()[2]!).getByText("worker-desktop (token)")).toBeInTheDocument();
  });

  it("shows both times when an event reached the server more than 120 s late", async () => {
    renderTeam(<Activity />, activityClient());
    await waitFor(() => expect(bodyRows()).toHaveLength(5));
    const late = bodyRows()[3]!;
    expect(within(late).getByText(`sent ${formatClock("2026-11-22T14:29:00")}`)).toHaveAttribute("data-tone", "warn");
    expect(within(bodyRows()[0]!).queryByText(/^sent /)).not.toBeInTheDocument();
  });

  it("filters by user, machine and action through the core, sending the user and machine ids", async () => {
    const client = activityClient();
    renderTeam(<Activity />, client);
    await waitFor(() => expect(bodyRows()).toHaveLength(5));

    choose("Filter by user", "owner@example.com");
    await waitFor(() => expect(bodyRows()).toHaveLength(3));
    expect(client.listActivity).toHaveBeenLastCalledWith({ user: "u-owner" });

    choose("Filter by machine", "laptop");
    await waitFor(() => expect(bodyRows()).toHaveLength(2));
    choose("Filter by action", "machine.approved");
    await waitFor(() => expect(bodyRows()).toHaveLength(1));
    expect(client.listActivity).toHaveBeenLastCalledWith({
      user: "u-owner",
      machine: "m-laptop",
      action: "machine.approved",
    });
    expect(screen.getByLabelText("Filter by user")).toHaveDisplayValue("owner@example.com");
    expect(screen.getByLabelText("Filter by machine")).toHaveDisplayValue("laptop");
    expect(within(bodyRows()[0]!).getByText("alice-laptop")).toBeInTheDocument();
  });

  it("offers every member and machine of the team, also those with no loaded event", async () => {
    const client = activityClient();
    client.listTeamMembers = vi.fn(async () => teamMembers());
    client.listTeamMachines = vi.fn(async () => teamMachines());
    client.listActivity = vi.fn(async () => ({ events: activityEvents().filter((event) => event.userId === "u-owner"), cursor: null }));
    renderTeam(<Activity />, client);
    await waitFor(() => expect(bodyRows()).toHaveLength(3));

    const users = screen.getByLabelText("Filter by user");
    await waitFor(() => expect(within(users).getByRole("option", { name: "bob@example.com" })).toBeInTheDocument());
    expect(within(users).getByRole("option", { name: "alice@example.com" })).toBeInTheDocument();
    expect(within(screen.getByLabelText("Filter by machine")).getByRole("option", { name: "alice-laptop" })).toBeInTheDocument();
    choose("Filter by user", "bob@example.com");
    await waitFor(() => expect(client.listActivity).toHaveBeenLastCalledWith({ user: "u-bob" }));
  });

  it("names the target user of an account event by e-mail, not by id", async () => {
    const client = activityClient();
    client.listTeamMembers = vi.fn(async () => teamMembers());
    const base = activityEvents()[4]!;
    client.listActivity = vi.fn(async () => ({
      events: [
        { ...base, id: "r1", action: "member.role_changed" as const, detail: { targetUserId: "u-bob", oldRole: "member", newRole: "admin" } },
        { ...base, id: "r2", action: "member.joined" as const, detail: { role: "viewer", targetUserId: "4f1c2b9e-0000-4000-8000-000000000000" } },
        { ...base, id: "r3", action: "profile.launched" as const, detail: { display: "visible", revisionDownloaded: null, passwordsLeftBehind: null, cookiesQueued: 3 } },
      ],
      cursor: null,
    }));
    renderTeam(<Activity />, client);

    await waitFor(() => expect(within(bodyRows()[0]!).getByText("bob@example.com, was member, now admin")).toBeInTheDocument());
    expect(within(bodyRows()[1]!).getByText("role viewer, user 4f1c2b9e")).toBeInTheDocument();
    expect(within(bodyRows()[2]!).getByText("visible, 3 cookies queued")).toBeInTheDocument();

  });

  it("reads no member list for a member", async () => {
    const client = activityClient(memberStatus());
    renderTeam(<Activity />, client);
    await waitFor(() => expect(bodyRows()).toHaveLength(5));
    expect(client.listTeamMembers).not.toHaveBeenCalled();
    expect(client.listTeamMachines).toHaveBeenCalled();
  });

  it("filters by date range and by profile name", async () => {
    const client = activityClient();
    renderTeam(<Activity />, client);
    await waitFor(() => expect(bodyRows()).toHaveLength(5));

    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2026-11-15" } });
    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-11-22" } });
    await waitFor(() =>
      expect(client.listActivity).toHaveBeenLastCalledWith({
        from: new Date("2026-11-15T00:00:00").toISOString(),
        to: new Date("2026-11-22T23:59:59.999").toISOString(),
      }),
    );

    await waitFor(() => expect(bodyRows()).toHaveLength(5));
    fireEvent.change(screen.getByLabelText("Search profiles"), { target: { value: "seller" } });
    expect(bodyRows()).toHaveLength(2);
    expect(screen.getByText("2 events")).toBeInTheDocument();
  });

  it("gives an admin the filtered CSV", async () => {
    renderTeam(<Activity />, activityClient());
    await waitFor(() => expect(bodyRows()).toHaveLength(5));
    fireEvent.change(screen.getByLabelText("Filter by action"), { target: { value: "profile.launched" } });
    await waitFor(() => expect(bodyRows()).toHaveLength(2));
    expect(screen.getByRole("link", { name: "Download CSV" })).toHaveAttribute(
      "href",
      "/api/activity.csv?action=profile.launched",
    );
  });

  it("gives a member no CSV", async () => {
    renderTeam(<Activity />, activityClient(memberStatus()));
    await waitFor(() => expect(bodyRows()).toHaveLength(5));
    await screen.findByRole("table");
    expect(screen.queryByRole("link", { name: "Download CSV" })).not.toBeInTheDocument();
  });
});
