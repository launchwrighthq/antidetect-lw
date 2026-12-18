import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { ENGINE_POP_CLOSE_PATH } from "@antidetect/contracts";
import { sampleSettings } from "./fakeClient.ts";
import { barProfile, findTab, renderBar, renderPop, stubLayout, unstubLayout } from "./ProfileBarHarness.tsx";

afterEach(() => unstubLayout());

function page(): HTMLElement {
  return document.querySelector(".pbar-page") as HTMLElement;
}

function strip(): HTMLElement {
  return document.querySelector(".pbar") as HTMLElement;
}

describe("ProfileBar dock side in the bar menu (one-window-in-engine 2.12, D12)", () => {
  it("opens the four sides from one Dock side item, checks the current side and saves a new one", async () => {
    const { client, openEngine } = renderPop("menu", { dock: "bottom" }, undefined, {
      updateSettings: vi.fn(async (patch) => ({ ...sampleSettings(), ...patch })),
    });
    const menu = await screen.findByRole("menu", { name: "Bar menu" });
    expect(within(menu).queryAllByRole("menuitemradio")).toHaveLength(0);
    const item = within(menu).getByRole("menuitem", { name: /Dock side/ });
    expect(item).toHaveTextContent("Bottom");
    expect(item).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(item);
    expect(item).toHaveAttribute("aria-expanded", "true");
    const group = within(within(menu).getByRole("group", { name: "Dock side" }));
    expect(group.getAllByRole("menuitemradio").map((side) => side.textContent)).toEqual(["Bottom", "Top", "Left", "Right"]);
    expect(group.getByRole("menuitemradio", { name: "Bottom" })).toHaveAttribute("aria-checked", "true");
    expect(group.getByRole("menuitemradio", { name: "Left" })).toHaveAttribute("aria-checked", "false");

    fireEvent.click(group.getByRole("menuitemradio", { name: "Left" }));
    await waitFor(() => expect(client.updateSettings).toHaveBeenCalledWith({ profileBarDock: "left" }));
    await waitFor(() => expect(openEngine).toHaveBeenCalledWith(ENGINE_POP_CLOSE_PATH));
  });

  it("moves the bar when the core state names a new side", async () => {
    renderBar({ dock: "right" });
    await screen.findByRole("tab", { name: "shopper-gb-01" });
    expect(page()).toHaveAttribute("data-dock", "right");
  });
});

describe("ProfileBar side bar (one-window-in-engine 2.2, D1)", () => {
  it("draws a column with the home button at the top and full rows for the tabs", async () => {
    // A narrow zone would shrink and scroll horizontal tabs; a column ignores its width.
    stubLayout(100);
    const many = Array.from({ length: 6 }, (_, index) => barProfile(`p-${index}`, `profile-${index + 1}`, { exitCountry: "PL" }));
    renderBar({ dock: "left", activeId: "p-0" }, many);
    expect(await screen.findAllByRole("tab")).toHaveLength(6);
    expect(page()).toHaveAttribute("data-dock", "left");

    expect(strip().firstElementChild).toBe(screen.getByRole("button", { name: "Open home" }));
    const tab = await findTab("profile-6");
    expect(tab.style.width).toBe("");
    expect(tab.querySelector(".flag")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Later tabs" })).toBeNull();
    expect(strip().lastElementChild).toHaveClass("pbar-end");
  });

  it("keeps a row for the top dock", async () => {
    renderBar({ dock: "top" });
    await screen.findByRole("tab", { name: "shopper-gb-01" });
    expect(page()).toHaveAttribute("data-dock", "top");
    expect(strip().firstElementChild).toHaveClass("pbar-home");
    expect(strip().lastElementChild).toHaveClass("pbar-end");
  });
});
