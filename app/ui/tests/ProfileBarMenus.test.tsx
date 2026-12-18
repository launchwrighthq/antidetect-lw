import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { ENGINE_POP_CLOSE_PATH, ENGINE_POP_PATH, ENGINE_SHOW_MAIN_PATH, ONE_WINDOW_ENGINE_RELEASE } from "@antidetect/contracts";
import { CoreApiError } from "../src/api/client.ts";
import { sampleCdp } from "./fakeClient.ts";
import { barProfile, enginePaths, findTab, renderBar, renderPop, RUNNING, stubBox, unstubLayout } from "./ProfileBarHarness.tsx";

afterEach(() => unstubLayout());

function stopped(id: string, name: string, lastLaunchedAt: string | null) {
  return barProfile(id, name, { tileStatus: "idle", display: null, lastLaunchedAt });
}

function rowNames(menu: HTMLElement): (string | null | undefined)[] {
  return within(menu).getAllByRole("menuitem").map((row) => row.querySelector(".pbar-row-name")?.textContent);
}

function sectionNames(menu: HTMLElement, label: string): (string | null | undefined)[] {
  const section = within(menu).getByRole("region", { name: label });
  return within(section).getAllByRole("listitem").map((row) => row.querySelector(".pbar-row-name")?.textContent);
}

describe("ProfileBar pops in the engine bubble (one-window-in-engine 2.8, D8)", () => {
  it("asks the engine for the launch menu at the + button box", async () => {
    stubBox(new DOMRect(640, 6.2, 28, 28));
    const { openEngine } = renderBar({ activeId: "p-a" });
    await screen.findByRole("tab", { name: "shopper-gb-01" });
    fireEvent.click(screen.getByRole("button", { name: "Launch a profile" }));
    expect(enginePaths(openEngine)).toEqual([`${ENGINE_POP_PATH}?kind=launch&host=p-a&x=640&y=6&w=28&h=28`]);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("asks for the bar menu from the menu button and from the hidden chip, with the host window", async () => {
    stubBox(new DOMRect(1200, 6, 28, 28));
    const { openEngine } = renderBar({ activeId: "p-a", hiddenIds: ["h-1"] }, RUNNING, {}, "p-c");
    fireEvent.click(await screen.findByRole("button", { name: "Bar menu" }));
    fireEvent.click(await screen.findByRole("button", { name: "1 hidden" }));
    const menu = `${ENGINE_POP_PATH}?kind=menu&host=p-c&x=1200&y=6&w=28&h=28`;
    expect(enginePaths(openEngine)).toEqual([menu, menu]);
  });

  it("opens no hover card over an open menu until the next press in the bar", async () => {
    const { openEngine } = renderBar({});
    fireEvent.click(await screen.findByRole("button", { name: "Bar menu" }));
    const tab = await findTab("shopper-pl-02");
    fireEvent.mouseEnter(tab);
    await new Promise((resolve) => setTimeout(resolve, 450));
    fireEvent.mouseLeave(tab);
    expect(enginePaths(openEngine)).toEqual([expect.stringContaining("kind=menu")]);

    fireEvent.mouseDown(document.body);
    fireEvent.mouseEnter(tab);
    await waitFor(() => expect(enginePaths(openEngine)).toHaveLength(2));
    expect(enginePaths(openEngine)[1]).toContain("kind=card");
  });

  it("closes a shown card before it opens a menu", async () => {
    const { openEngine } = renderBar({});
    fireEvent.mouseEnter(await findTab("shopper-pl-02"));
    await waitFor(() => expect(openEngine).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole("button", { name: "Launch a profile" }));
    expect(enginePaths(openEngine)).toEqual([expect.stringContaining("kind=card"), ENGINE_POP_CLOSE_PATH, expect.stringContaining("kind=launch")]);
  });
});

describe("ProfileBar launch menu page (one-window-in-engine 2.8, D12)", () => {
  it("lists the stopped profiles, last used first, launches one and then closes the bubble", async () => {
    const profiles = [
      ...RUNNING,
      stopped("s-old", "research-de", "2026-10-01T10:00:00Z"),
      stopped("s-never", "ads-manager-uk", null),
      stopped("s-new", "shopper-us-02", "2026-12-15T10:00:00Z"),
    ];
    const { client, openEngine } = renderPop("launch", {}, profiles);
    const menu = await screen.findByRole("menu", { name: "Launch a profile" });
    await waitFor(() => expect(rowNames(menu)).toEqual(["shopper-us-02", "research-de", "ads-manager-uk"]));

    fireEvent.click(within(menu).getByRole("menuitem", { name: /research-de/ }));
    await waitFor(() => expect(openEngine).toHaveBeenCalledWith(ENGINE_POP_CLOSE_PATH));
    expect(client.launchProfile).toHaveBeenCalledWith("s-old");
    expect(vi.mocked(client.launchProfile).mock.invocationCallOrder[0]!).toBeLessThan(openEngine.mock.invocationCallOrder[0]!);
  });

  it("filters by the search and counts the rows past 8", async () => {
    const idle = Array.from({ length: 11 }, (_, index) =>
      stopped(`s-${index}`, `crawler-${String(index).padStart(2, "0")}`, `2026-12-${String(index + 1).padStart(2, "0")}T10:00:00Z`),
    );
    renderPop("launch", {}, [...RUNNING, ...idle, stopped("s-x", "signup-us-07", null)]);
    const menu = await screen.findByRole("menu", { name: "Launch a profile" });
    await waitFor(() => expect(within(menu).getAllByRole("menuitem")).toHaveLength(8));
    expect(within(menu).getByText("4 more in the app")).toBeInTheDocument();

    fireEvent.change(within(menu).getByRole("textbox", { name: "Search stopped profiles" }), { target: { value: "SIGNUP" } });
    expect(rowNames(menu)).toEqual(["signup-us-07"]);
    expect(within(menu).queryByText(/more in the app/)).toBeNull();

    fireEvent.change(within(menu).getByRole("textbox", { name: "Search stopped profiles" }), { target: { value: "none" } });
    expect(within(menu).getByText("No stopped profile matches.")).toBeInTheDocument();
  });

  it("keeps the bubble open and names a refused launch", async () => {
    const { openEngine } = renderPop("launch", {}, [...RUNNING, stopped("s-old", "research-de", null)], {
      launchProfile: vi.fn(async () => {
        throw new CoreApiError(409, "The profile is locked by a teammate.", "locked");
      }),
    });
    fireEvent.click(await screen.findByRole("menuitem", { name: /research-de/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The profile is locked by a teammate.");
    expect(openEngine).not.toHaveBeenCalled();
  });
});

describe("ProfileBar bar menu page (one-window-in-engine 2.6, 2.12, 2.14, 2.15)", () => {
  it("opens home through the engine and closes the bubble", async () => {
    const { openEngine } = renderPop("menu");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Open home" }));
    expect(enginePaths(openEngine)).toEqual([ENGINE_SHOW_MAIN_PATH, ENGINE_POP_CLOSE_PATH]);
  });

  it("stops all and turns the mode back to separate windows, each then closing the bubble", async () => {
    const { client, openEngine } = renderPop("menu");
    fireEvent.click(await screen.findByRole("menuitem", { name: "Stop all" }));
    await waitFor(() => expect(openEngine).toHaveBeenCalledTimes(1));
    expect(client.stopAll).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("menuitem", { name: "Use separate windows" }));
    await waitFor(() => expect(openEngine).toHaveBeenCalledTimes(2));
    expect(client.updateSettings).toHaveBeenCalledWith({ windowMode: "separate" });
    expect(enginePaths(openEngine)).toEqual([ENGINE_POP_CLOSE_PATH, ENGINE_POP_CLOSE_PATH]);
  });

  it("has no profile section with every running profile in the tabs", async () => {
    renderPop("menu", { hiddenIds: [], syncIds: [], needsEngine: [] });
    const menu = await screen.findByRole("menu", { name: "Bar menu" });
    expect(within(menu).queryAllByRole("region")).toHaveLength(0);
  });

  it("lists the hidden profiles with the Agent mark", async () => {
    const hidden = [
      barProfile("h-1", "crawler-de-01", { display: "hidden", cdp: sampleCdp(true) }),
      barProfile("h-2", "crawler-de-02", { display: "hidden" }),
    ];
    const tabs = RUNNING.map((profile) => ({ id: profile.id, state: "running" as const }));
    renderPop("menu", { tabs, hiddenIds: ["h-1", "h-2"] }, [...RUNNING, ...hidden]);
    const menu = await screen.findByRole("menu", { name: "Bar menu" });
    await waitFor(() => expect(sectionNames(menu, "On the hidden display")).toEqual(["crawler-de-01", "crawler-de-02"]));
    const rows = within(within(menu).getByRole("region", { name: "On the hidden display" })).getAllByRole("listitem");
    expect(within(rows[0]!).getByText("Agent")).toBeInTheDocument();
    expect(within(rows[1]!).queryByText("Agent")).toBeNull();
  });

  it("lists the profiles in a window sync (D14)", async () => {
    const synced = [barProfile("y-1", "sync-lead"), barProfile("y-2", "sync-follower")];
    renderPop("menu", { tabs: [{ id: "p-a", state: "running" }], syncIds: ["y-1", "y-2"] }, [...RUNNING, ...synced]);
    const menu = await screen.findByRole("menu", { name: "Bar menu" });
    await waitFor(() => expect(sectionNames(menu, "In window sync")).toEqual(["sync-lead", "sync-follower"]));
    expect(within(menu).queryByRole("region", { name: "Needs a newer engine" })).toBeNull();
  });

  it("lists the profiles whose engine lacks One window, with the engine version it needs (D15)", async () => {
    renderPop("menu", { tabs: [{ id: "p-a", state: "running" }], needsEngine: ["p-b"] });
    const menu = await screen.findByRole("menu", { name: "Bar menu" });
    await waitFor(() => expect(sectionNames(menu, "Needs a newer engine")).toEqual(["shopper-pl-02"]));
    const section = within(menu).getByRole("region", { name: "Needs a newer engine" });
    expect(section).toHaveTextContent(`One window needs the engine release ${ONE_WINDOW_ENGINE_RELEASE} or a later one.`);
  });
});
