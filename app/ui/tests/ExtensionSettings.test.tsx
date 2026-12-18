// The Settings dialog of a library extension (extension-settings spec 2.9, R11): the action only
// with a managed schema, one field per schema type, the three-state switch, reset and save, and
// the live apply toast.

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { CoreApiError, HttpCoreClient } from "../src/api/client.ts";
import type { ExtensionManagedSettings, LiveLoadEntry } from "../src/api/types.ts";
import { Extensions } from "../src/screens/Extensions.tsx";
import { makeFakeClient, sampleManagedSettings } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";
import { findToast } from "./toastQueries.ts";

const METAMASK = "nkbihfbeogaeaoehlefnkodbefgpgknn";
const OPS = "hmjkmjkepdijhoojdojkdfohbdgmmhki";

const SCHEMA = {
  type: "object",
  properties: {
    disableInstallHelp: {
      type: "boolean",
      title: "Disable install help",
      description: "Do not open the help page after install.",
    },
    orderPrefix: { type: "string", title: "Order prefix" },
    timeoutSeconds: { type: "number", title: "Timeout" },
    maxTabs: { type: "integer", title: "Tab limit" },
    hosts: { type: "array", title: "Hosts", items: { type: "string" } },
    branding: { type: "object", title: "Branding" },
    untitled: { type: "boolean" },
  },
};

function opsSettings(overrides: Partial<ExtensionManagedSettings> = {}): ExtensionManagedSettings {
  return sampleManagedSettings({
    extensionId: OPS,
    schema: SCHEMA,
    defaults: { disableInstallHelp: true, maxTabs: 4 },
    effective: { disableInstallHelp: true, maxTabs: 4 },
    ...overrides,
  });
}

function clientWith(ops: ExtensionManagedSettings, answer?: Partial<ExtensionManagedSettings>) {
  return makeFakeClient({
    getExtensionManagedSettings: vi.fn(async (id: string) =>
      id === OPS ? ops : sampleManagedSettings({ extensionId: id }),
    ),
    setExtensionManagedSettings: vi.fn(async (_id: string, settings: Record<string, unknown> | null) =>
      opsSettings({ user: settings, liveApply: [], ...answer }),
    ),
  });
}

async function openSettings(client = clientWith(opsSettings())) {
  renderWithClient(<Extensions onShowProfiles={vi.fn()} />, client);
  const row = await screen.findByRole("row", { name: "Ops order helper" });
  await waitFor(() => expect(client.getExtensionManagedSettings).toHaveBeenCalledWith(OPS));
  fireEvent.click(within(row).getByRole("button", { name: "Actions for Ops order helper" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Settings" }));
  return { client, dialog: await screen.findByRole("dialog", { name: "Settings of Ops order helper" }) };
}

function entry(status: LiveLoadEntry["status"], profileName: string, message: string | null = null): LiveLoadEntry {
  return { profileId: `p-${profileName}`, profileName, extensionId: OPS, status, message };
}

describe("Extension settings", () => {
  it("offers Settings only on a row whose extension has a managed schema", async () => {
    const client = clientWith(opsSettings());
    renderWithClient(<Extensions onShowProfiles={vi.fn()} />, client);
    await screen.findByRole("row", { name: "MetaMask" });
    await waitFor(() => expect(client.getExtensionManagedSettings).toHaveBeenCalledWith(METAMASK));

    fireEvent.click(screen.getByRole("button", { name: "Actions for MetaMask" }));
    expect(screen.queryByRole("menuitem", { name: "Settings" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Actions for Ops order helper" }));
    expect(await screen.findByRole("menuitem", { name: "Settings" })).toBeInTheDocument();
  });

  it("builds one field per schema type with its title, description and default", async () => {
    const { dialog } = await openSettings();

    const help = within(dialog).getByRole("group", { name: "Disable install help" });
    expect(within(help).getByText("Do not open the help page after install. Default: on.")).toBeInTheDocument();
    expect(within(help).getAllByRole("radio").map((radio) => radio.textContent)).toEqual(["Default", "On", "Off"]);
    expect(within(dialog).getByRole("group", { name: "untitled" })).toBeInTheDocument();

    expect(within(dialog).getByLabelText("Order prefix").tagName).toBe("INPUT");
    expect(within(dialog).getByLabelText("Timeout").tagName).toBe("INPUT");
    expect(within(dialog).getByLabelText("Tab limit").tagName).toBe("INPUT");
    expect(within(dialog).getByText("Default: 4.")).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Hosts").tagName).toBe("TEXTAREA");
    expect(within(dialog).getByLabelText("Branding").tagName).toBe("TEXTAREA");
    expect(within(dialog).getAllByText("Default: not set.")).toHaveLength(5);
  });

  it("starts each field from the user's values, and a boolean without one at Default", async () => {
    const { dialog } = await openSettings(
      clientWith(opsSettings({ user: { untitled: false, orderPrefix: "OPS-", hosts: ["a.example"] } })),
    );

    const help = within(dialog).getByRole("group", { name: "Disable install help" });
    expect(within(help).getByRole("radio", { name: "Default" })).toHaveAttribute("aria-checked", "true");
    const untitled = within(dialog).getByRole("group", { name: "untitled" });
    expect(within(untitled).getByRole("radio", { name: "Off" })).toHaveAttribute("aria-checked", "true");
    expect(within(dialog).getByLabelText("Order prefix")).toHaveValue("OPS-");
    expect(within(dialog).getByLabelText("Hosts")).toHaveValue('[\n  "a.example"\n]');
  });

  it("saves only the fields that leave the default, with the typed values", async () => {
    const { client, dialog } = await openSettings(clientWith(opsSettings({ user: { untitled: true } })));

    const help = within(dialog).getByRole("group", { name: "Disable install help" });
    fireEvent.click(within(help).getByRole("radio", { name: "Off" }));
    const untitled = within(dialog).getByRole("group", { name: "untitled" });
    fireEvent.click(within(untitled).getByRole("radio", { name: "Default" }));
    fireEvent.change(within(dialog).getByLabelText("Timeout"), { target: { value: "2.5" } });
    fireEvent.change(within(dialog).getByLabelText("Tab limit"), { target: { value: "8" } });
    fireEvent.change(within(dialog).getByLabelText("Hosts"), { target: { value: '["a.example"]' } });
    fireEvent.change(within(dialog).getByLabelText("Branding"), { target: { value: '{"color":"red"}' } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(client.setExtensionManagedSettings).toHaveBeenCalledWith(OPS, {
        disableInstallHelp: false,
        timeoutSeconds: 2.5,
        maxTabs: 8,
        hosts: ["a.example"],
        branding: { color: "red" },
      }),
    );
    expect(await findToast("Saved the settings of Ops order helper. Each profile gets them at its next launch.")).toHaveAttribute(
      "data-tone",
      "ok",
    );
    expect(screen.queryByRole("dialog", { name: "Settings of Ops order helper" })).toBeNull();
  });

  it("keeps a user null, which removes the key, while its field shows the default", async () => {
    const { client, dialog } = await openSettings(clientWith(opsSettings({ user: { maxTabs: null } })));

    expect(within(dialog).getByLabelText("Tab limit")).toHaveValue("");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(client.setExtensionManagedSettings).toHaveBeenCalledWith(OPS, { maxTabs: null }));
  });

  it("refuses a wrong number, a fraction for an integer and wrong JSON before the save", async () => {
    const { client, dialog } = await openSettings();
    const save = within(dialog).getByRole("button", { name: "Save" });

    fireEvent.change(within(dialog).getByLabelText("Timeout"), { target: { value: "soon" } });
    expect(within(dialog).getByText("Enter a number.")).toBeInTheDocument();
    expect(save).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText("Timeout"), { target: { value: "" } });

    fireEvent.change(within(dialog).getByLabelText("Tab limit"), { target: { value: "1.5" } });
    expect(within(dialog).getByText("Enter a whole number.")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Tab limit"), { target: { value: "" } });

    fireEvent.change(within(dialog).getByLabelText("Hosts"), { target: { value: '{"a":1}' } });
    expect(within(dialog).getByText("Enter a JSON array.")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Hosts"), { target: { value: "" } });

    fireEvent.change(within(dialog).getByLabelText("Branding"), { target: { value: "{color" } });
    expect(within(dialog).getByText(/^This is not valid JSON\./)).toBeInTheDocument();
    expect(save).toBeDisabled();

    fireEvent.change(within(dialog).getByLabelText("Branding"), { target: { value: "" } });
    expect(save).toBeEnabled();
    expect(client.setExtensionManagedSettings).not.toHaveBeenCalled();
  });

  it("resets to the defaults with a null write", async () => {
    const { client, dialog } = await openSettings(
      clientWith(opsSettings({ user: { disableInstallHelp: false } }), {
        liveApply: [entry("applied", "Ops-01"), entry("applied", "Ops-02")],
      }),
    );

    fireEvent.click(within(dialog).getByRole("button", { name: "Reset to defaults" }));
    await waitFor(() => expect(client.setExtensionManagedSettings).toHaveBeenCalledWith(OPS, null));
    expect(
      await findToast("Reset the settings of Ops order helper to the defaults. Applied in 2 running profiles."),
    ).toHaveAttribute("data-tone", "ok");
  });

  it("turns Reset off when the user has no values", async () => {
    const { dialog } = await openSettings();
    expect(within(dialog).getByRole("button", { name: "Reset to defaults" })).toBeDisabled();
  });

  it("shows the engines that apply at the next launch and the failures in the toast", async () => {
    const restart = "This engine version applies extension settings at the next launch.";
    const { dialog } = await openSettings(
      clientWith(opsSettings(), {
        liveApply: [entry("applied", "Ops-01"), entry("needs_restart", "Ops-02", restart), entry("failed", "Ops-03", "timeout")],
      }),
    );

    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await findToast(
        `Saved the settings of Ops order helper. Applied in 1 running profile. Ops-02: ${restart} Ops-03 did not get them. It gets them at the next launch. Reason: timeout`,
      ),
    ).toHaveAttribute("data-tone", "warn");
  });

  it("keeps the dialog open with the core's message when the write fails", async () => {
    const client = clientWith(opsSettings());
    client.setExtensionManagedSettings = vi.fn(async () => {
      throw new CoreApiError(422, "maxTabs must be integer");
    });
    const { dialog } = await openSettings(client);

    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("maxTabs must be integer")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Save" })).toBeEnabled();
  });

  it("opens the dialog again with the answer of the last write", async () => {
    const { dialog } = await openSettings();

    fireEvent.change(within(dialog).getByLabelText("Order prefix"), { target: { value: "OPS-" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Settings of Ops order helper" })).toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Actions for Ops order helper" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "Settings" }));
    const again = await screen.findByRole("dialog", { name: "Settings of Ops order helper" });
    expect(within(again).getByLabelText("Order prefix")).toHaveValue("OPS-");
  });
});

describe("HttpCoreClient managed settings routes", () => {
  it("reads GET and writes PUT /api/extensions/:id/managed-settings", async () => {
    const fetchImpl = vi.fn<(input: string, init?: RequestInit) => Promise<Response>>(
      async () => new Response(JSON.stringify(opsSettings()), { status: 200 }),
    );
    const client = new HttpCoreClient({ fetchImpl: fetchImpl as unknown as typeof fetch });

    await client.getExtensionManagedSettings(OPS);
    await client.setExtensionManagedSettings(OPS, { maxTabs: 8 });
    await client.setExtensionManagedSettings(OPS, null);

    const calls = fetchImpl.mock.calls.map(([url, init]) => [url, init?.method, init?.body]);
    expect(calls).toEqual([
      [`/api/extensions/${OPS}/managed-settings`, "GET", undefined],
      [`/api/extensions/${OPS}/managed-settings`, "PUT", '{"settings":{"maxTabs":8}}'],
      [`/api/extensions/${OPS}/managed-settings`, "PUT", '{"settings":null}'],
    ]);
  });
});
