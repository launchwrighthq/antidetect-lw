// The group rename of the sidebar (group-rename spec 2.3, 3.3): the edit button, Rename group in
// the right click menu, Save and Enter, Escape and the X, and a refused name.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "../src/app/App.tsx";
import { CoreApiError } from "../src/api/client.ts";
import { makeFakeClient } from "./fakeClient.ts";
import { findToast } from "./toastQueries.ts";

function filters() {
  return screen.getByRole("group", { name: "Profile filters" });
}

function groupsSection() {
  return within(screen.getByRole("group", { name: "Groups" }));
}

async function renderApp(client = makeFakeClient()) {
  render(<App client={client} />);
  await screen.findByText("Shopper-US-01");
  return client;
}

function openFromEditButton(name: string): HTMLInputElement {
  const row = within(filters()).getByRole("button", { name: new RegExp(`^${name}`) }).closest(".side-group-row")!;
  fireEvent.mouseOver(row);
  fireEvent.click(within(row as HTMLElement).getByRole("button", { name: `Rename group ${name}` }));
  return screen.getByLabelText(`New name for ${name}`) as HTMLInputElement;
}

describe("group rename", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("opens from the edit button with the name selected, saves on Enter and shows the new name in order", async () => {
    const client = await renderApp();

    const input = openFromEditButton("Shopping");
    expect(input).toHaveValue("Shopping");
    expect(input).toHaveFocus();
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, "Shopping".length]);
    expect(groupsSection().getByRole("button", { name: "Save" })).toBeDisabled();

    fireEvent.change(input, { target: { value: " Toys " } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(client.renameGroup).toHaveBeenCalledWith("g-shop", "Toys");
    expect(await within(filters()).findByRole("button", { name: /^Toys/ })).toBeInTheDocument();
    expect(screen.queryByLabelText("New name for Shopping")).not.toBeInTheDocument();
    const names = groupsSection()
      .getAllByRole("button", { name: /^(Social|Toys)/ })
      .map((button) => button.querySelector(".side-label")?.textContent);
    expect(names).toEqual(["Social", "Toys"]);
    expect(await findToast("Renamed group Shopping to Toys")).toHaveAttribute("data-tone", "ok");
  });

  it("puts Rename group above Delete group in the right click menu, and opens the same field with Save", async () => {
    const client = await renderApp();

    fireEvent.contextMenu(within(filters()).getByRole("button", { name: /^Social/ }));
    const menu = screen.getByRole("menu", { name: "Actions for Social" });
    expect(within(menu).getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      "Rename group",
      "Delete group",
    ]);
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Rename group" }));

    const input = screen.getByLabelText("New name for Social");
    expect(input).toHaveValue("Social");
    fireEvent.change(input, { target: { value: "SOCIAL" } });
    fireEvent.click(groupsSection().getByRole("button", { name: "Save" }));
    expect(client.renameGroup).toHaveBeenCalledWith("g-social", "SOCIAL");
    expect(await within(filters()).findByRole("button", { name: /^SOCIAL/ })).toBeInTheDocument();
  });

  it("keeps the old name on Escape and on the X, sends nothing, and keeps Save off for a blank name", async () => {
    const client = await renderApp();

    const input = openFromEditButton("Shopping");
    fireEvent.change(input, { target: { value: "   " } });
    expect(groupsSection().getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.change(input, { target: { value: "Toys" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByLabelText("New name for Shopping")).not.toBeInTheDocument();

    const again = openFromEditButton("Shopping");
    expect(again).toHaveValue("Shopping");
    fireEvent.change(again, { target: { value: "Toys" } });
    fireEvent.click(groupsSection().getByRole("button", { name: "Cancel" }));

    expect(screen.queryByLabelText("New name for Shopping")).not.toBeInTheDocument();
    expect(within(filters()).getByRole("button", { name: /^Shopping/ })).toBeInTheDocument();
    expect(client.renameGroup).not.toHaveBeenCalled();
  });

  it("keeps the field open with the typed name and the error on a taken name", async () => {
    await renderApp(
      makeFakeClient({
        renameGroup: vi.fn(async () => {
          throw new CoreApiError(409, "a group named social exists", "group_name_taken", { name: "social" });
        }),
      }),
    );

    const input = openFromEditButton("Shopping");
    fireEvent.change(input, { target: { value: "social" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(await groupsSection().findByRole("alert")).toHaveTextContent("A group named social exists. Pick another name.");
    expect(input).toHaveValue("social");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("New name for Shopping")).toBe(input);
  });

  it("shows the message of a 422 answer under the field", async () => {
    const message = "a group name has 64 characters at most, got 65";
    await renderApp(
      makeFakeClient({
        renameGroup: vi.fn(async () => {
          throw new CoreApiError(422, message, "group_name_too_long");
        }),
      }),
    );

    const input = openFromEditButton("Shopping");
    fireEvent.change(input, { target: { value: "x".repeat(65) } });
    fireEvent.click(groupsSection().getByRole("button", { name: "Save" }));

    await waitFor(() => expect(groupsSection().getByRole("alert")).toHaveTextContent(message));
    expect(screen.getByLabelText("New name for Shopping")).toBeInTheDocument();
  });
});
