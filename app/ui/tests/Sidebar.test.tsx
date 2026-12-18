// The sidebar, the one navigation of the app: the sections, the profile filters nested under
// Profiles, the filters on another section, and the New group field with Add, X and Escape.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "../src/app/App.tsx";
import { makeFakeClient } from "./fakeClient.ts";
import { findToast } from "./toastQueries.ts";

function filters() {
  return screen.getByRole("group", { name: "Profile filters" });
}

function place(name: string) {
  return within(screen.getByRole("navigation", { name: "Main" })).getByRole("button", { name });
}

async function renderApp(client = makeFakeClient()) {
  render(<App client={client} />);
  await screen.findByText("Shopper-US-01");
  return client;
}

describe("Sidebar", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("is the only navigation, with the brand, and the Profiles head holds Import and New profile", async () => {
    await renderApp();

    expect(screen.getAllByRole("navigation")).toHaveLength(1);
    expect(screen.getByRole("complementary")).toHaveTextContent("Antidetect LW");
    expect(place("Profiles")).toHaveAttribute("aria-current", "page");

    const head = screen.getByRole("heading", { name: "All profiles", level: 1 }).closest("header")!;
    expect(within(head).getByRole("button", { name: "Import" })).toBeInTheDocument();
    expect(within(head).getByRole("button", { name: "New profile" })).toBeInTheDocument();
    expect(within(head).getByRole("button", { name: "More ways to create" })).toBeInTheDocument();
  });

  it("keeps the filters on another section and opens the profile list with the clicked one", async () => {
    await renderApp();

    fireEvent.click(place("Devices"));
    expect(await screen.findByRole("cell", { name: "Windows laptop" })).toBeInTheDocument();
    expect(place("Devices")).toHaveAttribute("aria-current", "page");
    expect(within(filters()).getByRole("button", { name: /^All/ })).not.toHaveAttribute("aria-current");

    fireEvent.click(within(filters()).getByRole("button", { name: /^Running/ }));
    expect(await screen.findByRole("heading", { name: "Running", level: 1 })).toBeInTheDocument();
    expect(place("Profiles")).toHaveAttribute("aria-current", "page");
    expect(within(filters()).getByRole("button", { name: /^Running/ })).toHaveAttribute("aria-current", "true");
    await waitFor(() => expect(screen.queryByLabelText("Pixel-7-UK-03")).not.toBeInTheDocument());
  });

  it("opens a group and the trash from the Settings section", async () => {
    await renderApp();

    fireEvent.click(place("Settings"));
    expect(await screen.findByRole("heading", { name: "Settings" })).toBeInTheDocument();
    fireEvent.click(within(filters()).getByRole("button", { name: /^Shopping/ }));
    expect(await screen.findByRole("heading", { name: "Shopping", level: 1 })).toBeInTheDocument();

    fireEvent.click(place("Settings"));
    fireEvent.click(within(filters()).getByRole("button", { name: /^Trash/ }));
    expect(await screen.findByRole("listitem", { name: "Shopper-US-03" })).toBeInTheDocument();
    expect(within(filters()).getByRole("button", { name: /^Trash/ })).toHaveAttribute("aria-current", "true");
  });

  it("adds a tag clicked on another section and never drops one", async () => {
    await renderApp();
    const tags = await within(filters()).findByRole("group", { name: "Tags" });
    fireEvent.click(within(tags).getByRole("button", { name: "wallet 1" }));
    await waitFor(() => expect(screen.queryByLabelText("Pixel-7-UK-03")).not.toBeInTheDocument());

    fireEvent.click(place("Devices"));
    fireEvent.click(within(tags).getByRole("button", { name: "wallet 1" }));
    expect(await screen.findByLabelText("Shopper-US-01")).toBeInTheDocument();
    expect(within(tags).getByRole("button", { name: "wallet 1" })).toHaveAttribute("aria-current", "true");
    expect(screen.queryByLabelText("Pixel-7-UK-03")).not.toBeInTheDocument();
  });

  it("cancels New group with the X and clears the name", async () => {
    const client = await renderApp();

    fireEvent.click(within(filters()).getByRole("button", { name: "New group" }));
    fireEvent.change(screen.getByLabelText("New group name"), { target: { value: "Drafts" } });
    fireEvent.click(within(filters()).getByRole("button", { name: "Cancel" }));

    expect(screen.queryByLabelText("New group name")).not.toBeInTheDocument();
    fireEvent.click(within(filters()).getByRole("button", { name: "New group" }));
    expect(screen.getByLabelText("New group name")).toHaveValue("");
    expect(client.createGroup).not.toHaveBeenCalled();
  });

  it("cancels New group on Escape and adds on Enter, never with an empty name", async () => {
    const client = await renderApp();

    fireEvent.click(within(filters()).getByRole("button", { name: "New group" }));
    const input = screen.getByLabelText("New group name");
    fireEvent.change(input, { target: { value: "Drafts" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByLabelText("New group name")).not.toBeInTheDocument();

    fireEvent.click(within(filters()).getByRole("button", { name: "New group" }));
    const again = screen.getByLabelText("New group name");
    fireEvent.change(again, { target: { value: "   " } });
    expect(within(filters()).getByRole("button", { name: "Add" })).toBeDisabled();
    fireEvent.keyDown(again, { key: "Enter" });
    expect(client.createGroup).not.toHaveBeenCalled();

    fireEvent.change(again, { target: { value: " Drafts " } });
    fireEvent.keyDown(again, { key: "Enter" });
    expect(client.createGroup).toHaveBeenCalledWith("Drafts");
    expect(await within(filters()).findByRole("button", { name: /^Drafts/ })).toBeInTheDocument();
    expect(screen.queryByLabelText("New group name")).not.toBeInTheDocument();
    expect(await findToast("Created group Drafts")).toHaveAttribute("data-tone", "ok");
  });

  it("shows a refused group write as a danger toast", async () => {
    await renderApp(
      makeFakeClient({
        createGroup: vi.fn(async () => {
          throw new Error("A group with this name already exists.");
        }),
      }),
    );

    fireEvent.click(within(filters()).getByRole("button", { name: "New group" }));
    fireEvent.change(screen.getByLabelText("New group name"), { target: { value: "Shopping" } });
    fireEvent.click(within(filters()).getByRole("button", { name: "Add" }));

    expect(await findToast("A group with this name already exists.")).toHaveAttribute("data-tone", "danger");
    expect(within(filters()).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("deletes a group from its right-click menu after a confirm, and shows All", async () => {
    const client = await renderApp();
    fireEvent.click(within(filters()).getByRole("button", { name: /^Shopping/ }));
    expect(await screen.findByRole("heading", { name: "Shopping", level: 1 })).toBeInTheDocument();

    fireEvent.contextMenu(within(filters()).getByRole("button", { name: /^Shopping/ }));
    fireEvent.click(within(screen.getByRole("menu", { name: "Actions for Shopping" })).getByRole("menuitem", { name: "Delete group" }));
    let dialog = screen.getByRole("dialog", { name: "Delete the group Shopping?" });
    expect(dialog).toHaveTextContent("No profile is deleted.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(client.deleteGroup).not.toHaveBeenCalled();

    fireEvent.contextMenu(within(filters()).getByRole("button", { name: /^Shopping/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete group" }));
    dialog = screen.getByRole("dialog", { name: "Delete the group Shopping?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete group" }));

    await waitFor(() => expect(client.deleteGroup).toHaveBeenCalledWith("g-shop"));
    await waitFor(() => expect(within(filters()).queryByRole("button", { name: /^Shopping/ })).not.toBeInTheDocument());
    expect(await screen.findByRole("heading", { name: "All profiles", level: 1 })).toBeInTheDocument();
    expect(await findToast("Deleted group Shopping")).toHaveAttribute("data-tone", "ok");
  });

  // Organisation spec A3.
  it("lists All, Running and Trash under Profiles, then Groups with the New group button in its head", async () => {
    await renderApp();
    const names = within(filters())
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label") ?? button.textContent ?? "");
    const at = (start: string) => names.findIndex((name) => name.startsWith(start));
    expect(at("All")).toBe(0);
    expect(at("Running")).toBe(1);
    expect(at("Trash")).toBe(2);
    expect(at("New group")).toBe(3);
    expect(at("Shopping")).toBeGreaterThan(3);

    const groups = within(filters()).getByRole("group", { name: "Groups" });
    fireEvent.click(within(groups).getByRole("button", { name: "New group" }));
    expect(within(groups).getByLabelText("New group name")).toHaveFocus();
  });
});
