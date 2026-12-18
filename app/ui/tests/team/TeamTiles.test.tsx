// R212 and R401: the tile states of home-tiles.svg and tile-checkout.svg, the takeover and
// conflict dialogs of dialogs.svg, and the actions greyed out by the role table of spec 2.5.

import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ProfileSummary, TeamStatusView } from "../../src/api/types.ts";
import { HomeHarness } from "../HomeHarness.tsx";
import { ProfileTile } from "../../src/screens/ProfileTile.tsx";
import { formatClock } from "../../src/screens/team/teamFormat.ts";
import { makeFakeClient, sampleProfiles } from "../fakeClient.ts";
import { renderTeam } from "./renderTeam.tsx";
import { boardProfiles, checkoutProfile, memberStatus, ownerStatus } from "./teamFixtures.ts";

const noop = () => undefined;

function renderTile(profile: ProfileSummary, team: TeamStatusView, onTeamAction = vi.fn()) {
  render(
    <ProfileTile
      profile={profile}
      status={profile.tileStatus}
      selected={false}
      selecting={false}
      onToggle={noop}
      onLaunch={noop}
      onStop={noop}
      onShow={noop}
      onHide={noop}
      onRaise={noop}
      onEdit={noop}
      onClone={noop}
      onCheckProxy={noop}
      onSelfTest={noop}
      onTabProxies={noop}
      onWarmUp={noop}
      onOpenWarmup={noop}
      onExport={noop}
      onBackUp={noop}
      onBackups={noop}
      onImportCookies={noop}
      onExportCookies={noop}
      onDelete={noop}
      team={team}
      onTeamAction={onTeamAction}
    />,
  );
  return { tile: screen.getByRole("article", { name: profile.name }), onTeamAction };
}

function board(id: string): ProfileSummary {
  return boardProfiles().find((profile) => profile.id === id)!;
}

function listClient(profiles: ProfileSummary[], team: TeamStatusView) {
  return makeFakeClient({
    listProfiles: vi.fn(async () => profiles),
    getTeamStatus: vi.fn(async () => team),
  });
}

const listProps = {
  onNewProfile: noop,
  onImport: noop,
  onImportCsv: noop,
  onCreateSeveral: noop,
  onEditProfile: noop,
  onCheckProxy: noop,
  onSelfTest: noop,
  onTabProxies: noop,
  onWarmUp: noop,
  onWarmUpSelection: noop,
  onOpenWarmup: noop,
  onExport: noop,
  onBackups: noop,
};

describe("team tile states (R212, home-tiles.svg)", () => {
  it("1: running here shows running, the group chip and Stop", () => {
    const { tile } = renderTile(board("p-1"), ownerStatus());
    expect(within(tile).getByText("running").closest(".chip")).toHaveAttribute("data-tone", "ok");
    expect(within(tile).getByText("Sales")).toBeInTheDocument();
    expect(within(tile).getByRole("button", { name: "Stop" })).toBeEnabled();
  });

  it("2: locked elsewhere names holder, user and time, greys Launch and offers Take over", () => {
    const { tile, onTeamAction } = renderTile(board("p-2"), ownerStatus());
    const chip = within(tile).getByText(`on linux-desktop, Alice, ${formatClock("2026-11-22T13:40:00")}`);
    expect(chip).toHaveAttribute("data-tone", "warn");
    expect(within(tile).queryByText("idle")).not.toBeInTheDocument();
    expect(within(tile).getByRole("button", { name: "Launch" })).toBeDisabled();
    fireEvent.click(within(tile).getByRole("button", { name: "Take over" }));
    expect(onTeamAction).toHaveBeenCalledWith("p-2", "takeover");
  });

  it("3: stopping shows the holder and keeps Launch greyed", () => {
    const { tile } = renderTile(board("p-3"), ownerStatus());
    expect(within(tile).getByText("stopping on linux-desktop")).toHaveAttribute("data-tone", "warn");
    expect(within(tile).getByText("Ads")).toBeInTheDocument();
    expect(within(tile).getByRole("button", { name: "Launch" })).toBeDisabled();
  });

  it("4: upload progress shows the percent and a progress bar", () => {
    const { tile } = renderTile(board("p-4"), ownerStatus());
    expect(within(tile).getByText("uploading 64%")).toBeInTheDocument();
    expect(within(tile).getByRole("progressbar", { name: "Sync progress of Support-NL-04" })).toHaveAttribute("aria-valuenow", "64");
    expect(within(tile).getByRole("button", { name: "Launch" })).toBeDisabled();
  });

  it("5: conflict replaces Launch with Resolve", () => {
    const { tile, onTeamAction } = renderTile(board("p-5"), ownerStatus());
    expect(within(tile).getByText("conflict")).toHaveAttribute("data-tone", "danger");
    expect(within(tile).queryByRole("button", { name: "Launch" })).not.toBeInTheDocument();
    fireEvent.click(within(tile).getByRole("button", { name: "Resolve" }));
    expect(onTeamAction).toHaveBeenCalledWith("p-5", "resolve");
  });

  it("6: offline shows the last contact and not on this machine, and greys Launch", () => {
    const lastContactAt = "2026-11-22T14:02:00";
    const { tile } = renderTile(board("p-6"), ownerStatus({ state: "offline", lastContactAt }));
    expect(within(tile).getByText(`offline since ${formatClock(lastContactAt)}`)).toBeInTheDocument();
    expect(within(tile).getByText("not on this machine")).toBeInTheDocument();
    expect(within(tile).getByRole("button", { name: "Launch" })).toBeDisabled();
  });

  it("a stale lock offers a force takeover", () => {
    const profile = board("p-2");
    profile.team!.lock.state = "stale";
    const { tile } = renderTile(profile, ownerStatus());
    expect(within(tile).getByText("stale, last on linux-desktop, Alice")).toBeInTheDocument();
    expect(within(tile).getByRole("button", { name: "Take over" })).toBeEnabled();
  });

  it("a stale lock of another user leaves Launch open for a member (the next acquire wins)", () => {
    const profile = board("p-2");
    profile.team!.lock.state = "stale";
    const { tile } = renderTile(profile, memberStatus());
    expect(within(tile).getByText("stale, last on linux-desktop, Alice")).toBeInTheDocument();
    expect(within(tile).getByRole("button", { name: "Launch" })).toBeEnabled();
  });

  it("a local profile in a team keeps today's tile and offers Share to team", () => {
    const { tile } = renderTile({ ...sampleProfiles()[1]!, team: null }, ownerStatus());
    expect(within(tile).getByText("idle")).toBeInTheDocument();
    expect(within(tile).getByRole("button", { name: "Launch" })).toBeEnabled();
    fireEvent.click(within(tile).getByRole("button", { name: "Actions for Pixel-7-UK-03" }));
    expect(screen.getByRole("menuitem", { name: "Share to team" })).toBeInTheDocument();
  });
});

describe("greyed actions from the role table (spec 2.5)", () => {
  it("a viewer grant greys Launch, Edit and Delete", () => {
    const profile = board("p-3");
    profile.team!.lock = { state: "free", kind: null, machineName: null, userName: null, since: null, until: null };
    const { tile } = renderTile(profile, memberStatus());
    expect(within(tile).getByRole("button", { name: "Launch" })).toBeDisabled();
    fireEvent.click(within(tile).getByRole("button", { name: "Actions for Ads-UK-03" }));
    expect(screen.getByRole("menuitem", { name: "Edit" })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: "Import cookies" })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: "Delete" })).toBeDisabled();
  });

  it("a member may launch and import cookies but not export, back up or delete", () => {
    const free = board("p-6");
    free.team!.sync = { state: "synced", localRev: 3, headRev: 3, progress: null };
    renderTile(free, memberStatus());
    const tile = screen.getByRole("article", { name: "Shopper-US-09" });
    expect(within(tile).getByRole("button", { name: "Launch" })).toBeEnabled();
    fireEvent.click(within(tile).getByRole("button", { name: "Actions for Shopper-US-09" }));
    expect(screen.getByRole("menuitem", { name: "Edit" })).toBeEnabled();
    expect(screen.getByRole("menuitem", { name: "Import cookies" })).toBeEnabled();
    for (const name of ["Export", "Back up now", "Export cookies", "Delete"]) {
      expect(screen.getByRole("menuitem", { name })).toBeDisabled();
    }
  });

  it("a member's Take over is greyed on another user's lock", () => {
    const { tile } = renderTile(board("p-2"), memberStatus());
    expect(within(tile).getByRole("button", { name: "Take over" })).toBeDisabled();
  });
});

describe("offline checkout tiles (R401, tile-checkout.svg)", () => {
  it("on its machine, offline: Launch works and Check in shows", () => {
    const { tile } = renderTile(checkoutProfile("mine"), ownerStatus({ state: "offline", lastContactAt: null }));
    expect(within(tile).getByText("checked out here until 2026-11-29")).toHaveAttribute("data-tone", "ok");
    expect(within(tile).getByText("offline")).toBeInTheDocument();
    expect(within(tile).getByRole("button", { name: "Launch" })).toBeEnabled();
    expect(within(tile).getByRole("button", { name: "Check in" })).toBeInTheDocument();
  });

  it("elsewhere, seen by an admin: locked with the end date and Cancel checkout", () => {
    const { tile, onTeamAction } = renderTile(checkoutProfile("other"), ownerStatus());
    expect(within(tile).getByText("checked out to laptop until 2026-11-29")).toHaveAttribute("data-tone", "warn");
    expect(within(tile).getByRole("button", { name: "Launch" })).toBeDisabled();
    fireEvent.click(within(tile).getByRole("button", { name: "Cancel checkout" }));
    expect(onTeamAction).toHaveBeenCalledWith("p-co", "cancel_checkout");
  });

  it("elsewhere, seen by a member: no Cancel checkout", () => {
    const { tile } = renderTile(checkoutProfile("other"), memberStatus());
    expect(within(tile).queryByRole("button", { name: "Cancel checkout" })).not.toBeInTheDocument();
  });

  it("checks in from the list and checks out for a number of days", async () => {
    const client = listClient([checkoutProfile("mine"), board("p-6")], ownerStatus());
    renderTeam(<HomeHarness {...listProps} />, client);

    fireEvent.click(await screen.findByRole("button", { name: "Check in" }));
    await waitFor(() => expect(client.checkinProfile).toHaveBeenCalledWith("p-co"));

    fireEvent.click(await screen.findByRole("button", { name: "Actions for Shopper-US-09" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Check out" }));
    const dialog = await screen.findByRole("dialog", { name: "Check out Shopper-US-09" });
    fireEvent.change(within(dialog).getByLabelText(/^Days/), { target: { value: "9" } });
    expect(within(dialog).getByRole("button", { name: "Check out" })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/^Days/), { target: { value: "5" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Check out" }));
    await waitFor(() => expect(client.checkoutProfile).toHaveBeenCalledWith("p-6", 5));
  });
});

describe("cancel checkout dialog", () => {
  it("closes after the core answers 204", async () => {
    const client = listClient([checkoutProfile("other")], ownerStatus());
    client.cancelCheckout = vi.fn(async () => undefined);
    renderTeam(<HomeHarness {...listProps} />, client);

    const tile = await screen.findByRole("article", { name: checkoutProfile("other").name });
    await waitFor(() => expect(within(tile).getByRole("button", { name: "Cancel checkout" })).toBeEnabled());
    fireEvent.click(within(tile).getByRole("button", { name: "Cancel checkout" }));
    const dialog = await screen.findByRole("dialog", { name: /^Cancel the checkout of/ });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel checkout" }));
    await waitFor(() => expect(client.cancelCheckout).toHaveBeenCalledWith("p-co"));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /^Cancel the checkout of/ })).not.toBeInTheDocument());
  });
});

describe("takeover and conflict dialogs (dialogs.svg)", () => {
  it("asks the holder to stop on a live lock", async () => {
    const client = listClient(boardProfiles(), ownerStatus());
    renderTeam(<HomeHarness {...listProps} />, client);

    const tile = await screen.findByRole("article", { name: "Seller-DE-02" });
    await waitFor(() => expect(within(tile).getByRole("button", { name: "Take over" })).toBeEnabled());
    fireEvent.click(within(tile).getByRole("button", { name: "Take over" }));
    const dialog = await screen.findByRole("dialog", { name: "Take over Seller-DE-02?" });
    expect(within(dialog).getByText(/linux-desktop runs this profile for Alice/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Ask to stop" }));
    await waitFor(() => expect(client.takeoverProfile).toHaveBeenCalledWith("p-2", false));
  });

  it("names both sides and keeps the server copy", async () => {
    const client = listClient(boardProfiles(), ownerStatus());
    renderTeam(<HomeHarness {...listProps} />, client);

    const tile = await screen.findByRole("article", { name: "Seller-DE-07" });
    await waitFor(() => expect(within(tile).getByRole("button", { name: "Resolve" })).toBeEnabled());
    fireEvent.click(within(tile).getByRole("button", { name: "Resolve" }));
    const dialog = await screen.findByRole("dialog", { name: "Seller-DE-07 has two versions" });
    expect(within(dialog).getByText(/^The server did not take the last upload from this machine\./)).toBeInTheDocument();
    const mine = within(dialog).getByRole("region", { name: "This machine" });
    expect(within(mine).getByText("laptop, bob")).toBeInTheDocument();
    expect(within(mine).getByText("38 MB")).toBeInTheDocument();
    const server = within(dialog).getByRole("region", { name: "Server" });
    expect(within(server).getByText("linux-desktop, Alice")).toBeInTheDocument();
    expect(within(server).getByText("41 MB")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Keep server" }));
    await waitFor(() => expect(client.resolveSyncConflict).toHaveBeenCalledWith("p-5", "server"));
  });
});
