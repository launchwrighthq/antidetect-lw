import { describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { ProfileSummary, TileStatus } from "../src/api/types.ts";
import { ProfileMenu, type OverflowItem, type ProfileActions } from "../src/screens/ProfileMenu.tsx";
import { sampleGroups, sampleProfiles } from "./fakeClient.ts";

const noop = () => undefined;

function actions(onMove: ProfileActions["onMove"] = noop): ProfileActions {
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
    onMove,
  };
}

function renderMenu(
  profile: ProfileSummary,
  options: {
    onMove?: ProfileActions["onMove"];
    onTabProxies?: ProfileActions["onTabProxies"];
    onHide?: ProfileActions["onHide"];
    status?: TileStatus;
    currentGroupId?: string | null;
    overflow?: OverflowItem[];
  } = {},
) {
  render(
    <ProfileMenu
      profile={profile}
      status={options.status ?? "idle"}
      groups={sampleGroups()}
      currentGroupId={options.currentGroupId ?? null}
      actions={{ ...actions(options.onMove), onTabProxies: options.onTabProxies ?? noop, onHide: options.onHide ?? noop }}
      overflow={options.overflow}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: `Actions for ${profile.name}` }));
}

function openMove() {
  fireEvent.click(screen.getByRole("menuitem", { name: "Move to group" }));
  return screen.getByRole("menu", { name: "Move to group" });
}

const grouped = () => sampleProfiles()[0]!;
const ungrouped = () => sampleProfiles().find((profile) => profile.groupId === null)!;

describe("ProfileMenu (home-layout V6, G3)", () => {
  it("lists every item of the tile menu with Move to group after Clone", () => {
    renderMenu(grouped());
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Edit",
      "Clone",
      "Move to group",
      "Check proxy",
      "Self-test",
      "Warm up",
      "Export",
      "Back up now",
      "Backups",
      "Import cookies",
      "Export cookies",
      "Move to trash",
    ]);
  });

  it("has Tab proxies after Check proxy for a running profile only (tab-and-domain-proxy 2.10)", () => {
    const onTabProxies = vi.fn();
    renderMenu(grouped(), { status: "running", onTabProxies });
    const labels = screen.getAllByRole("menuitem").map((item) => item.textContent);
    expect(labels[labels.indexOf("Check proxy") + 1]).toBe("Tab proxies");
    fireEvent.click(screen.getByRole("menuitem", { name: "Tab proxies" }));
    expect(onTabProxies).toHaveBeenCalledExactlyOnceWith("p-shop");
  });

  it("lists the foot buttons that do not fit first", () => {
    const onSelect = vi.fn();
    renderMenu(grouped(), { overflow: [{ key: "show", label: "Show", danger: false, disabled: false, onSelect }] });
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent).slice(0, 2)).toEqual(["Show", "Edit"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Show" }));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("lists Hide first for a visible running profile and raises onHide (agent-display R6)", () => {
    const onHide = vi.fn();
    const profile = { ...grouped(), display: "visible" as const };
    renderMenu(profile, { status: "running", onHide });
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent).slice(0, 2)).toEqual(["Hide", "Edit"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Hide" }));
    expect(onHide).toHaveBeenCalledExactlyOnceWith(profile.id);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("leaves Hide out for a hidden, a launching and an idle profile", () => {
    const cases: [ProfileSummary["display"], TileStatus][] = [
      ["hidden", "running"],
      ["visible", "launching"],
      [null, "idle"],
    ];
    for (const [display, status] of cases) {
      cleanup();
      renderMenu({ ...grouped(), display }, { status });
      expect(screen.queryByRole("menuitem", { name: "Hide" })).not.toBeInTheDocument();
    }
  });

  it("opens the group list with Remove from group for a profile in a group", () => {
    renderMenu(grouped());
    const trigger = screen.getByRole("menuitem", { name: "Move to group" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    const list = openMove();
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const labels = within(list).getAllByRole("menuitem").map((item) => item.textContent);
    expect(labels[0]).toBe("Remove from group");
    expect(labels).toContain("Social");
    expect(labels.at(-1)).toBe("New group");
  });

  it("leaves Remove from group out for a profile with no group", () => {
    renderMenu(ungrouped());
    expect(within(openMove()).queryByRole("menuitem", { name: "Remove from group" })).not.toBeInTheDocument();
  });

  it("disables the current group", () => {
    renderMenu(grouped(), { currentGroupId: "g-shop" });
    expect(within(openMove()).getByRole("menuitem", { name: /Shopping/ })).toBeDisabled();
  });

  it("calls onMove with the group id and closes the menu", () => {
    const onMove = vi.fn();
    renderMenu(grouped(), { onMove });
    fireEvent.click(within(openMove()).getByRole("menuitem", { name: "Social" }));
    expect(onMove).toHaveBeenCalledExactlyOnceWith("p-shop", { groupId: "g-social" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("calls onMove with a null group for Remove from group", () => {
    const onMove = vi.fn();
    renderMenu(grouped(), { onMove });
    fireEvent.click(within(openMove()).getByRole("menuitem", { name: "Remove from group" }));
    expect(onMove).toHaveBeenCalledExactlyOnceWith("p-shop", { groupId: null });
  });

  it("calls onMove with the name of a new group", () => {
    const onMove = vi.fn();
    renderMenu(grouped(), { onMove });
    const list = openMove();
    fireEvent.click(within(list).getByRole("menuitem", { name: "New group" }));
    fireEvent.change(within(list).getByRole("textbox", { name: "New group name" }), { target: { value: " Travel " } });
    fireEvent.click(within(list).getByRole("button", { name: "Move" }));
    expect(onMove).toHaveBeenCalledExactlyOnceWith("p-shop", { groupName: "Travel" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("closes the group list with the menu on a click outside", () => {
    renderMenu(grouped());
    openMove();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});
