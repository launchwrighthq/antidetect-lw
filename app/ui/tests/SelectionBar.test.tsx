import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { AppSettings, ProfileSummary } from "../src/api/types.ts";
import { overflowActions, SelectionBar, type OverflowAction, type SelectionBarProps } from "../src/screens/SelectionBar.tsx";
import { makeFakeClient, sampleGroups, sampleProfiles, sampleSettings, sampleTags } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

const noop = () => undefined;

function organisationSettings(): AppSettings {
  const settings = { ...sampleSettings(), trashRetentionDays: 30 };
  return settings;
}

// The settings of a core from before profile organisation, which has no trashRetentionDays.
function settingsBeforeOrganisation(): AppSettings {
  const { trashRetentionDays: _retention, ...settings } = sampleSettings();
  return settings as AppSettings;
}

function renderBar(
  client = makeFakeClient(),
  selected: ProfileSummary[] = sampleProfiles().slice(0, 2),
  onStarted: SelectionBarProps["onStarted"] = noop,
  extra: Partial<SelectionBarProps> = {},
) {
  renderWithClient(
    <SelectionBar
      selected={selected}
      shownCount={3}
      groups={sampleGroups()}
      tags={sampleTags()}
      onSelectAll={noop}
      onClear={noop}
      onAssignProxy={noop}
      onWarmUp={noop}
      onStarted={onStarted}
      onError={noop}
      {...extra}
    />,
    client,
  );
  return client;
}

function manyProfiles(count: number): ProfileSummary[] {
  const base = sampleProfiles()[1]!;
  return Array.from({ length: count }, (_, i) => ({ ...base, id: `p-${i + 1}`, name: `Shop-${i + 1}` }));
}

describe("SelectionBar", () => {
  it("shows the count, Select all N and the actions", async () => {
    renderBar();
    expect(screen.getByText("2 selected")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Select all 3" })).toBeInTheDocument();
    for (const name of ["Clear", "Launch", "Stop", "Proxy", "Move to group", "More"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
  });

  it("starts a hidden launch batch from the Launch menu and opens it", async () => {
    const onStarted = vi.fn();
    const client = renderBar(makeFakeClient(), sampleProfiles().slice(0, 2), onStarted);

    fireEvent.click(screen.getByRole("button", { name: "Launch" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Hidden" }));

    expect(client.startBatch).toHaveBeenCalledWith({
      action: "launch",
      profileIds: ["p-shop", "p-pixel"],
      params: { display: "hidden" },
    });
    await waitFor(() => expect(onStarted).toHaveBeenCalledWith(expect.objectContaining({ id: "b-new" })));
  });

  it("moves to an existing group and to a new group by name", () => {
    const client = renderBar();

    fireEvent.click(screen.getByRole("button", { name: "Move to group" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Social" }));
    expect(client.startBatch).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: "move", params: { groupId: "g-social" } }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Move to group" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "New group" }));
    fireEvent.change(screen.getByLabelText("New group name"), { target: { value: "Shop EU" } });
    fireEvent.click(screen.getByRole("button", { name: "Move" }));
    expect(client.startBatch).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: "move", params: { groupName: "Shop EU" } }),
    );
  });

  it("starts clone and self-test batches from More", () => {
    const client = renderBar();
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Clone" }));
    expect(client.startBatch).toHaveBeenLastCalledWith({ action: "clone", profileIds: ["p-shop", "p-pixel"] });

    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Self-test" }));
    expect(client.startBatch).toHaveBeenLastCalledWith({ action: "selfTest", profileIds: ["p-shop", "p-pixel"] });
  });

  it("R10 (warm-up): Warm up opens the dialog with the selected ids in the shown order", () => {
    const onWarmUp = vi.fn();
    const shown = sampleProfiles();
    renderWithClient(
      <SelectionBar
        selected={[shown[2]!, shown[0]!]}
        shownCount={3}
        groups={[]}
        onSelectAll={noop}
        onClear={noop}
        onAssignProxy={noop}
        onWarmUp={onWarmUp}
        onStarted={noop}
        onError={noop}
      />,
      makeFakeClient(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Warm up" }));
    expect(onWarmUp).toHaveBeenCalledExactlyOnceWith([shown[2]!.id, shown[0]!.id]);
  });

  it("raises onAssignProxy from Proxy", () => {
    const onAssignProxy = vi.fn();
    renderWithClient(
      <SelectionBar
        selected={sampleProfiles()}
        shownCount={3}
        groups={[]}
        onSelectAll={noop}
        onClear={noop}
        onAssignProxy={onAssignProxy}
        onWarmUp={noop}
        onStarted={noop}
        onError={noop}
      />,
      makeFakeClient(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Proxy" }));
    expect(onAssignProxy).toHaveBeenCalled();
  });

  it("closes an open menu on Escape before it clears the selection", () => {
    const onClear = vi.fn();
    renderWithClient(
      <SelectionBar
        selected={sampleProfiles()}
        shownCount={3}
        groups={[]}
        onSelectAll={noop}
        onClear={onClear}
        onAssignProxy={noop}
        onWarmUp={noop}
        onStarted={noop}
        onError={noop}
      />,
      makeFakeClient(),
    );
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(onClear).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClear).toHaveBeenCalledOnce();
  });

  it("shows a failed start through onError", async () => {
    const onError = vi.fn();
    const client = makeFakeClient({
      startBatch: vi.fn(async () => {
        throw new Error("Too many items");
      }),
    });
    renderWithClient(
      <SelectionBar
        selected={sampleProfiles()}
        shownCount={3}
        groups={[]}
        onSelectAll={noop}
        onClear={noop}
        onAssignProxy={noop}
        onWarmUp={noop}
        onStarted={noop}
        onError={onError}
      />,
      client,
    );
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(onError).toHaveBeenCalledWith("Too many items"));
  });
});

describe("SelectionBar sibling dependencies (D16)", () => {
  it("has no Tags entry without profile organisation", async () => {
    const client = renderBar(makeFakeClient({ getSettings: vi.fn(async () => settingsBeforeOrganisation()) }));
    await waitFor(() => expect(client.getSettings).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Tags" })).not.toBeInTheDocument();
  });

  it("shows the Tags entry when the settings carry trashRetentionDays", async () => {
    renderBar(makeFakeClient({ getSettings: vi.fn(async () => organisationSettings()) }));
    expect(await screen.findByRole("button", { name: "Tags" })).toBeEnabled();
  });
});

describe("SelectionBar Tags menu (D16)", () => {
  async function openTags() {
    const client = renderBar(makeFakeClient({ getSettings: vi.fn(async () => organisationSettings()) }));
    fireEvent.click(await screen.findByRole("button", { name: "Tags" }));
    return client;
  }

  it("adds a tag to the selection through a tags batch", async () => {
    const client = await openTags();
    fireEvent.click(screen.getByRole("menuitem", { name: "Add aged-2y" }));
    expect(client.startBatch).toHaveBeenCalledWith({
      action: "tags",
      profileIds: ["p-shop", "p-pixel"],
      params: { add: ["aged-2y"], remove: [] },
    });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("removes a tag from the selection through a tags batch", async () => {
    const client = await openTags();
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove ads" }));
    expect(client.startBatch).toHaveBeenCalledWith(
      expect.objectContaining({ action: "tags", params: { add: [], remove: ["ads"] } }),
    );
  });

  it("disables Add for a tag every selected profile holds and Remove for a tag none holds", async () => {
    renderBar(
      makeFakeClient({ getSettings: vi.fn(async () => organisationSettings()) }),
      sampleProfiles().slice(1, 2),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Tags" }));
    expect(screen.getByRole("menuitem", { name: "Add ads" })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: "Remove ads" })).toBeEnabled();
    expect(screen.getByRole("menuitem", { name: "Add wallet" })).toBeEnabled();
    expect(screen.getByRole("menuitem", { name: "Remove wallet" })).toBeDisabled();
  });

  it("adds a new tag by name", async () => {
    const client = await openTags();
    fireEvent.click(screen.getByRole("menuitem", { name: "New tag" }));
    fireEvent.change(screen.getByLabelText("New tag name"), { target: { value: " shop-eu " } });
    fireEvent.click(screen.getByRole("button", { name: "Add tag" }));
    expect(client.startBatch).toHaveBeenCalledWith(
      expect.objectContaining({ action: "tags", params: { add: ["shop-eu"], remove: [] } }),
    );
  });
});

describe("SelectionBar delete (D15)", () => {
  it("starts a delete batch after the permanent confirm", async () => {
    const client = renderBar(makeFakeClient({ getSettings: vi.fn(async () => settingsBeforeOrganisation()) }), manyProfiles(12));
    await waitFor(() => expect(client.getSettings).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    const confirm = screen.getByRole("button", { name: "Delete 12 permanently" });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Type 12 to confirm"), { target: { value: "12" } });
    fireEvent.click(confirm);

    expect(client.startBatch).toHaveBeenCalledWith(expect.objectContaining({ action: "delete" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("offers the trash when profile organisation is present", async () => {
    renderBar(makeFakeClient({ getSettings: vi.fn(async () => organisationSettings()) }), manyProfiles(12));
    await screen.findByRole("button", { name: "Tags" });

    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(screen.getByRole("button", { name: "Move 12 to trash" })).toBeEnabled();
  });

  it("keeps the selection when Escape closes the confirm", async () => {
    const onClear = vi.fn();
    renderWithClient(
      <SelectionBar
        selected={sampleProfiles()}
        shownCount={3}
        groups={[]}
        onSelectAll={noop}
        onClear={onClear}
        onAssignProxy={noop}
        onWarmUp={noop}
        onStarted={noop}
        onError={noop}
      />,
      makeFakeClient(),
    );
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(onClear).not.toHaveBeenCalled();
  });
});

describe("SelectionBar Move to group (home-layout G1, G2, G4)", () => {
  it("G1: Remove from group leads the menu and starts a move batch with groupId null", () => {
    const client = renderBar();
    fireEvent.click(screen.getByRole("button", { name: "Move to group" }));
    const items = screen.getAllByRole("menuitem");
    expect(items[0]).toHaveTextContent("Remove from group");

    fireEvent.click(items[0]!);
    expect(client.startBatch).toHaveBeenCalledWith({
      action: "move",
      profileIds: ["p-shop", "p-pixel"],
      params: { groupId: null },
    });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("G1: has no Remove from group when no selected profile has a group", () => {
    const flagged = sampleProfiles().find((profile) => profile.groupId === null)!;
    renderBar(makeFakeClient(), [flagged]);
    fireEvent.click(screen.getByRole("button", { name: "Move to group" }));
    expect(screen.getByRole("menuitem", { name: "Social" })).toBeEnabled();
    expect(screen.queryByRole("menuitem", { name: "Remove from group" })).not.toBeInTheDocument();
  });

  it("G2: disables the current group and marks it current", () => {
    const client = renderBar(makeFakeClient(), sampleProfiles().slice(0, 1), noop, { currentGroupId: "g-shop" });
    fireEvent.click(screen.getByRole("button", { name: "Move to group" }));
    const current = screen.getByRole("menuitem", { name: /Shopping/ });
    expect(current).toBeDisabled();
    expect(current).toHaveTextContent("current");
    fireEvent.click(current);
    expect(client.startBatch).not.toHaveBeenCalled();
    expect(screen.getByRole("menuitem", { name: "Social" })).toBeEnabled();
  });

  it("G4: hands the groups from before the move to onStarted", async () => {
    const onStarted = vi.fn();
    renderBar(makeFakeClient(), sampleProfiles().slice(0, 3), onStarted);
    fireEvent.click(screen.getByRole("button", { name: "Move to group" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Social" }));
    await waitFor(() =>
      expect(onStarted).toHaveBeenCalledWith(expect.objectContaining({ id: "b-new" }), [
        { groupId: "g-shop", profileIds: ["p-shop"] },
        { groupId: "g-social", profileIds: ["p-pixel"] },
        { groupId: null, profileIds: ["p-flagged"] },
      ]),
    );
  });

  it("passes no undo plan for a batch that is not a move", async () => {
    const onStarted = vi.fn();
    renderBar(makeFakeClient(), sampleProfiles().slice(0, 2), onStarted);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await waitFor(() => expect(onStarted).toHaveBeenCalledOnce());
    expect(onStarted.mock.calls[0]).toEqual([expect.objectContaining({ id: "b-new" })]);
  });
});

describe("overflowActions (home-layout M3)", () => {
  const all = (width: number) =>
    new Map<OverflowAction, number>([
      ["proxy", width],
      ["move", width],
      ["tags", width],
      ["warmUp", width],
    ]);

  it("moves nothing when every action fits", () => {
    expect(overflowActions(400, all(100))).toEqual([]);
  });

  it("moves Warm up, Tags, Proxy, then Move to group as the room shrinks", () => {
    expect(overflowActions(399, all(100))).toEqual(["warmUp"]);
    expect(overflowActions(250, all(100))).toEqual(["warmUp", "tags"]);
    expect(overflowActions(150, all(100))).toEqual(["warmUp", "tags", "proxy"]);
    expect(overflowActions(0, all(100))).toEqual(["warmUp", "tags", "proxy", "move"]);
  });

  it("skips an action the bar does not show", () => {
    const widths = all(100);
    widths.delete("tags");
    expect(overflowActions(150, widths)).toEqual(["warmUp", "proxy"]);
  });
});

describe("SelectionBar overflow (home-layout M3)", () => {
  afterEach(() => vi.restoreAllMocks());

  // jsdom lays out nothing. Here every item is 100 px wide and the bar is `barWidth` px. The six
  // fixed items (count, Select all, Clear, Launch, Stop, More) take 600 px.
  function layOut(barWidth: number) {
    vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(barWidth);
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 32));
  }

  it("moves Warm up and Tags into More and keeps Proxy and Move to group", async () => {
    layOut(800);
    renderBar(makeFakeClient({ getSettings: vi.fn(async () => organisationSettings()) }));
    await waitFor(() => expect(screen.getByRole("button", { name: "More" })).toBeInTheDocument());
    // Tags shows once the settings arrive, then leaves for More.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.queryByRole("button", { name: "Tags" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Warm up" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Proxy" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Move to group" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "More" }));
    const labels = screen.getAllByRole("menuitem").map((item) => item.textContent);
    expect(labels).toEqual(["Tags", "Warm up", "Clone", "Self-test", "Delete"]);
  });

  it("opens a moved menu inside More and starts its batch", async () => {
    layOut(600);
    const client = renderBar();
    await waitFor(() => expect(screen.queryByRole("button", { name: "Move to group" })).not.toBeInTheDocument());

    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Proxy",
      "Move to group",
      "Tags",
      "Warm up",
      "Clone",
      "Self-test",
      "Delete",
    ]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to group" }));
    expect(screen.queryByRole("menuitem", { name: "Clone" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove from group" }));
    expect(client.startBatch).toHaveBeenCalledWith(expect.objectContaining({ action: "move", params: { groupId: null } }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("raises Warm up from More with the selected ids", async () => {
    layOut(800);
    const onWarmUp = vi.fn();
    renderBar(makeFakeClient(), sampleProfiles().slice(0, 2), noop, { onWarmUp });
    await waitFor(() => expect(screen.queryByRole("button", { name: "Warm up" })).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Warm up" }));
    expect(onWarmUp).toHaveBeenCalledExactlyOnceWith(["p-shop", "p-pixel"]);
  });
});
