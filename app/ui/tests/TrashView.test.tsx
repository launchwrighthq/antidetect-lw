import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { purgeLabel, TrashView } from "../src/screens/TrashView.tsx";
import { makeFakeClient, sampleSettings, sampleTrash } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

function renderTrash(client = makeFakeClient()) {
  const onChanged = vi.fn();
  const onError = vi.fn();
  renderWithClient(<TrashView onChanged={onChanged} onError={onError} />, client);
  return { client, onChanged, onError };
}

describe("TrashView", () => {
  it("lists each trashed profile with group, tags, deletion date and the purge countdown", async () => {
    renderTrash();
    const row = await screen.findByRole("listitem", { name: "Shopper-US-03" });
    expect(within(row).getByText("Shopping, ads, aged-2y")).toBeInTheDocument();
    expect(within(row).getByText(/^Deleted 22 Nov 2026, \d\d:\d\d$/)).toBeInTheDocument();
    expect(within(row).getByText(/^Purges (in \d+ days?|today)$/)).toBeInTheDocument();
    expect(screen.getByText("Deleted profiles keep their cookies and history for 30 days, then the app removes them.")).toBeInTheDocument();
  });

  it("shows no purge line when the auto-purge is off", async () => {
    const client = makeFakeClient({
      listTrash: vi.fn(async () => sampleTrash().map((entry) => ({ ...entry, purgeAt: null }))),
      getSettings: vi.fn(async () => ({ ...sampleSettings(), trashRetentionDays: 0 })),
    });
    renderTrash(client);
    const row = await screen.findByRole("listitem", { name: "Shopper-US-03" });
    expect(within(row).queryByText(/Purges/)).not.toBeInTheDocument();
    expect(screen.getByText("Deleted profiles keep their cookies and history until you empty the trash.")).toBeInTheDocument();
  });

  it("restores a profile", async () => {
    const { client, onChanged } = renderTrash();
    const row = await screen.findByRole("listitem", { name: "Shopper-US-03" });
    fireEvent.click(within(row).getByRole("button", { name: "Restore" }));
    expect(client.restoreProfile).toHaveBeenCalledWith("p-trashed");
    expect(await screen.findByText("The trash is empty.")).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledWith("Restored Shopper-US-03");
  });

  it("deletes forever only after the inline confirm", async () => {
    const { client } = renderTrash();
    const row = await screen.findByRole("listitem", { name: "Shopper-US-03" });
    fireEvent.click(within(row).getByRole("button", { name: "Delete forever" }));
    expect(client.deleteProfile).not.toHaveBeenCalled();
    fireEvent.click(within(row).getByRole("button", { name: "Cancel" }));
    fireEvent.click(within(row).getByRole("button", { name: "Delete forever" }));
    fireEvent.click(within(row).getByRole("button", { name: "Delete forever" }));
    expect(client.deleteProfile).toHaveBeenCalledWith("p-trashed", { permanent: true });
    expect(await screen.findByText("The trash is empty.")).toBeInTheDocument();
  });

  it("empties the trash only after the inline confirm", async () => {
    const { client, onChanged } = renderTrash();
    await screen.findByRole("listitem", { name: "Shopper-US-03" });
    fireEvent.click(screen.getByRole("button", { name: "Empty trash" }));
    expect(client.emptyTrash).not.toHaveBeenCalled();
    const confirm = screen.getByRole("group", { name: "Delete every profile in the trash?" });
    fireEvent.click(within(confirm).getByRole("button", { name: "Empty trash" }));
    expect(client.emptyTrash).toHaveBeenCalled();
    expect(await screen.findByText("The trash is empty.")).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledWith("Removed 1 profile from the trash");
  });

  it("reports a profile the empty could not remove", async () => {
    const client = makeFakeClient({
      emptyTrash: vi.fn(async () => ({ purged: 0, failed: [{ id: "p-trashed", message: "folder busy" }] })),
    });
    const { onError } = renderTrash(client);
    await screen.findByRole("listitem", { name: "Shopper-US-03" });
    fireEvent.click(screen.getByRole("button", { name: "Empty trash" }));
    fireEvent.click(within(screen.getByRole("group", { name: /Delete every/ })).getByRole("button", { name: "Empty trash" }));
    await vi.waitFor(() => expect(onError).toHaveBeenCalledWith("1 could not be removed: folder busy"));
  });
});

describe("purgeLabel", () => {
  const now = Date.parse("2026-11-23T12:00:00Z");
  it("counts the days left, rounded up", () => {
    expect(purgeLabel("2026-12-23T11:00:00Z", now)).toBe("Purges in 30 days");
    expect(purgeLabel("2026-11-24T00:00:00Z", now)).toBe("Purges in 1 day");
    expect(purgeLabel("2026-11-23T11:00:00Z", now)).toBe("Purges today");
  });
});
