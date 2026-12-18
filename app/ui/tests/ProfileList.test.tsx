import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { HideAck, LaunchAck, ProfileSummary, ShowAck, TileStatus } from "../src/api/types.ts";
import { HomeHarness, type HomeHarnessProps } from "./HomeHarness.tsx";
import { CoreApiError } from "../src/api/client.ts";
import { fakeFacets, makeFakeClient, sampleBatch, sampleGroups, sampleProfiles } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";
import { findToast } from "./toastQueries.ts";

const noop = () => undefined;

function renderList(client = makeFakeClient(), props: Partial<HomeHarnessProps> = {}) {
  return renderWithClient(
    <HomeHarness
      onNewProfile={noop}
      onImport={noop}
      onImportCsv={noop}
      onCreateSeveral={noop}
      onEditProfile={noop}
      onCheckProxy={noop}
      onSelfTest={noop}
      onTabProxies={noop}
      onExport={noop}
      onBackups={noop}
      onWarmUp={noop}
      onWarmUpSelection={noop}
      onOpenWarmup={noop}
      {...props}
    />,
    client,
  );
}

describe("ProfileList", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("renders a tile per profile with the device line, proxy chip and trust chip", async () => {
    renderList();

    const tile = await screen.findByLabelText("Shopper-US-01");
    expect(within(tile).getByText("Windows 11, Chrome 141")).toBeInTheDocument();
    expect(within(tile).getByText("US 42 ms")).toBeInTheDocument();
    expect(within(tile).getByText("trust 98")).toBeInTheDocument();
    expect(screen.getByLabelText("Pixel-7-UK-03")).toBeInTheDocument();
  });

  it("shows a running tile with the accent ring and stops the profile", async () => {
    const client = makeFakeClient();
    renderList(client);

    const tile = await screen.findByLabelText("Shopper-US-01");
    expect(tile).toHaveClass("profile-tile-running");
    expect(within(tile).getByText("running")).toBeInTheDocument();

    const stop = within(tile).getByRole("button", { name: "Stop" });
    expect(stop).toBeEnabled();
    fireEvent.click(stop);
    expect(client.stopProfile).toHaveBeenCalledWith("p-shop");
    expect(await screen.findByText("Stopped Shopper-US-01")).toBeInTheDocument();
  });

  it("shows a hidden profile on the desktop and re-reads the list", async () => {
    const hidden = sampleProfiles().map((profile) =>
      profile.id === "p-shop" ? { ...profile, display: "hidden" as const } : profile,
    );
    const client = makeFakeClient({ listProfiles: vi.fn(async () => hidden) });
    renderList(client);

    const tile = await screen.findByLabelText("Shopper-US-01");
    expect(within(tile).getByText("Hidden")).toBeInTheDocument();
    fireEvent.click(within(tile).getByRole("button", { name: "Show" }));

    expect(client.showProfile).toHaveBeenCalledWith("p-shop");
    expect(await screen.findByText("Opened Shopper-US-01 on the desktop")).toBeInTheDocument();
    expect(client.listProfiles).toHaveBeenCalledTimes(2);
  });

  it("keeps the running state while a live show is in flight (agent-display R6)", async () => {
    const hidden = sampleProfiles().map((profile) =>
      profile.id === "p-shop" ? { ...profile, display: "hidden" as const } : profile,
    );
    let release: () => void = noop;
    const client = makeFakeClient({
      listProfiles: vi.fn(async () => hidden),
      showProfile: vi.fn(
        () =>
          new Promise<ShowAck>((resolve) => {
            release = () => resolve({ sessionId: "s", display: "visible", warnings: [], cdp: null, restarted: false });
          }),
      ),
    });
    renderList(client);
    const tile = await screen.findByLabelText("Shopper-US-01");

    fireEvent.click(within(tile).getByRole("button", { name: "Show" }));
    expect(within(tile).getByText("running")).toBeInTheDocument();
    expect(within(tile).queryByText("launching")).not.toBeInTheDocument();
    expect(within(tile).getByRole("button", { name: "Stop" })).toBeInTheDocument();

    await act(async () => {
      release();
    });
    expect(await findToast("Opened Shopper-US-01 on the desktop")).toHaveAttribute("data-tone", "ok");
  });

  it("sends one show for two clicks, and shows the launch warnings of a restart", async () => {
    const hidden = sampleProfiles().map((profile) =>
      profile.id === "p-shop" ? { ...profile, display: "hidden" as const } : profile,
    );
    let release: () => void = noop;
    const client = makeFakeClient({
      listProfiles: vi.fn(async () => hidden),
      showProfile: vi.fn(
        () =>
          new Promise<ShowAck>((resolve) => {
            release = () => resolve({ sessionId: "s", display: "visible", warnings: ["One extension did not load."], cdp: null, restarted: true });
          }),
      ),
    });
    renderList(client);
    const tile = await screen.findByLabelText("Shopper-US-01");
    fireEvent.click(within(tile).getByRole("button", { name: "Show" }));
    fireEvent.click(within(tile).getByRole("button", { name: "Show" }));
    expect(client.showProfile).toHaveBeenCalledTimes(1);
    await act(async () => {
      release();
    });
    expect(await findToast("One extension did not load.")).toHaveAttribute("data-tone", "warn");
  });

  it("says Restarted when an older engine restarts the profile to show it", async () => {
    const hidden = sampleProfiles().map((profile) =>
      profile.id === "p-shop" ? { ...profile, display: "hidden" as const } : profile,
    );
    const client = makeFakeClient({
      listProfiles: vi.fn(async () => hidden),
      showProfile: vi.fn(async () => ({ sessionId: "s", display: "visible" as const, warnings: [], cdp: null, restarted: true })),
    });
    renderList(client);
    fireEvent.click(within(await screen.findByLabelText("Shopper-US-01")).getByRole("button", { name: "Show" }));
    expect(await findToast("Restarted Shopper-US-01 on the desktop")).toHaveAttribute("data-tone", "ok");
  });

  it("hides a visible running profile from the tile menu with no launching state (agent-display R6)", async () => {
    let release: () => void = noop;
    const client = makeFakeClient({
      hideProfile: vi.fn(
        (id: string) =>
          new Promise<HideAck>((resolve) => {
            release = () => resolve({ id, display: "hidden" });
          }),
      ),
    });
    renderList(client);
    const tile = await screen.findByLabelText("Shopper-US-01");

    fireEvent.click(within(tile).getByRole("button", { name: "Actions for Shopper-US-01" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Hide" }));
    expect(client.hideProfile).toHaveBeenCalledExactlyOnceWith("p-shop");
    expect(within(tile).getByText("running")).toBeInTheDocument();
    expect(within(tile).queryByText("launching")).not.toBeInTheDocument();

    await act(async () => {
      release();
    });
    expect(await findToast("Moved Shopper-US-01 off the desktop")).toHaveAttribute("data-tone", "ok");
    expect(client.listProfiles).toHaveBeenCalledTimes(2);
  });

  it("shows the refusal of a hide as a danger toast", async () => {
    const client = makeFakeClient({
      hideProfile: vi.fn(async () => {
        throw new CoreApiError(409, "This engine cannot move a window off the desktop. Install engine 160 or later.", "engine_too_old");
      }),
    });
    renderList(client);
    const tile = await screen.findByLabelText("Shopper-US-01");
    fireEvent.click(within(tile).getByRole("button", { name: "Actions for Shopper-US-01" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Hide" }));
    expect(await findToast("This engine cannot move a window off the desktop. Install engine 160 or later.")).toHaveAttribute(
      "data-tone",
      "danger",
    );
  });

  it("shows an idle tile with a Launch control", async () => {
    renderList();

    const tile = await screen.findByLabelText("Pixel-7-UK-03");
    expect(tile).not.toHaveClass("profile-tile-running");
    expect(within(tile).getByText("idle")).toBeInTheDocument();
    expect(within(tile).getByRole("button", { name: "Launch" })).toBeInTheDocument();
  });

  it("launches an idle profile and shows the notice as a floating toast", async () => {
    const client = makeFakeClient();
    renderList(client);
    const tile = await screen.findByLabelText("Pixel-7-UK-03");

    fireEvent.click(within(tile).getByRole("button", { name: "Launch" }));

    expect(client.launchProfile).toHaveBeenCalledWith("p-pixel");
    const notice = await screen.findByText("Launched Pixel-7-UK-03");
    expect(notice.closest(".toasts")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close message" }));
    expect(screen.queryByText("Launched Pixel-7-UK-03")).toBeNull();
  });

  it("shows the launching state while the launch is in flight", async () => {
    let release: () => void = noop;
    const client = makeFakeClient({
      launchProfile: vi.fn(
        () =>
          new Promise<LaunchAck>((resolve) => {
            release = () => resolve({ sessionId: "s", display: "visible", warnings: [], cdp: null });
          }),
      ),
    });
    renderList(client);
    const tile = await screen.findByLabelText("Pixel-7-UK-03");

    fireEvent.click(within(tile).getByRole("button", { name: "Launch" }));
    expect(within(tile).getByText("launching")).toBeInTheDocument();

    await act(async () => {
      release();
    });
  });

  it("reflects a live status change from the core poll", async () => {
    vi.useFakeTimers();
    try {
      let running = false;
      const client = makeFakeClient({
        listProfiles: vi.fn(async () =>
          sampleProfiles().map((profile) =>
            profile.id === "p-pixel"
              ? { ...profile, tileStatus: (running ? "running" : "idle") as TileStatus }
              : profile,
          ),
        ),
      });
      renderList(client);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });

      const tile = screen.getByLabelText("Pixel-7-UK-03");
      expect(within(tile).getByText("idle")).toBeInTheDocument();

      running = true;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });

      expect(within(tile).getByText("running")).toBeInTheDocument();
      expect(tile).toHaveClass("profile-tile-running");
    } finally {
      vi.useRealTimers();
    }
  });

  it("sends the search to the core and draws its answer", async () => {
    const client = makeFakeClient();
    renderList(client);
    await screen.findByLabelText("Shopper-US-01");

    fireEvent.change(screen.getByLabelText("Search profiles"), { target: { value: "pixel" } });

    await waitFor(() => expect(screen.queryByLabelText("Shopper-US-01")).not.toBeInTheDocument());
    expect(screen.getByLabelText("Pixel-7-UK-03")).toBeInTheDocument();
    expect(client.listProfiles).toHaveBeenLastCalledWith({ search: "pixel", sort: "recent" });
  });

  it("filters to the running profiles from the rail", async () => {
    renderList();
    await screen.findByLabelText("Shopper-US-01");

    fireEvent.click(screen.getByRole("button", { name: /^Running/ }));

    await waitFor(() => expect(screen.queryByLabelText("Pixel-7-UK-03")).not.toBeInTheDocument());
    expect(screen.getByLabelText("Shopper-US-01")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Running" })).toBeInTheDocument();
  });

  it("sorts the tiles by name", async () => {
    renderList();
    await screen.findByLabelText("Shopper-US-01");

    expect([...screen.getByLabelText("Sort profiles").querySelectorAll("option")].map((o) => o.textContent)).toEqual([
      "Recent",
      "Name",
      "Created",
      "Status",
      "Trust score",
    ]);
    fireEvent.change(screen.getByLabelText("Sort profiles"), { target: { value: "name" } });

    await waitFor(() =>
      expect(screen.getAllByRole("article").map((tile) => tile.getAttribute("aria-label"))).toEqual([
        "Pixel-7-UK-03",
        "Reseller-DE-09",
        "Shopper-US-01",
      ]),
    );
  });

  it("warns only when the core poll fails", async () => {
    vi.useFakeTimers();
    try {
      let online = true;
      const client = makeFakeClient({
        listProfiles: vi.fn(async () => {
          if (!online) throw new Error("socket closed");
          return sampleProfiles();
        }),
      });
      renderList(client);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(screen.queryByText(/core service does not answer/)).not.toBeInTheDocument();
      expect(screen.queryByText(/MCP on/)).not.toBeInTheDocument();

      online = false;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });
      expect(screen.getByText(/core service does not answer/)).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("clones a profile from the tile menu", async () => {
    const client = makeFakeClient();
    renderList(client);
    await screen.findByLabelText("Shopper-US-01");

    fireEvent.click(screen.getByRole("button", { name: "Actions for Shopper-US-01" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Clone" }));

    expect(client.cloneProfile).toHaveBeenCalledWith("p-shop");
  });

  it("moves a profile to the trash with no confirm", async () => {
    const client = makeFakeClient();
    renderList(client);
    await screen.findByLabelText("Shopper-US-01");

    fireEvent.click(screen.getByRole("button", { name: "Actions for Shopper-US-01" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to trash" }));

    expect(client.deleteProfile).toHaveBeenCalledWith("p-shop");
    expect(await screen.findByText("Moved Shopper-US-01 to the trash")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByLabelText("Shopper-US-01")).not.toBeInTheDocument());
  });

  it("starts a backup from Back up now and shows the busy chip from the re-read", async () => {
    let busy = false;
    const client = makeFakeClient({
      listProfiles: vi.fn(async () =>
        sampleProfiles().map((profile) =>
          profile.id === "p-pixel" && busy ? { ...profile, busyOperation: "backup" as const } : profile,
        ),
      ),
    });
    vi.mocked(client.backUpProfile).mockImplementation(async (id: string) => {
      busy = true;
      return { id: "job-9", kind: "backup", profileId: id, state: "running", bytesDone: 0, bytesTotal: 1, path: null, size: null, error: null, startedAt: "", finishedAt: null };
    });
    renderList(client);
    const tile = await screen.findByLabelText("Pixel-7-UK-03");

    fireEvent.click(within(tile).getByRole("button", { name: "Actions for Pixel-7-UK-03" }));
    fireEvent.click(within(tile).getByRole("menuitem", { name: "Back up now" }));

    expect(client.backUpProfile).toHaveBeenCalledWith("p-pixel");
    expect(await within(tile).findByText("Backing up")).toBeInTheDocument();
    expect(within(tile).getByRole("button", { name: "Launch" })).toBeDisabled();
    expect(screen.getByText("Backing up Pixel-7-UK-03")).toBeInTheDocument();
  });

  it("shows the core's refusal of a backup in its own words", async () => {
    const client = makeFakeClient({
      backUpProfile: vi.fn(async () => {
        throw new CoreApiError(409, "profile p-shop is busy with a running restore", "profile_busy");
      }),
    });
    renderList(client);
    await screen.findByLabelText("Shopper-US-01");

    fireEvent.click(screen.getByRole("button", { name: "Actions for Shopper-US-01" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Back up now" }));

    expect(await screen.findByText(/profile p-shop is busy with a running restore/)).toBeInTheDocument();
  });

  it("polls every second while a tile is busy", async () => {
    vi.useFakeTimers();
    try {
      const client = makeFakeClient({
        listProfiles: vi.fn(async () =>
          sampleProfiles().map((profile) =>
            profile.id === "p-pixel" ? { ...profile, busyOperation: "export" as const } : profile,
          ),
        ),
      });
      renderList(client);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      const before = vi.mocked(client.listProfiles).mock.calls.length;

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2100);
      });

      expect(vi.mocked(client.listProfiles).mock.calls.length - before).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("raises onExport and onBackups with the profile from the tile menu", async () => {
    const onExport = vi.fn();
    const onBackups = vi.fn();
    renderList(makeFakeClient(), { onExport, onBackups });
    await screen.findByLabelText("Shopper-US-01");

    fireEvent.click(screen.getByRole("button", { name: "Actions for Shopper-US-01" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Export" }));
    fireEvent.click(screen.getByRole("button", { name: "Actions for Shopper-US-01" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Backups" }));

    expect(onExport).toHaveBeenCalledWith(expect.objectContaining({ id: "p-shop", name: "Shopper-US-01" }));
    expect(onBackups).toHaveBeenCalledWith(expect.objectContaining({ id: "p-shop", name: "Shopper-US-01" }));
  });

  it("passes Warm up and the warm-up chip through to its handlers", async () => {
    const onWarmUp = vi.fn();
    const onOpenWarmup = vi.fn();
    renderList(makeFakeClient(), { onWarmUp, onOpenWarmup });
    await screen.findByLabelText("Shopper-US-01");

    fireEvent.click(screen.getByRole("button", { name: "Actions for Shopper-US-01" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Warm up" }));
    expect(onWarmUp).toHaveBeenCalledWith("p-shop");

    const pixel = screen.getByLabelText("Pixel-7-UK-03");
    fireEvent.click(within(pixel).getByRole("button", { name: "Warm-up 2/5" }));
    expect(onOpenWarmup).toHaveBeenCalledWith("plan-1", "p-pixel");
    expect(within(screen.getByLabelText("Shopper-US-01")).queryByRole("button", { name: /Warm-up/ })).not.toBeInTheDocument();
  });

  it("calls onEditProfile from the tile menu", async () => {
    const onEdit = vi.fn();
    renderList(makeFakeClient(), { onEditProfile: onEdit });
    await screen.findByLabelText("Shopper-US-01");

    fireEvent.click(screen.getByRole("button", { name: "Actions for Shopper-US-01" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit" }));

    expect(onEdit).toHaveBeenCalledWith("p-shop");
  });

  it("shows the first-run empty state with New profile and Import", async () => {
    const onNew = vi.fn();
    const onImport = vi.fn();
    const onImportCsv = vi.fn();
    const onCreateSeveral = vi.fn();
    const client = makeFakeClient({
      listProfiles: vi.fn(async () => []),
      profileFacets: vi.fn(async () => fakeFacets([], 0)),
    });
    renderList(client, { onNewProfile: onNew, onImport, onImportCsv, onCreateSeveral });

    fireEvent.click(await screen.findByRole("button", { name: "New profile" }));
    expect(onNew).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "More ways to create" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Create several" }));
    expect(onCreateSeveral).toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Import profiles" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Profiles from CSV" }));
    expect(onImportCsv).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Import profiles" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Profile backup" }));
    expect(onImport).toHaveBeenCalled();
  });

  it("surfaces a daemon failure with a retry", async () => {
    const client = makeFakeClient({
      listProfiles: vi.fn(async () => {
        throw new Error("socket closed");
      }),
    });
    renderList(client);

    expect(await screen.findByText("socket closed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});

// Seven idle profiles in name order; tiles 3 and 5 are "blue", the rest "amber".
function sevenProfiles(): ProfileSummary[] {
  const base = sampleProfiles()[1]!;
  return [1, 2, 3, 4, 5, 6, 7].map((n) => ({
    ...base,
    id: `p-${n}`,
    name: `Tile-${n}-${n === 3 || n === 5 ? "blue" : "amber"}`,
    tileStatus: "idle" as TileStatus,
    lastLaunchedAt: null,
  }));
}

// The core runs the search (organisation D4), so the fake answers the search word.
function searchedProfiles() {
  return vi.fn(async (query?: { search?: string }) =>
    sevenProfiles().filter((profile) => !query?.search || profile.name.includes(query.search)),
  );
}

function checkbox(n: number) {
  return screen.getByRole("checkbox", { name: new RegExp(`^Select Tile-${n}-`) });
}

function checkedIds(): string[] {
  return screen
    .getAllByRole("checkbox")
    .filter((box) => (box as HTMLInputElement).checked)
    .map((box) => box.getAttribute("aria-label")!.replace("Select ", ""));
}

describe("ProfileList Multi-select (bulk-actions D13)", () => {
  it("selects the range from tile 2 to tile 6 with a shift-click", async () => {
    renderList(makeFakeClient({ listProfiles: vi.fn(async () => sevenProfiles()) }));
    await screen.findByLabelText("Tile-1-amber");

    fireEvent.click(checkbox(2));
    fireEvent.click(checkbox(6), { shiftKey: true });

    expect(checkedIds()).toHaveLength(5);
    expect(screen.getByText("5 selected")).toBeInTheDocument();
    expect(screen.getByLabelText("Tile-2-amber")).toHaveClass("profile-tile-selected");
    expect(screen.getByRole("toolbar", { name: "Selection actions" })).toBeInTheDocument();
  });

  it("drops the selected profiles that a search hides", async () => {
    renderList(makeFakeClient({ listProfiles: searchedProfiles() }));
    await screen.findByLabelText("Tile-1-amber");
    fireEvent.click(checkbox(2));
    fireEvent.click(checkbox(6), { shiftKey: true });

    fireEvent.change(screen.getByLabelText("Search profiles"), { target: { value: "amber" } });
    expect(await screen.findByText("3 selected")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Search profiles"), { target: { value: "" } });
    await screen.findByLabelText("Tile-3-blue");
    expect(checkedIds()).toEqual(["Tile-2-amber", "Tile-4-amber", "Tile-6-amber"]);
  });

  it("clears the selection on Escape and on Clear", async () => {
    renderList(makeFakeClient({ listProfiles: vi.fn(async () => sevenProfiles()) }));
    await screen.findByLabelText("Tile-1-amber");
    fireEvent.click(checkbox(1));
    expect(screen.getByText("1 selected")).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(checkedIds()).toEqual([]);
    expect(screen.queryByRole("toolbar", { name: "Selection actions" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Search profiles")).toBeVisible();

    fireEvent.click(checkbox(1));
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(checkedIds()).toEqual([]);
  });

  it("selects every shown profile with Select all N", async () => {
    renderList(makeFakeClient({ listProfiles: searchedProfiles() }));
    await screen.findByLabelText("Tile-1-amber");
    fireEvent.change(screen.getByLabelText("Search profiles"), { target: { value: "blue" } });
    await waitFor(() => expect(screen.queryByLabelText("Tile-1-amber")).not.toBeInTheDocument());
    fireEvent.click(checkbox(3));

    fireEvent.click(screen.getByRole("button", { name: "Select all 2" }));
    expect(screen.getByText("2 selected")).toBeInTheDocument();
  });

  it("drops a profile that a poll no longer lists", async () => {
    vi.useFakeTimers();
    try {
      let rows = sevenProfiles();
      renderList(makeFakeClient({ listProfiles: vi.fn(async () => rows) }));
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      fireEvent.click(checkbox(2));
      fireEvent.click(checkbox(4), { shiftKey: true });
      expect(screen.getByText("3 selected")).toBeInTheDocument();

      rows = rows.filter((profile) => profile.id !== "p-3");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });
      expect(screen.getByText("2 selected")).toBeInTheDocument();
      rows = sevenProfiles();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3000);
      });
      expect(checkedIds()).toEqual(["Tile-2-amber", "Tile-4-amber"]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("ProfileList batch toasts (home-layout 2.7)", () => {
  it("shows the batch that a bulk action starts in a batch toast (N5)", async () => {
    const client = makeFakeClient({ listProfiles: vi.fn(async () => sevenProfiles()) });
    renderList(client);
    await screen.findByLabelText("Tile-1-amber");
    fireEvent.click(checkbox(1));
    fireEvent.click(checkbox(2));

    fireEvent.click(screen.getByRole("button", { name: "Stop" }));

    expect(client.startBatch).toHaveBeenCalledWith({ action: "stop", profileIds: ["p-1", "p-2"] });
    expect(await findToast("Stopping 2 profiles")).toHaveAttribute("data-tone", "info");
    expect(client.getBatch).toHaveBeenCalledWith("b-new");
  });

  it("adopts an active batch and shows its closed toast again from the chip", async () => {
    const client = makeFakeClient({ listBatches: vi.fn(async () => [sampleBatch({ id: "b-1" })]) });
    renderList(client);

    const toast = await findToast("Launching 2 profiles");
    fireEvent.click(within(toast).getByRole("button", { name: "Close message" }));
    await waitFor(() => expect(screen.queryByText("Launching 2 profiles")).not.toBeInTheDocument());

    fireEvent.click(await screen.findByRole("button", { name: "1 batch running" }));
    expect(await findToast("Launching 2 profiles")).toBeInTheDocument();
  });

  it("shows a tag that New tag creates in the menu and the rail once a batch item ends", async () => {
    const created = { id: "t-fresh", name: "fresh", color: "#16A34A", count: 1 };
    let made = false;
    const tagsBatch = (state: "running" | "finished") =>
      sampleBatch({
        id: "b-new",
        action: "tags",
        state,
        params: { add: ["fresh"], remove: [] },
        items: [{ ...sampleBatch().items[0]!, profileId: "p-1", label: "Tile-1-amber", state: state === "finished" ? "done" : "queued" }],
      });
    const client = makeFakeClient({
      listProfiles: vi.fn(async () => sevenProfiles()),
      startBatch: vi.fn(async () => tagsBatch("running")),
      // The core creates the tag with the first item, which the second read sees as ended.
      getBatch: vi.fn(async () => (made ? tagsBatch("finished") : ((made = true), tagsBatch("running")))),
    });
    const baseTags = await client.listTags();
    vi.mocked(client.listTags).mockImplementation(async () => (made ? [...baseTags, created] : baseTags));
    renderList(client);
    await screen.findByLabelText("Tile-1-amber");
    fireEvent.click(checkbox(1));

    fireEvent.click(await screen.findByRole("button", { name: "Tags" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "New tag" }));
    fireEvent.change(screen.getByLabelText("New tag name"), { target: { value: "fresh" } });
    fireEvent.click(screen.getByRole("button", { name: "Add tag" }));

    const rail = within(screen.getByRole("group", { name: "Profile filters" })).getByRole("group", { name: "Tags" });
    expect(await within(rail).findByRole("button", { name: "fresh 1" }, { timeout: 3000 })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tags" }));
    expect(screen.getByRole("group", { name: "fresh" })).toBeInTheDocument();
  });

  it("shows a group that Move to group creates in the rail once a batch item ends", async () => {
    let ended = false;
    const moveBatch = (state: "running" | "finished") =>
      sampleBatch({ id: "b-new", action: "move", state, params: { groupName: "Fresh group" }, items: [] });
    const client = makeFakeClient({
      listProfiles: vi.fn(async () => sevenProfiles()),
      startBatch: vi.fn(async () => moveBatch("running")),
      getBatch: vi.fn(async () => (ended ? moveBatch("finished") : ((ended = true), moveBatch("running")))),
      listGroups: vi.fn(async () => [
        ...sampleGroups(),
        ...(ended ? [{ id: "g-fresh", name: "Fresh group", color: "#16A34A", isDefault: false }] : []),
      ]),
    });
    renderList(client);
    await screen.findByLabelText("Tile-1-amber");
    fireEvent.click(checkbox(1));

    fireEvent.click(screen.getByRole("button", { name: "Move to group" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "New group" }));
    fireEvent.change(screen.getByLabelText("New group name"), { target: { value: "Fresh group" } });
    fireEvent.click(screen.getByRole("button", { name: "Move" }));

    const rail = screen.getByRole("group", { name: "Profile filters" });
    expect(await within(rail).findByText("Fresh group", undefined, { timeout: 3000 })).toBeInTheDocument();
  });

  it("opens the assign proxy dialog with the selection in the shown order", async () => {
    renderList(makeFakeClient({ listProfiles: vi.fn(async () => sevenProfiles()) }));
    await screen.findByLabelText("Tile-1-amber");
    fireEvent.click(checkbox(5));
    fireEvent.click(checkbox(2));

    fireEvent.click(within(screen.getByRole("toolbar", { name: "Selection actions" })).getByRole("button", { name: "Proxy" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Proxy lines"), {
      target: { value: "203.0.113.1:8000\n203.0.113.2:8000" },
    });
    const pairs = within(within(dialog).getByRole("region", { name: "Who gets which proxy" })).getAllByRole("listitem");
    expect(pairs.map((pair) => pair.textContent)).toEqual([
      expect.stringContaining("Tile-2-amber"),
      expect.stringContaining("Tile-5-blue"),
    ]);
  });

  it("marks a group as the default and clears it from the rail", async () => {
    const client = makeFakeClient();
    renderList(client);

    const makeDefault = await screen.findByRole("button", {
      name: "Make Shopping the default group for new profiles",
    });
    fireEvent.click(makeDefault);
    expect(client.setGroupDefault).toHaveBeenCalledWith("g-shop", true);

    const clear = await screen.findByRole("button", { name: "Clear Shopping as the default group" });
    expect(clear).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Default")).toBeInTheDocument();

    fireEvent.click(clear);
    expect(client.setGroupDefault).toHaveBeenCalledWith("g-shop", false);
    await waitFor(() => expect(screen.queryByText("Default")).not.toBeInTheDocument());
  });
});
