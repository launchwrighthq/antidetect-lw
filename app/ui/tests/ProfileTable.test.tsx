import { beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ProfileSummary, TileStatus } from "../src/api/types.ts";
import type { ProfileActions } from "../src/screens/ProfileMenu.tsx";
import { ProfileTable, type ProfileTableProps } from "../src/screens/ProfileTable.tsx";
import { ProfileTile } from "../src/screens/ProfileTile.tsx";
import { TABLE_COLUMNS_KEY } from "../src/screens/tableColumns.ts";
import { sampleGroups, sampleProfiles } from "./fakeClient.ts";

const noop = () => undefined;

function actions(): ProfileActions {
  return {
    onLaunch: noop,
    onStop: noop,
    onShow: noop,
    onHide: noop,
    onRaise: noop,
    onEdit: noop,
    onClone: noop,
    onCheckProxy: noop,
    onSelfTest: noop,
    onTabProxies: noop,
    onImportCookies: noop,
    onExportCookies: noop,
    onWarmUp: noop,
    onOpenWarmup: noop,
    onExport: noop,
    onBackUp: noop,
    onBackups: noop,
    onDelete: noop,
    onMove: noop,
  };
}

function renderTable(part: Partial<ProfileTableProps> = {}) {
  const props: ProfileTableProps = {
    ...actions(),
    profiles: sampleProfiles(),
    selectedIds: new Set(),
    selecting: false,
    groups: sampleGroups(),
    currentGroupId: null,
    sort: "recent",
    onSort: noop,
    onToggle: noop,
    onToggleAll: noop,
    optimistic: {},
    ...part,
  };
  return render(<ProfileTable {...props} />);
}

function row(name: string): HTMLElement {
  return screen.getByRole("row", { name: new RegExp(name) });
}

function menuLabels(name: string): string[] {
  fireEvent.click(screen.getByRole("button", { name: `Actions for ${name}` }));
  return within(screen.getByRole("menu")).getAllByRole("menuitem").map((item) => item.textContent ?? "");
}

beforeEach(() => window.localStorage.clear());

describe("ProfileTable (home-layout V3 to V6)", () => {
  it("shows the nine columns of 2.3 in order", () => {
    renderTable();
    const heads = screen.getAllByRole("columnheader").map((head) => head.textContent);
    expect(heads).toEqual(["", "Name", "Locale", "Group", "State", "Proxy", "Device", "Trust", "Actions"]);
  });

  it("shows one row per profile with the column values", () => {
    renderTable();
    const shop = row("Shopper-US-01");
    expect(within(shop).getByTitle("Shopper-US-01")).toHaveTextContent("Shopper-US-01");
    expect(within(shop).getByText("Shopping")).toBeInTheDocument();
    expect(within(shop).getByText("running")).toBeInTheDocument();
    expect(within(shop).getByText("US 42 ms")).toBeInTheDocument();
    expect(within(shop).getByText("Windows 11, Chrome 141")).toBeInTheDocument();
    expect(within(shop).getByText("98")).toBeInTheDocument();
    expect(within(shop).getByRole("button", { name: "Stop" })).toBeInTheDocument();

    const flagged = row("Reseller-DE-09");
    expect(within(flagged).getByText("No group")).toHaveClass("table-muted");
    expect(within(flagged).getByText("proxy failed")).toBeInTheDocument();
    expect(within(flagged).getByRole("button", { name: "Launch" })).toBeInTheDocument();
  });

  it("raises the window of a running profile from its state", () => {
    const onRaise = vi.fn();
    renderTable({ onRaise });
    const shop = row("Shopper-US-01");
    fireEvent.click(within(shop).getByRole("button", { name: "running, bring the window of Shopper-US-01 to the front" }));
    expect(onRaise).toHaveBeenCalledTimes(1);
    expect(within(row("Reseller-DE-09")).queryByRole("button", { name: /bring the window/ })).not.toBeInTheDocument();
  });

  it("reads n/a for a profile with no trust score", () => {
    const profiles = sampleProfiles().map((profile) => ({ ...profile, trustScore: null }));
    renderTable({ profiles });
    expect(within(row("Pixel-7-UK-03")).getByText("n/a")).toBeInTheDocument();
  });

  it("shows the optimistic state of the list", () => {
    renderTable({ optimistic: { "p-pixel": "launching" satisfies TileStatus } });
    const pixel = row("Pixel-7-UK-03");
    const chip = within(pixel).getByText("launching");
    // Yellow while it launches, green only once it runs; the text clips in the narrow cell.
    expect(chip.closest(".chip")).toHaveAttribute("data-tone", "warn");
    expect(chip).toHaveClass("chip-text");
    expect(chip.closest(".chip")).toHaveAttribute("title", "launching");
    expect(within(pixel).getByRole("button", { name: "Stop" })).toBeInTheDocument();
  });

  it("sorts with name, status and trust from the three sort heads", () => {
    const onSort = vi.fn();
    renderTable({ onSort, sort: "trust" });
    for (const label of ["Name", "State", "Trust"]) fireEvent.click(screen.getByRole("button", { name: label }));
    expect(onSort.mock.calls).toEqual([["name"], ["status"], ["trust"]]);
    expect(screen.getByRole("columnheader", { name: "Trust" })).toHaveAttribute("aria-sort", "descending");
    expect(screen.getByRole("columnheader", { name: "Name" })).not.toHaveAttribute("aria-sort");
    expect(screen.queryByRole("button", { name: "Locale" })).not.toBeInTheDocument();
  });

  it("marks the name sort as ascending", () => {
    renderTable({ sort: "name" });
    expect(screen.getByRole("columnheader", { name: "Name" })).toHaveAttribute("aria-sort", "ascending");
  });

  it("toggles a row and passes shift on a shift-click", () => {
    const onToggle = vi.fn();
    renderTable({ onToggle });
    const box = screen.getByRole("checkbox", { name: "Select Pixel-7-UK-03" });
    fireEvent.click(box);
    fireEvent.click(box, { shiftKey: true });
    expect(onToggle.mock.calls).toEqual([
      ["p-pixel", false],
      ["p-pixel", true],
    ]);
  });

  it("shows the shared selection on the rows and the head box", () => {
    renderTable({ selectedIds: new Set(["p-pixel"]), selecting: true });
    expect(screen.getByRole("checkbox", { name: "Select Pixel-7-UK-03" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Select Shopper-US-01" })).not.toBeChecked();
    expect(row("Pixel-7-UK-03")).toHaveClass("profile-row-selected");
    const all = screen.getByRole("checkbox", { name: "Select all shown profiles" }) as HTMLInputElement;
    expect(all.checked).toBe(false);
    expect(all.indeterminate).toBe(true);
    expect(screen.getByRole("table")).toHaveClass("profile-table-selecting");
  });

  it("checks the head box when every shown profile is selected, and calls onToggleAll", () => {
    const onToggleAll = vi.fn();
    const profiles = sampleProfiles();
    renderTable({ onToggleAll, profiles, selectedIds: new Set(profiles.map((profile) => profile.id)), selecting: true });
    const all = screen.getByRole("checkbox", { name: "Select all shown profiles" });
    expect(all).toBeChecked();
    fireEvent.click(all);
    expect(onToggleAll).toHaveBeenCalledOnce();
  });

  it("lists the same menu items in the row as in the tile", () => {
    const profile: ProfileSummary = sampleProfiles()[1]!;
    renderTable({ profiles: [profile] });
    const rowItems = menuLabels(profile.name);
    cleanup();
    render(
      <ProfileTile
        {...actions()}
        profile={profile}
        status={profile.tileStatus}
        selected={false}
        selecting={false}
        onToggle={noop}
        groups={sampleGroups()}
        currentGroupId={null}
      />,
    );
    const tileItems = menuLabels(profile.name);
    expect(rowItems).toContain("Move to group");
    expect(rowItems).toEqual(tileItems);
  });

  it("moves Show of a hidden running profile into the row menu", () => {
    const profile: ProfileSummary = { ...sampleProfiles()[0]!, display: "hidden" };
    const onShow = vi.fn();
    renderTable({ profiles: [profile], onShow });
    expect(menuLabels(profile.name)[0]).toBe("Show");
    fireEvent.click(screen.getByRole("menuitem", { name: "Show" }));
    expect(onShow).toHaveBeenCalledWith(profile.id);
  });

  it("lists Hide first in the row menu of a visible running profile (agent-display R6)", () => {
    const profile: ProfileSummary = { ...sampleProfiles()[0]!, display: "visible" };
    const onHide = vi.fn();
    renderTable({ profiles: [profile], onHide });
    expect(menuLabels(profile.name).slice(0, 2)).toEqual(["Hide", "Edit"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Hide" }));
    expect(onHide).toHaveBeenCalledWith(profile.id);
  });

  it("starts a move of one profile from the row menu", () => {
    const onMove = vi.fn();
    const profile = sampleProfiles()[0]!;
    renderTable({ profiles: [profile], onMove });
    menuLabels(profile.name);
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to group" }));
    const list = screen.getByRole("menu", { name: "Move to group" });
    fireEvent.click(within(list).getByRole("menuitem", { name: /Social/ }));
    expect(onMove).toHaveBeenCalledWith(profile.id, expect.objectContaining({ groupId: "g-social" }));
  });
});

const handle = (label: string) => screen.getByRole("separator", { name: `Resize ${label}` });
// The actions head holds the open Columns menu, so its label stands for its text.
const heads = () => screen.getAllByRole("columnheader").map((head) => head.getAttribute("aria-label") ?? head.textContent);
const saved = () => JSON.parse(window.localStorage.getItem(TABLE_COLUMNS_KEY) ?? "null");

function drag(label: string, from: number, ...xs: number[]) {
  // jsdom has no pointer capture.
  handle(label).setPointerCapture = () => undefined;
  fireEvent.pointerDown(handle(label), { button: 0, pointerId: 1, clientX: from });
  for (const clientX of xs) fireEvent.pointerMove(handle(label), { pointerId: 1, clientX });
  fireEvent.pointerUp(handle(label), { pointerId: 1 });
}

function openColumns() {
  fireEvent.click(screen.getByRole("button", { name: "Columns" }));
  return within(screen.getByRole("menu", { name: "Columns" }));
}

describe("ProfileTable column widths and choice", () => {
  it("resizes a column by a drag, never below its least width, and keeps it after a remount", () => {
    const view = renderTable();
    expect(handle("Locale")).toHaveAttribute("aria-valuenow", "60");
    expect(handle("Locale")).toHaveAttribute("aria-valuemin", "48");
    expect(handle("Locale")).toHaveAttribute("aria-orientation", "vertical");

    drag("Locale", 500, 520, 540);
    expect(handle("Locale")).toHaveAttribute("aria-valuenow", "100");
    expect(document.querySelector("col.col-locale")).toHaveStyle({ width: "100px" });
    drag("Locale", 500, 300);
    expect(handle("Locale")).toHaveAttribute("aria-valuenow", "48");
    expect(saved()).toEqual({ widths: { locale: 48 }, hidden: [] });

    view.unmount();
    renderTable();
    expect(handle("Locale")).toHaveAttribute("aria-valuenow", "48");
  });

  it("changes a width by 16 px with Left and Right, sets the least width on Home, and the default on Enter or a double click", () => {
    renderTable();
    fireEvent.keyDown(handle("Group"), { key: "ArrowRight" });
    expect(handle("Group")).toHaveAttribute("aria-valuenow", "116");
    fireEvent.keyDown(handle("Group"), { key: "ArrowLeft" });
    fireEvent.keyDown(handle("Group"), { key: "ArrowLeft" });
    expect(handle("Group")).toHaveAttribute("aria-valuenow", "84");
    fireEvent.keyDown(handle("Group"), { key: "Home" });
    expect(handle("Group")).toHaveAttribute("aria-valuenow", "64");
    fireEvent.keyDown(handle("Group"), { key: "ArrowLeft" });
    expect(handle("Group")).toHaveAttribute("aria-valuenow", "64");
    fireEvent.keyDown(handle("Group"), { key: "Enter" });
    expect(handle("Group")).toHaveAttribute("aria-valuenow", "100");
    expect(saved().widths).toEqual({});

    drag("Proxy", 0, 50);
    expect(handle("Proxy")).toHaveAttribute("aria-valuenow", "158");
    fireEvent.doubleClick(handle("Proxy"));
    expect(handle("Proxy")).toHaveAttribute("aria-valuenow", "108");
  });

  it("never sorts on a drag of a sortable column, and adds the filler column once Name has a width", () => {
    const onSort = vi.fn();
    renderTable({ onSort });
    expect(document.querySelector("col.col-filler")).toBeNull();
    drag("Name", 300, 340);
    fireEvent.click(handle("Name"));
    expect(onSort).not.toHaveBeenCalled();
    // jsdom draws no layout, so Name starts from its least width.
    expect(handle("Name")).toHaveAttribute("aria-valuenow", "200");
    expect(document.querySelector("col.col-name")).toHaveStyle({ width: "200px" });
    expect(document.querySelector("col.col-filler")).not.toBeNull();
    expect(within(row("Shopper-US-01")).getAllByRole("cell").length).toBe(9);
    fireEvent.click(screen.getByRole("button", { name: "Name" }));
    expect(onSort).toHaveBeenCalledWith("name");
  });

  it("lists the optional columns in the Columns menu, and hides and shows one that stays after a remount", () => {
    const view = renderTable();
    const menu = openColumns();
    expect(menu.getAllByRole("menuitemcheckbox").map((item) => item.textContent)).toEqual([
      "Locale",
      "Group",
      "State",
      "Proxy",
      "Device",
      "Trust",
    ]);
    fireEvent.click(menu.getByRole("menuitemcheckbox", { name: "Device" }));
    expect(menu.getByRole("menuitemcheckbox", { name: "Device" })).toHaveAttribute("aria-checked", "false");
    expect(heads()).toEqual(["", "Name", "Locale", "Group", "State", "Proxy", "Trust", "Actions"]);
    expect(within(row("Shopper-US-01")).queryByText("Windows 11, Chrome 141")).not.toBeInTheDocument();
    expect(saved().hidden).toEqual(["device"]);

    view.unmount();
    renderTable();
    expect(heads()).not.toContain("Device");
    fireEvent.click(openColumns().getByRole("menuitemcheckbox", { name: "Device" }));
    expect(heads()).toContain("Device");
    expect(within(row("Shopper-US-01")).getByText("Windows 11, Chrome 141")).toBeInTheDocument();
  });

  it("closes the Columns menu on Escape and on a press outside it", () => {
    renderTable();
    openColumns();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "Columns" })).not.toBeInTheDocument();
    openColumns();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu", { name: "Columns" })).not.toBeInTheDocument();
  });

  it("brings back every column and width on Reset to default, removes the saved value and closes the menu", () => {
    renderTable();
    drag("Trust", 0, 100);
    const menu = openColumns();
    fireEvent.click(menu.getByRole("menuitemcheckbox", { name: "Group" }));
    fireEvent.click(menu.getByRole("menuitemcheckbox", { name: "Locale" }));
    expect(heads()).not.toContain("Group");
    fireEvent.click(menu.getByRole("menuitem", { name: "Reset to default" }));
    expect(screen.queryByRole("menu", { name: "Columns" })).not.toBeInTheDocument();
    expect(heads()).toEqual(["", "Name", "Locale", "Group", "State", "Proxy", "Device", "Trust", "Actions"]);
    expect(handle("Trust")).toHaveAttribute("aria-valuenow", "56");
    expect(window.localStorage.getItem(TABLE_COLUMNS_KEY)).toBeNull();
    expect(screen.getByRole("table")).toHaveClass("profile-table-narrow");
  });

  it("hides columns by width only without a saved value, and a saved table sets its own least width", () => {
    const view = renderTable();
    expect(screen.getByRole("table")).toHaveClass("profile-table-narrow");
    view.unmount();

    window.localStorage.setItem(TABLE_COLUMNS_KEY, JSON.stringify({ widths: { device: 200 }, hidden: ["trust"] }));
    renderTable();
    const table = screen.getByRole("table");
    expect(table).not.toHaveClass("profile-table-narrow");
    // 36 + 160 + 60 + 100 + 88 + 108 + 200 + 136: Name at its least width, Trust hidden.
    expect(table).toHaveStyle({ minWidth: "888px" });
  });

  it("reads a damaged saved value as the default table, and a width below its least as the least", () => {
    window.localStorage.setItem(TABLE_COLUMNS_KEY, "{not json");
    const view = renderTable();
    expect(heads()).toEqual(["", "Name", "Locale", "Group", "State", "Proxy", "Device", "Trust", "Actions"]);
    expect(screen.getByRole("table")).toHaveClass("profile-table-narrow");
    view.unmount();

    window.localStorage.setItem(TABLE_COLUMNS_KEY, JSON.stringify({ widths: { locale: 10, trust: "wide" }, hidden: [] }));
    renderTable();
    expect(handle("Locale")).toHaveAttribute("aria-valuenow", "48");
    expect(handle("Trust")).toHaveAttribute("aria-valuenow", "56");
  });
});
