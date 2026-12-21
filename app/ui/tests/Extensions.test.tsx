import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { App } from "../src/app/App.tsx";
import { CoreApiError } from "../src/api/client.ts";
import { Extensions } from "../src/screens/Extensions.tsx";
import { HomeHarness } from "./HomeHarness.tsx";
import { ROLLBACK_WARNING } from "../src/screens/extensions/UpdateDialog.tsx";
import { makeFakeClient, sampleExtensions, sampleLibrary } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";
import { findToast } from "./toastQueries.ts";

const METAMASK = "nkbihfbeogaeaoehlefnkodbefgpgknn";
const OPS = "hmjkmjkepdijhoojdojkdfohbdgmmhki";

async function openLibrary(client = makeFakeClient(), onShowProfiles = vi.fn()) {
  renderWithClient(<Extensions onShowProfiles={onShowProfiles} />, client);
  await screen.findByRole("table", { name: "Extension library" });
  return { client, onShowProfiles };
}

describe("Extensions library", () => {
  it("lists each entry with its id, source, version, update chip and usage", async () => {
    await openLibrary();

    const metamask = screen.getByRole("row", { name: "MetaMask" });
    expect(within(metamask).getByText(METAMASK)).toBeInTheDocument();
    expect(within(metamask).getByText("Web Store")).toBeInTheDocument();
    expect(within(metamask).getByText("13.5.0")).toBeInTheDocument();
    expect(within(metamask).getByText("Update 13.6.0")).toBeInTheDocument();
    expect(within(metamask).getByText("1 profile, group Shopping")).toBeInTheDocument();
    expect(within(metamask).getByText(/1 running, they get changes at the next launch/)).toBeInTheDocument();

    const ops = screen.getByRole("row", { name: "Ops order helper" });
    expect(within(ops).getByText("Folder")).toBeInTheDocument();
    expect(within(ops).getByText("Needs review")).toBeInTheDocument();
    expect(within(ops).getByText("Not used")).toBeInTheDocument();
  });

  it("names All profiles first in the usage of an entry", async () => {
    const library = sampleLibrary();
    const extensions = library.extensions.map((entry) => ({ ...entry, usage: { ...entry.usage, allProfiles: true } }));
    const answer = vi.fn(async () => ({ ...library, extensions }));
    await openLibrary(makeFakeClient({ listExtensions: answer, checkExtensionUpdates: answer }));

    const metamask = screen.getByRole("row", { name: "MetaMask" });
    expect(within(metamask).getByText("All profiles, 1 profile, group Shopping")).toBeInTheDocument();
    const ops = screen.getByRole("row", { name: "Ops order helper" });
    expect(within(ops).getByText("All profiles")).toBeInTheDocument();
  });

  it("checks the stale Web Store entries when the library opens", async () => {
    const { client } = await openLibrary();
    await waitFor(() => expect(client.checkExtensionUpdates).toHaveBeenCalledWith(true));
  });

  it("shows a failed update check as a danger toast", async () => {
    const client = makeFakeClient({
      checkExtensionUpdates: vi.fn(async () => {
        throw new CoreApiError(502, "The Web Store does not answer.");
      }),
    });
    await openLibrary(client);
    expect(await findToast("The update check failed: The Web Store does not answer.")).toHaveAttribute("data-tone", "danger");
  });

  it("shows one line for an empty library and makes no update check", async () => {
    const client = makeFakeClient({ listExtensions: vi.fn(async () => ({ extensions: [], sharedSetWarnings: [] })) });
    renderWithClient(<Extensions onShowProfiles={vi.fn()} />, client);

    expect(await screen.findByText("No extensions yet. Pick one below.")).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Extension library" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Check for updates" })).toBeNull();
    expect(client.checkExtensionUpdates).not.toHaveBeenCalled();
  });

  it("opens the file dialog from Add from file", async () => {
    await openLibrary();

    fireEvent.click(screen.getByRole("button", { name: "Add from file" }));
    const dialog = await screen.findByRole("dialog", { name: "Add from file" });
    expect(within(dialog).getAllByRole("tab").map((tab) => tab.textContent)).toEqual([".crx file", "Folder"]);
  });

  it("applies a plain update with one click", async () => {
    const { client } = await openLibrary();

    fireEvent.click(screen.getByRole("button", { name: "Update MetaMask to 13.6.0" }));
    await waitFor(() => expect(client.applyExtensionUpdate).toHaveBeenCalledWith(METAMASK, false));
    expect(await findToast("MetaMask 13.6.0 loads at each profile's next launch.")).toHaveAttribute("data-tone", "ok");
  });

  it("holds a needs-review update until the user accepts the added permissions", async () => {
    const { client } = await openLibrary();

    fireEvent.click(screen.getByRole("button", { name: "Review the update of Ops order helper" }));
    const dialog = await screen.findByRole("dialog", { name: "Review Ops order helper 1.4.0" });
    expect(within(dialog).getByText("https://orders.example.com/*")).toBeInTheDocument();
    expect(client.applyExtensionUpdate).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Accept and update" }));
    await waitFor(() => expect(client.applyExtensionUpdate).toHaveBeenCalledWith(OPS, true));
  });

  it("opens the review when a plain update answers 409 needs_review", async () => {
    const client = makeFakeClient({
      applyExtensionUpdate: vi.fn(async (_id: string, accept: boolean) => {
        if (!accept) throw new CoreApiError(409, "needs_review");
        return sampleExtensions()[0]!;
      }),
    });
    await openLibrary(client);

    fireEvent.click(screen.getByRole("button", { name: "Update MetaMask to 13.6.0" }));
    expect(await screen.findByRole("dialog", { name: /Review MetaMask/ })).toBeInTheDocument();
  });

  it("rolls back after the data-format warning", async () => {
    const { client } = await openLibrary();

    fireEvent.click(within(screen.getByRole("row", { name: "MetaMask" })).getByRole("button", { name: "Actions for MetaMask" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Roll back to 13.4.2" }));
    const dialog = await screen.findByRole("dialog", { name: "Roll back MetaMask" });
    expect(within(dialog).getByText(ROLLBACK_WARNING)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Roll back" }));
    await waitFor(() => expect(client.rollbackExtension).toHaveBeenCalledWith(METAMASK));
  });

  it("offers Replace only for a .crx or folder entry", async () => {
    await openLibrary();

    fireEvent.click(screen.getByRole("button", { name: "Actions for MetaMask" }));
    expect(screen.queryByRole("menuitem", { name: "Replace" })).toBeNull();
    expect(screen.getByRole("menuitem", { name: "Check for update" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Actions for Ops order helper" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Replace" }));
    const dialog = await screen.findByRole("dialog", { name: "Replace Ops order helper" });
    expect(within(dialog).queryByRole("tab", { name: "Web Store" })).toBeNull();
    expect(within(dialog).getByRole("tab", { name: "Folder" })).toHaveAttribute("aria-selected", "true");
  });

  it("checks every Web Store entry now on Check for updates", async () => {
    const { client } = await openLibrary();

    fireEvent.click(screen.getByRole("button", { name: "Check for updates" }));
    await waitFor(() => expect(client.checkExtensionUpdates).toHaveBeenCalledWith(false));
  });
});

describe("Remove from library", () => {
  it("lists the groups and profiles that use it and sends the data box", async () => {
    const { client } = await openLibrary();

    fireEvent.click(screen.getByRole("button", { name: "Actions for MetaMask" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove MetaMask" });
    expect(within(within(dialog).getByLabelText("Groups")).getByText("Shopping")).toBeInTheDocument();
    expect(within(within(dialog).getByLabelText("Profiles")).getByText("Shopper-US-01")).toBeInTheDocument();

    const box = within(dialog).getByRole("checkbox", { name: "Also remove its data in every profile" });
    expect(box).not.toBeChecked();
    fireEvent.click(box);
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => expect(client.removeExtension).toHaveBeenCalledWith(METAMASK, true));
    expect(await findToast(/Each profile clears its data at the next launch/)).toHaveAttribute("data-tone", "ok");
  });

  it("keeps the data when the box stays clear", async () => {
    const { client } = await openLibrary();

    fireEvent.click(screen.getByRole("button", { name: "Actions for Ops order helper" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Remove" }));
    const dialog = await screen.findByRole("dialog", { name: "Remove Ops order helper" });
    expect(within(dialog).getByText("No group or profile uses it.")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    await waitFor(() => expect(client.removeExtension).toHaveBeenCalledWith(OPS, false));
  });
});

describe("Shared-set warning in the library", () => {
  const warning = {
    extensionIds: [METAMASK, OPS],
    profileIds: ["p-shop", "p-pixel", "p-flagged", "p-4", "p-5"],
    count: 5,
  };

  it("names the shared set and opens the profiles", async () => {
    const client = makeFakeClient({
      listExtensions: vi.fn(async () => ({ ...sampleLibrary(), sharedSetWarnings: [warning] })),
      checkExtensionUpdates: vi.fn(async () => ({ ...sampleLibrary(), sharedSetWarnings: [warning] })),
    });
    const { onShowProfiles } = await openLibrary(client);

    expect(
      screen.getByText("5 profiles share the same sites-visible set: MetaMask and Ops order helper. Sites can link them."),
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show profiles" }));
    expect(onShowProfiles).toHaveBeenCalledWith(warning.profileIds);
  });

  it("shows no warning when the core reports none", async () => {
    await openLibrary();
    expect(screen.queryByText(/share the same sites-visible set/)).toBeNull();
  });

  it("filters the home to the warned profiles from the app", async () => {
    const shared = { ...warning, profileIds: ["p-shop", "p-pixel"], count: 5 };
    const client = makeFakeClient({
      listExtensions: vi.fn(async () => ({ ...sampleLibrary(), sharedSetWarnings: [shared] })),
      checkExtensionUpdates: vi.fn(async () => ({ ...sampleLibrary(), sharedSetWarnings: [shared] })),
    });
    render(<App client={client} />);
    await screen.findByText("Shopper-US-01");

    fireEvent.click(screen.getByRole("button", { name: "Extensions" }));
    fireEvent.click(await screen.findByRole("button", { name: "Show profiles" }));

    expect(await screen.findByRole("heading", { name: "Profiles with one extension set" })).toBeInTheDocument();
    expect(screen.getByText("Shopper-US-01")).toBeInTheDocument();
    expect(screen.getByText("Pixel-7-UK-03")).toBeInTheDocument();
    expect(screen.queryByText("Reseller-DE-09")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Show all profiles" }));
    expect(await screen.findByText("Reseller-DE-09")).toBeInTheDocument();
  });
});

describe("Extensions place", () => {
  it("sits in the sidebar and opens the library", async () => {
    render(<App client={makeFakeClient()} />);
    await screen.findByText("Shopper-US-01");

    const nav = screen.getByRole("navigation", { name: "Main" });
    const filters = within(nav).getByRole("group", { name: "Profile filters" });
    const labels = within(nav)
      .getAllByRole("button")
      .filter((button) => !filters.contains(button))
      .map((button) => button.textContent);
    expect(labels).toEqual(["Profiles", "Devices", "Proxy", "Extensions", "Solvers", "Sync", "Settings"]);

    fireEvent.click(within(nav).getByRole("button", { name: "Extensions" }));
    expect(await screen.findByRole("heading", { name: "Extensions", level: 1 })).toBeInTheDocument();
    expect(within(nav).getByRole("button", { name: "Extensions" })).toHaveAttribute("aria-current", "page");
  });
});

describe("Launch warnings", () => {
  it("shows the warnings of a launch beside the launch notice", async () => {
    const client = makeFakeClient({
      launchProfile: vi.fn(async () => ({
        sessionId: "s",
        display: "visible" as const,
        warnings: ["MetaMask needs Chrome 142 or later. This profile launched without it."],
        cdp: null,
      })),
    });
    renderWithClient(
      <HomeHarness
        onNewProfile={vi.fn()}
        onImport={vi.fn()}
        onImportCsv={vi.fn()}
        onCreateSeveral={vi.fn()}
        onEditProfile={vi.fn()}
        onCheckProxy={vi.fn()}
        onSelfTest={vi.fn()}
        onTabProxies={vi.fn()}
        onWarmUp={vi.fn()}
        onWarmUpSelection={vi.fn()}
        onOpenWarmup={vi.fn()}
        onExport={vi.fn()}
        onBackups={vi.fn()}
      />,
      client,
    );
    const tile = await screen.findByLabelText("Pixel-7-UK-03");
    fireEvent.click(within(tile).getByRole("button", { name: "Launch" }));

    expect(
      await screen.findByText("MetaMask needs Chrome 142 or later. This profile launched without it."),
    ).toBeInTheDocument();
  });
});
