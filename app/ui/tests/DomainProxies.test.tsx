import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { CoreClient } from "../src/api/client.ts";
import type { ProfileDetail } from "../src/api/types.ts";
import { RULES_POLL_MS } from "../src/app/useProxyRules.ts";
import { ProfileEditor } from "../src/screens/ProfileEditor.tsx";
import { makeFakeClient, sampleCheck } from "./fakeClient.ts";
import { boardState, fakeProxyRuleCore, noRules, staticRule, type FakeRulesState } from "./fakeProxyRules.ts";
import { pickCountry } from "./pickCountry.ts";
import { renderWithClient } from "./renderWithClient.tsx";
import { findToast } from "./toastQueries.ts";

// The profile runs on New York time, from its locale.
function client(state: FakeRulesState, overrides: Partial<CoreClient> = {}): CoreClient {
  const base = makeFakeClient();
  return makeFakeClient({
    ...fakeProxyRuleCore(state),
    getProfile: vi.fn(async (id: string): Promise<ProfileDetail> => {
      const profile = await base.getProfile(id);
      return { ...profile, options: { ...profile.options, locale: "en-US" } };
    }),
    ...overrides,
  });
}

async function openSection(core: CoreClient, profileId: string | null = "p-shop") {
  const onSaved = vi.fn();
  const onCancel = vi.fn();
  renderWithClient(<ProfileEditor profileId={profileId} onSaved={onSaved} onCancel={onCancel} />, core);
  fireEvent.click(await screen.findByRole("button", { name: "Proxy" }));
  return { onSaved, onCancel, section: await screen.findByRole("region", { name: "Domain proxies" }) };
}

const dialog = (name: string) => within(screen.getByRole("dialog", { name }));

function addRule(domains: string, host: string) {
  fireEvent.click(screen.getByRole("button", { name: "Add domain proxy" }));
  const add = dialog("Add domain proxy");
  fireEvent.change(add.getByLabelText("Domains"), { target: { value: domains } });
  fireEvent.change(add.getByLabelText("Proxy host"), { target: { value: host } });
  fireEvent.click(add.getByRole("button", { name: "Save" }));
}

const saveProfile = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));

describe("Domain proxies section (tab-and-domain-proxy 2.10, D12)", () => {
  it("shows each rule with its proxy, exit country and state, and names a failed one", async () => {
    const { section } = await openSection(client(boardState()));
    const rows = await within(section).findAllByRole("listitem");
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([
      "shop.example.com",
      "video.example.org, cdn.example.org",
      "bank.example.net",
    ]);
    expect(rows[0]).toHaveTextContent("HTTP 198.51.100.20:8080");
    expect(within(rows[0]!).getByText("DE")).toBeInTheDocument();
    expect(within(rows[0]!).getByText("ok")).toBeInTheDocument();
    expect(rows[2]).toHaveTextContent("no exit");
    expect(rows[2]).toHaveTextContent("bank.example.net does not load while its proxy fails.");
    expect(rows[2]).toHaveTextContent("It never falls back to the profile proxy.");
  });

  it("stays below No proxy, Proxy and TOR", async () => {
    await openSection(client(boardState()));
    for (const name of ["No proxy", "TOR", "Proxy"]) {
      fireEvent.click(within(screen.getByRole("radiogroup", { name: "Connection" })).getByRole("radio", { name }));
      expect(screen.getByRole("region", { name: "Domain proxies" })).toBeInTheDocument();
    }
  });

  it("says when no domain has a proxy", async () => {
    const empty = await openSection(client(noRules()));
    expect(await within(empty.section).findByText("No domain has its own proxy.")).toBeInTheDocument();
  });

  it("shows a starting rule with no notice", async () => {
    const state = noRules();
    state.rules.domainRules = [staticRule("r-1", { state: "starting", exitIp: null, exitCountry: null })];
    const { section } = await openSection(client(state));
    expect(await within(section).findByText("starting")).toBeInTheDocument();
    expect(within(section).queryByText(/does not load/)).not.toBeInTheDocument();
  });

  it("shows why the rules cannot be read", async () => {
    const { section } = await openSection(client(noRules(), { listProxyRules: vi.fn(async () => Promise.reject(new Error("core down"))) }));
    expect(await within(section).findByText("Cannot read the domain proxies: core down")).toBeInTheDocument();
  });

  it("tries a failed proxy again: a check for a manual one and a renewal for a lease", async () => {
    const state = boardState();
    state.rules.domainRules[1]!.state = "failed";
    const core = client(state);
    const { section } = await openSection(core);
    const [lease, manual] = await within(section).findAllByRole("button", { name: "Try again" });
    fireEvent.click(manual!);
    await waitFor(() => expect(core.checkProxyRule).toHaveBeenCalledWith("p-shop", "r-bank"));
    fireEvent.click(lease!);
    await waitFor(() => expect(core.renewProxyRule).toHaveBeenCalledWith("p-shop", "r-video"));
    await waitFor(() => expect(within(section).queryByText(/load while/)).not.toBeInTheDocument());
  });
});

describe("Saving domain proxies with the profile", () => {
  it("adds, changes and removes rules after the profile itself, and only on Save", async () => {
    const state = boardState();
    const core = client(state);
    const { onSaved, section } = await openSection(core);
    await within(section).findByText("shop.example.com");

    addRule("new.example.com\ncdn.example.net", "198.51.100.77");
    fireEvent.click(screen.getByRole("button", { name: "Remove bank.example.net" }));
    fireEvent.click(screen.getByRole("button", { name: "Edit shop.example.com" }));
    const edit = dialog("Edit domain proxy");
    expect(edit.getByText("Login saved")).toBeInTheDocument();
    fireEvent.change(edit.getByLabelText("Domains"), { target: { value: "shop.example.com\npay.example.com" } });
    fireEvent.click(edit.getByRole("button", { name: "Save" }));

    expect(within(section).getByRole("listitem", { name: "new.example.com, cdn.example.net" })).toHaveTextContent("not saved");
    expect(within(section).queryByText("bank.example.net")).not.toBeInTheDocument();
    expect(core.setDomainRules).not.toHaveBeenCalled();

    saveProfile();
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    // The proxy of shop.example.com did not change, so its entry leaves it out and the core keeps the login.
    expect(core.setDomainRules).toHaveBeenCalledExactlyOnceWith("p-shop", [
      { id: "r-shop", domains: ["shop.example.com", "pay.example.com"] },
      { id: "r-video", domains: ["video.example.org", "cdn.example.org"] },
      { domains: ["new.example.com", "cdn.example.net"], proxy: { type: "HTTP", host: "198.51.100.77", port: 8080 } },
    ]);
    const order = (call: unknown) => vi.mocked(call as CoreClient["setDomainRules"]).mock.invocationCallOrder[0]!;
    expect(order(core.updateProfile)).toBeLessThan(order(core.setDomainRules));
  });

  it("sends a changed proxy with the login that the person types", async () => {
    const core = client(boardState());
    const { onSaved, section } = await openSection(core);
    await within(section).findByText("shop.example.com");
    fireEvent.click(screen.getByRole("button", { name: "Edit shop.example.com" }));
    const edit = dialog("Edit domain proxy");
    fireEvent.click(edit.getByRole("button", { name: "Change proxy" }));
    expect(edit.getByLabelText("Proxy host")).toHaveValue("198.51.100.20");
    expect(edit.getByLabelText("Proxy username")).toHaveValue("");
    expect(edit.getByText(/Type the login again/)).toBeInTheDocument();
    fireEvent.change(edit.getByLabelText("Proxy username"), { target: { value: "user" } });
    fireEvent.change(edit.getByLabelText("Proxy password"), { target: { value: "pass" } });
    fireEvent.click(edit.getByRole("button", { name: "Save" }));
    saveProfile();
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(vi.mocked(core.setDomainRules).mock.calls[0]![1][0]).toEqual({
      id: "r-shop",
      domains: ["shop.example.com"],
      proxy: { type: "HTTP", host: "198.51.100.20", port: 8080, username: "user", password: "pass" },
    });
  });

  it("keeps the saved proxy after Change proxy and Keep the saved proxy", async () => {
    const { section } = await openSection(client(boardState()));
    await within(section).findByText("shop.example.com");
    fireEvent.click(screen.getByRole("button", { name: "Edit shop.example.com" }));
    const edit = dialog("Edit domain proxy");
    fireEvent.click(edit.getByRole("button", { name: "Change proxy" }));
    fireEvent.click(edit.getByRole("button", { name: "Keep the saved proxy" }));
    fireEvent.click(edit.getByRole("button", { name: "Save" }));
    expect(within(section).queryByText("not saved")).not.toBeInTheDocument();
  });

  it("saves the rules of a new profile after the create", async () => {
    const core = client(noRules());
    const { onSaved } = await openSection(core, null);
    addRule("shop.example.com", "198.51.100.77");
    fireEvent.click(screen.getByRole("button", { name: "Identity" }));
    fireEvent.change(screen.getByLabelText("Profile name"), { target: { value: "profile-b" } });
    saveProfile();
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(core.setDomainRules).toHaveBeenCalledExactlyOnceWith("p-shop", [expect.objectContaining({ domains: ["shop.example.com"] })]);
  });

  it("keeps every change after a refusal, and never creates the profile twice", async () => {
    const state = noRules();
    const core = client(state);
    const { onSaved } = await openSection(core, null);
    addRule("bad.example.com", "dead.example.com");
    addRule("good.example.com", "198.51.100.77");
    fireEvent.click(screen.getByRole("button", { name: "Identity" }));
    fireEvent.change(screen.getByLabelText("Profile name"), { target: { value: "profile-b" } });
    saveProfile();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The profile is saved. No change of its domain proxies is saved");
    expect(alert).toHaveTextContent("the proxy dead.example.com:8080 does not answer");
    expect(onSaved).not.toHaveBeenCalled();
    expect(state.rules.domainRules).toEqual([]);

    fireEvent.click(screen.getByRole("button", { name: "Proxy" }));
    const section = screen.getByRole("region", { name: "Domain proxies" });
    expect(await within(section).findByRole("listitem", { name: "good.example.com" })).toHaveTextContent("not saved");
    fireEvent.click(screen.getByRole("button", { name: "Edit bad.example.com" }));
    const edit = dialog("Edit domain proxy");
    expect(edit.getByLabelText("Proxy host")).toHaveValue("dead.example.com");
    fireEvent.change(edit.getByLabelText("Proxy host"), { target: { value: "198.51.100.78" } });
    fireEvent.click(edit.getByRole("button", { name: "Save" }));
    saveProfile();
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(core.createProfile).toHaveBeenCalledOnce();
    expect(core.updateProfile).toHaveBeenCalledOnce();
    expect(state.rules.domainRules.map((rule) => rule.domains)).toEqual([["bad.example.com"], ["good.example.com"]]);
  });

  it("is in edit mode after a refused create: the default group stays and no device is offered", async () => {
    const base = makeFakeClient();
    const created = { ...(await base.createProfile({ name: "profile-b" })), id: "p-new", groupId: "g-default" };
    const core = client(noRules(), { createProfile: vi.fn(async () => created) });
    const { onSaved, onCancel } = await openSection(core, null);
    addRule("bad.example.com", "dead.example.com");
    fireEvent.click(screen.getByRole("button", { name: "Identity" }));
    fireEvent.change(screen.getByLabelText("Profile name"), { target: { value: "profile-b" } });
    saveProfile();
    await screen.findByRole("alert");
    expect(vi.mocked(core.createProfile).mock.calls[0]![0]).not.toHaveProperty("groupId");

    fireEvent.click(screen.getByRole("button", { name: "Device & platform" }));
    expect(screen.getByText(/The bound device is fixed after creation/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenLastCalledWith(true);

    fireEvent.click(screen.getByRole("button", { name: "Proxy" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove bad.example.com" }));
    saveProfile();
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(core.updateProfile).toHaveBeenCalledExactlyOnceWith("p-new", expect.objectContaining({ groupId: "g-default" }));
  });

  it("blocks the settings while a save runs, so no change is lost", async () => {
    let refuse: (error: Error) => void = () => undefined;
    const setDomainRules = vi.fn(() => new Promise<never>((_resolve, reject) => void (refuse = reject)));
    const { section } = await openSection(client(noRules(), { setDomainRules }));
    addRule("first.example.com", "198.51.100.77");
    saveProfile();
    await waitFor(() => expect(setDomainRules).toHaveBeenCalledOnce());
    expect(screen.getByRole("button", { name: "Add domain proxy" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Edit first.example.com" })).toBeDisabled();
    refuse(new Error("no answer"));
    await screen.findByRole("alert");
    expect(screen.getByRole("button", { name: "Add domain proxy" })).toBeEnabled();
    expect(within(section).getByRole("listitem", { name: "first.example.com" })).toBeInTheDocument();
  });

  it("shows the warnings of a save as a toast (D11)", async () => {
    const core = client({ ...noRules(), warnings: ["timezone_mismatch"] });
    const { onSaved } = await openSection(core);
    addRule("shop.example.com", "198.51.100.77");
    saveProfile();
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(await findToast(/shop\.example\.com: The exit is in Germany, and the profile runs on New York time\./)).toBeInTheDocument();
  });
});

describe("Domain proxy dialog", () => {
  it("refuses a bad domain, a taken domain and a missing host in place", async () => {
    const { section } = await openSection(client(boardState()));
    await within(section).findByText("shop.example.com");
    fireEvent.click(screen.getByRole("button", { name: "Add domain proxy" }));
    const add = dialog("Add domain proxy");
    expect(add.getByText("One per line. A domain also covers its subdomains.")).toBeInTheDocument();
    fireEvent.click(add.getByRole("button", { name: "Save" }));
    expect(add.getByText("Enter at least one domain, such as example.com.")).toBeInTheDocument();
    expect(add.getByText(/Proxy host: Enter the proxy host/)).toBeInTheDocument();
    fireEvent.change(add.getByLabelText("Domains"), { target: { value: "cdn.example.org" } });
    expect(add.getByText("cdn.example.org is in another rule of this profile.")).toBeInTheDocument();
    fireEvent.change(add.getByLabelText("Domains"), { target: { value: "example.com:8080" } });
    expect(add.getByText(/it names a port/)).toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Add domain proxy" })).toBeInTheDocument();
  });

  it("warns on an exit in another time zone and still saves (D11)", async () => {
    const checkProxy = vi.fn(async () => ({ ...sampleCheck(), country: "DE", timezone: "Europe/Berlin" }));
    const { section } = await openSection(client(noRules(), { checkProxy }));
    fireEvent.click(screen.getByRole("button", { name: "Add domain proxy" }));
    const add = dialog("Add domain proxy");
    fireEvent.change(add.getByLabelText("Domains"), { target: { value: "shop.example.com" } });
    fireEvent.change(add.getByLabelText("Proxy host"), { target: { value: "198.51.100.20" } });
    fireEvent.click(add.getByRole("button", { name: "Check proxy" }));
    expect(await add.findByText("The exit is in Germany, and the profile runs on New York time.")).toBeInTheDocument();
    expect(add.getByText("These sites see a time zone that does not match the address.")).toBeInTheDocument();
    fireEvent.click(add.getByRole("button", { name: "Save" }));
    expect(within(section).getByRole("listitem", { name: "shop.example.com" })).toHaveTextContent("DE");
  });

  it("takes a provider with its gate", async () => {
    const core = client(noRules());
    const { onSaved, section } = await openSection(core);
    fireEvent.click(screen.getByRole("button", { name: "Add domain proxy" }));
    const add = dialog("Add domain proxy");
    fireEvent.change(add.getByLabelText("Domains"), { target: { value: "shop.example.com" } });
    fireEvent.click(add.getByRole("radio", { name: "Provider" }));
    pickCountry("Lease country", "us");
    expect(add.getByRole("group", { name: "Reputation gate" })).toBeInTheDocument();
    fireEvent.click(add.getByRole("button", { name: "Save" }));
    expect(within(section).getByText("IPRoyal, United States")).toBeInTheDocument();
    saveProfile();
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(core.setDomainRules).toHaveBeenCalledWith("p-shop", [
      { domains: ["shop.example.com"], proxy: expect.objectContaining({ source: "provider", provider: "iproyal", country: "US" }) },
    ]);
  });

  it("checks the saved proxy with its stored login", async () => {
    const core = client(boardState());
    const { section } = await openSection(core);
    await within(section).findByText("bank.example.net");
    fireEvent.click(screen.getByRole("button", { name: "Edit bank.example.net" }));
    const edit = dialog("Edit domain proxy");
    expect(edit.queryByText("Login saved")).not.toBeInTheDocument();
    fireEvent.click(edit.getByRole("button", { name: "Check proxy" }));
    expect(await edit.findByText("Exit 198.51.100.99, Germany")).toBeInTheDocument();
    expect(core.checkProxyRule).toHaveBeenCalledWith("p-shop", "r-bank");
  });

  it("keeps the typed domains when an agent removes the rule, and saves them as a new rule", { timeout: 15_000 }, async () => {
    const state = boardState();
    const core = client(state);
    const { onSaved, section } = await openSection(core);
    await within(section).findByText("shop.example.com");
    fireEvent.click(screen.getByRole("button", { name: "Edit shop.example.com" }));
    const edit = dialog("Edit domain proxy");
    expect(edit.queryByText(/removed this rule/)).not.toBeInTheDocument();
    fireEvent.change(edit.getByLabelText("Domains"), { target: { value: "shop.example.com\npay.example.com" } });
    state.rules.domainRules = state.rules.domainRules.filter((rule) => rule.id !== "r-shop");

    expect(await edit.findByText(/removed this rule/, undefined, { timeout: 2 * RULES_POLL_MS })).toBeInTheDocument();
    expect(edit.getByLabelText("Domains")).toHaveValue("shop.example.com\npay.example.com");
    fireEvent.change(edit.getByLabelText("Proxy host"), { target: { value: "198.51.100.77" } });
    fireEvent.click(edit.getByRole("button", { name: "Save" }));
    expect(within(section).getByRole("listitem", { name: "shop.example.com, pay.example.com" })).toHaveTextContent("not saved");
    saveProfile();
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(vi.mocked(core.setDomainRules).mock.calls[0]![1].at(-1)).toEqual({
      domains: ["shop.example.com", "pay.example.com"],
      proxy: { type: "HTTP", host: "198.51.100.77", port: 8080 },
    });
  });
});
