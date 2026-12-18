import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { CoreApiError } from "../src/api/client.ts";
import { ENGINE_POP_CLOSE_PATH, ENGINE_POP_PATH, ENGINE_SHOW_MAIN_PATH } from "@antidetect/contracts";
import { HOVER_CARD_DELAY_MS } from "../src/profileBar/useHoverCard.ts";
import { barProfile, enginePaths, findTab, renderBar, RUNNING, stubBox, stubLayout, unstubLayout } from "./ProfileBarHarness.tsx";

afterEach(() => unstubLayout());

describe("ProfileBar tabs (one-window D3)", () => {
  it("shows one tab per profile on screen in launch order with its state", async () => {
    renderBar({
      tabs: [
        { id: "p-a", state: "running" },
        { id: "p-b", state: "launching" },
        { id: "p-c", state: "stopped" },
      ],
      activeId: "p-a",
    });
    const tabs = await screen.findAllByRole("tab");
    expect(tabs.map((tab) => tab.getAttribute("aria-label"))).toEqual(["shopper-gb-01", "shopper-pl-02", "store-admin"]);

    const running = await findTab("shopper-gb-01");
    expect(running).toHaveAttribute("data-state", "running");
    expect(running.querySelector(".avatar")).toHaveTextContent("SG");
    expect(running.querySelector(".flag")).not.toBeNull();

    const launching = await findTab("shopper-pl-02");
    expect(launching).toHaveAttribute("data-state", "launching");
    expect(launching.querySelector(".spinner")).not.toBeNull();
    expect(launching.querySelector(".avatar")).toBeNull();

    const stopped = await findTab("store-admin");
    expect(stopped).toHaveAttribute("data-state", "stopped");
    expect(stopped).toHaveClass("pbar-tab-stopped");
    expect(within(stopped).getByRole("button", { name: "Remove store-admin" })).toBeInTheDocument();
  });

  it("shows no flag for a profile with no known proxy country", async () => {
    renderBar({}, [barProfile("p-n", "no-proxy", { exitCountry: null })]);
    const tab = await findTab("no-proxy");
    expect(tab.querySelector(".flag")).toBeNull();
  });

  it("marks the active tab with the profile colour line and the selected state", async () => {
    renderBar({ activeId: "p-b" });
    const active = await findTab("shopper-pl-02");
    expect(active).toHaveClass("pbar-tab-active");
    expect(screen.getByRole("tab", { name: "shopper-pl-02" })).toHaveAttribute("aria-selected", "true");
    expect(active.querySelector(".pbar-tab-line")).toHaveStyle({ backgroundColor: "#4fd1a5" });
    expect(screen.getByRole("tab", { name: "shopper-gb-01" })).toHaveAttribute("aria-selected", "false");
  });

  it("shows the Agent mark only on a tab with an open CDP endpoint", async () => {
    renderBar({});
    expect(within(await findTab("store-admin")).getByText("Agent")).toBeInTheDocument();
    expect(within(await findTab("shopper-pl-02")).queryByText("Agent")).toBeNull();
  });

  it("counts the tabs on screen", async () => {
    renderBar({});
    expect(await screen.findByText("3 on screen")).toBeInTheDocument();
  });
});

describe("ProfileBar tab width (one-window spec 2.4)", () => {
  it("keeps 200 px tabs while they fit", async () => {
    stubLayout(1000);
    renderBar({});
    expect(await findTab("shopper-gb-01")).toHaveStyle({ width: "200px" });
    expect(screen.queryByRole("button", { name: "Later tabs" })).toBeNull();
  });

  it("shrinks the tabs and drops the flag and the Agent mark below 150 px", async () => {
    // 436 px zone, 36 px for +: three tabs of 130 px.
    stubLayout(436);
    renderBar({});
    const tab = await findTab("store-admin");
    expect(tab).toHaveStyle({ width: "130px" });
    expect(tab.querySelector(".flag")).toBeNull();
    expect(within(tab).queryByText("Agent")).toBeNull();
  });

  it("shows arrows and the count of tabs out of view past 120 px", async () => {
    const many = Array.from({ length: 10 }, (_, index) => barProfile(`p-${index}`, `profile-${index + 1}`));
    // 836 px zone: 800 px of tabs, 76 px of arrows and count, five tabs of 120 px.
    stubLayout(836);
    renderBar({ activeId: "p-0" }, many);
    await screen.findByRole("tab", { name: "profile-1" });
    expect(screen.getAllByRole("tab")).toHaveLength(5);
    expect(await findTab("profile-1")).toHaveStyle({ width: "120px" });
    expect(screen.getByText("+5")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Earlier tabs" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Later tabs" }));
    expect(screen.queryByRole("tab", { name: "profile-1" })).toBeNull();
    expect(screen.getByRole("tab", { name: "profile-6" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Earlier tabs" })).toBeEnabled();
  });

  it("scrolls the active tab into view", async () => {
    const many = Array.from({ length: 10 }, (_, index) => barProfile(`p-${index}`, `profile-${index + 1}`));
    stubLayout(836);
    renderBar({ activeId: "p-9" }, many);
    expect(await screen.findByRole("tab", { name: "profile-10" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("tab", { name: "profile-1" })).toBeNull();
  });
});

describe("ProfileBar clicks (one-window D3, D5)", () => {
  it("switches on a click on another tab and not on the active tab", async () => {
    const { client } = renderBar({ activeId: "p-a" });
    fireEvent.click(await screen.findByRole("tab", { name: "shopper-gb-01" }));
    expect(client.switchProfileBarTab).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: "shopper-pl-02" }));
    await waitFor(() => expect(client.switchProfileBarTab).toHaveBeenCalledWith("p-b"));
  });

  it("stops the profile with the cross of the active tab", async () => {
    const { client } = renderBar({ activeId: "p-a" });
    fireEvent.click(within(await findTab("shopper-gb-01")).getByRole("button", { name: "Stop shopper-gb-01" }));
    await waitFor(() => expect(client.stopProfile).toHaveBeenCalledWith("p-a"));
    expect(client.removeProfileBarTab).not.toHaveBeenCalled();
  });

  it("relaunches a stopped tab on a click and removes it with the cross", async () => {
    const { client } = renderBar({
      tabs: [
        { id: "p-a", state: "running" },
        { id: "p-c", state: "stopped" },
      ],
    });
    fireEvent.click(await screen.findByRole("tab", { name: "store-admin" }));
    await waitFor(() => expect(client.launchProfile).toHaveBeenCalledWith("p-c"));
    expect(client.switchProfileBarTab).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Remove store-admin" }));
    await waitFor(() => expect(client.removeProfileBarTab).toHaveBeenCalledWith("p-c"));
    expect(client.stopProfile).not.toHaveBeenCalled();
  });

  it("asks its engine for the home screen with the home button", async () => {
    const { openEngine } = renderBar({});
    fireEvent.click(await screen.findByRole("button", { name: "Open home" }));
    expect(openEngine).toHaveBeenCalledExactlyOnceWith(ENGINE_SHOW_MAIN_PATH);
    expect(ENGINE_SHOW_MAIN_PATH).toBe("/__antidetect-engine/show-main");
  });

  it("shows a refused switch in the bar", async () => {
    renderBar({}, RUNNING, {
      switchProfileBarTab: vi.fn(async () => {
        throw new CoreApiError(404, "No tab with this id.", "no_such_tab");
      }),
    });
    fireEvent.click(await screen.findByRole("tab", { name: "shopper-pl-02" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("No tab with this id.");
    fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("ProfileBar hover card (one-window-in-engine 2.4, 2.8)", () => {
  it("opens the card bubble after the hover delay at the tab box, and closes it on leave", async () => {
    stubBox(new DOMRect(46.4, 4, 200, 30));
    const { openEngine } = renderBar({ activeId: "p-a" });
    const tab = await findTab("shopper-pl-02");
    fireEvent.mouseEnter(tab);
    expect(openEngine).not.toHaveBeenCalled();
    await waitFor(() => expect(openEngine).toHaveBeenCalledTimes(1));
    expect(openEngine).toHaveBeenCalledWith(`${ENGINE_POP_PATH}?kind=card&host=p-a&x=46&y=4&w=200&h=30&tab=p-b`);
    expect(screen.queryByRole("tooltip")).toBeNull();

    fireEvent.mouseLeave(tab);
    expect(enginePaths(openEngine)).toEqual([expect.stringContaining("kind=card"), ENGINE_POP_CLOSE_PATH]);
  });

  it("closes nothing when the pointer leaves before the delay", async () => {
    const { openEngine } = renderBar({});
    const tab = await findTab("shopper-pl-02");
    fireEvent.mouseEnter(tab);
    fireEvent.mouseLeave(tab);
    await new Promise((resolve) => setTimeout(resolve, HOVER_CARD_DELAY_MS + 50));
    expect(openEngine).not.toHaveBeenCalled();
  });
});

describe("ProfileBar keys while the bar has the focus (one-window D9)", () => {
  it("switches to tab n on Ctrl+Alt+n", async () => {
    const { client } = renderBar({});
    await screen.findByRole("tab", { name: "shopper-pl-02" });
    fireEvent.keyDown(window, { code: "Digit2", key: "2", ctrlKey: true, altKey: true });
    await waitFor(() => expect(client.switchProfileBarTab).toHaveBeenCalledWith("p-b"));
    fireEvent.keyDown(window, { code: "Digit9", key: "9", ctrlKey: true, altKey: true });
    expect(client.switchProfileBarTab).toHaveBeenCalledTimes(1);
  });

  it("steps with Ctrl+Alt+PageDown and Ctrl+Alt+PageUp", async () => {
    const { client } = renderBar({});
    await screen.findByRole("tab", { name: "shopper-pl-02" });
    fireEvent.keyDown(window, { code: "PageDown", key: "PageDown", ctrlKey: true, altKey: true });
    fireEvent.keyDown(window, { code: "PageUp", key: "PageUp", ctrlKey: true, altKey: true });
    await waitFor(() => expect(client.stepProfileBar).toHaveBeenCalledTimes(2));
    expect(client.stepProfileBar).toHaveBeenNthCalledWith(1, "next");
    expect(client.stepProfileBar).toHaveBeenNthCalledWith(2, "previous");
  });

  it("ignores the keys without Ctrl and Alt", async () => {
    const { client } = renderBar({});
    await screen.findByRole("tab", { name: "shopper-pl-02" });
    fireEvent.keyDown(window, { code: "Digit2", key: "2", ctrlKey: true });
    fireEvent.keyDown(window, { code: "PageDown", key: "PageDown", altKey: true });
    expect(client.switchProfileBarTab).not.toHaveBeenCalled();
    expect(client.stepProfileBar).not.toHaveBeenCalled();
  });
});

describe("ProfileBar notices (one-window spec 2.5, A5)", () => {
  it("shows each notice with a cross that dismisses it", async () => {
    const { client } = renderBar({ notices: ["placement_unsupported", "activation_failed"] });
    expect(await screen.findByText("This desktop does not let the app place windows.")).toBeInTheDocument();
    const activation = screen.getByText("This desktop did not bring the profile to the front.").closest("p") as HTMLElement;
    fireEvent.click(within(activation).getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(client.dismissProfileBarNotice).toHaveBeenCalledWith("activation_failed"));
  });

  it("names a failed read of the bar state", async () => {
    renderBar({}, RUNNING, {
      getProfileBar: vi.fn(async () => {
        throw new CoreApiError(503, "core is starting");
      }),
    });
    expect(await screen.findByRole("alert")).toHaveTextContent("Cannot read the bar state: core is starting");
  });
});

describe("ProfileBar host (one-window-in-engine 2.2, 2.4)", () => {
  it("draws the tab of its host window as active, whatever the core names", async () => {
    const { client } = renderBar({ activeId: "p-a" }, RUNNING, {}, "p-b");
    expect(await screen.findByRole("tab", { name: "shopper-pl-02" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "shopper-gb-01" })).toHaveAttribute("aria-selected", "false");
    fireEvent.click(screen.getByRole("tab", { name: "shopper-pl-02" }));
    expect(client.switchProfileBarTab).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: "shopper-gb-01" }));
    await waitFor(() => expect(client.switchProfileBarTab).toHaveBeenCalledWith("p-a"));
  });

  it("asks the shell for no activation token, because the engine reports each press with one", async () => {
    const { client, openEngine } = renderBar({ activeId: "p-a" });
    fireEvent.click(await screen.findByRole("tab", { name: "shopper-pl-02" }));
    fireEvent.keyDown(window, { code: "PageDown", key: "PageDown", ctrlKey: true, altKey: true });
    await waitFor(() => expect(client.stepProfileBar).toHaveBeenCalledWith("next"));
    expect(client.switchProfileBarTab).toHaveBeenCalledWith("p-b");
    expect(openEngine).not.toHaveBeenCalled();
  });

  it("fills its view and draws no pop and no window buttons of its own", async () => {
    renderBar({});
    await screen.findByRole("tab", { name: "shopper-gb-01" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.queryByRole("group", { name: "Window" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Minimize" })).toBeNull();
  });
});
