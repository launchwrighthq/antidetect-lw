// Step 1 of the import dialog (profile-backup-transfer spec 2.4, 2.13, board
// import-dialog.svg): the file and its key, the preview from the first 8 MiB, and
// the words for each import error code.

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { CoreApiError, HttpCoreClient, PREVIEW_SLICE_BYTES } from "../src/api/client.ts";
import type { CoreClient } from "../src/api/client.ts";
import { ImportDialog } from "../src/screens/ImportDialog.tsx";
import { makeFakeClient, samplePreview, sampleRestoreReport } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

function profileFile(name = "shopper-us-01-2026-11-22.adprofile", bytes = 64): File {
  return new File([new Uint8Array(bytes)], name);
}

function pickFile(file: File) {
  fireEvent.change(screen.getByLabelText("Profile file"), { target: { files: [file] } });
}

function renderDialog(client: CoreClient, onImported = vi.fn(), onCancel = vi.fn()) {
  renderWithClient(<ImportDialog onImported={onImported} onCancel={onCancel} />, client);
  return { onImported, onCancel };
}

describe("ImportDialog", () => {
  it("previews a profile file with its passphrase", async () => {
    const client = makeFakeClient();
    renderDialog(client);
    expect(screen.queryByText(/export key stored on this computer/)).not.toBeInTheDocument();
    const next = screen.getByRole("button", { name: "Next" });
    expect(next).toBeDisabled();

    const file = profileFile();
    pickFile(file);
    expect(next).toBeDisabled();
    const passphrase = screen.getByLabelText(/^Passphrase/);
    expect(passphrase).toHaveAttribute("type", "password");
    fireEvent.change(passphrase, { target: { value: "correct horse battery" } });
    fireEvent.click(next);

    expect(await screen.findByRole("button", { name: "Restore profile" })).toBeInTheDocument();
    expect(client.previewImport).toHaveBeenCalledWith(file, { passphrase: "correct horse battery" });
    expect(screen.getByText("Shopper-US-01")).toBeInTheDocument();
  });

  it("asks for the recovery key of a backup file, and may send none for this install", async () => {
    const client = makeFakeClient({ previewImport: vi.fn(async () => samplePreview({ keyKind: "backup" })) });
    renderDialog(client);

    const backup = profileFile("2026-11-22T10-00-00Z.adbackup");
    pickFile(backup);
    expect(screen.queryByLabelText(/^Passphrase/)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Recovery key/)).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByRole("button", { name: "Restore profile" });
    expect(client.previewImport).toHaveBeenLastCalledWith(backup, {});

    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.change(screen.getByLabelText(/Recovery key/), {
      target: { value: " XXXX-XXXX-XXXX-XXXX " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByRole("button", { name: "Restore profile" });
    expect(client.previewImport).toHaveBeenLastCalledWith(backup, { recoveryKey: "XXXX-XXXX-XXXX-XXXX" });
  });

  it("switches a profile file to a recovery key and back", () => {
    renderDialog(makeFakeClient());
    pickFile(profileFile());
    fireEvent.click(screen.getByRole("button", { name: "Use a recovery key instead" }));
    expect(screen.getByLabelText(/Recovery key/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Use a passphrase instead" }));
    expect(screen.getByLabelText(/^Passphrase/)).toBeInTheDocument();
  });

  it("shows a wrong passphrase under the field and writes nothing", async () => {
    const client = makeFakeClient({
      previewImport: vi.fn(async () => {
        throw new CoreApiError(422, "the passphrase does not open the file", "wrong_passphrase");
      }),
    });
    renderDialog(client);
    pickFile(profileFile());
    fireEvent.change(screen.getByLabelText(/^Passphrase/), { target: { value: "wrong passphrase!" } });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    expect(await screen.findByText("This passphrase does not open the file.")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Passphrase/)).toHaveAttribute("aria-invalid", "true");
    expect(client.importProfile).not.toHaveBeenCalled();
  });

  it.each([
    ["not_a_profile_file", {}, "This is not a profile file. Pick a .adprofile or .adbackup file."],
    ["archive_damaged", {}, "The file is damaged or cut short. Nothing is written."],
    [
      "engine_too_old",
      { archiveEngine: "143.0.7500.10", targetEngine: "141.0.7390.54" },
      "The file comes from engine 143.0.7500.10, newer than the newest installed engine 141.0.7390.54. Install a newer engine first.",
    ],
    ["disk_full", {}, "This computer has not enough free disk space for the profile."],
  ])("shows %s in a banner", async (code, fields, text) => {
    const client = makeFakeClient({
      previewImport: vi.fn(async () => {
        throw new CoreApiError(422, `core says ${code}`, code, fields);
      }),
    });
    renderDialog(client);
    pickFile(profileFile());
    fireEvent.change(screen.getByLabelText(/^Passphrase/), { target: { value: "correct horse battery" } });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(text);
    expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
  });

  it("sends only the first 8 MiB of the file for the preview", async () => {
    const forms: FormData[] = [];
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      forms.push(init?.body as FormData);
      return new Response(JSON.stringify(samplePreview()), { status: 200, headers: { "content-type": "application/json" } });
    });
    const client = new HttpCoreClient({ fetchImpl: fetchImpl as unknown as typeof fetch });
    renderDialog(client);

    pickFile(profileFile(undefined, PREVIEW_SLICE_BYTES + 4096));
    fireEvent.change(screen.getByLabelText(/^Passphrase/), { target: { value: "correct horse battery" } });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));

    await screen.findByRole("button", { name: "Restore profile" });
    const form = forms[0]!;
    expect(form.get("preview")).toBe("true");
    expect(form.get("passphrase")).toBe("correct horse battery");
    expect((form.get("file") as Blob).size).toBe(PREVIEW_SLICE_BYTES);
  });

  it("hands the report to the caller from the result step, and cancels from step 1", async () => {
    const client = makeFakeClient();
    const { onImported, onCancel } = renderDialog(client);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalled();

    pickFile(profileFile());
    fireEvent.change(screen.getByLabelText(/^Passphrase/), { target: { value: "correct horse battery" } });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.click(await screen.findByRole("button", { name: "Restore profile" }));
    fireEvent.click(await screen.findByRole("button", { name: "Done" }));

    await waitFor(() => expect(onImported).toHaveBeenCalledWith(sampleRestoreReport("copy")));
  });
});
