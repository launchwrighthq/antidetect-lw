import { describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ProfileSummary, TileStatus } from "../src/api/types.ts";
import type { ProfileActions } from "../src/screens/ProfileMenu.tsx";
import { ProfileTable, type ProfileTableProps } from "../src/screens/ProfileTable.tsx";
import { ProfileTile } from "../src/screens/ProfileTile.tsx";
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
