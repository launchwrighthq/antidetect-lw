import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { ProfileEditor } from "../src/screens/ProfileEditor.tsx";
import { ANDROID_WARNING, ExtensionsGroup, type ExtensionsGroupProps } from "../src/screens/editor/ExtensionsGroup.tsx";
import { makeFakeClient, sampleProfileExtensions } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

const METAMASK = "nkbihfbeogaeaoehlefnkodbefgpgknn";
const OPS = "hmjkmjkepdijhoojdojkdfohbdgmmhki";

function openGroup(client = makeFakeClient(), props: Partial<ExtensionsGroupProps> = {}) {
  const handlers = { onOpenPrivacy: vi.fn(), onShowProfiles: vi.fn(), onOpenLibrary: vi.fn() };
  renderWithClient(
    <ExtensionsGroup
      profileId="p-shop"
      profileName="Shopper-US-01"
      groupName="Shopping"
      display="hidden"
      {...handlers}
      {...props}
    />,
    client,
  );
  return { client, ...handlers };
}

describe("ExtensionsGroup icons and live load (marketplace spec 2.5, 2.7)", () => {
  const loadEntry = { profileId: "p-shop", profileName: "Shopper-US-01", extensionId: OPS };

  it("requests each row icon from the library icon route (R7)", async () => {
    openGroup();

    await screen.findByLabelText("State of MetaMask");
    const row = screen.getByLabelText("MetaMask", { selector: ".ext-editor-row" });
    expect(row.querySelector("img")).toHaveAttribute("src", `/api/extensions/${METAMASK}/icon`);
  });

  it("shows the first letter when the icon does not load (R8)", async () => {
    openGroup();

    await screen.findByLabelText("State of MetaMask");
    const row = screen.getByLabelText("MetaMask", { selector: ".ext-editor-row" });
    fireEvent.error(row.querySelector("img")!);
    expect(row.querySelector("img")).toBeNull();
    expect(within(row).getByText("M")).toBeInTheDocument();
  });

  it("says that an extension loaded in the running profile", async () => {
    const answer = sampleProfileExtensions({
      running: true,
      liveLoad: [{ ...loadEntry, status: "loaded", message: null }],
    });
    openGroup(makeFakeClient({ setProfileExtensionState: vi.fn(async () => answer) }));

    fireEvent.change(await screen.findByLabelText("State of Ops order helper"), { target: { value: "on" } });
    expect(
      await screen.findByText("Ops order helper loaded in the running profile. Reload open tabs to use it there."),
    ).toBeInTheDocument();
  });

  it("says that an extension left the running profile (extension-automation D15)", async () => {
    const answer = sampleProfileExtensions({
      running: true,
      liveLoad: [{ ...loadEntry, status: "unloaded", message: null }],
    });
    openGroup(makeFakeClient({ setProfileExtensionState: vi.fn(async () => answer) }));

    fireEvent.change(await screen.findByLabelText("State of Ops order helper"), { target: { value: "off" } });
    expect(await screen.findByText("Ops order helper left the running profile.")).toBeInTheDocument();
  });

  it("adds the reason of a needs_restart entry to the restart banner (R11)", async () => {
    const answer = sampleProfileExtensions({
      running: true,
      liveLoad: [{ ...loadEntry, status: "needs_restart", message: null }],
    });
    openGroup(makeFakeClient({ setProfileExtensionState: vi.fn(async () => answer) }));

    fireEvent.change(await screen.findByLabelText("State of Ops order helper"), { target: { value: "on" } });
    expect(
      await screen.findByText(
        "Shopper-US-01 is running. Restart it to apply these changes. This engine version loads new extensions at the next launch.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Restart" })).toBeInTheDocument();
  });

  it("warns with the profile and the message when the live load failed (R12)", async () => {
    const answer = sampleProfileExtensions({
      running: true,
      liveLoad: [{ ...loadEntry, status: "failed", message: "The engine did not answer in 30 seconds." }],
    });
    openGroup(makeFakeClient({ setProfileExtensionState: vi.fn(async () => answer) }));

    fireEvent.change(await screen.findByLabelText("State of Ops order helper"), { target: { value: "on" } });
    expect(
      await screen.findByText(
        "Shopper-US-01 did not load Ops order helper. It loads at the next launch. Reason: The engine did not answer in 30 seconds.",
      ),
    ).toBeInTheDocument();
  });

  it("says the extension still runs when the live unload failed (D15)", async () => {
    const answer = sampleProfileExtensions({
      running: true,
      liveLoad: [{ ...loadEntry, status: "unload_failed", message: "The engine did not answer in 30 seconds." }],
    });
    openGroup(makeFakeClient({ setProfileExtensionState: vi.fn(async () => answer) }));

    fireEvent.change(await screen.findByLabelText("State of Ops order helper"), { target: { value: "off" } });
    expect(
      await screen.findByText(
        "Shopper-US-01 still runs Ops order helper. The next launch leaves it out. Reason: The engine did not answer in 30 seconds.",
      ),
    ).toBeInTheDocument();
  });
});

describe("ExtensionsGroup states", () => {
  it("shows From group, On and Off per entry and writes each choice", async () => {
    const { client } = openGroup();

    const metamask = await screen.findByLabelText("State of MetaMask");
    expect(metamask).toHaveValue("inherit");
    expect(within(metamask).getByRole("option", { name: "From group: on" })).toBeInTheDocument();
    expect(within(screen.getByLabelText("State of Ops order helper")).getByRole("option", { name: "From group: off" })).toBeInTheDocument();
    expect(screen.getByText("13.5.0. From group Shopping")).toBeInTheDocument();
    expect(screen.getByText("Group Shopping turns on 1. Changes apply at the next launch.")).toBeInTheDocument();

    fireEvent.change(metamask, { target: { value: "off" } });
    await waitFor(() => expect(client.setProfileExtensionState).toHaveBeenCalledWith("p-shop", METAMASK, "off"));

    fireEvent.change(screen.getByLabelText("State of Ops order helper"), { target: { value: "on" } });
    await waitFor(() => expect(client.setProfileExtensionState).toHaveBeenCalledWith("p-shop", OPS, "on"));

    fireEvent.change(screen.getByLabelText("State of MetaMask"), { target: { value: "inherit" } });
    await waitFor(() => expect(client.setProfileExtensionState).toHaveBeenCalledWith("p-shop", METAMASK, "inherit"));
  });

  it("shows From All profiles for an inherited extension with no group", async () => {
    const base = sampleProfileExtensions();
    const answer = sampleProfileExtensions({
      groupId: null,
      entries: base.entries.map((entry) =>
        entry.id === OPS ? { ...entry, fromAllProfiles: true, effective: true } : { ...entry, fromGroup: false, effective: false },
      ),
    });
    openGroup(makeFakeClient({ getProfileExtensions: vi.fn(async () => answer) }), { groupName: null });

    const ops = await screen.findByLabelText("State of Ops order helper");
    expect(within(ops).getByRole("option", { name: "From All profiles: on" })).toBeInTheDocument();
    expect(screen.getByText("1.3.0. From All profiles")).toBeInTheDocument();
    const metamask = screen.getByLabelText("State of MetaMask");
    expect(within(metamask).getByRole("option", { name: "No group: off" })).toBeInTheDocument();
  });

  it("says that Off keeps the data and marks Remove data after a confirmation", async () => {
    const base = sampleProfileExtensions();
    const off = { ...base, entries: base.entries.map((entry) => (entry.id === OPS ? { ...entry, state: "off" as const } : entry)) };
    const client = makeFakeClient({
      getProfileExtensions: vi.fn(async () => off),
      removeProfileExtensionData: vi.fn(async () => ({
        ...off,
        entries: off.entries.map((entry) => (entry.id === OPS ? { ...entry, purgePending: true } : entry)),
      })),
    });
    openGroup(client);

    expect(await screen.findByText("1.3.0. Off. Its data stays in this profile.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Actions for Ops order helper" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove data" }));
    expect(client.removeProfileExtensionData).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Remove data" }));

    await waitFor(() => expect(client.removeProfileExtensionData).toHaveBeenCalledWith("p-shop", OPS));
    expect(await screen.findByText("1.3.0. Its data clears at the next launch.")).toBeInTheDocument();
  });

  it("shows the Hide extensions line and opens the privacy settings", async () => {
    const { onOpenPrivacy } = openGroup();

    expect(await screen.findByText("Hide extensions is on: sites cannot probe these extensions by id.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Privacy settings" }));
    expect(onOpenPrivacy).toHaveBeenCalled();
  });

  it("asks a new profile to save first", () => {
    openGroup(makeFakeClient(), { profileId: null });
    expect(screen.getByText("Save the profile first to set its extensions.")).toBeInTheDocument();
  });
});

describe("ExtensionsGroup restart banner", () => {
  it("shows no banner while the profile is stopped", async () => {
    openGroup();
    await screen.findByLabelText("State of MetaMask");
    expect(screen.queryByText(/Restart it to apply these changes/)).toBeNull();
  });

  it("restarts a running profile with the same display", async () => {
    const client = makeFakeClient({ getProfileExtensions: vi.fn(async () => sampleProfileExtensions({ running: true })) });
    openGroup(client);

    expect(await screen.findByText("Shopper-US-01 is running. Restart it to apply these changes.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Restart" }));

    await waitFor(() => expect(client.launchProfile).toHaveBeenCalledWith("p-shop", "hidden"));
    expect(client.stopProfile).toHaveBeenCalledWith("p-shop");
    expect(vi.mocked(client.stopProfile).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(client.launchProfile).mock.invocationCallOrder[0]!,
    );
  });
});

describe("ExtensionsGroup shared-set warning", () => {
  it("counts the other profiles and opens them", async () => {
    const warning = { extensionIds: [METAMASK, OPS], profileIds: ["p-shop", "a", "b", "c", "d", "e", "f", "g"], count: 8 };
    const client = makeFakeClient({ getProfileExtensions: vi.fn(async () => sampleProfileExtensions({ sharedSetWarning: warning })) });
    const { onShowProfiles } = openGroup(client);

    expect(await screen.findByText("7 other profiles share this sites-visible set. Sites can link them.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show profiles" }));
    expect(onShowProfiles).toHaveBeenCalledWith(warning.profileIds);
  });
});

describe("ExtensionsGroup on a phone profile", () => {
  function phoneClient() {
    return makeFakeClient({
      getProfileExtensions: vi.fn(async (profileId: string) => sampleProfileExtensions({ profileId, mobile: true, groupId: null })),
    });
  }

  it("shows the Android warning and confirms before an extension turns on", async () => {
    const client = phoneClient();
    openGroup(client, { profileId: "p-pixel", groupName: null });

    expect(await screen.findByText(ANDROID_WARNING)).toBeInTheDocument();
    expect(ANDROID_WARNING).toBe(
      "Chrome on Android runs no extensions. A site that sees one here can tell this is not a phone.",
    );
    expect(screen.getByText("Off. Turning it on asks for a confirmation.")).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("State of Ops order helper"), { target: { value: "on" } });
    const confirm = screen.getByRole("alertdialog", { name: "Turn on Ops order helper" });
    expect(client.setProfileExtensionState).not.toHaveBeenCalled();

    fireEvent.click(within(confirm).getByRole("button", { name: "Turn on" }));
    await waitFor(() => expect(client.setProfileExtensionState).toHaveBeenCalledWith("p-pixel", OPS, "on"));
  });

  it("confirms before a phone profile follows an All profiles extension", async () => {
    const base = sampleProfileExtensions({ profileId: "p-pixel", mobile: true, groupId: null });
    const answer = {
      ...base,
      entries: base.entries.map((entry) =>
        entry.id === OPS ? { ...entry, state: "off" as const, fromAllProfiles: true, effective: false } : entry,
      ),
    };
    const client = makeFakeClient({ getProfileExtensions: vi.fn(async () => answer) });
    openGroup(client, { profileId: "p-pixel", groupName: null });

    fireEvent.change(await screen.findByLabelText("State of Ops order helper"), { target: { value: "inherit" } });
    expect(screen.getByRole("alertdialog", { name: "Turn on Ops order helper" })).toBeInTheDocument();
    expect(client.setProfileExtensionState).not.toHaveBeenCalled();
  });

  it("writes nothing when the confirmation is cancelled, and Off needs none", async () => {
    const client = phoneClient();
    openGroup(client, { profileId: "p-pixel", groupName: null });

    fireEvent.change(await screen.findByLabelText("State of Ops order helper"), { target: { value: "on" } });
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(client.setProfileExtensionState).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText("State of MetaMask"), { target: { value: "off" } });
    await waitFor(() => expect(client.setProfileExtensionState).toHaveBeenCalledWith("p-pixel", METAMASK, "off"));
  });
});

describe("ProfileEditor Extensions section", () => {
  it("sits between Automation and Self-test and loads the profile state", async () => {
    const client = makeFakeClient();
    renderWithClient(<ProfileEditor profileId="p-shop" onSaved={vi.fn()} onCancel={vi.fn()} />, client);

    const nav = await screen.findByRole("navigation", { name: "Editor sections" });
    const labels = within(nav).getAllByRole("button").map((button) => button.textContent);
    expect(labels).toEqual(["Identity", "Device & platform", "Proxy", "Automation", "Extensions", "Cookies", "Self-test"]);

    fireEvent.click(within(nav).getByRole("button", { name: "Extensions" }));
    expect(await screen.findByLabelText("State of MetaMask")).toBeInTheDocument();
    expect(client.getProfileExtensions).toHaveBeenCalledWith("p-shop");
    expect(screen.getByText("Group Shopping turns on 1. Changes apply at the next launch.")).toBeInTheDocument();
  });
});
