// The UI check of organisation spec 3.3 and the home of 2.6 (D5): the rail Tags section and
// Trash entry, the Filters menu, the filter chips, the trash with Undo, and the stored query.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { HomeHarness } from "./HomeHarness.tsx";
import { emptyHomeQuery, HOME_QUERY_KEY } from "../src/screens/profileFilter.ts";
import { makeFakeClient } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

const noop = () => undefined;

function renderHome(client = makeFakeClient()) {
  renderWithClient(
    <HomeHarness
      onNewProfile={noop}
      onImport={noop}
      onImportCsv={noop}
      onCreateSeveral={noop}
      onEditProfile={noop}
      onCheckProxy={noop}
      onSelfTest={noop}
      onTabProxies={noop}
      onWarmUp={noop}
      onWarmUpSelection={noop}
      onOpenWarmup={noop}
      onExport={noop}
      onBackups={noop}
    />,
    client,
  );
  return client;
}

function tileNames(): string[] {
  return screen.getAllByRole("article").map((tile) => tile.getAttribute("aria-label")!);
}

async function expectTiles(names: string[]) {
  await waitFor(() => expect(tileNames().sort()).toEqual([...names].sort()));
}

async function tick(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function openFilters() {
  fireEvent.click(screen.getByRole("button", { name: /^Filters/ }));
  return screen.getByRole("dialog", { name: "Filters" });
}

describe("organisation home", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("filters by tag, status and search, removes a chip, trashes with undo and restores from the trash", async () => {
    const client = renderHome();
    await expectTiles(["Shopper-US-01", "Pixel-7-UK-03", "Reseller-DE-09"]);

    const menu = openFilters();
    fireEvent.click(within(menu).getByRole("checkbox", { name: /ads/ }));
    await expectTiles(["Shopper-US-01", "Pixel-7-UK-03"]);
    fireEvent.click(within(menu).getByRole("checkbox", { name: /Warming/ }));
    await expectTiles(["Pixel-7-UK-03"]);
    expect(screen.getByRole("button", { name: "Filters 2" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Search profiles"), { target: { value: "141" } });
    await waitFor(() =>
      expect(client.listProfiles).toHaveBeenLastCalledWith({ search: "141", tag: ["t-ads"], status: ["warming"], sort: "recent" }),
    );

    const chips = screen.getByRole("group", { name: "Active filters" });
    expect(within(chips).getByText("Tag: ads")).toBeInTheDocument();
    fireEvent.click(within(chips).getByRole("button", { name: "Remove Status: Warming" }));
    await expectTiles(["Shopper-US-01", "Pixel-7-UK-03"]);
    expect(within(chips).queryByText("Status: Warming")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Actions for Pixel-7-UK-03" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to trash" }));
    expect(await screen.findByText("Moved Pixel-7-UK-03 to the trash")).toBeInTheDocument();
    await expectTiles(["Shopper-US-01"]);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(client.restoreProfile).toHaveBeenCalledWith("p-pixel");
    await expectTiles(["Shopper-US-01", "Pixel-7-UK-03"]);

    fireEvent.click(screen.getByRole("button", { name: /^Trash/ }));
    const row = await screen.findByRole("listitem", { name: "Shopper-US-03" });
    fireEvent.click(within(row).getByRole("button", { name: "Restore" }));
    expect(client.restoreProfile).toHaveBeenCalledWith("p-trashed");
    expect(await screen.findByText("The trash is empty.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^All/ }));
    await expectTiles(["Shopper-US-01", "Pixel-7-UK-03", "Shopper-US-03"]);
  });

  it("lists the tags in the rail with their counts and the trash count at the foot", async () => {
    renderHome();
    const filters = screen.getByRole("group", { name: "Profile filters" });
    const tags = await within(filters).findByRole("group", { name: "Tags" });
    expect(within(tags).getByRole("button", { name: "ads 2" })).toBeInTheDocument();
    expect(within(tags).getByRole("button", { name: "wallet 1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Trash 1" })).toBeInTheDocument();

    fireEvent.click(within(tags).getByRole("button", { name: "wallet 1" }));
    await expectTiles(["Shopper-US-01"]);
    expect(within(tags).getByRole("button", { name: "wallet 1" })).toHaveAttribute("aria-current", "true");
  });

  it("shows the facet counts in the Filters menu and filters by device, country and display", async () => {
    const client = renderHome();
    await screen.findByLabelText("Shopper-US-01");
    const menu = openFilters();

    expect(within(menu).getByRole("checkbox", { name: "Active 1" })).toBeInTheDocument();
    expect(within(menu).getByRole("button", { name: "Desktop 2" })).toBeInTheDocument();
    expect(within(menu).getByRole("button", { name: "No proxy, 1" })).toBeInTheDocument();

    fireEvent.click(within(menu).getByRole("button", { name: "Mobile 1" }));
    await expectTiles(["Pixel-7-UK-03"]);
    fireEvent.click(within(menu).getByRole("button", { name: "Mobile 1" }));
    fireEvent.click(within(menu).getByRole("button", { name: "US, 1" }));
    await expectTiles(["Shopper-US-01"]);
    fireEvent.click(within(menu).getByRole("checkbox", { name: "Hidden 0" }));
    await waitFor(() =>
      expect(client.listProfiles).toHaveBeenLastCalledWith({ country: ["US"], display: "hidden", sort: "recent" }),
    );
  });

  it("offers Clear filters when nothing matches, and Clear all keeps the search", async () => {
    renderHome();
    await screen.findByLabelText("Shopper-US-01");
    const menu = openFilters();
    fireEvent.click(within(menu).getByRole("checkbox", { name: /Retired/ }));

    expect(await screen.findByText("No profile matches the filter.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    await expectTiles(["Shopper-US-01", "Pixel-7-UK-03", "Reseller-DE-09"]);

    fireEvent.change(screen.getByLabelText("Search profiles"), { target: { value: "pixel" } });
    fireEvent.click(within(menu).getByRole("checkbox", { name: /ads/ }));
    fireEvent.click(screen.getByRole("button", { name: "Clear all" }));
    expect(screen.queryByRole("group", { name: "Active filters" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Search profiles")).toHaveValue("pixel");
  });

  it("sends the search 150 ms after the last key", async () => {
    vi.useFakeTimers();
    try {
      const client = renderHome();
      await tick(0);
      const calls = () => vi.mocked(client.listProfiles).mock.calls.length;
      const before = calls();

      const search = screen.getByLabelText("Search profiles");
      fireEvent.change(search, { target: { value: "s" } });
      await tick(100);
      fireEvent.change(search, { target: { value: "sh" } });
      await tick(100);
      expect(calls()).toBe(before);

      await tick(60);
      expect(calls()).toBe(before + 1);
      expect(client.listProfiles).toHaveBeenLastCalledWith({ search: "sh", sort: "recent" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the query in localStorage and reads it back", async () => {
    renderHome();
    await screen.findByLabelText("Shopper-US-01");
    fireEvent.change(screen.getByLabelText("Sort profiles"), { target: { value: "trust" } });
    await waitFor(() => expect(JSON.parse(window.localStorage.getItem(HOME_QUERY_KEY)!).sort).toBe("trust"));

    window.localStorage.setItem(HOME_QUERY_KEY, JSON.stringify({ ...emptyHomeQuery, tags: ["t-wallet"] }));
    const client = makeFakeClient();
    renderHome(client);
    await waitFor(() => expect(client.listProfiles).toHaveBeenCalledWith({ tag: ["t-wallet"], sort: "recent" }));
  });

  it("starts from the empty query when the stored entry is broken", async () => {
    window.localStorage.setItem(HOME_QUERY_KEY, "{broken");
    const client = renderHome();
    await screen.findByLabelText("Shopper-US-01");
    expect(client.listProfiles).toHaveBeenCalledWith({ sort: "recent" });
  });
});
