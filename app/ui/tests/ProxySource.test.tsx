import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { ProfileDetail, ProxyRecord } from "../src/api/types.ts";
import { ProfileEditor } from "../src/screens/ProfileEditor.tsx";
import { makeFakeClient, sampleAccounts } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";
import { countryTrigger, pickCountry } from "./pickCountry.ts";

const providerRecord: ProxyRecord = {
  id: "px-2",
  type: "HTTP",
  host: "geo.iproyal.com",
  port: 12321,
  username: null,
  provider: null,
  credentialSet: false,
  lastExitIp: "203.0.113.9",
  lastExitCountry: "US",
  lastLatencyMs: null,
  lastCheckedAt: null,
  lastIntel: null,
  source: "provider",
  sourceConfig: {
    provider: "iproyal",
    country: "US",
    lifetimeMinutes: 90,
    policy: { onLaunch: "fresh", leadSeconds: 60, maxAttempts: 3 },
  },
};

function clientWithProxy(proxy: ProxyRecord) {
  const base = makeFakeClient();
  return makeFakeClient({
    getProfile: vi.fn(async (id: string): Promise<ProfileDetail> => ({ ...(await base.getProfile(id)), proxy })),
  });
}

async function openProxy(client = makeFakeClient()) {
  const onSaved = vi.fn();
  renderWithClient(<ProfileEditor profileId="p-shop" onSaved={onSaved} onCancel={vi.fn()} />, client);
  fireEvent.click(await screen.findByRole("button", { name: "Proxy" }));
  return { client, onSaved };
}

function sourceRadio(name: string) {
  return within(screen.getByRole("radiogroup", { name: "Proxy source" })).getByRole("radio", { name });
}

function connectionRadio(name: string) {
  return within(screen.getByRole("radiogroup", { name: "Connection" })).getByRole("radio", { name });
}

function lastUpdate(client: ReturnType<typeof makeFakeClient>) {
  return vi.mocked(client.updateProfile).mock.calls.at(-1)![1];
}

function lastProxy(client: ReturnType<typeof makeFakeClient>) {
  return vi.mocked(client.updateProfile).mock.calls.at(-1)![1].proxy;
}

describe("Proxy source selector", () => {
  it("opens a static proxy on Manual with today's form", async () => {
    await openProxy();

    expect(sourceRadio("Manual")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByLabelText("Proxy host")).toHaveValue("proxy.example.com");
    expect(screen.queryByLabelText("Lease provider")).not.toBeInTheDocument();
  });

  it("shows the provider fields on Provider", async () => {
    await openProxy();

    fireEvent.click(sourceRadio("Provider"));

    expect(screen.getByLabelText("Lease provider")).toHaveValue("iproyal");
    expect(countryTrigger("Lease country")).toHaveAccessibleName("Lease country: Pick a country");
    expect(screen.getByLabelText("Lease lifetime minutes")).toHaveValue(120);
    expect(screen.queryByLabelText("Proxy host")).not.toBeInTheDocument();
    expect(screen.getByText(/iproyal.username and iproyal.password/)).toBeInTheDocument();
  });

  it("saves the provider ProxyInput", async () => {
    const { client, onSaved } = await openProxy();

    fireEvent.click(sourceRadio("Provider"));
    pickCountry("Lease country", "us");
    fireEvent.change(screen.getByLabelText("Lease lifetime minutes"), { target: { value: "90" } });
    fireEvent.click(screen.getByRole("radio", { name: "Fresh lease" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(lastProxy(client)).toEqual({
      source: "provider",
      provider: "iproyal",
      country: "US",
      lifetimeMinutes: 90,
      policy: { onLaunch: "fresh" },
      gate: null,
    });
  });

  it("drops the lifetime for Webshare", async () => {
    const { client, onSaved } = await openProxy();

    fireEvent.click(sourceRadio("Provider"));
    fireEvent.change(screen.getByLabelText("Lease provider"), { target: { value: "webshare" } });
    expect(screen.queryByLabelText("Lease lifetime minutes")).not.toBeInTheDocument();
    pickCountry("Lease country", "DE");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(lastProxy(client)).toEqual({
      source: "provider",
      provider: "webshare",
      country: "DE",
      policy: { onLaunch: "reuse" },
      gate: null,
    });
  });

  it("blocks Save until the provider has a country", async () => {
    await openProxy();

    fireEvent.click(sourceRadio("Provider"));

    expect(screen.getByText(/Proxy country: Enter a two-letter country code/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("saves the script ProxyInput with its params", async () => {
    const { client, onSaved } = await openProxy();

    fireEvent.click(sourceRadio("Script"));
    const select = screen.getByLabelText("Proxy script");
    await screen.findByRole("option", { name: "IPRoyal mobile" });
    fireEvent.change(select, { target: { value: "s-iproyal" } });
    pickCountry("Lease country", "gb");
    fireEvent.change(screen.getByLabelText("Script parameters"), { target: { value: '{ "lifetimeMinutes": 60 }' } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(lastProxy(client)).toEqual({
      source: "script",
      scriptId: "s-iproyal",
      country: "GB",
      params: { lifetimeMinutes: 60 },
      policy: { onLaunch: "reuse" },
      gate: null,
    });
  });

  it("refuses script params that are not a JSON object", async () => {
    await openProxy();

    fireEvent.click(sourceRadio("Script"));
    fireEvent.change(screen.getByLabelText("Script parameters"), { target: { value: "[1, 2]" } });

    expect(screen.getByText(/Use a JSON object/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("opens a saved provider source with its settings and its lease", async () => {
    const client = clientWithProxy(providerRecord);
    await openProxy(client);

    expect(sourceRadio("Provider")).toHaveAttribute("aria-checked", "true");
    expect(countryTrigger("Lease country")).toHaveAccessibleName("Lease country: United States");
    expect(screen.getByLabelText("Lease lifetime minutes")).toHaveValue(90);
    expect(screen.getByRole("radio", { name: "Fresh lease" })).toHaveAttribute("aria-checked", "true");
    expect(await screen.findByText("203.0.113.9")).toBeInTheDocument();
    expect(client.getProxyLease).toHaveBeenCalledWith("p-shop");
    expect(screen.getByRole("button", { name: "Renew now" })).toBeInTheDocument();
  });

  it("switches a provider source back to Manual and asks for the endpoint", async () => {
    const client = clientWithProxy(providerRecord);
    await openProxy(client);

    fireEvent.click(sourceRadio("Manual"));
    expect(screen.queryByRole("button", { name: "Renew now" })).not.toBeInTheDocument();
    expect(connectionRadio("Proxy")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByLabelText("Proxy host")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });
});

describe("Proxy connection control", () => {
  it("shows the source only under Proxy", async () => {
    await openProxy();

    expect(connectionRadio("Proxy")).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByRole("radiogroup", { name: "Proxy mode" })).not.toBeInTheDocument();

    fireEvent.click(connectionRadio("No proxy"));
    expect(screen.queryByRole("radiogroup", { name: "Proxy source" })).not.toBeInTheDocument();
    expect(screen.getByText(/connects directly/)).toBeInTheDocument();

    fireEvent.click(connectionRadio("TOR"));
    expect(screen.queryByRole("radiogroup", { name: "Proxy source" })).not.toBeInTheDocument();
    expect(screen.getByText(/through the TOR network/)).toBeInTheDocument();
  });

  it("removes the proxy with No proxy", async () => {
    const client = clientWithProxy(providerRecord);
    const { onSaved } = await openProxy(client);

    fireEvent.click(connectionRadio("No proxy"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(lastProxy(client)).toBeNull();
    expect(lastUpdate(client).options).toEqual(expect.objectContaining({ tor: false }));
  });

  it("saves TOR and keeps the proxy settings", async () => {
    const client = clientWithProxy(providerRecord);
    const { onSaved } = await openProxy(client);

    fireEvent.click(connectionRadio("TOR"));
    expect(screen.queryByRole("button", { name: "Renew now" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(lastUpdate(client).options).toEqual(expect.objectContaining({ tor: true }));
    expect(lastProxy(client)).toEqual(expect.objectContaining({ source: "provider" }));
  });

  it("saves TOR past an unfinished proxy and keeps the stored one", async () => {
    const client = clientWithProxy(providerRecord);
    const { onSaved } = await openProxy(client);

    fireEvent.click(sourceRadio("Manual"));
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    fireEvent.click(connectionRadio("TOR"));
    expect(screen.getByText(/TOR changes the exit country/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(lastUpdate(client)).not.toHaveProperty("proxy");
    expect(lastUpdate(client).options).toEqual(expect.objectContaining({ tor: true }));
  });

  it("brings back the provider source after No proxy", async () => {
    await openProxy(clientWithProxy(providerRecord));

    fireEvent.click(connectionRadio("No proxy"));
    fireEvent.click(connectionRadio("Proxy"));

    expect(sourceRadio("Provider")).toHaveAttribute("aria-checked", "true");
    expect(countryTrigger("Lease country")).toHaveAccessibleName("Lease country: United States");
  });

  it("brings back the manual endpoint after No proxy", async () => {
    await openProxy();
    const host = (screen.getByLabelText("Proxy host") as HTMLInputElement).value;

    fireEvent.click(connectionRadio("No proxy"));
    fireEvent.click(connectionRadio("Proxy"));

    expect(sourceRadio("Manual")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByLabelText("Proxy host")).toHaveValue(host);
  });
});

describe("Proxy source and the profile locale", () => {
  it("matches the locale against the exit of the last lease check", async () => {
    await openProxy(clientWithProxy(providerRecord));

    expect(screen.getByRole("img", { name: /Proxy matches locale/ })).toHaveAttribute("data-state", "match");
  });

  it("reads a new provider source as unchecked, not as no proxy", async () => {
    renderWithClient(<ProfileEditor profileId={null} onSaved={vi.fn()} onCancel={vi.fn()} />, makeFakeClient());
    fireEvent.click(await screen.findByRole("button", { name: "Proxy" }));
    expect(screen.getByRole("img", { name: /No proxy, so there is no exit country/ })).toBeInTheDocument();

    fireEvent.click(connectionRadio("Proxy"));
    fireEvent.click(sourceRadio("Provider"));

    expect(screen.getByRole("img", { name: /no passed check yet/ })).toHaveAttribute("data-state", "unchecked");
  });
});

describe("Reputation gate", () => {
  const ALL_PROBES = ["ipv4", "intel", "google", "microsoft"];

  function gateSection() {
    return screen.getByRole("group", { name: "Reputation gate" });
  }

  function gateSwitch() {
    return within(gateSection()).getByRole("switch", { name: "Check each new exit before use" });
  }

  it("is not shown for a Manual source", async () => {
    await openProxy();

    expect(screen.queryByRole("group", { name: "Reputation gate" })).not.toBeInTheDocument();
  });

  it("turns on for a provider with every probe and flag, and saves the flags left on", async () => {
    const { client, onSaved } = await openProxy();

    fireEvent.click(sourceRadio("Provider"));
    expect(gateSwitch()).toHaveAttribute("aria-checked", "false");
    expect(within(gateSection()).getByText(/Off: the lease check reads the exit IP/)).toBeInTheDocument();
    expect(within(gateSection()).queryByRole("checkbox")).not.toBeInTheDocument();

    fireEvent.click(gateSwitch());
    for (const name of ["IPv4 only", "IP intel", "Google search", "Microsoft login", "VPN", "Proxy", "Tor", "Hosting", "Datacenter"]) {
      expect(within(gateSection()).getByRole("checkbox", { name })).toBeChecked();
    }
    fireEvent.click(within(gateSection()).getByRole("checkbox", { name: "Hosting" }));
    fireEvent.click(within(gateSection()).getByRole("checkbox", { name: "Datacenter" }));
    pickCountry("Lease country", "US");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(lastProxy(client)).toMatchObject({
      source: "provider",
      gate: { probes: ALL_PROBES, intel: { reject: ["vpn", "proxy", "tor"] } },
    });
  });

  it("locks the intel flags while the IP intel probe is off", async () => {
    await openProxy();

    fireEvent.click(sourceRadio("Provider"));
    fireEvent.click(gateSwitch());
    fireEvent.click(within(gateSection()).getByRole("checkbox", { name: "IP intel" }));

    expect(within(gateSection()).getByRole("checkbox", { name: "VPN" })).toBeDisabled();
  });

  it("starts a script source from its meta.gate and saves null until a change", async () => {
    const { client, onSaved } = await openProxy();

    fireEvent.click(sourceRadio("Script"));
    await screen.findByRole("option", { name: "IPRoyal sticky, gated" });
    fireEvent.change(screen.getByLabelText("Proxy script"), { target: { value: "builtin:iproyal-sticky-gated" } });

    await waitFor(() => expect(gateSwitch()).toHaveAttribute("aria-checked", "true"));
    expect(gateSwitch()).toBeEnabled();
    expect(within(gateSection()).getByText(/Starts from the meta.gate of the script/)).toBeInTheDocument();
    expect(within(gateSection()).getByRole("checkbox", { name: "Google search" })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(lastProxy(client)).toMatchObject({ source: "script", scriptId: "builtin:iproyal-sticky-gated", gate: null });
  });

  it("saves an empty probe list when a script's gate is switched off", async () => {
    const { client, onSaved } = await openProxy();

    fireEvent.click(sourceRadio("Script"));
    await screen.findByRole("option", { name: "IPRoyal sticky, gated" });
    fireEvent.change(screen.getByLabelText("Proxy script"), { target: { value: "builtin:iproyal-sticky-gated" } });
    await waitFor(() => expect(gateSwitch()).toHaveAttribute("aria-checked", "true"));
    fireEvent.click(gateSwitch());

    expect(gateSwitch()).toHaveAttribute("aria-checked", "false");
    expect(within(gateSection()).getByText(/Off for this profile, although the script turns the gate on/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(lastProxy(client)).toMatchObject({ source: "script", gate: { probes: [] } });
  });

  it("saves a changed script gate as the profile gate", async () => {
    const { client, onSaved } = await openProxy();

    fireEvent.click(sourceRadio("Script"));
    await screen.findByRole("option", { name: "IPRoyal sticky, gated" });
    fireEvent.change(screen.getByLabelText("Proxy script"), { target: { value: "builtin:iproyal-sticky-gated" } });
    await waitFor(() => expect(gateSwitch()).toHaveAttribute("aria-checked", "true"));
    fireEvent.click(within(gateSection()).getByRole("checkbox", { name: "Google search" }));

    expect(gateSwitch()).toBeEnabled();
    expect(within(gateSection()).getByText(/Overrides the meta.gate of the script/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(lastProxy(client)).toMatchObject({
      gate: { probes: ["ipv4", "intel", "microsoft"], intel: { reject: ["vpn", "proxy", "tor", "hosting", "datacenter"] } },
    });
  });

  it("opens a saved provider gate and saves null when switched off", async () => {
    const gate = { probes: ["google" as const, "microsoft" as const] };
    const client = clientWithProxy({ ...providerRecord, sourceConfig: { ...providerRecord.sourceConfig!, gate } });
    const { onSaved } = await openProxy(client);

    expect(gateSwitch()).toHaveAttribute("aria-checked", "true");
    expect(within(gateSection()).getByRole("checkbox", { name: "IPv4 only" })).not.toBeChecked();
    expect(within(gateSection()).getByRole("checkbox", { name: "Google search" })).toBeChecked();
    fireEvent.click(gateSwitch());
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(lastProxy(client)).toMatchObject({ source: "provider", gate: null });
  });
});

describe("Provider account (proxy screen spec 2.4, D3)", () => {
  it("hides the Account select for a provider with one account and names where to set its secrets", async () => {
    await openProxy();

    fireEvent.click(sourceRadio("Provider"));

    expect(await screen.findByText(/The Default account reads iproyal.username and iproyal.password\. Set it in Proxy, Config\./)).toBeInTheDocument();
    expect(screen.queryByLabelText("Provider account")).toBeNull();
  });

  it("shows the Account select after Provider for two accounts and saves the picked slug", async () => {
    const { client, onSaved } = await openProxy();

    fireEvent.click(sourceRadio("Provider"));
    fireEvent.change(screen.getByLabelText("Lease provider"), { target: { value: "webshare" } });
    const select = await screen.findByLabelText("Provider account");
    expect(within(select).getAllByRole("option").map((option) => option.textContent)).toEqual(["Default", "Team B"]);
    expect(screen.getByLabelText("Lease provider").compareDocumentPosition(select) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(select).toHaveValue("default");

    fireEvent.change(select, { target: { value: "team-b" } });
    expect(screen.getByText(/The Team B account reads webshare.team-b.apiKey\. Set it in Proxy, Config\./)).toBeInTheDocument();
    await waitFor(() => expect(client.listProxyCountries).toHaveBeenCalledWith({ provider: "webshare", account: "team-b" }));
    pickCountry("Lease country", "DE");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(lastProxy(client)).toEqual({
      source: "provider",
      provider: "webshare",
      account: "team-b",
      country: "DE",
      policy: { onLaunch: "reuse" },
      gate: null,
    });
  });

  it("opens a saved source on its account", async () => {
    const client = clientWithProxy({
      ...providerRecord,
      sourceConfig: { ...providerRecord.sourceConfig!, provider: "webshare", account: "team-b", country: "DE" },
    });
    await openProxy(client);

    expect(await screen.findByLabelText("Provider account")).toHaveValue("team-b");
  });

  it("shows the Account select for a saved slug this core lacks and moves the profile to Default", async () => {
    const base = makeFakeClient();
    const client = makeFakeClient({
      getProfile: vi.fn(async (id: string): Promise<ProfileDetail> => ({
        ...(await base.getProfile(id)),
        proxy: {
          ...providerRecord,
          sourceConfig: { ...providerRecord.sourceConfig!, provider: "webshare", account: "team-b", country: "DE" },
        },
      })),
      listProxyAccounts: vi.fn(async () => sampleAccounts().filter((account) => account.builtin)),
    });
    const { onSaved } = await openProxy(client);

    const select = await screen.findByLabelText("Provider account");
    expect(within(select).getAllByRole("option").map((option) => option.textContent)).toEqual(["Default", "team-b (missing)"]);
    expect(select).toHaveValue("team-b");

    fireEvent.change(select, { target: { value: "default" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(lastProxy(client)).toEqual({
      source: "provider",
      provider: "webshare",
      country: "DE",
      policy: { onLaunch: "fresh" },
      gate: null,
    });
  });
});

describe("Script source (proxy screen spec 2.2)", () => {
  it("points an empty script list to Proxy, Scripts", async () => {
    await openProxy(makeFakeClient({ listProxyScripts: vi.fn(async () => []) }));

    fireEvent.click(sourceRadio("Script"));

    expect(await screen.findByText("No scripts yet. Write one in Proxy, Scripts.")).toBeInTheDocument();
  });
});
