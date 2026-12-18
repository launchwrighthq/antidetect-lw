// R4 of organisation spec: the Profiles section of Settings edits statuses, tags and the
// retention. The status and tag lists fold under their summary rows.

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { CoreApiError } from "../src/api/client.ts";
import { Settings } from "../src/screens/Settings.tsx";
import { makeFakeClient } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";
import { findToast } from "./toastQueries.ts";

async function renderSettings() {
  const client = makeFakeClient();
  renderWithClient(<Settings />, client);
  fireEvent.click(await screen.findByRole("button", { name: "Show statuses" }));
  const statuses = screen.getByRole("list", { name: "Statuses" });
  return { client, statuses };
}

function statusNames(): string[] {
  const list = screen.getByRole("list", { name: "Statuses" });
  return within(list)
    .getAllByRole("textbox")
    .map((input) => (input as HTMLInputElement).value);
}

describe("Settings, Organisation", () => {
  it("folds the status and tag lists under summary rows", async () => {
    renderWithClient(<Settings />, makeFakeClient());
    const show = await screen.findByRole("button", { name: "Show statuses" });
    expect(show).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("list", { name: "Statuses" })).not.toBeInTheDocument();
    expect(screen.getByText("New, Warming, Active, Flagged, Retired. The first status is the status of a new profile.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show tags" })).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(show);
    expect(screen.getByRole("button", { name: "Hide statuses" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("list", { name: "Statuses" })).toBeInTheDocument();
  });

  it("lists the statuses in order with their counts", async () => {
    const { statuses } = await renderSettings();
    expect(statusNames()).toEqual(["New", "Warming", "Active", "Flagged", "Retired"]);
    expect(within(statuses).getAllByText("1 profile")).toHaveLength(3);
    expect(within(statuses).getAllByText("0 profiles")).toHaveLength(2);
  });

  it("adds a status", async () => {
    const { client } = await renderSettings();
    fireEvent.click(screen.getByRole("button", { name: "Add status" }));
    fireEvent.change(screen.getByLabelText("Name of the new status"), { target: { value: "Banned" } });
    fireEvent.click(within(screen.getByRole("group", { name: "New status" })).getByRole("button", { name: "Add" }));

    expect(client.createStatus).toHaveBeenCalledWith({ name: "Banned", color: expect.stringMatching(/^#[0-9A-F]{6}$/i) });
    await waitFor(() => expect(statusNames()).toEqual(["New", "Warming", "Active", "Flagged", "Retired", "Banned"]));
  });

  it("renames a status on blur and recolors it", async () => {
    const { client } = await renderSettings();
    const name = screen.getByLabelText("Name of status New");
    fireEvent.change(name, { target: { value: "Fresh" } });
    fireEvent.blur(name);
    expect(client.updateStatus).toHaveBeenCalledWith("new", { name: "Fresh" });

    fireEvent.change(screen.getByLabelText("Color of Warming"), { target: { value: "#123456" } });
    expect(client.updateStatus).toHaveBeenCalledWith("warming", { color: "#123456" });
    await waitFor(() => expect(statusNames()[0]).toBe("Fresh"));
  });

  it("restores an emptied name without a request", async () => {
    const { client } = await renderSettings();
    const name = screen.getByLabelText("Name of status New");
    fireEvent.change(name, { target: { value: "  " } });
    fireEvent.blur(name);
    expect(client.updateStatus).not.toHaveBeenCalled();
    expect(name).toHaveValue("New");
  });

  it("reorders the statuses with Up and Down", async () => {
    const { client } = await renderSettings();
    expect(screen.getByRole("button", { name: "Move New up" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Move Retired down" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Move Active up" }));
    expect(client.reorderStatuses).toHaveBeenCalledWith(["new", "active", "warming", "flagged", "retired"]);
    await waitFor(() => expect(statusNames()).toEqual(["New", "Active", "Warming", "Flagged", "Retired"]));
  });

  it("deletes a status in use after picking where its profiles move", async () => {
    const { client } = await renderSettings();
    fireEvent.click(screen.getByRole("button", { name: "Delete status Flagged" }));
    const confirm = screen.getByRole("group", { name: "Delete Flagged" });
    expect(within(confirm).getByText(/Flagged is set on 1 profile\. Move it to/)).toBeInTheDocument();

    fireEvent.change(within(confirm).getByLabelText("Move its profiles to"), { target: { value: "retired" } });
    fireEvent.click(within(confirm).getByRole("button", { name: "Delete status" }));

    expect(client.deleteStatus).toHaveBeenCalledWith("flagged", "retired");
    await waitFor(() => expect(statusNames()).toEqual(["New", "Warming", "Active", "Retired"]));
  });

  it("deletes an unused status with no replacement", async () => {
    const { client } = await renderSettings();
    fireEvent.click(screen.getByRole("button", { name: "Delete status Retired" }));
    const confirm = screen.getByRole("group", { name: "Delete Retired" });
    expect(within(confirm).queryByLabelText("Move its profiles to")).not.toBeInTheDocument();
    fireEvent.click(within(confirm).getByRole("button", { name: "Delete status" }));
    expect(client.deleteStatus).toHaveBeenCalledWith("retired", undefined);
  });

  it("renames, recolors and deletes a tag", async () => {
    const { client } = await renderSettings();
    fireEvent.click(screen.getByRole("button", { name: "Show tags" }));
    const tags = screen.getByRole("list", { name: "Tags" });
    expect(within(tags).getByText("2 profiles")).toBeInTheDocument();

    const name = within(tags).getByLabelText("Name of tag ads");
    fireEvent.change(name, { target: { value: "ads-2026" } });
    fireEvent.blur(name);
    expect(client.updateTag).toHaveBeenCalledWith("t-ads", { name: "ads-2026" });
    expect(await findToast("Renamed tag ads to ads-2026")).toHaveAttribute("data-tone", "ok");

    fireEvent.change(within(tags).getByLabelText("Color of wallet"), { target: { value: "#00aa00" } });
    expect(client.updateTag).toHaveBeenCalledWith("t-wallet", { color: "#00AA00" });

    fireEvent.click(within(tags).getByRole("button", { name: "Delete tag checkout" }));
    const confirm = within(tags).getByRole("group", { name: "Delete checkout" });
    expect(within(confirm).getByText("Delete checkout? It leaves 1 profile. Nothing else changes.")).toBeInTheDocument();
    fireEvent.click(within(confirm).getByRole("button", { name: "Delete tag" }));
    expect(client.deleteTag).toHaveBeenCalledWith("t-checkout");
    await waitFor(() => expect(within(tags).queryByLabelText("Name of tag checkout")).not.toBeInTheDocument());
    expect(await findToast("Deleted tag checkout")).toHaveAttribute("data-tone", "ok");
  });

  it("shows a refused rename and keeps the old name", async () => {
    const client = makeFakeClient({
      updateStatus: vi.fn(async () => {
        throw new CoreApiError(409, "A status with this name already exists.", "status_exists");
      }),
    });
    renderWithClient(<Settings />, client);
    fireEvent.click(await screen.findByRole("button", { name: "Show statuses" }));
    const name = screen.getByLabelText("Name of status New");
    fireEvent.change(name, { target: { value: "warming" } });
    fireEvent.blur(name);
    expect(await findToast("A status with this name already exists.")).toHaveAttribute("data-tone", "danger");
    await waitFor(() => expect(statusNames()[0]).toBe("New"));
  });

  it("saves the trash retention with the settings and refuses a value out of range", async () => {
    const { client } = await renderSettings();
    const days = screen.getByLabelText("Keep deleted profiles days");
    expect(days).toHaveValue(30);

    fireEvent.change(days, { target: { value: "400" } });
    expect(screen.getByRole("button", { name: "Save settings" })).toBeDisabled();
    expect(screen.getByText("Enter a whole number of days from 0 to 365.")).toBeInTheDocument();

    fireEvent.change(days, { target: { value: "7" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(client.updateSettings).toHaveBeenCalledWith(expect.objectContaining({ trashRetentionDays: 7 }));
    expect(await screen.findByText("Settings saved")).toBeInTheDocument();
  });

  it("puts the Profiles section above Engines", async () => {
    await renderSettings();
    const headings = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
    expect(headings.indexOf("Profiles")).toBeGreaterThanOrEqual(0);
    expect(headings.indexOf("Profiles")).toBeLessThan(headings.indexOf("Engines"));
  });
});
