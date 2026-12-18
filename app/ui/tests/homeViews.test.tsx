// The home of home-layout spec 2.3 to 2.7: the "View switch" and "Table parity" checks of 3.3,
// V4 head sort, G3 and G4 from the tile menu, the N6 toasts of the home writes, M1 (no batch
// panel) and the M2 head rules. Two BatchToast cases of the deleted panel tests close the file.

import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { BatchDto, BatchItemDto, BatchItemState, StartBatchRequest } from "../src/api/types.ts";
import { BatchToast } from "../src/screens/BatchToast.tsx";
import { resultText } from "../src/screens/batchToastText.ts";
import { HOME_VIEW_KEY } from "../src/screens/homeView.ts";
import { emptyHomeQuery, HOME_QUERY_KEY } from "../src/screens/profileFilter.ts";
import { HomeHarness } from "./HomeHarness.tsx";
import { makeFakeClient, sampleBatch, sampleProfiles } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";
import { findToast } from "./toastQueries.ts";

const noop = () => undefined;

function home(client = makeFakeClient(), openBatchId: string | null = null) {
  const view = renderWithClient(
    <HomeHarness
      openBatchId={openBatchId}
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
  return { client, view };
}

const NAMES = new Map(sampleProfiles().map((profile) => [profile.id, profile.name]));

function idOf(name: string): string {
  const found = sampleProfiles().find((profile) => profile.name === name);
  if (!found) throw new Error(`No sample profile is named ${name}`);
  return found.id;
}

function item(seq: number, state: BatchItemState, extra: Partial<BatchItemDto> = {}): BatchItemDto {
  return {
    seq,
    profileId: `p-${seq}`,
    row: null,
    label: `Shopper-US-${String(seq).padStart(2, "0")}`,
    state,
    code: null,
    message: null,
    resultProfileId: null,
    proxy: null,
    ...extra,
  };
}

// A core whose batches end at once with every item done.
function endingClient() {
  const batches: Record<string, BatchDto> = {};
  let started = 0;
  return makeFakeClient({
    startBatch: vi.fn(async (request: StartBatchRequest) => {
      const batch = sampleBatch({
        id: `b-${++started}`,
        action: request.action,
        state: "finished",
        finishedAt: "2026-12-14T10:00:00Z",
        params: request.params ?? {},
        items: (request.profileIds ?? []).map((id, at) => item(at + 1, "done", { profileId: id, label: NAMES.get(id) ?? id })),
      });
      batches[batch.id] = batch;
      return batch;
    }),
    getBatch: vi.fn(async (id: string) => batches[id] ?? sampleBatch({ id })),
  });
}

function openMove(name: string) {
  fireEvent.click(screen.getByRole("button", { name: `Actions for ${name}` }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Move to group" }));
  return screen.getByRole("menu", { name: "Move to group" });
}

function viewButton(name: "Grid view" | "Table view") {
  // The toolbar hides while a selection exists, and the selection bar then holds the switch (2.3).
  return screen.getByRole("button", { name });
}

beforeEach(() => {
  window.localStorage.clear();
});

describe("View switch (V1, V2)", () => {
  it("ends the toolbar with Grid and Table, shows the table on Table, keeps it after a remount, and shows the grid after a cleared storage", async () => {
    const first = home();
    await screen.findByLabelText("Shopper-US-01");
    const toolbar = document.querySelector(".list-toolbar")!;
    expect(toolbar.lastElementChild).toBe(screen.getByRole("group", { name: "View" }));
    expect(viewButton("Grid view")).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(viewButton("Table view"));
    expect(screen.getByRole("table", { name: "Profiles" })).toBeInTheDocument();
    expect(screen.queryAllByRole("article")).toHaveLength(0);
    expect(viewButton("Table view")).toHaveAttribute("aria-pressed", "true");
    expect(window.localStorage.getItem(HOME_VIEW_KEY)).toBe("table");
    first.view.unmount();

    const second = home();
    expect(await screen.findByRole("table", { name: "Profiles" })).toBeInTheDocument();
    second.view.unmount();

    window.localStorage.clear();
    home();
    expect(await screen.findByLabelText("Shopper-US-01")).toHaveClass("profile-tile");
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });

  it("reads an unknown stored view as the grid", async () => {
    window.localStorage.setItem(HOME_VIEW_KEY, "list");
    home();
    expect(await screen.findByLabelText("Shopper-US-01")).toHaveClass("profile-tile");
  });
});

describe("Table parity (V5)", () => {
  it("shows a selection made in the table in the grid after a switch", async () => {
    window.localStorage.setItem(HOME_VIEW_KEY, "table");
    home();
    await screen.findByRole("table", { name: "Profiles" });

    fireEvent.click(screen.getByRole("checkbox", { name: "Select Shopper-US-01" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Reseller-DE-09" }));
    expect(screen.getByText("2 selected")).toBeInTheDocument();

    fireEvent.click(viewButton("Grid view"));
    expect(screen.getByLabelText("Shopper-US-01")).toHaveClass("profile-tile-selected");
    expect(screen.getByLabelText("Reseller-DE-09")).toHaveClass("profile-tile-selected");
    expect(screen.getByLabelText("Pixel-7-UK-03")).not.toHaveClass("profile-tile-selected");
    expect(screen.getByText("2 selected")).toBeInTheDocument();
  });

  it("selects a range with a shift-click in the table and clears it on Escape", async () => {
    window.localStorage.setItem(HOME_VIEW_KEY, "table");
    home();
    const table = await screen.findByRole("table", { name: "Profiles" });
    const boxes = within(table).getAllByRole("checkbox").slice(1);

    fireEvent.click(boxes[0]!);
    fireEvent.click(boxes[2]!, { shiftKey: true });
    expect(screen.getByText("3 selected")).toBeInTheDocument();
    expect(within(table).getByRole("checkbox", { name: "Select all shown profiles" })).toBeChecked();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByText(/selected$/)).not.toBeInTheDocument();
    expect(boxes.every((box) => !(box as HTMLInputElement).checked)).toBe(true);
  });
});

describe("Head sort (V4)", () => {
  it("sorts by name, trust and status from the table head, and the Sort select follows", async () => {
    window.localStorage.setItem(HOME_VIEW_KEY, "table");
    const { client } = home();
    await screen.findByRole("table", { name: "Profiles" });

    for (const [head, sort] of [
      ["Name", "name"],
      ["Trust", "trust"],
      ["State", "status"],
    ] as const) {
      fireEvent.click(screen.getByRole("button", { name: head }));
      expect(screen.getByLabelText("Sort profiles")).toHaveValue(sort);
      await waitFor(() => expect(client.listProfiles).toHaveBeenLastCalledWith({ sort }));
      expect(screen.getByRole("columnheader", { name: head })).toHaveAttribute("aria-sort");
    }
  });
});

describe("Move from the tile menu (G2, G3, G4)", () => {
  it("moves one profile to a group, shows the move toast, and Undo moves it back", async () => {
    const client = endingClient();
    home(client);
    await screen.findByLabelText("Shopper-US-01");

    fireEvent.click(within(openMove("Shopper-US-01")).getByRole("menuitem", { name: "Social" }));

    expect(client.startBatch).toHaveBeenCalledWith({ action: "move", profileIds: ["p-shop"], params: { groupId: "g-social" } });
    const toast = await findToast("Moved Shopper-US-01 to Social");
    expect(toast).toHaveAttribute("data-tone", "ok");

    fireEvent.click(await within(toast).findByRole("button", { name: "Undo" }));
    expect(client.startBatch).toHaveBeenLastCalledWith({ action: "move", profileIds: ["p-shop"], params: { groupId: "g-shop" } });
  });

  it("removes one profile from its group", async () => {
    const client = endingClient();
    home(client);
    await screen.findByLabelText("Shopper-US-01");

    fireEvent.click(within(openMove("Shopper-US-01")).getByRole("menuitem", { name: "Remove from group" }));

    expect(client.startBatch).toHaveBeenCalledWith({ action: "move", profileIds: ["p-shop"], params: { groupId: null } });
    expect(await findToast("Moved Shopper-US-01 out of Shopping")).toBeInTheDocument();
  });

  it("moves one profile to a new group", async () => {
    const client = endingClient();
    home(client);
    await screen.findByLabelText("Reseller-DE-09");

    const menu = openMove("Reseller-DE-09");
    expect(within(menu).queryByRole("menuitem", { name: "Remove from group" })).not.toBeInTheDocument();
    fireEvent.click(within(menu).getByRole("menuitem", { name: "New group" }));
    fireEvent.change(screen.getByLabelText("New group name"), { target: { value: "Fresh" } });
    fireEvent.click(screen.getByRole("button", { name: "Move" }));

    expect(client.startBatch).toHaveBeenCalledWith({ action: "move", profileIds: [idOf("Reseller-DE-09")], params: { groupName: "Fresh" } });
  });

  it("moves one profile from the table row menu", async () => {
    window.localStorage.setItem(HOME_VIEW_KEY, "table");
    const client = endingClient();
    home(client);
    await screen.findByRole("table", { name: "Profiles" });

    fireEvent.click(within(openMove("Pixel-7-UK-03")).getByRole("menuitem", { name: "Shopping" }));

    expect(client.startBatch).toHaveBeenCalledWith({ action: "move", profileIds: ["p-pixel"], params: { groupId: "g-shop" } });
  });

  it("disables the current group in a group view", async () => {
    window.localStorage.setItem(HOME_QUERY_KEY, JSON.stringify({ ...emptyHomeQuery, groupId: "g-shop" }));
    home();
    await screen.findByLabelText("Shopper-US-01");

    expect(within(openMove("Shopper-US-01")).getByRole("menuitem", { name: /Shopping/ })).toBeDisabled();
  });
});

describe("Toasts of the home writes (N1, N6)", () => {
  it("reports launch, stop and clone with the texts of table 2.7", async () => {
    const { client } = home();
    await screen.findByLabelText("Pixel-7-UK-03");

    fireEvent.click(within(screen.getByLabelText("Pixel-7-UK-03")).getByRole("button", { name: "Launch" }));
    expect(await findToast("Launched Pixel-7-UK-03")).toHaveAttribute("data-tone", "ok");

    fireEvent.click(within(screen.getByLabelText("Shopper-US-01")).getByRole("button", { name: "Stop" }));
    expect(await findToast("Stopped Shopper-US-01")).toHaveAttribute("data-tone", "ok");

    fireEvent.click(screen.getByRole("button", { name: "Actions for Shopper-US-01" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Clone" }));
    expect(client.cloneProfile).toHaveBeenCalledWith("p-shop");
    expect(await findToast("Cloned Shopper-US-01")).toHaveAttribute("data-tone", "ok");
  });

  it("trashes with Undo, which restores", async () => {
    const { client } = home();
    await screen.findByLabelText("Shopper-US-01");

    fireEvent.click(screen.getByRole("button", { name: "Actions for Shopper-US-01" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to trash" }));
    const toast = await findToast("Moved Shopper-US-01 to the trash");
    fireEvent.click(within(toast).getByRole("button", { name: "Undo" }));

    expect(client.restoreProfile).toHaveBeenCalledWith("p-shop");
    expect(await findToast("Restored Shopper-US-01")).toBeInTheDocument();
    expect(screen.queryByText("Moved Shopper-US-01 to the trash")).not.toBeInTheDocument();
  });

  it("reports a restore and a delete for good from the trash", async () => {
    home();
    await screen.findByLabelText("Shopper-US-01");
    fireEvent.click(screen.getByRole("button", { name: /^Trash/ }));

    const row = await screen.findByRole("listitem", { name: "Shopper-US-03" });
    fireEvent.click(within(row).getByRole("button", { name: "Delete forever" }));
    fireEvent.click(within(row).getByRole("button", { name: "Delete forever" }));
    expect(await findToast("Deleted Shopper-US-03")).toHaveAttribute("data-tone", "ok");
  });

  it("restores from the trash with a toast", async () => {
    home();
    await screen.findByLabelText("Shopper-US-01");
    fireEvent.click(screen.getByRole("button", { name: /^Trash/ }));

    const row = await screen.findByRole("listitem", { name: "Shopper-US-03" });
    fireEvent.click(within(row).getByRole("button", { name: "Restore" }));
    expect(await findToast("Restored Shopper-US-03")).toHaveAttribute("data-tone", "ok");
  });

  it("shows a failed write as a danger toast with the core message", async () => {
    const client = makeFakeClient({ cloneProfile: vi.fn(async () => Promise.reject(new Error("disk full"))) });
    home(client);
    await screen.findByLabelText("Shopper-US-01");

    fireEvent.click(screen.getByRole("button", { name: "Actions for Shopper-US-01" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Clone" }));
    expect(await findToast("disk full")).toHaveAttribute("data-tone", "danger");
  });

  it("shows the launch warnings as a warn toast", async () => {
    const client = makeFakeClient({
      launchProfile: vi.fn(async () => ({ sessionId: "s", display: "visible" as const, warnings: ["No proxy set."], cdp: null })),
    });
    home(client);
    await screen.findByLabelText("Pixel-7-UK-03");

    fireEvent.click(within(screen.getByLabelText("Pixel-7-UK-03")).getByRole("button", { name: "Launch" }));
    expect(await findToast("No proxy set.")).toHaveAttribute("data-tone", "warn");
  });
});

describe("No batch panel (M1)", () => {
  it("draws no batch panel and keeps one list column while a batch runs", async () => {
    const { client } = home();
    await screen.findByLabelText("Shopper-US-01");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select Shopper-US-01" }));
    fireEvent.click(within(screen.getByRole("toolbar", { name: "Selection actions" })).getByRole("button", { name: "Stop" }));

    await findToast("Stopping 2 profiles");
    expect(client.startBatch).toHaveBeenCalled();
    expect(screen.queryByRole("complementary", { name: "Batch progress" })).not.toBeInTheDocument();
    const batchParts = [...document.querySelectorAll('[class^="batch-"]:not(.batch-chip)')];
    expect(batchParts.length).toBeGreaterThan(0);
    expect(batchParts.every((part) => part.closest(".toasts") !== null)).toBe(true);
    expect(document.querySelector(".profile-list")!.className).toBe("profile-list");
  });

  it("shows the batch toast of a batch that App starts (openBatchId)", async () => {
    const created = sampleBatch({ id: "b-created", action: "createMany", params: {} });
    const client = makeFakeClient({ getBatch: vi.fn(async () => created) });
    home(client, "b-created");

    expect(await findToast("Creating 2 profiles")).toHaveAttribute("data-tone", "info");
    expect(client.getBatch).toHaveBeenCalledWith("b-created");
  });
});

describe("BatchToast cases of the panel tests", () => {
  async function renderBatch(batch: BatchDto) {
    renderWithClient(
      <BatchToast
        batchId={batch.id}
        initial={null}
        resultText={(shown) => resultText(shown, { groupName: () => undefined })}
        onBatch={noop}
        onStarted={noop}
      />,
      makeFakeClient({ getBatch: vi.fn(async () => batch) }),
    );
    await act(async () => undefined);
  }

  it("offers Stop launched and no Retry failed after a cancelled launch", async () => {
    await renderBatch(sampleBatch({ id: "b-cx", state: "cancelled", items: [item(1, "done"), item(2, "cancelled")] }));

    expect(await screen.findByRole("button", { name: "Stop launched" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry failed" })).not.toBeInTheDocument();
  });

  it("names the fix of interrupted CSV rows and offers no retry", async () => {
    await renderBatch(
      sampleBatch({
        id: "b-csv-int",
        action: "createFromCsv",
        state: "interrupted",
        params: {},
        items: [item(1, "done", { profileId: null, row: 2 }), item(2, "interrupted", { profileId: null, row: 3 })],
      }),
    );

    expect(await screen.findByText("Fix these rows in the file, then import them again.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry failed" })).not.toBeInTheDocument();
  });
});

// The stylesheets load in the order of main.tsx: App pulls in selection.css, then styles.css.
describe("Home layout rules (M2)", () => {
  beforeAll(() => {
    for (const path of ["../src/screens/selection.css", "../src/styles.css"]) {
      const style = document.createElement("style");
      style.textContent = readFileSync(new URL(path, import.meta.url), "utf8");
      document.head.append(style);
    }
  });

  function element(tag: string, className: string, parent: HTMLElement = document.body): HTMLElement {
    const node = document.createElement(tag);
    node.className = className;
    parent.append(node);
    return node;
  }

  it("gives the head title the ellipsis and keeps the head actions at their width", () => {
    const head = element("header", "list-head");
    const title = element("h1", "", head);
    const actions = element("div", "list-actions", head);

    expect(getComputedStyle(head).flexWrap).not.toBe("wrap");
    expect(getComputedStyle(title).textOverflow).toBe("ellipsis");
    expect(getComputedStyle(title).whiteSpace).toBe("nowrap");
    expect(getComputedStyle(title).minWidth).toBe("0px");
    expect(getComputedStyle(actions).flexShrink).toBe("0");
  });

  it("hides the search row while the selection bar shows, and keeps the bar height", () => {
    const block = element("div", "list-toolbar-block");
    block.hidden = true;
    const bar = element("div", "selection-bar");

    expect(getComputedStyle(block).display).toBe("none");
    expect(getComputedStyle(bar).flexShrink).toBe("0");
  });
});
