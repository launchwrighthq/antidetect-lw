// The Backups section of Settings (profile-backup-transfer spec 2.4, 2.14, 2.15,
// D3, board settings-backups.svg): the defaults, the field checks, the save of the
// five fields, a refused setting, and the recovery key shown on request.

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { CoreApiError } from "../src/api/client.ts";
import type { AppSettings } from "../src/api/types.ts";
import { Settings } from "../src/screens/Settings.tsx";
import { makeFakeClient, sampleSettings } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

const RECOVERY_KEY = "XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX";

// The spec 2.14 defaults on a fresh install.
function defaultSettings(): AppSettings {
  return {
    ...sampleSettings(),
    backupsEnabled: false,
    backupIntervalHours: 24,
    backupKeep: 7,
    backupFolder: "/home/user/.antidetect-lw/backups",
    exportFolder: "/home/user/Downloads",
  };
}

function clientWith(settings = defaultSettings(), extra: Parameters<typeof makeFakeClient>[0] = {}) {
  return makeFakeClient({
    getSettings: vi.fn(async () => settings),
    updateSettings: vi.fn(async (patch) => ({ ...settings, ...patch })),
    getRecoveryKey: vi.fn(async () => RECOVERY_KEY),
    ...extra,
  });
}

describe("BackupSettings", () => {
  it("shows the defaults: off, every 24 hours, keep 7, the two folders", async () => {
    renderWithClient(<Settings />, clientWith());
    const toggle = await screen.findByRole("switch", { name: "Scheduled backups" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(screen.getByLabelText("Backup interval")).toHaveValue("24");
    expect(
      Array.from((screen.getByLabelText("Backup interval") as HTMLSelectElement).options).map((option) => option.value),
    ).toEqual(["6", "12", "24", "168"]);
    expect(screen.getByLabelText("Backups to keep per profile")).toHaveValue(7);
    expect(screen.getByLabelText("Backup folder")).toHaveValue("/home/user/.antidetect-lw/backups");
    expect(screen.getByLabelText("Export folder")).toHaveValue("/home/user/Downloads");
    expect(screen.getByText(/A disk fault that takes this computer's secrets file and this folder loses the backups/)).toBeInTheDocument();
  });

  it("saves the five backup fields through the Settings save", async () => {
    const client = clientWith();
    renderWithClient(<Settings />, client);
    fireEvent.click(await screen.findByRole("switch", { name: "Scheduled backups" }));
    fireEvent.change(screen.getByLabelText("Backup interval"), { target: { value: "6" } });
    fireEvent.change(screen.getByLabelText("Backups to keep per profile"), { target: { value: "14" } });
    fireEvent.change(screen.getByLabelText("Backup folder"), { target: { value: " /mnt/backup/antidetect " } });
    fireEvent.change(screen.getByLabelText("Export folder"), { target: { value: "C:\\Users\\user\\Downloads" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));

    await waitFor(() =>
      expect(client.updateSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          backupsEnabled: true,
          backupIntervalHours: 6,
          backupKeep: 14,
          backupFolder: "/mnt/backup/antidetect",
          exportFolder: "C:\\Users\\user\\Downloads",
        }),
      ),
    );
    expect(await screen.findByText("Settings saved")).toBeInTheDocument();
  });

  it.each([
    ["0", "Keep 1 to 50 backups."],
    ["51", "Keep 1 to 50 backups."],
    ["", "Keep 1 to 50 backups."],
  ])("refuses keep %j before the save", async (value, text) => {
    const client = clientWith();
    renderWithClient(<Settings />, client);
    fireEvent.change(await screen.findByLabelText("Backups to keep per profile"), { target: { value } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.getByLabelText("Backups to keep per profile")).toHaveAttribute("aria-invalid", "true");
    expect(client.updateSettings).not.toHaveBeenCalled();
  });

  it("refuses a folder that is not an absolute path", async () => {
    const client = clientWith();
    renderWithClient(<Settings />, client);
    fireEvent.change(await screen.findByLabelText("Backup folder"), { target: { value: "backups" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByText("Type an absolute folder path.")).toBeInTheDocument();
    expect(client.updateSettings).not.toHaveBeenCalled();
  });

  it("shows a 422 invalid_setting in a banner", async () => {
    const client = clientWith(defaultSettings(), {
      updateSettings: vi.fn(async () => {
        throw new CoreApiError(422, "backupFolder /mnt/gone is not a writable folder", "invalid_setting");
      }),
    });
    renderWithClient(<Settings />, client);
    fireEvent.change(await screen.findByLabelText("Backup folder"), { target: { value: "/mnt/gone" } });
    fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("backupFolder /mnt/gone is not a writable folder");
  });

  it("shows the recovery key on request and hides it again (D3)", async () => {
    const client = clientWith();
    renderWithClient(<Settings />, client);
    expect(await screen.findByText(/Opens every backup on another computer/)).toBeInTheDocument();
    expect(screen.queryByText(RECOVERY_KEY)).not.toBeInTheDocument();
    expect(client.getRecoveryKey).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Show recovery key" }));
    const key = await screen.findByText(RECOVERY_KEY);
    expect(key).toHaveClass("recovery-key", "mono");
    expect(client.getRecoveryKey).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Hide" }));
    expect(screen.queryByText(RECOVERY_KEY)).not.toBeInTheDocument();
  });
});
