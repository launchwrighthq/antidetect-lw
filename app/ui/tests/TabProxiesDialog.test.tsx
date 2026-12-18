import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { CoreClient } from "../src/api/client.ts";
import { TabProxiesDialog, type TabProxiesDialogProps } from "../src/screens/TabProxiesDialog.tsx";
import { makeFakeClient } from "./fakeClient.ts";
import { boardState, fakeProxyRuleCore, noRules, tab, type FakeRulesState } from "./fakeProxyRules.ts";
import { renderWithClient } from "./renderWithClient.tsx";

function open(state: FakeRulesState, props: Partial<TabProxiesDialogProps> = {}, overrides: Partial<CoreClient> = {}) {
  const core = makeFakeClient({ ...fakeProxyRuleCore(state), ...overrides });
  renderWithClient(<TabProxiesDialog profileId="p-shop" onClose={vi.fn()} {...props} />, core);
  return core;
}

const row = (name: string) => screen.findByRole("listitem", { name });

async function setProxy(title: string, host: string) {
  fireEvent.click(within(await row(title)).getByRole("button", { name: `Set the proxy of ${title}` }));
  const form = within(screen.getByRole("group", { name: `Proxy for ${title}` }));
  fireEvent.change(form.getByLabelText("Proxy host"), { target: { value: host } });
  fireEvent.click(form.getByRole("button", { name: "Apply and reload" }));
  return form;
}

describe("Tab proxies dialog (tab-and-domain-proxy 2.10, D12)", () => {
  it("shows each tab with its route, as on the board", async () => {
    open(boardState());
    expect(await screen.findByRole("dialog", { name: "Tab proxies: Shopper-US-01" })).toBeInTheDocument();
    expect(screen.getByText("Tabs share cookies and the device. For a separate identity, use a separate profile.")).toBeInTheDocument();
    const inbox = await row("Inbox");
    expect(inbox).toHaveTextContent("Profile proxy");
    expect(inbox).toHaveTextContent("US");
    expect(within(inbox).queryByRole("button", { name: /Clear/ })).not.toBeInTheDocument();
    const shop = await row("Example Shop: offers");
    expect(shop).toHaveTextContent("HTTP 198.51.100.44:8080");
    expect(within(shop).getByText("FR")).toBeInTheDocument();
    expect(within(shop).getByText("ok")).toBeInTheDocument();
    expect(within(shop).getByRole("button", { name: "Clear the proxy of Example Shop: offers" })).toBeInTheDocument();
  });

  it("leaves out a toolbar popup and a side panel, and names a tab with no title by its URL", async () => {
    open({ ...noRules(), tabs: [tab("t1", ""), tab("p1", "Popup", { kind: "extension_popup" }), tab("s1", "Panel", { kind: "side_panel" })] });
    expect(await row("https://www.example.com/t1")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });

  it("sets a proxy with Apply and reload and closes the form", async () => {
    const core = open(noRules());
    await setProxy("Inbox", "198.51.100.50");
    await waitFor(() =>
      expect(core.setTabProxy).toHaveBeenCalledExactlyOnceWith("p-shop", "t1", { type: "HTTP", host: "198.51.100.50", port: 8080 }),
    );
    await waitFor(async () => expect(await row("Inbox")).toHaveTextContent("HTTP 198.51.100.50:8080"));
    expect(screen.queryByRole("group", { name: "Proxy for Inbox" })).not.toBeInTheDocument();
  });

  it("keeps the form and the old route when the proxy does not answer", async () => {
    open(noRules());
    const form = await setProxy("Inbox", "dead.example.com");
    expect(await form.findByText("the proxy dead.example.com:8080 does not answer")).toBeInTheDocument();
    expect(form.getByLabelText("Proxy host")).toHaveValue("dead.example.com");
    expect(await row("Inbox")).toHaveTextContent("Profile proxy");
  });

  it("asks for a host before it calls the core", async () => {
    const core = open(noRules());
    const form = await setProxy("Inbox", "");
    expect(form.getByText("Proxy host: Enter the proxy host.")).toBeInTheDocument();
    expect(core.setTabProxy).not.toHaveBeenCalled();
  });

  it("shows the warnings of a set under the tab", async () => {
    open({ ...noRules(), warnings: ["timezone_mismatch", "site_open_in_other_tab"] });
    await setProxy("Inbox", "198.51.100.50");
    expect(await screen.findByText("The exit is in Germany, and the profile runs on another time zone.")).toBeInTheDocument();
    expect(screen.getByText("Another tab shows the same site through another proxy.")).toBeInTheDocument();
    expect(screen.getByText("That site sees one login from two addresses.")).toBeInTheDocument();
  });

  it("clears a tab with the X and leaves the tab that shares the rule", async () => {
    const core = open(boardState());
    fireEvent.click(within(await row("Example Shop: offers")).getByRole("button", { name: /Clear/ }));
    await waitFor(() => expect(core.clearTabProxy).toHaveBeenCalledExactlyOnceWith("p-shop", "t2"));
    await waitFor(async () => expect(await row("Example Shop: offers")).toHaveTextContent("Profile proxy"));
    expect(await row("Sign in to Example Shop")).toHaveTextContent("HTTP 198.51.100.44:8080");
  });

  it("shows a clear that fails in place", async () => {
    open(boardState(), {}, { clearTabProxy: vi.fn(async () => Promise.reject(new Error("the engine did not answer"))) });
    const shop = await row("Example Shop: offers");
    fireEvent.click(within(shop).getByRole("button", { name: /Clear/ }));
    expect(await within(shop).findByText("the engine did not answer")).toBeInTheDocument();
  });

  it("shows a failed rule with its reason and a missing rule with the repair", async () => {
    const state = boardState();
    Object.assign(state.rules.tabRules[0]!, { state: "failed", reason: "the proxy answers 407", exitIp: null, exitCountry: null });
    state.tabs!.push(tab("t5", "Reopened", { proxyRule: "r-gone" }));
    open(state);
    const shop = await row("Example Shop: offers");
    expect(shop).toHaveTextContent("Example Shop: offers does not load while its proxy fails.");
    expect(shop).toHaveTextContent("The proxy answers 407. It never falls back to the profile proxy.");
    const gone = await row("Reopened");
    expect(within(gone).getByText("missing")).toBeInTheDocument();
    expect(gone).toHaveTextContent("Set a proxy again, or clear it.");
    expect(within(gone).queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
    expect(within(gone).getByRole("button", { name: /Clear/ })).toBeInTheDocument();
  });

  it("starts the form of a tab from its proxy and asks for the login again", async () => {
    open(boardState());
    fireEvent.click(within(await row("Example Shop: offers")).getByRole("button", { name: /Set the proxy/ }));
    const form = within(screen.getByRole("group", { name: "Proxy for Example Shop: offers" }));
    expect(form.getByLabelText("Proxy host")).toHaveValue("198.51.100.44");
    expect(form.getByText(/Type the login again/)).toBeInTheDocument();
  });

  it("says that a stopped profile has no tabs", async () => {
    open({ ...noRules(), tabs: null });
    expect(await screen.findByText(/The profile does not run/)).toBeInTheDocument();
  });

  it("says that no tab is open", async () => {
    open({ ...noRules(), tabs: [] });
    expect(await screen.findByText("No tab is open.")).toBeInTheDocument();
  });

  it("shows a failed read", async () => {
    open(noRules(), {}, { listTabs: vi.fn(async () => Promise.reject(new Error("core down"))) });
    expect(await screen.findByText("Cannot read the tabs: core down")).toBeInTheDocument();
  });

  it("calls a tab of a profile with no proxy direct", async () => {
    const state = noRules();
    state.rules.profile = null;
    open(state);
    const inbox = await row("Inbox");
    expect(inbox).toHaveTextContent("No proxy");
    expect(within(inbox).getByText("direct")).toBeInTheDocument();
  });

  it("opens the form of the tab that the browser menu names", async () => {
    open(boardState(), { focus: { tab: "t4", seq: 1 } });
    expect(await screen.findByRole("group", { name: "Proxy for Search" })).toBeInTheDocument();
  });

  it("says when the tab of the browser menu is closed", async () => {
    open(boardState(), { focus: { tab: "t9", seq: 1 } });
    expect(await screen.findByText("The tab of the browser menu is closed.")).toBeInTheDocument();
  });

  it("reads the tabs again while it is open, and keeps the open form", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const state = noRules();
      open(state);
      fireEvent.click(within(await row("Inbox")).getByRole("button", { name: /Set the proxy/ }));
      fireEvent.change(screen.getByLabelText("Proxy host"), { target: { value: "198.51.100.50" } });
      state.tabs!.push(tab("t2", "New page"));
      await act(() => vi.advanceTimersByTimeAsync(2100));
      expect(await row("New page")).toBeInTheDocument();
      expect(screen.getByLabelText("Proxy host")).toHaveValue("198.51.100.50");
    } finally {
      vi.useRealTimers();
    }
  });
});
