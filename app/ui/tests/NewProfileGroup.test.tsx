// A new profile takes the group selected in the rail (marketplace spec 2.8, D7).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "../src/app/App.tsx";
import { ProfileEditor } from "../src/screens/ProfileEditor.tsx";
import { makeFakeClient } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

function filters() {
  return screen.getByRole("group", { name: "Profile filters" });
}

async function renderApp(client = makeFakeClient()) {
  render(<App client={client} />);
  await screen.findByText("Shopper-US-01");
  return client;
}

async function saveNewProfile(name: string) {
  fireEvent.click(screen.getByRole("button", { name: "New profile" }));
  fireEvent.change(await screen.findByLabelText("Profile name"), { target: { value: name } });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
}

describe("New profile in a group", () => {
  // The rail selection lives in localStorage, so it must not reach the next test.
  beforeEach(() => window.localStorage.clear());
  afterEach(() => window.localStorage.clear());

  it("posts the group selected in the rail and shows it in Identity", async () => {
    const client = await renderApp();

    fireEvent.click(within(filters()).getByRole("button", { name: /^Shopping/ }));
    await screen.findByRole("heading", { name: "Shopping", level: 1 });
    fireEvent.click(screen.getByRole("button", { name: "New profile" }));
    expect(await screen.findByLabelText("Profile group")).toHaveValue("g-shop");

    fireEvent.change(screen.getByLabelText("Profile name"), { target: { value: "Shopper-US-02" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(client.createProfile).toHaveBeenCalled());
    expect(vi.mocked(client.createProfile).mock.calls[0]![0]).toMatchObject({ name: "Shopper-US-02", groupId: "g-shop" });
  });

  it("posts no groupId with no group selected", async () => {
    const client = await renderApp();

    await saveNewProfile("Loose-01");

    await waitFor(() => expect(client.createProfile).toHaveBeenCalled());
    expect(vi.mocked(client.createProfile).mock.calls[0]![0]).not.toHaveProperty("groupId");
  });

  it("posts the group that the user picks in place of the rail group", async () => {
    const client = await renderApp();

    fireEvent.click(within(filters()).getByRole("button", { name: /^Shopping/ }));
    await screen.findByRole("heading", { name: "Shopping", level: 1 });
    fireEvent.click(screen.getByRole("button", { name: "New profile" }));
    fireEvent.change(await screen.findByLabelText("Profile group"), { target: { value: "g-social" } });
    fireEvent.change(screen.getByLabelText("Profile name"), { target: { value: "Social-04" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(client.createProfile).toHaveBeenCalled());
    expect(vi.mocked(client.createProfile).mock.calls[0]![0]).toMatchObject({ groupId: "g-social" });
  });

  it("opens Create several with the group selected in the rail", async () => {
    await renderApp();

    fireEvent.click(within(filters()).getByRole("button", { name: /^Shopping/ }));
    await screen.findByRole("heading", { name: "Shopping", level: 1 });
    fireEvent.click(screen.getByRole("button", { name: "More ways to create" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Create several" }));

    const dialog = await screen.findByRole("dialog", { name: "Create several" });
    expect(await within(dialog).findByLabelText("Group")).toHaveValue("Shopping");
  });

  it("opens Create several with no group when none is selected", async () => {
    await renderApp();

    fireEvent.click(screen.getByRole("button", { name: "More ways to create" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Create several" }));

    const dialog = await screen.findByRole("dialog", { name: "Create several" });
    expect(await within(dialog).findByLabelText("Group")).toHaveValue("");
  });

  it("gives a new profile no group when the rail group no longer exists", async () => {
    renderWithClient(
      <ProfileEditor profileId={null} groupId="g-gone" onSaved={vi.fn()} onCancel={vi.fn()} />,
      makeFakeClient(),
    );

    expect(await screen.findByLabelText("Profile group")).toHaveValue("");
  });
});
