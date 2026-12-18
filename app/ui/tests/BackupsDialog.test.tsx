import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { CoreApiError } from "../src/api/client.ts";
import { BackupsDialog, formatBackupTime } from "../src/screens/BackupsDialog.tsx";
import { fakeTransferState, makeFakeClient, sampleBackups, samplePreview, sampleSettings } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

function renderDialog(client = makeFakeClient(), name = "Shopper-US-01", id = "p-shop") {
  renderWithClient(<BackupsDialog profileId={id} profileName={name} onClose={vi.fn()} />, client);
  return client;
}

describe("BackupsDialog list (profile-backup-transfer R3, D13)", () => {
  it("lists the backups newest first with the date, the kind and the size, and the schedule line", async () => {
    const client = renderDialog();
    const list = await screen.findByRole("list", { name: "Backups" });

    expect(client.listBackups).toHaveBeenCalledWith("p-shop");
    const rows = within(list).getAllByRole("listitem");
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([
      formatBackupTime("2026-11-22T03:00:00Z"),
      formatBackupTime("2026-11-21T18:42:00Z"),
      formatBackupTime("2026-11-21T03:00:00Z"),
      formatBackupTime("2026-11-20T11:15:00Z"),
    ]);
    expect(within(rows[0]!).getByText("Scheduled, 58 MB")).toBeInTheDocument();
    expect(within(rows[1]!).getByText("Before restore, 57 MB")).toBeInTheDocument();
    expect(within(rows[3]!).getByText("Manual, 55 MB")).toBeInTheDocument();
    expect(within(rows[0]!).getByRole("button", { name: "Restore" })).toBeInTheDocument();
    expect(within(rows[0]!).getByRole("button", { name: "Delete" })).toBeInTheDocument();
    expect(screen.getByText("Every 24 hours, newest 7 kept. Change it in Settings.")).toBeInTheDocument();
  });

  it("formats a date as the board draws it", () => {
    expect(formatBackupTime("2026-11-22T03:00:00Z")).toMatch(/^\d{1,2} Nov 2026, \d{2}:\d{2}$/);
  });

  it("says when scheduled backups are off", async () => {
    const client = makeFakeClient({ getSettings: vi.fn(async () => ({ ...sampleSettings(), backupsEnabled: false })) });
    renderDialog(client);

    expect(await screen.findByText("Scheduled backups are off. Turn them on in Settings.")).toBeInTheDocument();
  });

  it("draws the empty state for a profile with no backup", async () => {
    const client = makeFakeClient({}, fakeTransferState({ backups: [] }));
    renderDialog(client, "Seller-DE-07", "p-seller");

    const dialog = screen.getByRole("dialog", { name: "Backups of Seller-DE-07" });
    expect(await within(dialog).findByText("No backups yet.")).toBeInTheDocument();
    expect(within(dialog).getByText("Turn on scheduled backups in Settings, or back up now.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Back up now" })).toBeEnabled();
  });

  it("deletes a backup only after the row confirm", async () => {
    const state = fakeTransferState();
    const client = renderDialog(makeFakeClient({}, state));
    const list = await screen.findByRole("list", { name: "Backups" });
    const row = within(list).getAllByRole("listitem")[1]!;

    fireEvent.click(within(row).getByRole("button", { name: "Delete" }));
    expect(client.deleteBackup).not.toHaveBeenCalled();
    fireEvent.click(within(row).getByRole("button", { name: "Delete backup" }));

    expect(client.deleteBackup).toHaveBeenCalledWith("b-3");
    await vi.waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(3));
    expect(state.backups.map((backup) => backup.id)).toEqual(["b-4", "b-2", "b-1"]);
  });

  it("backs up now, shows the progress, then re-reads the list", async () => {
    const client = renderDialog();
    await screen.findByRole("list", { name: "Backups" });

    fireEvent.click(screen.getByRole("button", { name: "Back up now" }));

    expect(client.backUpProfile).toHaveBeenCalledWith("p-shop");
    expect(await screen.findByRole("progressbar", { name: "Backing up" })).toBeInTheDocument();
    expect(await screen.findByText("Backed up.", {}, { timeout: 2000 })).toBeInTheDocument();
    expect(client.listBackups).toHaveBeenCalledTimes(2);
  });

  it("backs up a running profile with no stop and shows Live copy on a live backup (live-backup D7)", async () => {
    const [newest, ...rest] = sampleBackups();
    const client = makeFakeClient({}, fakeTransferState({ backups: [{ ...newest!, live: true }, ...rest] }));
    renderDialog(client);
    const list = await screen.findByRole("list", { name: "Backups" });

    expect(within(within(list).getAllByRole("listitem")[0]!).getByText("Scheduled, Live copy, 58 MB")).toBeInTheDocument();
    expect(within(within(list).getAllByRole("listitem")[1]!).getByText("Before restore, 57 MB")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back up now" }));

    expect(await screen.findByRole("progressbar", { name: "Backing up" })).toBeInTheDocument();
    expect(client.stopProfile).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Stop and back up" })).toBeNull();
    expect(screen.queryByText(/Stop it to back it up/)).toBeNull();
  });

  it("shows profile_busy from the core in words", async () => {
    const client = makeFakeClient({
      backUpProfile: vi.fn(async () => {
        throw new CoreApiError(409, "profile p-shop is busy with a running backup", "profile_busy");
      }),
    });
    renderDialog(client);
    await screen.findByRole("list", { name: "Backups" });

    fireEvent.click(screen.getByRole("button", { name: "Back up now" }));
    expect(await screen.findByText("profile p-shop is busy with a running backup")).toBeInTheDocument();
  });
});

describe("BackupsDialog restore (profile-backup-transfer R3, D8)", () => {
  async function openRestore(client = makeFakeClient()) {
    renderDialog(client);
    const list = await screen.findByRole("list", { name: "Backups" });
    fireEvent.click(within(within(list).getAllByRole("listitem")[2]!).getByRole("button", { name: "Restore" }));
    return screen.getByRole("dialog", { name: "Restore a backup" });
  }

  it("opens the clash choice with Replace preselected and restores with replace", async () => {
    const client = makeFakeClient();
    const dialog = await openRestore(client);

    expect(within(dialog).getByText(`Shopper-US-01 from ${formatBackupTime("2026-11-21T03:00:00Z")}`)).toBeInTheDocument();
    expect(await within(dialog).findByRole("radio", { name: /^Replace/ })).toBeChecked();
    expect(within(dialog).getByRole("radio", { name: /^Keep both/ })).not.toBeChecked();
    expect(within(dialog).getByText(/one person in two places/)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Restore" }));

    expect(client.restoreBackup).toHaveBeenCalledWith("b-2", "replace");
    expect(await within(dialog).findByText(/Restored Shopper-US-01\./)).toBeInTheDocument();
    expect(within(dialog).getByText(/state before the restore is in the backup list/)).toBeInTheDocument();
  });

  it("restores as a second profile with Keep both", async () => {
    const client = makeFakeClient();
    const dialog = await openRestore(client);

    fireEvent.click(await within(dialog).findByRole("radio", { name: /^Keep both/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Restore" }));

    expect(client.restoreBackup).toHaveBeenCalledWith("b-2", "copy");
    expect(await within(dialog).findByText("Restored Shopper-US-01 (restored).")).toBeInTheDocument();
  });

  it("disables Replace while the profile runs", async () => {
    const client = makeFakeClient({
      getBackupPreview: vi.fn(async () =>
        samplePreview({ clash: { state: "taken", existingName: "Shopper-US-01", running: true } }),
      ),
    });
    const dialog = await openRestore(client);

    expect(await within(dialog).findByRole("radio", { name: /^Replace/ })).toBeDisabled();
    expect(within(dialog).getByText("The profile must be stopped.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Restore" })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole("radio", { name: /^Keep both/ }));
    expect(within(dialog).getByRole("button", { name: "Restore" })).toBeEnabled();
  });

  it("shows profile_running from the core in words and returns to the list on Cancel", async () => {
    const client = makeFakeClient({
      restoreBackup: vi.fn(async () => {
        throw new CoreApiError(409, "profile p-shop is running", "profile_running");
      }),
    });
    const dialog = await openRestore(client);
    await within(dialog).findByRole("radio", { name: /^Replace/ });

    fireEvent.click(within(dialog).getByRole("button", { name: "Restore" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Stop Shopper-US-01 first");

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("dialog", { name: "Backups of Shopper-US-01" })).toBeInTheDocument();
  });
});
