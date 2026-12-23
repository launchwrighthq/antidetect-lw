import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ProfileBarState } from "@antidetect/contracts";
import { CoreApiError } from "../src/api/client.ts";
import { sampleProfileBar } from "./fakeClient.ts";
import {
  COLUMN,
  findTab,
  renderBar,
  RUNNING,
  STRIP,
  stubLayout,
  stubPointerCapture,
  stubStrip,
  unstubLayout,
} from "./ProfileBarHarness.tsx";

beforeEach(() => stubPointerCapture());
afterEach(() => unstubLayout());

const IN_ORDER = ["shopper-gb-01", "shopper-pl-02", "store-admin"];

function running(...ids: string[]): ProfileBarState["tabs"] {
  return ids.map((id) => ({ id, state: "running" as const }));
}

function tabNames(): string[] {
  return screen.getAllByRole("tab").map((tab) => tab.getAttribute("aria-label") ?? "");
}

function lifted(): HTMLElement | null {
  return document.querySelector(".pbar-tab-place > .pbar-tab-lifted");
}

// The pointer at `at` px along the strip.
function point(vertical: boolean, at: number) {
  return vertical ? { clientX: 10, clientY: at, pointerId: 1 } : { clientX: at, clientY: 10, pointerId: 1 };
}

function drag(target: HTMLElement, vertical: boolean, from: number, to: number) {
  fireEvent.pointerDown(target, point(vertical, from));
  fireEvent.pointerMove(window, point(vertical, to));
}

function release(vertical: boolean, at: number) {
  fireEvent.pointerUp(window, point(vertical, at));
}

describe("ProfileBar tab drag", () => {
  it("lifts a tab past 4 px on a bottom dock and sends one move with the drop index", async () => {
    stubStrip(false);
    const moveProfileBarTab = vi.fn(async () => sampleProfileBar({ tabs: running("p-b", "p-c", "p-a"), activeId: "p-a" }));
    renderBar({ dock: "bottom", activeId: "p-a" }, RUNNING, { moveProfileBarTab });
    const grab = STRIP.start + 100;

    drag(await findTab("shopper-gb-01"), false, grab, grab + 4);
    expect(lifted()).toBeNull();

    fireEvent.pointerMove(window, point(false, grab + 2 * STRIP.slot));
    expect(tabNames()).toEqual(["shopper-pl-02", "store-admin", "shopper-gb-01"]);
    expect(lifted()).toHaveStyle({ transform: "translateX(0px)" });
    expect(moveProfileBarTab).not.toHaveBeenCalled();

    release(false, grab + 2 * STRIP.slot);
    await waitFor(() => expect(moveProfileBarTab).toHaveBeenCalledExactlyOnceWith("p-a", 2));
    expect(lifted()).toBeNull();
    expect(tabNames()).toEqual(["shopper-pl-02", "store-admin", "shopper-gb-01"]);
  });

  it("follows the moves of a mouse press that arrive as a pen with another pointer id", async () => {
    stubStrip(false);
    const moveProfileBarTab = vi.fn(async () => sampleProfileBar({ tabs: running("p-b", "p-c", "p-a"), activeId: "p-a" }));
    renderBar({ dock: "bottom", activeId: "p-a" }, RUNNING, { moveProfileBarTab });
    const grab = STRIP.start + 100;
    const at = (x: number, buttons: number) => ({ clientX: x, clientY: 10, pointerId: 4, pointerType: "pen", buttons });

    fireEvent.pointerDown(await findTab("shopper-gb-01"), { clientX: grab, clientY: 10, pointerId: 1, pointerType: "mouse" });
    fireEvent.pointerMove(window, at(grab + 2 * STRIP.slot, 1));
    expect(tabNames()).toEqual(["shopper-pl-02", "store-admin", "shopper-gb-01"]);

    fireEvent.pointerUp(window, { clientX: grab + 2 * STRIP.slot, clientY: 10, pointerId: 1, pointerType: "mouse", button: 0 });
    await waitFor(() => expect(moveProfileBarTab).toHaveBeenCalledExactlyOnceWith("p-a", 2));
  });

  it("ignores a pen move without the primary button and a touch move during a mouse press", async () => {
    stubStrip(false);
    const moveProfileBarTab = vi.fn(async () => sampleProfileBar());
    renderBar({ dock: "bottom", activeId: "p-a" }, RUNNING, { moveProfileBarTab });
    const grab = STRIP.start + 100;
    const far = grab + 2 * STRIP.slot;

    fireEvent.pointerDown(await findTab("shopper-gb-01"), { clientX: grab, clientY: 10, pointerId: 1, pointerType: "mouse" });
    fireEvent.pointerMove(window, { clientX: far, clientY: 10, pointerId: 4, pointerType: "pen", buttons: 0 });
    fireEvent.pointerMove(window, { clientX: far, clientY: 10, pointerId: 7, pointerType: "touch", buttons: 1 });
    expect(lifted()).toBeNull();
    expect(tabNames()).toEqual(IN_ORDER);
    fireEvent.pointerUp(window, { clientX: far, clientY: 10, pointerId: 1, pointerType: "mouse", button: 0 });
    expect(moveProfileBarTab).not.toHaveBeenCalled();
  });

  it("moves a tab up and down the strip of a left dock", async () => {
    stubStrip(true);
    const moveProfileBarTab = vi.fn(async () => sampleProfileBar({ dock: "left", tabs: running("p-b", "p-a", "p-c") }));
    renderBar({ dock: "left", activeId: "p-a" }, RUNNING, { moveProfileBarTab });
    const grab = COLUMN.start + 10;

    drag(await findTab("shopper-gb-01"), true, grab, grab + 44);
    expect(tabNames()).toEqual(["shopper-pl-02", "shopper-gb-01", "store-admin"]);
    expect(lifted()).toHaveStyle({ transform: "translateY(10px)" });

    release(true, grab + 44);
    await waitFor(() => expect(moveProfileBarTab).toHaveBeenCalledExactlyOnceWith("p-a", 1));
  });

  it("keeps the first place for a pointer past the start of the strip", async () => {
    stubStrip(false);
    const moveProfileBarTab = vi.fn(async () => sampleProfileBar({ tabs: running("p-c", "p-a", "p-b") }));
    renderBar({ activeId: "p-a" }, RUNNING, { moveProfileBarTab });
    const grab = STRIP.start + 2 * STRIP.slot + 50;

    drag(await findTab("store-admin"), false, grab, 0);
    expect(tabNames()).toEqual(["store-admin", "shopper-gb-01", "shopper-pl-02"]);

    release(false, 0);
    await waitFor(() => expect(moveProfileBarTab).toHaveBeenCalledExactlyOnceWith("p-c", 0));
  });

  it("scrolls a strip with tabs out of view toward a pointer past its end", async () => {
    // 356 px zone: two tabs in view and the third out of view.
    stubLayout(356);
    stubStrip(false);
    const moveProfileBarTab = vi.fn(async () => sampleProfileBar({ tabs: running("p-b", "p-c", "p-a"), activeId: "p-a" }));
    renderBar({ activeId: "p-a" }, RUNNING, { moveProfileBarTab });
    const grab = STRIP.start + 100;

    drag(await findTab("shopper-gb-01"), false, grab, 1000);
    expect(tabNames()).toEqual(["shopper-pl-02", "shopper-gb-01"]);
    await waitFor(() => expect(tabNames()).toEqual(["store-admin", "shopper-gb-01"]));

    release(false, 1000);
    await waitFor(() => expect(moveProfileBarTab).toHaveBeenCalledExactlyOnceWith("p-a", 2));
  });

  it("selects on a release within 4 px and sends no move", async () => {
    stubStrip(false);
    const { client } = renderBar({ activeId: "p-a" }, RUNNING, { moveProfileBarTab: vi.fn() });
    const grab = STRIP.start + STRIP.slot + 100;

    drag(await findTab("shopper-pl-02"), false, grab, grab + 3);
    release(false, grab + 3);
    fireEvent.click(screen.getByRole("tab", { name: "shopper-pl-02" }));

    await waitFor(() => expect(client.switchProfileBarTab).toHaveBeenCalledWith("p-b"));
    expect(client.moveProfileBarTab).not.toHaveBeenCalled();
    expect(lifted()).toBeNull();
  });

  it("puts the tab back on Escape and sends nothing", async () => {
    stubStrip(false);
    const { client } = renderBar({ activeId: "p-a" }, RUNNING, { moveProfileBarTab: vi.fn() });
    const grab = STRIP.start + 100;

    drag(await findTab("shopper-gb-01"), false, grab, grab + STRIP.slot);
    expect(tabNames()).toEqual(["shopper-pl-02", "shopper-gb-01", "store-admin"]);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(tabNames()).toEqual(IN_ORDER);
    expect(lifted()).toBeNull();

    release(false, grab + STRIP.slot);
    await act(async () => {});
    expect(client.moveProfileBarTab).not.toHaveBeenCalled();
  });

  it("does not drag from the cross of a tab", async () => {
    stubStrip(false);
    const { client } = renderBar({ activeId: "p-a" }, RUNNING, { moveProfileBarTab: vi.fn() });
    const cross = within(await findTab("shopper-gb-01")).getByRole("button", { name: "Stop shopper-gb-01" });

    drag(cross, false, STRIP.start + 190, STRIP.start + 190 + 2 * STRIP.slot);
    expect(lifted()).toBeNull();
    expect(tabNames()).toEqual(IN_ORDER);

    release(false, STRIP.start + 190 + 2 * STRIP.slot);
    await act(async () => {});
    expect(client.moveProfileBarTab).not.toHaveBeenCalled();
  });

  it("takes no order from a poll while the drag lasts", async () => {
    stubStrip(false);
    let served = sampleProfileBar({ tabs: running("p-a", "p-b", "p-c"), activeId: "p-a" });
    const getProfileBar = vi.fn(async () => served);
    renderBar({}, RUNNING, { getProfileBar });
    const grab = STRIP.start + 100;

    drag(await findTab("shopper-gb-01"), false, grab, grab + 2 * STRIP.slot);
    served = sampleProfileBar({ tabs: running("p-c", "p-b", "p-a"), activeId: "p-a" });
    const reads = getProfileBar.mock.calls.length;
    await waitFor(() => expect(getProfileBar.mock.calls.length).toBeGreaterThan(reads), { timeout: 2000 });
    await act(async () => {});
    expect(tabNames()).toEqual(["shopper-pl-02", "store-admin", "shopper-gb-01"]);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(tabNames()).toEqual(["store-admin", "shopper-pl-02", "shopper-gb-01"]);
  });

  it("shows a failed move in the bar and goes back to the order of the core", async () => {
    stubStrip(false);
    const moveProfileBarTab = vi.fn(async () => {
      throw new CoreApiError(404, "No tab with this id.", "no_such_tab");
    });
    renderBar({ activeId: "p-a" }, RUNNING, { moveProfileBarTab });
    const grab = STRIP.start + 100;

    drag(await findTab("shopper-gb-01"), false, grab, grab + STRIP.slot);
    release(false, grab + STRIP.slot);

    expect(await screen.findByRole("alert")).toHaveTextContent("No tab with this id.");
    expect(moveProfileBarTab).toHaveBeenCalledExactlyOnceWith("p-a", 1);
    expect(tabNames()).toEqual(IN_ORDER);
  });
});
