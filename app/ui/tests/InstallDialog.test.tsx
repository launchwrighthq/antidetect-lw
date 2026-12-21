import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { CoreApiError } from "../src/api/client.ts";
import type { GroupRecord, StagedExtension } from "../src/api/types.ts";
import { InstallDialog, type InstallDialogProps } from "../src/screens/extensions/InstallDialog.tsx";
import { makeFakeClient, sampleProfiles, sampleStaged } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

const UBLOCK = "ddkjiahejlhfcafbddmgiahcphecmpfh";

// Three groups: the default group, one with a running profile and one with no profile.
function installGroups(): GroupRecord[] {
  return [
    { id: "g-default", name: "Default group", color: null, isDefault: true },
    { id: "g-shop", name: "Shopping", color: null, isDefault: false },
    { id: "g-social", name: "Social", color: null, isDefault: false },
  ];
}

function groupClient(overrides: Parameters<typeof makeFakeClient>[0] = {}) {
  const profiles = sampleProfiles();
  const second = { ...profiles[0]!, id: "p-default-1", name: "Default-01", groupId: "g-default", groupName: "Default group" };
  const third = { ...second, id: "p-default-2", name: "Default-02", display: "hidden" as const };
  return makeFakeClient({
    listGroups: vi.fn(async () => installGroups()),
    listProfiles: vi.fn(async () => [...profiles, second, third]),
    ...overrides,
  });
}

function openDialog(client = groupClient(), props: Partial<InstallDialogProps> = {}) {
  const handlers = { onClose: vi.fn(), onInstalled: vi.fn(), onError: vi.fn() };
  const view = renderWithClient(
    <InstallDialog
      target={{ id: UBLOCK, name: "uBlock Origin Lite" }}
      engineVersion="141.0.7390.54"
      {...handlers}
      {...props}
    />,
    client,
  );
  return { client, view, ...handlers, dialog: screen.getByRole("dialog", { name: "Install extension" }) };
}

describe("InstallDialog (marketplace spec 2.6)", () => {
  it("shows the download with the store icon and name, then the preview with the package icon", async () => {
    let finish: (staged: StagedExtension) => void = () => undefined;
    const client = groupClient({
      stageExtensionFromStore: vi.fn(() => new Promise<StagedExtension>((resolve) => (finish = resolve))),
    });
    const { dialog } = openDialog(client);

    const progress = within(dialog).getByRole("status");
    expect(within(progress).getByText("uBlock Origin Lite")).toBeInTheDocument();
    expect(within(progress).getByText("Downloading from the Chrome Web Store")).toBeInTheDocument();
    expect(progress.querySelector("img")).toHaveAttribute("src", `/api/store/icon/${UBLOCK}`);
    expect(client.stageExtensionFromStore).toHaveBeenCalledWith(UBLOCK);
    expect(within(dialog).getByRole("button", { name: "Install" })).toBeDisabled();

    finish(sampleStaged());
    const preview = await within(dialog).findByLabelText("Package preview");
    expect(within(preview).getByText("uBlock Origin Lite 2025.1102.1500")).toBeInTheDocument();
    expect(within(preview).getByText("Permissions: declarativeNetRequest, storage.")).toBeInTheDocument();
    expect(preview.querySelector("img")).toHaveAttribute("src", "/api/extensions/stage/stage-1/icon");
  });

  it("lists every group with its running profiles and checks the default group", async () => {
    const { dialog } = openDialog();

    const groups = await within(dialog).findByRole("group", { name: "Install in" });
    const rows = await within(groups).findAllByRole("checkbox");
    expect(rows).toHaveLength(4);
    expect(rows[0]).toHaveAccessibleName(/^All profiles/);
    expect(rows[0]).not.toBeChecked();
    expect(within(groups).getByRole("checkbox", { name: /Default group/ })).toBeChecked();
    expect(within(groups).getByRole("checkbox", { name: /Shopping/ })).not.toBeChecked();
    expect(within(groups).getByRole("checkbox", { name: /Default group\s*2 running profiles/ })).toBeInTheDocument();
    expect(within(groups).getByRole("checkbox", { name: /Shopping\s*1 running profile$/ })).toBeInTheDocument();
    expect(within(groups).getByRole("checkbox", { name: /Social\s*No running profile/ })).toBeInTheDocument();
    expect(within(groups).getByText("Running profiles of a checked group load it at once.")).toBeInTheDocument();
  });

  it("commits the package with the checked groups in one call (D5)", async () => {
    const { client, onInstalled, dialog } = openDialog();

    const groups = await within(dialog).findByRole("group", { name: "Install in" });
    fireEvent.click(await within(groups).findByRole("checkbox", { name: /Shopping/ }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Install" }));

    await waitFor(() =>
      expect(client.commitStagedExtension).toHaveBeenCalledWith("stage-1", { groupIds: ["g-default", "g-shop"] }),
    );
    expect(onInstalled).toHaveBeenCalledWith(expect.objectContaining({ name: "uBlock Origin Lite" }));
    expect(client.setExtensionGroups).not.toHaveBeenCalled();
    expect(client.cancelStagedExtension).not.toHaveBeenCalled();
  });

  it("installs to the library only with no box checked", async () => {
    const { client, dialog } = openDialog();

    const groups = await within(dialog).findByRole("group", { name: "Install in" });
    fireEvent.click(await within(groups).findByRole("checkbox", { name: /Default group/ }));
    expect(within(groups).getByText(/^Library only\./)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Install" }));

    await waitFor(() => expect(client.commitStagedExtension).toHaveBeenCalledWith("stage-1", { groupIds: [] }));
  });

  it("commits with All profiles when checked and disables the group boxes", async () => {
    const { client, dialog } = openDialog();

    const groups = await within(dialog).findByRole("group", { name: "Install in" });
    fireEvent.click(await within(groups).findByRole("checkbox", { name: /All profiles/ }));
    const fallback = within(groups).getByRole("checkbox", { name: /Default group/ });
    expect(fallback).toBeDisabled();
    expect(fallback).toBeChecked();
    expect(within(groups).getByText("Every profile gets it. Running profiles load it at once.")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Install" }));

    await waitFor(() =>
      expect(client.commitStagedExtension).toHaveBeenCalledWith("stage-1", {
        groupIds: ["g-default"],
        allProfiles: true,
      }),
    );
  });

  it("shows All profiles with no group and names it in the footnote", async () => {
    const { client, dialog } = openDialog(groupClient({ listGroups: vi.fn(async () => []) }));

    const groups = await within(dialog).findByRole("group", { name: "Install in" });
    const all = await within(groups).findByRole("checkbox", { name: /All profiles/ });
    expect(within(groups).getAllByRole("checkbox")).toHaveLength(1);
    expect(
      within(groups).getByText("Check All profiles, or the extension goes to the library only."),
    ).toBeInTheDocument();

    fireEvent.click(all);
    fireEvent.click(within(dialog).getByRole("button", { name: "Install" }));

    await waitFor(() =>
      expect(client.commitStagedExtension).toHaveBeenCalledWith("stage-1", { groupIds: [], allProfiles: true }),
    );
  });

  it("blocks Install on a refusal and shows no group list", async () => {
    const refusal = { code: "manifest_v2", message: "This extension uses Manifest V2." };
    const client = groupClient({ stageExtensionFromStore: vi.fn(async () => sampleStaged({ refusal })) });
    const { dialog } = openDialog(client);

    expect(await within(dialog).findByText(refusal.message)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Install" })).toBeDisabled();
    expect(within(dialog).queryByRole("group", { name: "Install in" })).toBeNull();
  });

  it("keeps Install off until the proxy risk is accepted, then sends the acceptance", async () => {
    const risk = { code: "proxy_permission", message: "It can change the proxy, so the profile proxy would stop applying." };
    const client = groupClient({ stageExtensionFromStore: vi.fn(async () => sampleStaged({ risks: [risk] })) });
    const { dialog } = openDialog(client);

    expect(await within(dialog).findByText(risk.message)).toBeInTheDocument();
    await within(dialog).findByRole("group", { name: "Install in" });
    const install = within(dialog).getByRole("button", { name: "Install" });
    await waitFor(() => expect(within(dialog).getAllByRole("checkbox").length).toBeGreaterThan(1));
    expect(install).toBeDisabled();

    fireEvent.click(within(dialog).getByRole("checkbox", { name: "I accept this risk" }));
    expect(install).toBeEnabled();
    fireEvent.click(install);
    await waitFor(() =>
      expect(client.commitStagedExtension).toHaveBeenCalledWith("stage-1", {
        groupIds: ["g-default"],
        acceptRisks: ["proxy_permission"],
      }),
    );
  });

  it("cancels the staged package on Cancel", async () => {
    const { client, onClose, dialog } = openDialog();

    await within(dialog).findByLabelText("Package preview");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(client.cancelStagedExtension).toHaveBeenCalledWith("stage-1");
    expect(client.commitStagedExtension).not.toHaveBeenCalled();
  });

  it("cancels a download that ends after the dialog closed", async () => {
    let finish: (staged: StagedExtension) => void = () => undefined;
    const client = groupClient({
      stageExtensionFromStore: vi.fn(() => new Promise<StagedExtension>((resolve) => (finish = resolve))),
    });
    const { onClose, view, dialog } = openDialog(client);

    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(client.cancelStagedExtension).not.toHaveBeenCalled();
    view.unmount();
    finish(sampleStaged());

    await waitFor(() => expect(client.cancelStagedExtension).toHaveBeenCalledWith("stage-1"));
  });

  it("shows the text of a download failure and downloads again on Try again", async () => {
    const stage = vi
      .fn<() => Promise<StagedExtension>>()
      .mockRejectedValueOnce(new CoreApiError(504, "The Chrome Web Store did not answer in time.", "web_store_timeout"))
      .mockResolvedValueOnce(sampleStaged());
    const { dialog } = openDialog(groupClient({ stageExtensionFromStore: stage }));

    expect(await within(dialog).findByText("The Chrome Web Store did not answer in time.")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Install" })).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Try again" }));

    expect(await within(dialog).findByLabelText("Package preview")).toBeInTheDocument();
    expect(stage).toHaveBeenCalledTimes(2);
  });

  it("keeps the dialog open with the error when the commit is refused", async () => {
    const client = groupClient({
      commitStagedExtension: vi.fn(async () => {
        throw new CoreApiError(422, "unknown group g-gone");
      }),
    });
    const { onInstalled, dialog } = openDialog(client);

    await within(dialog).findByRole("group", { name: "Install in" });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Install" })).toBeEnabled());
    fireEvent.click(within(dialog).getByRole("button", { name: "Install" }));

    expect(await within(dialog).findByText("unknown group g-gone")).toBeInTheDocument();
    expect(onInstalled).not.toHaveBeenCalled();
    expect(within(dialog).getByRole("button", { name: "Install" })).toBeEnabled();
  });

  it("shows the id of a pasted link while it downloads", () => {
    const client = groupClient({ stageExtensionFromStore: vi.fn(() => new Promise<StagedExtension>(() => undefined)) });
    const { dialog } = openDialog(client, { target: { id: UBLOCK, name: null } });

    expect(within(within(dialog).getByRole("status")).getByText(UBLOCK)).toBeInTheDocument();
  });
});
