// The Config tab of the Proxy screen (proxy screen spec 2.2, 2.3, 2.5, 2.7): the account cards,
// the secret row states, reveal and copy, the account dialogs, the script secrets and the import keys.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { CoreApiError, type CoreClient } from "../src/api/client.ts";
import { ProxyScreen, type ProxyTab } from "../src/screens/Proxy.tsx";
import { SECRET_MASK } from "../src/screens/scripts/SecretsForm.tsx";
import { fakeSecretValue, makeFakeClient, sampleAccounts } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";
import { findToast } from "./toastQueries.ts";

const API_KEY = "webshare.apiKey";

function Harness() {
  const [tab, setTab] = useState<ProxyTab>("config");
  return <ProxyScreen tab={tab} onTabChange={setTab} />;
}

async function open(client: CoreClient = makeFakeClient()) {
  const view = renderWithClient(<Harness />, client);
  await screen.findByRole("group", { name: "Webshare Default" });
  return { client, view };
}

function account(name: string) {
  return screen.getByRole("group", { name });
}

function row(label: string) {
  return screen.getByRole("listitem", { name: label });
}

let writeText: ReturnType<typeof vi.fn<(text: string) => Promise<void>>>;

beforeEach(() => {
  writeText = vi.fn(async () => undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Config tab accounts (D2)", () => {
  it("opens on Config with a card per provider, Webshare first", async () => {
    await open();

    expect(screen.getByRole("heading", { name: "Proxy", level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Config" })).toHaveAttribute("aria-selected", "true");
    const cards = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
    expect(cards.slice(0, 4)).toEqual(["Webshare", "IPRoyal", "Script secrets", "Proxy list import keys"]);
    expect(screen.getByRole("button", { name: "Add account" })).toBeEnabled();
  });

  it("shows a stored webshare.apiKey as set under Webshare, Default, with no Rename or Remove", async () => {
    await open();

    const fallback = account("Webshare Default");
    expect(within(fallback).getByText("Built in. Cannot be removed.")).toBeInTheDocument();
    expect(within(fallback).getByText("1 profile")).toBeInTheDocument();
    expect(within(fallback).queryByRole("button", { name: /Rename|Remove/ })).toBeNull();
    expect(within(row(API_KEY)).getByText("set")).toBeInTheDocument();
  });

  it("lists an added account with its own names, its profile count, Rename and Remove", async () => {
    await open();

    const team = account("Webshare Team B");
    expect(within(team).getByText("team-b")).toBeInTheDocument();
    expect(within(team).getByText("2 profiles")).toBeInTheDocument();
    expect(within(team).getByRole("listitem", { name: "webshare.team-b.apiKey" })).toBeInTheDocument();
    expect(within(team).getByRole("button", { name: "Rename Team B" })).toBeInTheDocument();
    expect(within(team).getByRole("button", { name: "Remove Team B" })).toBeInTheDocument();
    const iproyal = account("IPRoyal Default");
    expect(within(iproyal).getAllByRole("listitem").map((item) => item.getAttribute("aria-label"))).toEqual([
      "iproyal.username",
      "iproyal.password",
      "iproyal.apiToken",
    ]);
  });

  it("shows no docs/ path and no warm-up text", async () => {
    await open();

    expect(document.body.textContent).not.toContain("docs/");
    expect(document.body.textContent).not.toMatch(/warm-up/i);
  });
});

describe("Secret row states (D4, spec 2.5)", () => {
  it("shows dots for a set secret and holds no value before the eye", async () => {
    const { client } = await open();

    const set = row(API_KEY);
    expect(within(set).getByText(SECRET_MASK)).toBeInTheDocument();
    for (const name of [`Show ${API_KEY}`, `Copy ${API_KEY}`, `Replace ${API_KEY}`, `Clear ${API_KEY}`]) {
      expect(within(set).getByRole("button", { name })).toBeInTheDocument();
    }
    expect(within(set).queryByLabelText(`New value for ${API_KEY}`)).toBeNull();
    expect(document.body.innerHTML).not.toContain(fakeSecretValue(API_KEY));
    expect(client.getProxySecretValue).not.toHaveBeenCalled();
  });

  it("shows a password input and Save for an empty secret", async () => {
    const { client } = await open();

    const empty = row("webshare.team-b.apiKey");
    expect(within(empty).getByText("empty")).toBeInTheDocument();
    const input = within(empty).getByLabelText("New value for webshare.team-b.apiKey");
    expect(input).toHaveAttribute("type", "password");
    expect(within(empty).queryByRole("button", { name: /^Show/ })).toBeNull();
    fireEvent.change(input, { target: { value: "fake-new-value" } });
    fireEvent.click(within(empty).getByRole("button", { name: "Save webshare.team-b.apiKey" }));

    await waitFor(() => expect(client.setProxySecret).toHaveBeenCalledWith("webshare.team-b.apiKey", "fake-new-value"));
    await waitFor(() => expect(client.listProxyAccounts).toHaveBeenCalledTimes(2));
    expect(await findToast("Saved webshare.team-b.apiKey")).toHaveAttribute("data-tone", "ok");
  });

  it("replaces a set value with the input, Save and Cancel", async () => {
    const { client } = await open();

    fireEvent.click(within(row(API_KEY)).getByRole("button", { name: `Replace ${API_KEY}` }));
    expect(within(row(API_KEY)).getByLabelText(`New value for ${API_KEY}`)).toBeInTheDocument();
    expect(within(row(API_KEY)).getByRole("button", { name: `Save ${API_KEY}` })).toBeDisabled();
    fireEvent.click(within(row(API_KEY)).getByRole("button", { name: `Cancel replace of ${API_KEY}` }));
    expect(within(row(API_KEY)).getByText(SECRET_MASK)).toBeInTheDocument();
    expect(client.setProxySecret).not.toHaveBeenCalled();
  });

  it("clears a stored secret", async () => {
    const { client } = await open();

    fireEvent.click(within(row("iproyal.password")).getByRole("button", { name: "Clear iproyal.password" }));

    await waitFor(() => expect(client.deleteProxySecret).toHaveBeenCalledWith("iproyal.password"));
    expect(await findToast("Cleared iproyal.password")).toHaveAttribute("data-tone", "ok");
  });
});

describe("Reveal and copy (D4)", () => {
  it("shows the value on the eye and hides it on the eye-off", async () => {
    const { client } = await open();

    fireEvent.click(within(row(API_KEY)).getByRole("button", { name: `Show ${API_KEY}` }));

    expect(await within(row(API_KEY)).findByLabelText(`Value of ${API_KEY}`)).toHaveTextContent(fakeSecretValue(API_KEY));
    expect(client.getProxySecretValue).toHaveBeenCalledWith(API_KEY);
    expect(within(row(API_KEY)).queryByText(SECRET_MASK)).toBeNull();
    expect(within(row(API_KEY)).getByRole("button", { name: `Copy ${API_KEY}` })).toBeInTheDocument();
    fireEvent.click(within(row(API_KEY)).getByRole("button", { name: `Hide ${API_KEY}` }));
    expect(within(row(API_KEY)).getByText(SECRET_MASK)).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain(fakeSecretValue(API_KEY));
  });

  it("hides the value after 30 seconds", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await open();

    fireEvent.click(within(row(API_KEY)).getByRole("button", { name: `Show ${API_KEY}` }));
    await within(row(API_KEY)).findByLabelText(`Value of ${API_KEY}`);
    // The hide timer starts in a passive effect, which runs after the value reaches the DOM.
    await act(async () => undefined);
    act(() => {
      vi.advanceTimersByTime(29_000);
    });
    expect(within(row(API_KEY)).getByLabelText(`Value of ${API_KEY}`)).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(1_000);
    });

    expect(within(row(API_KEY)).getByText(SECRET_MASK)).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain(fakeSecretValue(API_KEY));
  });

  it("hides the value on a tab change", async () => {
    await open();

    fireEvent.click(within(row(API_KEY)).getByRole("button", { name: `Show ${API_KEY}` }));
    await within(row(API_KEY)).findByLabelText(`Value of ${API_KEY}`);
    fireEvent.click(screen.getByRole("tab", { name: "Scripts" }));
    expect(document.body.innerHTML).not.toContain(fakeSecretValue(API_KEY));
    fireEvent.click(screen.getByRole("tab", { name: "Config" }));

    await screen.findByRole("group", { name: "Webshare Default" });
    expect(within(row(API_KEY)).getByText(SECRET_MASK)).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain(fakeSecretValue(API_KEY));
  });

  it("hides the value when the window hides", async () => {
    await open();

    fireEvent.click(within(row(API_KEY)).getByRole("button", { name: `Show ${API_KEY}` }));
    await within(row(API_KEY)).findByLabelText(`Value of ${API_KEY}`);
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    Object.defineProperty(document, "hidden", { value: false, configurable: true });

    expect(within(row(API_KEY)).getByText(SECRET_MASK)).toBeInTheDocument();
  });

  it("copies the value to the clipboard, keeps the dots and names the secret in a toast", async () => {
    const { client } = await open();

    fireEvent.click(within(row(API_KEY)).getByRole("button", { name: `Copy ${API_KEY}` }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(fakeSecretValue(API_KEY)));
    expect(client.getProxySecretValue).toHaveBeenCalledWith(API_KEY);
    expect(await findToast(`Copied ${API_KEY}`)).toHaveAttribute("data-tone", "ok");
    expect(within(row(API_KEY)).getByText(SECRET_MASK)).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain(fakeSecretValue(API_KEY));
  });

  it("says the value shows only on this computer when the route answers 403", async () => {
    const refused = new CoreApiError(403, "The value route answers only on this computer.", "forbidden_host");
    await open(makeFakeClient({ getProxySecretValue: vi.fn(async () => Promise.reject(refused)) }));

    fireEvent.click(within(row(API_KEY)).getByRole("button", { name: `Show ${API_KEY}` }));
    expect(await within(row(API_KEY)).findByRole("alert")).toHaveTextContent("Shown only on this computer");
    fireEvent.click(within(row(API_KEY)).getByRole("button", { name: `Copy ${API_KEY}` }));

    await waitFor(() => expect(within(row(API_KEY)).getByRole("alert")).toHaveTextContent("Shown only on this computer"));
    expect(writeText).not.toHaveBeenCalled();
    expect(within(row(API_KEY)).getByText(SECRET_MASK)).toBeInTheDocument();
  });

  it("names the owner or admin rule when a team role refuses the value", async () => {
    const refused = new CoreApiError(403, "a secret value is for an owner or admin; this user is member", "forbidden_role");
    await open(makeFakeClient({ getProxySecretValue: vi.fn(async () => Promise.reject(refused)) }));

    fireEvent.click(within(row(API_KEY)).getByRole("button", { name: `Show ${API_KEY}` }));

    expect(await within(row(API_KEY)).findByRole("alert")).toHaveTextContent("Only an owner or admin can see a value.");
    expect(within(row(API_KEY)).getByRole("alert")).not.toHaveTextContent("Shown only on this computer");
  });
});

describe("Account dialogs (spec 2.3)", () => {
  it("adds an account with a slug that follows the label", async () => {
    const { client } = await open();

    fireEvent.click(screen.getByRole("button", { name: "Add account" }));
    const dialog = screen.getByRole("dialog", { name: "Add account" });
    expect(within(dialog).getByLabelText("Provider")).toHaveValue("webshare");
    fireEvent.change(within(dialog).getByLabelText("Label"), { target: { value: "Team C" } });
    expect(within(dialog).getByLabelText("Slug")).toHaveValue("team-c");
    fireEvent.click(within(dialog).getByRole("button", { name: "Add account" }));

    await waitFor(() => expect(client.createProxyAccount).toHaveBeenCalledWith({ provider: "webshare", label: "Team C", slug: "team-c" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(client.listProxyAccounts).toHaveBeenCalledTimes(2);
    expect(await findToast("Added account Team C")).toHaveAttribute("data-tone", "ok");
  });

  it("refuses a slug the provider has and the slug default", async () => {
    const { client } = await open();

    fireEvent.click(screen.getByRole("button", { name: "Add account" }));
    const dialog = screen.getByRole("dialog", { name: "Add account" });
    fireEvent.change(within(dialog).getByLabelText("Label"), { target: { value: "Team B" } });
    expect(within(dialog).getByText("An account of this provider already has the slug team-b.")).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Add account" })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText("Slug"), { target: { value: "default" } });
    expect(within(dialog).getByText("The slug default belongs to the Default account.")).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText("Provider"), { target: { value: "iproyal" } });
    fireEvent.change(within(dialog).getByLabelText("Slug"), { target: { value: "team-b" } });
    expect(within(dialog).getByRole("button", { name: "Add account" })).toBeEnabled();
    expect(client.createProxyAccount).not.toHaveBeenCalled();
  });

  it("shows the 409 slug_taken of the core", async () => {
    const taken = new CoreApiError(409, "slug taken", "slug_taken");
    await open(makeFakeClient({ createProxyAccount: vi.fn(async () => Promise.reject(taken)) }));

    fireEvent.click(screen.getByRole("button", { name: "Add account" }));
    const dialog = screen.getByRole("dialog", { name: "Add account" });
    fireEvent.change(within(dialog).getByLabelText("Label"), { target: { value: "Team D" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Add account" }));

    expect(await within(dialog).findByText("An account of this provider already has the slug team-d.")).toBeInTheDocument();
  });

  it("renames an added account", async () => {
    const { client } = await open();

    fireEvent.click(screen.getByRole("button", { name: "Rename Team B" }));
    const dialog = screen.getByRole("dialog", { name: "Rename Team B" });
    fireEvent.change(within(dialog).getByLabelText("Label"), { target: { value: "Team Blue" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => expect(client.renameProxyAccount).toHaveBeenCalledWith("acc-team-b", "Team Blue"));
    expect(await findToast("Renamed account Team B to Team Blue")).toHaveAttribute("data-tone", "ok");
  });

  it("names the profiles of an account in use and removes nothing", async () => {
    const { client } = await open();

    fireEvent.click(screen.getByRole("button", { name: "Remove Team B" }));
    const dialog = screen.getByRole("dialog", { name: "Remove Team B" });

    expect(within(dialog).getByText(/2 profiles use this account/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Remove" })).toBeDisabled();
    expect(client.deleteProxyAccount).not.toHaveBeenCalled();
  });

  it("shows the count of a 409 account_in_use and keeps the account", async () => {
    const unused = sampleAccounts().map((entry) => (entry.id === "acc-team-b" ? { ...entry, profileCount: 0 } : entry));
    const inUse = new CoreApiError(409, "in use", "account_in_use", { profiles: 1 });
    const client = makeFakeClient({
      listProxyAccounts: vi.fn(async () => unused),
      deleteProxyAccount: vi.fn(async () => Promise.reject(inUse)),
    });
    await open(client);

    fireEvent.click(screen.getByRole("button", { name: "Remove Team B" }));
    const dialog = screen.getByRole("dialog", { name: "Remove Team B" });
    expect(within(dialog).getByText(/Removes the account and the stored values of webshare.team-b.apiKey/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));

    expect(await within(dialog).findByText(/1 profile uses this account/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Remove" })).toBeDisabled();
    expect(client.listProxyAccounts).toHaveBeenCalledTimes(1);
  });

  it("removes an account no profile uses", async () => {
    const unused = sampleAccounts().map((entry) => (entry.id === "acc-team-b" ? { ...entry, profileCount: 0 } : entry));
    const client = makeFakeClient({ listProxyAccounts: vi.fn(async () => unused) });
    await open(client);

    fireEvent.click(screen.getByRole("button", { name: "Remove Team B" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Remove Team B" })).getByRole("button", { name: "Remove" }));

    await waitFor(() => expect(client.deleteProxyAccount).toHaveBeenCalledWith("acc-team-b"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(await findToast("Removed account Team B")).toHaveAttribute("data-tone", "ok");
  });
});

describe("Script secrets and import keys (D6, spec 2.7)", () => {
  it("lists a script secret that no account owns, with the scripts that read it", async () => {
    await open();

    const card = screen.getByRole("heading", { name: "Script secrets" }).closest("section")!;
    const items = within(card).getAllByRole("listitem").map((item) => item.getAttribute("aria-label"));
    expect(items).toEqual(["brightdata.zonePassword"]);
    expect(within(card).getByText("Read by Bright Data zone.")).toBeInTheDocument();
    expect(within(row("brightdata.zonePassword")).getByRole("button", { name: "Show brightdata.zonePassword" })).toBeInTheDocument();
  });

  it("lists the three import keys with the same row controls", async () => {
    const { client } = await open();

    const card = screen.getByRole("heading", { name: "Proxy list import keys" }).closest("section")!;
    expect(await within(card).findByRole("listitem", { name: "Webshare API key" })).toBeInTheDocument();
    expect(within(card).getAllByRole("listitem").map((item) => item.getAttribute("aria-label"))).toEqual([
      "IPRoyal API key",
      "Webshare API key",
      "DataImpulse API key",
    ]);

    fireEvent.click(within(card).getByRole("button", { name: "Show Webshare API key" }));
    expect(await within(card).findByLabelText("Value of Webshare API key")).toHaveTextContent(fakeSecretValue("proxy-provider/webshare/api-key"));
    expect(client.getProviderKeyValue).toHaveBeenCalledWith("webshare");
    fireEvent.click(within(card).getByRole("button", { name: "Hide Webshare API key" }));
    fireEvent.click(within(card).getByRole("button", { name: "Clear Webshare API key" }));
    await waitFor(() => expect(client.deleteProviderKey).toHaveBeenCalledWith("webshare"));

    fireEvent.change(await within(card).findByLabelText("New value for IPRoyal API key"), { target: { value: "fake-import-key" } });
    fireEvent.click(within(card).getByRole("button", { name: "Save IPRoyal API key" }));
    await waitFor(() => expect(client.saveProviderKey).toHaveBeenCalledWith("iproyal", "fake-import-key"));
  });
});
