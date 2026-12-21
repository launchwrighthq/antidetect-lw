// The store half of the Extensions screen (marketplace spec 2.2, 2.6, 2.7; the UI rows of 3.3).

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { CoreApiError } from "../src/api/client.ts";
import type { LiveLoadEntry, StoreListing } from "../src/api/types.ts";
import { Extensions } from "../src/screens/Extensions.tsx";
import { STORE_NETWORK_LINE } from "../src/screens/extensions/StoreSection.tsx";
import { SEARCH_DELAY_MS } from "../src/screens/extensions/useStoreSearch.ts";
import { makeFakeClient, sampleExtensions, sampleProfiles, sampleStoreResults } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

const METAMASK = "nkbihfbeogaeaoehlefnkodbefgpgknn";
const UBLOCK = "ddkjiahejlhfcafbddmgiahcphecmpfh";
const SEARCH_LABEL = "Search the Chrome Web Store";
const UNREADABLE_TEXT = "The store search changed. Paste the extension link instead.";
// Longer than the 400 ms wait of the search, with room for a slow run.
const AFTER_DELAY = { timeout: SEARCH_DELAY_MS + 2000 };

async function openScreen(client = makeFakeClient()) {
  renderWithClient(<Extensions onShowProfiles={vi.fn()} />, client);
  const store = await screen.findByRole("region", { name: "Chrome Web Store" });
  await within(store).findAllByRole("listitem");
  return { client, store };
}

function typeSearch(text: string) {
  fireEvent.change(screen.getByLabelText(SEARCH_LABEL), { target: { value: text } });
}

function liveEntry(overrides: Partial<LiveLoadEntry>): LiveLoadEntry {
  return {
    profileId: "p-shop",
    profileName: "Shopper-US-01",
    extensionId: UBLOCK,
    status: "loaded",
    message: null,
    ...overrides,
  };
}

function installAnswer(liveLoad: LiveLoadEntry[]) {
  return vi.fn(async () => ({
    ...sampleExtensions()[0]!,
    id: UBLOCK,
    name: "uBlock Origin Lite",
    version: "2025.1102.1500",
    liveLoad,
  }));
}

async function installUblock() {
  fireEvent.click(screen.getByRole("button", { name: "Install uBlock Origin Lite" }));
  const dialog = await screen.findByRole("dialog", { name: "Install extension" });
  await within(dialog).findByRole("group", { name: "Install in" });
  await waitFor(() => expect(within(dialog).getByRole("button", { name: "Install" })).toBeEnabled());
  fireEvent.click(within(dialog).getByRole("button", { name: "Install" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Install extension" })).toBeNull());
}

describe("Extensions screen with the store (D1)", () => {
  it("shows the search field, the Installed list and the Popular grid with no input", async () => {
    const { client, store } = await openScreen();

    expect(screen.getByLabelText(SEARCH_LABEL)).toHaveAttribute(
      "placeholder",
      "Search the Chrome Web Store, or paste a link",
    );
    expect(screen.getByRole("heading", { name: "Installed" })).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Extension library" })).toBeInTheDocument();
    expect(within(store).getByRole("heading", { name: "Popular" })).toBeInTheDocument();
    expect(within(store).getAllByRole("listitem").map((card) => card.getAttribute("aria-label"))).toEqual([
      "MetaMask",
      "Bitwarden Password Manager",
      "uBlock Origin Lite",
      "Dark Reader",
    ]);
    expect(client.searchStore).not.toHaveBeenCalled();
    expect(within(store).getByText(STORE_NETWORK_LINE)).toBeInTheDocument();
    expect(STORE_NETWORK_LINE).toBe(
      "Store search, icons and downloads use this computer's connection, not a profile proxy.",
    );
  });

  it("shows the icon, the name, the description and the user count of a card", async () => {
    const { store } = await openScreen();

    const card = within(store).getByRole("listitem", { name: "uBlock Origin Lite" });
    expect(card.querySelector("img")).toHaveAttribute("src", `/api/store/icon/${UBLOCK}`);
    expect(within(card).getByText("An efficient content blocker. Blocks ads, trackers and more")).toBeInTheDocument();
    expect(within(card).getByText("9,000,000 users")).toBeInTheDocument();
    expect(within(within(store).getByRole("listitem", { name: "Dark Reader" })).queryByText(/users$/)).toBeNull();
  });

  it("shows Installed and no Install action on a card of a library extension (R1)", async () => {
    const { store } = await openScreen();

    const held = within(store).getByRole("listitem", { name: "MetaMask" });
    expect(within(held).getByText("Installed")).toBeInTheDocument();
    expect(within(held).queryByRole("button")).toBeNull();
    const open = within(store).getByRole("listitem", { name: "Dark Reader" });
    expect(within(open).getByRole("button", { name: "Install Dark Reader" })).toBeInTheDocument();
    expect(within(open).queryByText("Installed")).toBeNull();
  });

  it("puts the focus in the search field when the library is empty", async () => {
    const client = makeFakeClient({ listExtensions: vi.fn(async () => ({ extensions: [], sharedSetWarnings: [] })) });
    await openScreen(client);

    expect(screen.getByLabelText(SEARCH_LABEL)).toHaveFocus();
  });

  it("shows the first letter in place of an icon that fails to load (R8)", async () => {
    const { store } = await openScreen();

    const card = within(store).getByRole("listitem", { name: "Dark Reader" });
    fireEvent.error(card.querySelector("img")!);
    expect(card.querySelector("img")).toBeNull();
    expect(within(card).getByText("D")).toBeInTheDocument();
  });

  it("requests a library row icon only when the entry has one", async () => {
    const [metamask, ops] = sampleExtensions();
    const library = { extensions: [{ ...metamask!, iconUrl: "icon" }, ops!], sharedSetWarnings: [] };
    const client = makeFakeClient({
      listExtensions: vi.fn(async () => library),
      checkExtensionUpdates: vi.fn(async () => library),
    });
    await openScreen(client);

    expect(screen.getByRole("row", { name: "MetaMask" }).querySelector("img")).toHaveAttribute(
      "src",
      `/api/extensions/${METAMASK}/icon`,
    );
    const plain = screen.getByRole("row", { name: "Ops order helper" });
    expect(plain.querySelector("img")).toBeNull();
    expect(within(plain).getByText("O")).toBeInTheDocument();
  });

  it("keeps the library when the popular list fails, and reads it again on Try again", async () => {
    const popular = vi
      .fn<() => Promise<never[]>>()
      .mockRejectedValueOnce(new Error("core is restarting"))
      .mockResolvedValueOnce([]);
    renderWithClient(<Extensions onShowProfiles={vi.fn()} />, makeFakeClient({ listPopularExtensions: popular }));

    expect(await screen.findByText("core is restarting")).toBeInTheDocument();
    expect(screen.getByRole("table", { name: "Extension library" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(popular).toHaveBeenCalledTimes(2));
  });
});

describe("Category chips (R2)", () => {
  it("filters the Popular grid in the browser", async () => {
    const { client, store } = await openScreen();
    const chips = within(store).getByRole("group", { name: "Category" });

    expect(within(chips).getAllByRole("button").map((chip) => chip.textContent)).toEqual([
      "All",
      "Wallets",
      "Passwords",
      "Privacy",
      "Tools",
    ]);
    expect(within(chips).getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(within(chips).getByRole("button", { name: "Passwords" }));
    expect(within(chips).getByRole("button", { name: "Passwords" })).toHaveAttribute("aria-pressed", "true");
    expect(within(chips).getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "false");
    expect(within(store).getAllByRole("listitem").map((card) => card.getAttribute("aria-label"))).toEqual([
      "Bitwarden Password Manager",
    ]);

    fireEvent.click(within(chips).getByRole("button", { name: "All" }));
    expect(within(store).getAllByRole("listitem")).toHaveLength(4);
    expect(client.listPopularExtensions).toHaveBeenCalledTimes(1);
  });
});

describe("Search field states (2.2)", () => {
  it("searches once, 400 ms after the last key, and shows the results", async () => {
    const { client, store } = await openScreen();

    typeSearch("me");
    typeSearch("met");
    typeSearch("meta");
    expect(within(store).getByRole("heading", { name: "Results for meta" })).toBeInTheDocument();
    expect(within(store).queryByRole("group", { name: "Category" })).toBeNull();
    expect(client.searchStore).not.toHaveBeenCalled();

    expect(await within(store).findByRole("listitem", { name: "Phantom" }, AFTER_DELAY)).toBeInTheDocument();
    expect(client.searchStore).toHaveBeenCalledTimes(1);
    expect(client.searchStore).toHaveBeenCalledWith("meta");
    const held = within(store).getByRole("listitem", { name: "MetaMask" });
    expect(within(held).getByText("Installed")).toBeInTheDocument();
  });

  it("makes no search for one character and shows the Popular grid again for an empty field", async () => {
    const { client, store } = await openScreen();

    typeSearch("m");
    expect(within(store).getByRole("heading", { name: "Popular" })).toBeInTheDocument();
    typeSearch("meta");
    await within(store).findByRole("listitem", { name: "Phantom" }, AFTER_DELAY);
    typeSearch("");

    expect(within(store).getByRole("heading", { name: "Popular" })).toBeInTheDocument();
    expect(within(store).getByRole("listitem", { name: "Dark Reader" })).toBeInTheDocument();
    expect(client.searchStore).toHaveBeenCalledTimes(1);
  });

  it("drops the answer of an older query", async () => {
    const answers = new Map<string, (items: StoreListing[]) => void>();
    const searchStore = vi.fn(
      (query: string) => new Promise<StoreListing[]>((resolve) => answers.set(query, resolve)),
    );
    const { store } = await openScreen(makeFakeClient({ searchStore }));

    typeSearch("meta");
    await waitFor(() => expect(searchStore).toHaveBeenCalledWith("meta"), AFTER_DELAY);
    typeSearch("bitw");
    await waitFor(() => expect(searchStore).toHaveBeenCalledWith("bitw"), AFTER_DELAY);

    answers.get("meta")!(sampleStoreResults());
    answers.get("bitw")!([{ ...sampleStoreResults()[0]!, id: "nngceckbapebfimnlniiiahkandclblb", name: "Bitwarden" }]);

    expect(await within(store).findByRole("listitem", { name: "Bitwarden" })).toBeInTheDocument();
    expect(within(store).queryByRole("listitem", { name: "Phantom" })).toBeNull();
    expect(within(store).getByRole("heading", { name: "Results for bitw" })).toBeInTheDocument();
  });

  it("says that no extension matches", async () => {
    const { store } = await openScreen(makeFakeClient({ searchStore: vi.fn(async () => []) }));

    typeSearch("zzzz");
    expect(await within(store).findByText("No extension matches zzzz.", {}, AFTER_DELAY)).toBeInTheDocument();
  });

  it("shows the failure with Try again, and the field still accepts a link (R4)", async () => {
    const searchStore = vi
      .fn<(query: string) => Promise<StoreListing[]>>()
      .mockRejectedValueOnce(new CoreApiError(502, UNREADABLE_TEXT, "web_store_search_unreadable"))
      .mockResolvedValueOnce(sampleStoreResults());
    const { client, store } = await openScreen(makeFakeClient({ searchStore }));

    typeSearch("wallet");
    const banner = await within(store).findByRole("alert", {}, AFTER_DELAY);
    expect(within(banner).getByText(UNREADABLE_TEXT)).toBeInTheDocument();

    fireEvent.click(within(banner).getByRole("button", { name: "Try again" }));
    expect(await within(store).findByRole("listitem", { name: "Phantom" }, AFTER_DELAY)).toBeInTheDocument();
    expect(searchStore).toHaveBeenCalledTimes(2);

    typeSearch(`https://chromewebstore.google.com/detail/${UBLOCK}`);
    expect(await screen.findByRole("dialog", { name: "Install extension" })).toBeInTheDocument();
    expect(client.stageExtensionFromStore).toHaveBeenCalledWith(UBLOCK);
  });
});

describe("A link or an id in the search field (R5)", () => {
  const forms = [
    UBLOCK,
    `  ${UBLOCK}  `,
    `https://chromewebstore.google.com/detail/${UBLOCK}`,
    `https://chromewebstore.google.com/detail/ublock-origin-lite/${UBLOCK}?hl=en&pli=1`,
    `https://chromewebstore.google.com/detail/ublock-origin-lite/${UBLOCK}/reviews`,
    `https://chrome.google.com/webstore/detail/ublock-origin-lite/${UBLOCK}`,
  ];

  it.each(forms)("opens the install dialog with no search call for %s", async (text) => {
    const { client } = await openScreen();

    typeSearch(text);
    expect(await screen.findByRole("dialog", { name: "Install extension" })).toBeInTheDocument();
    expect(client.stageExtensionFromStore).toHaveBeenCalledWith(UBLOCK);
    expect(screen.getByLabelText(SEARCH_LABEL)).toHaveValue("");
    await new Promise((resolve) => setTimeout(resolve, SEARCH_DELAY_MS + 100));
    expect(client.searchStore).not.toHaveBeenCalled();
  });

  it("searches a link of another host as text", async () => {
    const { client } = await openScreen();

    typeSearch(`https://example.com/detail/${UBLOCK}`);
    await waitFor(() => expect(client.searchStore).toHaveBeenCalledTimes(1), AFTER_DELAY);
    expect(screen.queryByRole("dialog", { name: "Install extension" })).toBeNull();
  });

  describe("for an extension of the library", () => {
    const scrollIntoView = vi.fn();
    const original = Element.prototype.scrollIntoView;
    beforeEach(() => {
      Element.prototype.scrollIntoView = scrollIntoView;
    });
    afterEach(() => {
      Element.prototype.scrollIntoView = original;
      scrollIntoView.mockClear();
    });

    it("scrolls to the library row and downloads nothing", async () => {
      const { client } = await openScreen();

      typeSearch(`https://chromewebstore.google.com/detail/metamask/${METAMASK}`);
      expect((await screen.findByText("MetaMask is in the library already.")).closest(".toast")).toHaveAttribute("data-tone", "info");
      expect(scrollIntoView.mock.instances[0]).toBe(screen.getByRole("row", { name: "MetaMask" }));
      expect(screen.queryByRole("dialog", { name: "Install extension" })).toBeNull();
      expect(client.stageExtensionFromStore).not.toHaveBeenCalled();
    });
  });
});

describe("Install from a card and the live load notice (2.6, 2.7)", () => {
  it("installs a popular card into the default group and reads the library again", async () => {
    const client = makeFakeClient({
      listGroups: vi.fn(async () => [{ id: "g-default", name: "Default group", color: null, isDefault: true }]),
    });
    await openScreen(client);

    await installUblock();
    expect(client.stageExtensionFromStore).toHaveBeenCalledWith(UBLOCK);
    expect(client.commitStagedExtension).toHaveBeenCalledWith("stage-1", { groupIds: ["g-default"] });
    expect(await screen.findByText("uBlock Origin Lite installed.")).toBeInTheDocument();
    expect(client.listExtensions).toHaveBeenCalledTimes(2);
  });

  it("installs a search result through the same dialog (D3)", async () => {
    const { client, store } = await openScreen();

    typeSearch("phantom");
    const card = await within(store).findByRole("listitem", { name: "Phantom" }, AFTER_DELAY);
    fireEvent.click(within(card).getByRole("button", { name: "Install Phantom" }));

    const dialog = await screen.findByRole("dialog", { name: "Install extension" });
    expect(client.stageExtensionFromStore).toHaveBeenCalledWith("bfnaelmomeimhlpmgjnjophhpkkoljpa");
    expect(within(dialog).getByRole("button", { name: "Install" })).toBeInTheDocument();
  });

  it("says in how many running profiles the extension loaded", async () => {
    const liveLoad = [
      liveEntry({ profileId: "p-1", profileName: "One" }),
      liveEntry({ profileId: "p-2", profileName: "Two" }),
      liveEntry({ profileId: "p-3", profileName: "Three" }),
    ];
    await openScreen(makeFakeClient({ commitStagedExtension: installAnswer(liveLoad) }));

    await installUblock();
    expect(
      await screen.findByText(
        "uBlock Origin Lite installed. Loaded in 3 running profiles. Reload open tabs to use it there.",
      ),
    ).toBeInTheDocument();
  });

  it("uses the singular for one running profile", async () => {
    await openScreen(makeFakeClient({ commitStagedExtension: installAnswer([liveEntry({})]) }));

    await installUblock();
    expect(
      await screen.findByText("uBlock Origin Lite installed. Loaded in 1 running profile. Reload open tabs to use it there."),
    ).toBeInTheDocument();
  });

  it("shows the restart banner for a needs_restart entry and restarts with the same display (R11)", async () => {
    const hidden = { ...sampleProfiles()[0]!, display: "hidden" as const };
    const client = makeFakeClient({
      commitStagedExtension: installAnswer([liveEntry({ status: "needs_restart" })]),
      listProfiles: vi.fn(async () => [hidden]),
    });
    await openScreen(client);

    await installUblock();
    expect(await screen.findByText("uBlock Origin Lite installed.")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Shopper-US-01 is running. Restart it to load uBlock Origin Lite. This engine version loads new extensions at the next launch.",
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Restart Shopper-US-01" }));
    await waitFor(() => expect(client.launchProfile).toHaveBeenCalledWith("p-shop", "hidden"));
    expect(client.stopProfile).toHaveBeenCalledWith("p-shop");
    await waitFor(() => expect(screen.queryByText(/Restart it to load uBlock Origin Lite/)).toBeNull());
  });

  it("shows the reason that the core gives for a needs_restart entry", async () => {
    const message = "uBlock Origin Lite needs Chrome 142 or later.";
    await openScreen(
      makeFakeClient({ commitStagedExtension: installAnswer([liveEntry({ status: "needs_restart", message })]) }),
    );

    await installUblock();
    expect(
      await screen.findByText(`Shopper-US-01 is running. Restart it to load uBlock Origin Lite. ${message}`),
    ).toBeInTheDocument();
  });

  it("warns with the profile and the message of a failed entry (R12)", async () => {
    const liveLoad = [
      liveEntry({ profileId: "p-1", profileName: "One" }),
      liveEntry({ status: "failed", message: "The engine did not answer in 30 seconds." }),
    ];
    await openScreen(makeFakeClient({ commitStagedExtension: installAnswer(liveLoad) }));

    await installUblock();
    expect(
      await screen.findByText(
        "Shopper-US-01 did not load uBlock Origin Lite. It loads at the next launch. Reason: The engine did not answer in 30 seconds.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("uBlock Origin Lite installed. Loaded in 1 running profile. Reload open tabs to use it there."),
    ).toBeInTheDocument();
  });

  it("reports the live load of a group assignment", async () => {
    const assigned = { ...sampleExtensions()[0]!, liveLoad: [liveEntry({ extensionId: METAMASK })] };
    const client = makeFakeClient({ setExtensionGroups: vi.fn(async () => assigned) });
    await openScreen(client);

    fireEvent.click(within(screen.getByRole("row", { name: "MetaMask" })).getByRole("button", { name: "Assign" }));
    const dialog = await screen.findByRole("dialog", { name: "Assign MetaMask" });
    await within(dialog).findAllByRole("checkbox");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText(
        "Saved the groups of MetaMask. Loaded in 1 running profile. Reload open tabs to use it there.",
      ),
    ).toBeInTheDocument();
  });

  it("reports the unload of a group change (extension-automation D15)", async () => {
    const unassigned = { ...sampleExtensions()[0]!, liveLoad: [liveEntry({ extensionId: METAMASK, status: "unloaded" })] };
    const client = makeFakeClient({ setExtensionGroups: vi.fn(async () => unassigned) });
    await openScreen(client);

    fireEvent.click(within(screen.getByRole("row", { name: "MetaMask" })).getByRole("button", { name: "Assign" }));
    const dialog = await screen.findByRole("dialog", { name: "Assign MetaMask" });
    await within(dialog).findAllByRole("checkbox");
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Saved the groups of MetaMask. Removed from 1 running profile.")).toBeInTheDocument();
  });
});
