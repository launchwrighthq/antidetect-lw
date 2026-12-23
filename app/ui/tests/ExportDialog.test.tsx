import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { CoreApiError } from "../src/api/client.ts";
import { ExportDialog } from "../src/screens/ExportDialog.tsx";
import { makeFakeClient, sampleTransferJob } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

const GOOD = "correct horse battery";

function renderDialog(client = makeFakeClient(), onClose = vi.fn(), running = false) {
  renderWithClient(
    <ExportDialog profileId="p-pixel" profileName="Pixel-7-UK-03" running={running} onStarted={vi.fn()} onClose={onClose} />,
    client,
  );
  return { client, onClose, dialog: screen.getByRole("dialog", { name: "Export Pixel-7-UK-03" }) };
}

function typePassphrases(first: string, second: string) {
  fireEvent.change(screen.getByLabelText(/^Passphrase/), { target: { value: first } });
  fireEvent.change(screen.getByLabelText(/^Repeat the passphrase/), { target: { value: second } });
}

describe("ExportDialog (profile-backup-transfer R3, D3, D9)", () => {
  it("draws the ready state: two password fields, secrets on, the export folder, the size estimate and the left-out note", async () => {
    const { dialog } = renderDialog();

    expect(screen.getByLabelText(/^Passphrase/)).toHaveAttribute("type", "password");
    expect(screen.getByLabelText(/^Repeat the passphrase/)).toHaveAttribute("type", "password");
    expect(within(dialog).getByText(/cannot be recovered/)).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Include proxy secrets/ })).toBeChecked();
    expect(await within(dialog).findByText("/home/user/Downloads")).toBeInTheDocument();
    expect(within(dialog).getByText("Caches, GPU caches and crash data")).toBeInTheDocument();
    expect(await within(dialog).findByText("About 143 MB before compression")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Export" })).toBeEnabled();
  });

  it("refuses a passphrase under 12 characters without a call", () => {
    const { client } = renderDialog();
    typePassphrases("short", "short");
    fireEvent.click(screen.getByRole("button", { name: "Export" }));

    expect(screen.getByText("Use 12 characters or more.")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Passphrase/)).toHaveAttribute("aria-invalid", "true");
    expect(client.exportProfile).not.toHaveBeenCalled();
  });

  it("refuses two passphrases that differ without a call", () => {
    const { client } = renderDialog();
    typePassphrases(GOOD, `${GOOD}!`);
    fireEvent.click(screen.getByRole("button", { name: "Export" }));

    expect(screen.getByText("The two passphrases differ.")).toBeInTheDocument();
    expect(client.exportProfile).not.toHaveBeenCalled();
  });

  it("starts the export, shows the byte progress, then the file path and size", async () => {
    const { client, dialog } = renderDialog();
    fireEvent.click(screen.getByRole("checkbox", { name: /Include proxy secrets/ }));
    typePassphrases(GOOD, GOOD);
    fireEvent.click(screen.getByRole("button", { name: "Export" }));

    expect(client.exportProfile).toHaveBeenCalledWith("p-pixel", { passphrase: GOOD, includeSecrets: false });
    const bar = await screen.findByRole("progressbar", { name: "Exporting" });
    expect(
      within(dialog).getByText(
        "Closing this dialog keeps the export running. The profile cannot launch until it ends.",
      ),
    ).toBeInTheDocument();
    expect(await within(dialog).findByText("72 MB of 143 MB", {}, { timeout: 2000 })).toBeInTheDocument();
    expect(bar).toHaveAttribute("aria-valuenow", "71500000");

    expect(await within(dialog).findByText(/^Exported\./, {}, { timeout: 2000 })).toBeInTheDocument();
    expect(within(dialog).getByText("/home/user/Downloads/pixel-7-uk-03-2026-11-22.adprofile")).toBeInTheDocument();
    expect(within(dialog).getByText("58 MB")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Done" })).toBeInTheDocument();
  });

  it("exports a running profile live (D4): info banner, Export, no stop", async () => {
    const { client, dialog } = renderDialog(makeFakeClient(), vi.fn(), true);

    const banner = within(dialog).getByText(
      "Pixel-7-UK-03 keeps running. The export copies what the browser has saved to disk.",
    );
    expect(banner.closest(".banner")).toHaveAttribute("data-tone", "info");
    expect(within(dialog).queryByRole("button", { name: "Stop and export" })).not.toBeInTheDocument();
    typePassphrases(GOOD, GOOD);
    fireEvent.click(within(dialog).getByRole("button", { name: "Export" }));

    expect(await screen.findByRole("progressbar", { name: "Exporting" })).toBeInTheDocument();
    expect(within(dialog).getByText("Closing this dialog keeps the export running.")).toBeInTheDocument();
    expect(within(dialog).queryByText(/cannot launch/)).not.toBeInTheDocument();
    expect(client.exportProfile).toHaveBeenCalledTimes(1);
    expect(client.exportProfile).toHaveBeenCalledWith("p-pixel", { passphrase: GOOD, includeSecrets: true });
    expect(client.stopProfile).not.toHaveBeenCalled();
  });

  it("shows a 409 profile_running of an older core in the danger banner and never stops the profile", async () => {
    const client = makeFakeClient({
      exportProfile: vi.fn(async () => {
        throw new CoreApiError(409, "profile p-pixel is running", "profile_running");
      }),
    });
    const { dialog } = renderDialog(client, vi.fn(), true);
    typePassphrases(GOOD, GOOD);
    fireEvent.click(within(dialog).getByRole("button", { name: "Export" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent("profile p-pixel is running");
    expect(within(dialog).getByRole("button", { name: "Export" })).toBeEnabled();
    expect(client.stopProfile).not.toHaveBeenCalled();
  });

  it("shows a failed job in a danger banner with the reason in words", async () => {
    const client = makeFakeClient({
      getTransferJob: vi.fn(async () => sampleTransferJob({ state: "failed", error: "disk_full" })),
    });
    const { dialog } = renderDialog(client);
    typePassphrases(GOOD, GOOD);
    fireEvent.click(screen.getByRole("button", { name: "Export" }));

    const alert = await within(dialog).findByRole("alert", {}, { timeout: 2000 });
    expect(alert).toHaveTextContent("The disk is full.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));
    expect(screen.getByLabelText(/^Passphrase/)).toBeInTheDocument();
  });

  it("shows a refused start, such as an ephemeral profile, under the form", async () => {
    const client = makeFakeClient({
      exportProfile: vi.fn(async () => {
        throw new CoreApiError(422, "An ephemeral profile cannot be exported.", "profile_ephemeral");
      }),
    });
    renderDialog(client);
    typePassphrases(GOOD, GOOD);
    fireEvent.click(screen.getByRole("button", { name: "Export" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("An ephemeral profile cannot be exported.");
  });
});
