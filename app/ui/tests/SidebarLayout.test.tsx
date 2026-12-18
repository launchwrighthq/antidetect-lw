// The width of the sidebar and its collapsed rail (sidebar-layout spec 3.3): the drag, the keys,
// the saved layout, and the filter flyout of the rail.

import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "../src/app/App.tsx";
import { loadSidebarLayout, pressKey, SIDEBAR_KEY } from "../src/app/sidebarLayout.ts";
import { makeFakeClient } from "./fakeClient.ts";

const sidebar = () => screen.getByRole("complementary");
const handle = () => screen.getByRole("separator", { name: "Sidebar width" });
const button = (name: string) => within(sidebar()).getByRole("button", { name });
const filters = () => screen.queryByRole("group", { name: "Profile filters" });

async function renderApp() {
  const view = render(<App client={makeFakeClient()} />);
  await screen.findByText("Shopper-US-01");
  return view;
}

function drag(...xs: number[]) {
  // jsdom has no pointer capture.
  handle().setPointerCapture = () => undefined;
  fireEvent.pointerDown(handle(), { button: 0, pointerId: 1, clientX: 232 });
  for (const clientX of xs) fireEvent.pointerMove(handle(), { pointerId: 1, clientX });
  fireEvent.pointerUp(handle(), { pointerId: 1 });
}

async function openFlyout() {
  await renderApp();
  fireEvent.click(button("Collapse sidebar"));
  fireEvent.click(button("Groups and filters"));
  return within(filters()!);
}

beforeEach(() => window.localStorage.clear());

describe("sidebar width", () => {
  it("follows a drag between 200 and 420 px, stops at the release, and stays after a restart", async () => {
    const view = await renderApp();
    expect(sidebar()).toHaveStyle({ width: "232px" });

    drag(280, 310);
    expect(sidebar()).toHaveStyle({ width: "310px" });
    fireEvent.pointerMove(handle(), { pointerId: 1, clientX: 390 });
    expect(sidebar()).toHaveStyle({ width: "310px" });

    drag(900);
    expect(sidebar()).toHaveStyle({ width: "420px" });
    drag(150);
    expect(sidebar()).toHaveStyle({ width: "200px" });

    view.unmount();
    await renderApp();
    expect(sidebar()).toHaveStyle({ width: "200px" });
    fireEvent.doubleClick(handle());
    expect(sidebar()).toHaveStyle({ width: "232px" });
  });

  it("collapses on a drag far to the left and expands again in the same drag", async () => {
    await renderApp();
    drag(100);
    expect(sidebar()).toHaveStyle({ width: "56px" });
    expect(handle()).toHaveAttribute("aria-valuenow", "56");
    drag(60, 240);
    expect(sidebar()).toHaveStyle({ width: "240px" });
  });

  it("moves with the keyboard", () => {
    const at = (width: number, collapsed = false) => ({ width, collapsed });
    expect(pressKey(at(232), "ArrowRight")).toEqual(at(248));
    expect(pressKey(at(210), "ArrowLeft")).toEqual(at(200));
    expect(pressKey(at(200), "ArrowLeft")).toEqual(at(200, true));
    expect(pressKey(at(300, true), "ArrowLeft")).toEqual(at(300, true));
    expect(pressKey(at(300, true), "ArrowRight")).toEqual(at(300));
    expect(pressKey(at(300), "Enter")).toEqual(at(300, true));
    expect(pressKey(at(300, true), "Home")).toEqual(at(200));
    expect(pressKey(at(300), "End")).toEqual(at(420));
    expect(pressKey(at(300), "a")).toBeNull();
  });

  it("returns to the width from before a drag that collapsed the sidebar", async () => {
    await renderApp();
    drag(330);
    drag(250, 180, 60);
    expect(sidebar()).toHaveStyle({ width: "56px" });
    fireEvent.click(button("Expand sidebar"));
    expect(sidebar()).toHaveStyle({ width: "330px" });
  });

  it.each(["{", "null", "7", '{"width":"wide"}'])("reads the damaged value %s as the default", (saved) => {
    window.localStorage.setItem(SIDEBAR_KEY, saved);
    expect(loadSidebarLayout()).toEqual({ width: 232, collapsed: false });
  });
});

describe("collapsed sidebar", () => {
  it("shows one named icon per section, keeps the choice, and expands to the same width", async () => {
    const view = await renderApp();
    drag(300);
    fireEvent.click(button("Collapse sidebar"));
    expect(sidebar()).toHaveStyle({ width: "56px" });
    expect(sidebar()).toHaveTextContent("");
    expect(filters()).toBeNull();
    for (const name of ["Profiles", "Devices", "Proxy", "Extensions", "Solvers", "Sync", "Settings"]) {
      expect(button(name)).toHaveAttribute("title", name);
    }
    fireEvent.click(button("Devices"));
    expect(button("Devices")).toHaveAttribute("aria-current", "page");

    view.unmount();
    await renderApp();
    fireEvent.click(button("Expand sidebar"));
    expect(sidebar()).toHaveStyle({ width: "300px" });
    expect(filters()).toBeInTheDocument();
  });

  it("filters by a group from the flyout, closes it and marks the button", async () => {
    const flyout = await openFlyout();
    expect(flyout.getByRole("button", { name: /^All/ })).toHaveFocus();
    expect(button("Groups and filters")).not.toHaveAttribute("aria-current");

    fireEvent.click(flyout.getByRole("button", { name: /^Shopping/ }));
    expect(await screen.findByRole("heading", { name: "Shopping", level: 1 })).toBeInTheDocument();
    expect(filters()).toBeNull();
    expect(button("Groups and filters")).toHaveAttribute("aria-current", "true");
  });

  it("stays open for a tag and closes on a press outside and on the button", async () => {
    const flyout = await openFlyout();
    fireEvent.click(await flyout.findByRole("button", { name: "wallet 1" }));
    expect(filters()).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole("main"));
    expect(filters()).toBeNull();

    fireEvent.click(button("Groups and filters"));
    expect(filters()).toBeInTheDocument();
    fireEvent.mouseDown(button("Groups and filters"));
    fireEvent.click(button("Groups and filters"));
    expect(filters()).toBeNull();
  });

  it("closes the group menu, then the rename field, then itself on Escape", async () => {
    const flyout = await openFlyout();
    fireEvent.contextMenu(flyout.getByRole("button", { name: /^Shopping/ }));
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    expect(filters()).toBeInTheDocument();

    fireEvent.click(flyout.getByRole("button", { name: "Rename group Shopping" }));
    fireEvent.keyDown(screen.getByLabelText("New name for Shopping"), { key: "Escape" });
    expect(screen.queryByLabelText("New name for Shopping")).not.toBeInTheDocument();
    expect(filters()).toBeInTheDocument();

    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(filters()).toBeNull();
    expect(button("Groups and filters")).toHaveFocus();
  });
});
