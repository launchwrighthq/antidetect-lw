import { afterEach, describe, expect, it } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { ENGINE_POP_CLOSE_PATH } from "@antidetect/contracts";
import { readPopQuery } from "../src/profileBar/ProfileBarPop.tsx";
import { enginePaths, renderPop, unstubLayout } from "./ProfileBarHarness.tsx";

afterEach(() => unstubLayout());

describe("ProfileBarPop query (one-window-in-engine 2.8)", () => {
  it("reads the kind and the tab of a hover card", () => {
    expect(readPopQuery("?kind=card&host=p-a&tab=p-b")).toEqual({ kind: "card", tab: "p-b" });
    expect(readPopQuery("?kind=launch&host=p-a")).toEqual({ kind: "launch", tab: null });
  });

  it("refuses a missing or unknown kind", () => {
    expect(() => readPopQuery("?host=p-a")).toThrow("The pop page needs kind launch, menu or card, not null.");
    expect(() => readPopQuery("?kind=tooltip")).toThrow("not tooltip");
  });
});

describe("ProfileBarPop page (one-window-in-engine 2.8, D8)", () => {
  it("shows the hover card of the tab with the group, proxy, device and shortcut", async () => {
    renderPop("card", { activeId: "p-a" }, undefined, {}, "p-a");
    const card = await screen.findByRole("tooltip");
    expect(within(card).getByText("shopper-gb-01")).toBeInTheDocument();
    expect(within(card).getByText("Mail")).toBeInTheDocument();
    expect(within(card).getByText("GB, 1104 ms")).toBeInTheDocument();
    expect(within(card).getByText("Windows 11, Chrome 141")).toBeInTheDocument();
    expect(within(card).getByText("Ctrl+Alt+1")).toBeInTheDocument();
  });

  it("gives the card the place of its tab in the bar", async () => {
    renderPop("card", {}, undefined, {}, "p-c");
    expect(within(await screen.findByRole("tooltip")).getByText("Ctrl+Alt+3")).toBeInTheDocument();
  });

  it("puts the pop in an inline-block root with no fixed place, so the engine sizes the bubble to it", async () => {
    renderPop("menu");
    const menu = await screen.findByRole("menu", { name: "Bar menu" });
    expect(menu.parentElement).toHaveClass("pbar-pop-root");
    expect(menu.getAttribute("style")).toBeNull();
  });

  it("closes the bubble on Escape", async () => {
    const { openEngine } = renderPop("launch");
    fireEvent.keyDown(await screen.findByRole("textbox", { name: "Search stopped profiles" }), { key: "Escape" });
    expect(enginePaths(openEngine)).toEqual([ENGINE_POP_CLOSE_PATH]);
  });
});
