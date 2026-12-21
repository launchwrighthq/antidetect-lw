import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { AddExtensionDialog, type AddExtensionDialogProps } from "../src/screens/extensions/AddExtensionDialog.tsx";
import { makeFakeClient, sampleExtensions, sampleStaged } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

const METAMASK = "nkbihfbeogaeaoehlefnkodbefgpgknn";
const MV2_TEXT = "This extension uses Manifest V2. Chrome 141 runs Manifest V3 extensions only.";
const PROXY_RISK = { code: "proxy_permission", message: "It can change the proxy, so the profile proxy would stop applying." };

function openDialog(client = makeFakeClient(), props: Partial<AddExtensionDialogProps> = {}) {
  const handlers = { onClose: vi.fn(), onAdded: vi.fn(), onCheckUpdate: vi.fn() };
  renderWithClient(
    <AddExtensionDialog library={sampleExtensions()} engineVersion="141.0.7390.54" {...handlers} {...props} />,
    client,
  );
  return { client, ...handlers, dialog: screen.getByRole("dialog", { name: props.replace ? `Replace ${props.replace.name}` : "Add from file" }) };
}

function pickCrx(dialog: HTMLElement, name = "wallet.crx"): File {
  const file = new File([new Uint8Array([0x43, 0x72, 0x32, 0x34])], name);
  fireEvent.change(within(dialog).getByLabelText("File"), { target: { files: [file] } });
  return file;
}

describe("AddExtensionDialog sources", () => {
  it("offers the .crx file and Folder tabs only (marketplace spec 2.2)", () => {
    const { dialog } = openDialog();

    const tabs = within(dialog).getAllByRole("tab").map((tab) => tab.textContent);
    expect(tabs).toEqual([".crx file", "Folder"]);
    expect(within(dialog).getByRole("tab", { name: ".crx file" })).toHaveAttribute("aria-selected", "true");
  });

  it("stages a .crx upload, shows the preview and commits it", async () => {
    const { client, onAdded, dialog } = openDialog();

    const file = pickCrx(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview" }));

    const preview = await within(dialog).findByLabelText("Package preview");
    expect(client.stageExtensionFromCrx).toHaveBeenCalledWith(file);
    expect(within(preview).getByText("uBlock Origin Lite 2025.1102.1500")).toBeInTheDocument();
    expect(within(preview).getByText("Manifest V3")).toBeInTheDocument();
    expect(within(preview).getByText("Runs on every site. Sites can see what it adds to pages.")).toBeInTheDocument();
    expect(within(preview).getByText("Permissions: declarativeNetRequest, storage.")).toBeInTheDocument();
    expect(within(preview).getByText("Needs Chrome 122 or later. This engine is Chrome 141.")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Add to library" }));
    await waitFor(() => expect(client.commitStagedExtension).toHaveBeenCalledWith("stage-1"));
    expect(onAdded).toHaveBeenCalledWith(expect.objectContaining({ name: "uBlock Origin Lite" }));
  });

  it("requests the package icon from the stage icon route (R7)", async () => {
    const { dialog } = openDialog();

    pickCrx(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview" }));

    const preview = await within(dialog).findByLabelText("Package preview");
    expect(preview.querySelector("img")).toHaveAttribute("src", "/api/extensions/stage/stage-1/icon");
  });

  it("stages a folder path", async () => {
    const { client, dialog } = openDialog();

    fireEvent.click(within(dialog).getByRole("tab", { name: "Folder" }));
    fireEvent.change(within(dialog).getByLabelText(/Folder path/), { target: { value: " /home/user/ext/helper " } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview" }));

    await within(dialog).findByLabelText("Package preview");
    expect(client.stageExtensionFromFolder).toHaveBeenCalledWith("/home/user/ext/helper");
  });

  it("cancels the staged package when the dialog closes", async () => {
    const { client, onClose, dialog } = openDialog();

    pickCrx(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview" }));
    await within(dialog).findByLabelText("Package preview");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(client.cancelStagedExtension).toHaveBeenCalledWith("stage-1");
    expect(client.commitStagedExtension).not.toHaveBeenCalled();
  });
});

describe("AddExtensionDialog refusals and warnings", () => {
  it("shows the refusal text and keeps Add to library disabled", async () => {
    const client = makeFakeClient({
      stageExtensionFromCrx: vi.fn(async () =>
        sampleStaged({
          source: "crx",
          name: "Old proxy switcher",
          version: "2.4",
          manifestVersion: 2,
          refusal: { code: "manifest_v2", message: MV2_TEXT },
        }),
      ),
    });
    const { dialog } = openDialog(client);

    pickCrx(dialog, "old-proxy-switcher-2.4.crx");
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview" }));

    expect(await within(dialog).findByText(MV2_TEXT)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Add to library" })).toBeDisabled();
    expect(within(dialog).getByText("Manifest V2")).toBeInTheDocument();
  });

  it("keeps Add to library off until the proxy risk is accepted, then sends the acceptance", async () => {
    const client = makeFakeClient({
      stageExtensionFromCrx: vi.fn(async () => sampleStaged({ source: "crx", permissions: ["proxy"], risks: [PROXY_RISK] })),
    });
    const { dialog } = openDialog(client);

    pickCrx(dialog, "vpn-1.3.17.crx");
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview" }));

    expect(await within(dialog).findByText(PROXY_RISK.message)).toBeInTheDocument();
    const add = within(dialog).getByRole("button", { name: "Add to library" });
    const accept = within(dialog).getByRole("checkbox", { name: "I accept this risk" });
    expect(add).toBeDisabled();
    fireEvent.click(accept);
    expect(add).toBeEnabled();
    fireEvent.click(accept);
    expect(add).toBeDisabled();
    fireEvent.click(accept);
    fireEvent.click(add);
    await waitFor(() =>
      expect(client.commitStagedExtension).toHaveBeenCalledWith("stage-1", { acceptRisks: ["proxy_permission"] }),
    );
  });

  it("starts a new stage unaccepted after a new file", async () => {
    const stages = [
      sampleStaged({ stageId: "stage-1", source: "crx", risks: [PROXY_RISK] }),
      sampleStaged({ stageId: "stage-2", source: "crx", risks: [PROXY_RISK] }),
    ];
    const client = makeFakeClient({ stageExtensionFromCrx: vi.fn(async () => stages.shift() ?? sampleStaged()) });
    const { dialog } = openDialog(client);

    pickCrx(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview" }));
    fireEvent.click(await within(dialog).findByRole("checkbox", { name: "I accept this risk" }));
    pickCrx(dialog, "other.crx");
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview" }));

    await waitFor(() => expect(client.stageExtensionFromCrx).toHaveBeenCalledTimes(2));
    const accept = await within(dialog).findByRole("checkbox", { name: "I accept this risk" });
    expect(accept).not.toBeChecked();
    expect(within(dialog).getByRole("button", { name: "Add to library" })).toBeDisabled();
  });

  it("shows the privacy, debugger and native messaging warnings and still commits", async () => {
    const warnings = [
      { code: "privacy", message: "It can change the WebRTC IP policy of the profile." },
      { code: "debugger", message: "It can attach DevTools to tabs. Chrome then shows a debugging bar." },
      { code: "nativeMessaging", message: "Its desktop app link does not work in profiles." },
    ];
    const client = makeFakeClient({ stageExtensionFromCrx: vi.fn(async () => sampleStaged({ source: "crx", warnings })) });
    const { dialog } = openDialog(client);

    pickCrx(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview" }));

    for (const warning of warnings) {
      expect(await within(dialog).findByText(warning.message)).toBeInTheDocument();
    }
    const add = within(dialog).getByRole("button", { name: "Add to library" });
    expect(add).toBeEnabled();
    fireEvent.click(add);
    await waitFor(() => expect(client.commitStagedExtension).toHaveBeenCalledWith("stage-1"));
  });

  it("offers the update check when the file holds a store extension of the library", async () => {
    const refusal = {
      code: "already_in_library",
      message: "The library already holds this extension. Use Update or Replace on its row.",
    };
    const client = makeFakeClient({
      stageExtensionFromCrx: vi.fn(async () =>
        sampleStaged({ source: "crx", id: METAMASK, name: "MetaMask", version: "13.5.0", refusal }),
      ),
    });
    const { onCheckUpdate, dialog } = openDialog(client);

    pickCrx(dialog);
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview" }));

    expect(await within(dialog).findByText(refusal.message)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Add to library" })).toBeDisabled();
    expect(within(dialog).queryByRole("button", { name: /Replace MetaMask/ })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Check MetaMask for an update" }));

    await waitFor(() => expect(onCheckUpdate).toHaveBeenCalledWith(expect.objectContaining({ id: METAMASK })));
    expect(client.cancelStagedExtension).toHaveBeenCalledWith("stage-1");
  });

  it("offers Replace when a folder id is already in the library", async () => {
    const ops = sampleExtensions()[1]!;
    const refusal = { code: "already_in_library", message: "The library already holds this extension." };
    const client = makeFakeClient({
      stageExtensionFromFolder: vi.fn(async () => sampleStaged({ source: "folder", id: ops.id, name: ops.name, refusal })),
    });
    const { dialog } = openDialog(client);

    fireEvent.click(within(dialog).getByRole("tab", { name: "Folder" }));
    fireEvent.change(within(dialog).getByLabelText(/Folder path/), { target: { value: "/srv/ops-helper" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Preview" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Replace Ops order helper with this package" }));

    await waitFor(() => expect(client.replaceExtension).toHaveBeenCalledWith(ops.id, { path: "/srv/ops-helper" }));
    fireEvent.click(await within(dialog).findByRole("button", { name: "Replace" }));
    await waitFor(() => expect(client.commitStagedExtension).toHaveBeenCalledWith("stage-1"));
  });
});
