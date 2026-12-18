// Step 2 of the import dialog and its result (profile-backup-transfer spec 2.7 to
// 2.9, D7, board import-preview.svg): the clash choice, the carried device, the
// host fit shortfalls that never block, and the restore report.

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { CoreApiError } from "../src/api/client.ts";
import type { CoreClient } from "../src/api/client.ts";
import type { ImportPreview, RestoreReport } from "../src/api/types.ts";
import { ImportPreviewStep, RestoreResult } from "../src/screens/ImportPreview.tsx";
import { makeFakeClient, samplePreview, sampleRestoreReport } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

const FILE = new File([new Uint8Array(16)], "shopper-us-01-2026-11-22.adprofile");
const CREDENTIALS = { passphrase: "correct horse battery" };

function renderPreview(client: CoreClient, preview: ImportPreview = samplePreview()) {
  const onRestored = vi.fn<(report: RestoreReport) => void>();
  const onBack = vi.fn();
  renderWithClient(
    <ImportPreviewStep file={FILE} credentials={CREDENTIALS} preview={preview} onBack={onBack} onRestored={onRestored} />,
    client,
  );
  return { onRestored, onBack };
}

describe("ImportPreviewStep", () => {
  it("lists what the file holds, by secret name only", () => {
    renderPreview(makeFakeClient());
    expect(screen.getByText("Shopper-US-01")).toBeInTheDocument();
    expect(screen.getByText("Dell XPS 15 9530, Windows 11, Chrome 141")).toBeInTheDocument();
    expect(screen.getByText("143 MB, 1,284 cookies")).toBeInTheDocument();
    expect(screen.getByText("SOCKS5 proxy.example.net:1080, password included")).toBeInTheDocument();
    expect(screen.getByText("iproyal.username, iproyal.password")).toBeInTheDocument();
    expect(
      screen.getByText("3 saved passwords stay behind. Saved passwords move only within one computer."),
    ).toBeInTheDocument();
  });

  it("preselects Keep both for a taken id and restores with that choice", async () => {
    const client = makeFakeClient();
    const { onRestored } = renderPreview(client);
    expect(screen.getByText("A profile with this id is already on this computer.")).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Keep both/ })).toBeChecked();
    expect(screen.getByRole("radio", { name: /Replace/ })).not.toBeChecked();
    expect(screen.getByText(/running both at once looks like one person in two places/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Restore profile" }));
    await vi.waitFor(() => expect(onRestored).toHaveBeenCalled());
    expect(client.importProfile).toHaveBeenCalledWith(FILE, CREDENTIALS, "copy");
  });

  it("sends Replace when the person picks it, and no choice for a free id", async () => {
    const client = makeFakeClient();
    renderPreview(client);
    fireEvent.click(screen.getByRole("radio", { name: /Replace/ }));
    fireEvent.click(screen.getByRole("button", { name: "Restore profile" }));
    await vi.waitFor(() => expect(client.importProfile).toHaveBeenCalledWith(FILE, CREDENTIALS, "replace"));
  });

  it("restores a free id with no clash choice", async () => {
    const client = makeFakeClient();
    renderPreview(client, samplePreview({ clash: { state: "free", existingName: null, running: false } }));
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restore profile" }));
    await vi.waitFor(() => expect(client.importProfile).toHaveBeenCalledWith(FILE, CREDENTIALS, undefined));
  });

  it("says the file carries a device this machine lacks", () => {
    renderPreview(makeFakeClient());
    expect(screen.getByText("This device is not on this machine. The file carries it.")).toBeInTheDocument();
  });

  it("names both Chrome versions and both systems when they differ", () => {
    renderPreview(
      makeFakeClient(),
      samplePreview({
        device: { ...samplePreview().device, state: "present", chromeVersion: "141.0.7390.54", targetChromeVersion: "142.0.7444.3" },
        sourceOs: "linux",
        targetOs: "win32",
      }),
    );
    expect(screen.queryByText("This device is not on this machine. The file carries it.")).not.toBeInTheDocument();
    expect(
      screen.getByText("Dell XPS 15 9530, Windows 11, Chrome 141 in the file, Chrome 142 on this computer"),
    ).toBeInTheDocument();
    expect(screen.getByText(/The file comes from Linux\. This computer runs Windows\./)).toBeInTheDocument();
  });

  it("lists every host fit shortfall and keeps the restore button enabled (D7)", () => {
    const shortfalls = [
      "WebGL2 MAX_TEXTURE_SIZE: claims 32768, this machine 16384",
      "Font Segoe UI Variable is not in the font store",
    ];
    renderPreview(makeFakeClient(), samplePreview({ shortfalls }));
    const list = screen.getByRole("list");
    expect(within(list).getAllByRole("listitem").map((item) => item.textContent)).toEqual(shortfalls);
    expect(screen.getByText(/This machine does not back every claim of this device/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Restore profile" })).toBeEnabled();
  });

  it("disables Replace while the existing profile runs", () => {
    renderPreview(makeFakeClient(), samplePreview({ clash: { state: "taken", existingName: "Shopper-US-01", running: true } }));
    expect(screen.getByRole("radio", { name: /Replace/ })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /Keep both/ })).toBeChecked();
  });

  it("takes the preview of a 409 profile_exists and shows the clash", async () => {
    const taken = samplePreview();
    const client = makeFakeClient({
      importProfile: vi.fn(async () => {
        throw new CoreApiError(409, "profile exists", "profile_exists", { preview: taken });
      }),
    });
    renderPreview(client, samplePreview({ clash: { state: "free", existingName: null, running: false } }));
    fireEvent.click(screen.getByRole("button", { name: "Restore profile" }));
    expect(await screen.findByRole("radio", { name: /Keep both/ })).toBeChecked();
  });

  it("shows a restore failure in a banner and stays on the preview", async () => {
    const client = makeFakeClient({
      importProfile: vi.fn(async () => {
        throw new CoreApiError(422, "no space", "disk_full");
      }),
    });
    const { onRestored } = renderPreview(client);
    fireEvent.click(screen.getByRole("button", { name: "Restore profile" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("not enough free disk space");
    expect(onRestored).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Restore profile" })).toBeEnabled();
  });

  it("goes back to step 1", () => {
    const { onBack } = renderPreview(makeFakeClient());
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(onBack).toHaveBeenCalled();
  });
});

describe("RestoreResult", () => {
  it("lists the cookies queued, the secrets written and kept, and the passwords left behind", () => {
    const onDone = vi.fn();
    renderWithClient(<RestoreResult report={sampleRestoreReport("copy")} onDone={onDone} />, makeFakeClient());
    expect(screen.getByText("Restored Shopper-US-01 (restored).")).toBeInTheDocument();
    expect(screen.getByText("1,284 go in at the first start")).toBeInTheDocument();
    expect(screen.getByText("iproyal.username kept, this computer has one")).toBeInTheDocument();
    expect(screen.getByText("iproyal.password written")).toBeInTheDocument();
    expect(screen.getByText("3 stayed behind")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(onDone).toHaveBeenCalled();
  });

  it("keeps the cookie and password files on the same install", () => {
    const report = sampleRestoreReport("replace", { otherInstall: false, cookiesQueued: 0, passwordsLeftBehind: 0 });
    renderWithClient(<RestoreResult report={report} onDone={vi.fn()} />, makeFakeClient());
    expect(screen.getByText("Kept as files")).toBeInTheDocument();
    expect(screen.getByText("Kept")).toBeInTheDocument();
  });
});
