// The Scripts tab of the Proxy screen (programmable proxy spec 2.11, proxy screen spec 2.8, D7).

import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { CoreApiError } from "../src/api/client.ts";
import { ProxyScreen } from "../src/screens/Proxy.tsx";
import { makeFakeClient, sampleScripts, sampleScriptTest } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";
import { pickCountry } from "./pickCountry.ts";
import { findToast } from "./toastQueries.ts";

function ProxyScripts() {
  return <ProxyScreen tab="scripts" onTabChange={() => undefined} />;
}

async function open(client = makeFakeClient()) {
  renderWithClient(<ProxyScripts />, client);
  await screen.findByLabelText("Script source");
  return client;
}

describe("ProxyScripts list and editor", () => {
  it("lists the scripts and opens the first with its hosts and secrets", async () => {
    await open();

    const list = screen.getByRole("navigation", { name: "Scripts" });
    expect(within(list).getByRole("button", { name: /IPRoyal mobile/ })).toHaveAttribute("aria-current", "true");
    expect(within(list).getByText("2 secrets")).toBeInTheDocument();
    expect(within(list).getByText("Plain PAC")).toBeInTheDocument();
    expect(screen.getByLabelText("Script name")).toHaveValue("IPRoyal mobile");
    expect(screen.getByText("geo.iproyal.com", { selector: "dd" })).toBeInTheDocument();
    expect(screen.getByText("iproyal.username, iproyal.password")).toBeInTheDocument();
  });

  it("saves an edited script with PUT", async () => {
    const client = await open();

    fireEvent.change(screen.getByLabelText("Script source"), { target: { value: "var meta = { name: \"B\" };" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(client.updateProxyScript).toHaveBeenCalledWith("s-iproyal", {
        source: "var meta = { name: \"B\" };",
        name: "IPRoyal mobile",
      }),
    );
    expect(await findToast(/^Saved script /)).toHaveAttribute("data-tone", "ok");
  });

  it("creates a new script with POST and leaves out an empty name", async () => {
    const client = await open();

    fireEvent.click(screen.getByRole("button", { name: "New script" }));
    expect(screen.getByLabelText("Script name")).toHaveValue("");
    fireEvent.change(screen.getByLabelText("Script source"), { target: { value: "function FindProxyForURL() {}" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(client.createProxyScript).toHaveBeenCalledWith({ source: "function FindProxyForURL() {}" }),
    );
    expect(await findToast(/^Created script /)).toHaveAttribute("data-tone", "ok");
  });

  it("shows a 422 message and keeps the text", async () => {
    const client = makeFakeClient({
      updateProxyScript: vi.fn(async () => {
        throw new CoreApiError(422, "SyntaxError: unexpected token '}' at line 3.");
      }),
    });
    await open(client);

    fireEvent.change(screen.getByLabelText("Script source"), { target: { value: "function x() {}}" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("SyntaxError: unexpected token '}' at line 3.")).toBeInTheDocument();
    expect(screen.getByLabelText("Script source")).toHaveValue("function x() {}}");
  });

  it("asks once more before delete and shows a 409 message", async () => {
    const client = makeFakeClient({
      deleteProxyScript: vi.fn(async () => {
        throw new CoreApiError(409, "Profile alpha uses this script.");
      }),
    });
    await open(client);

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(client.deleteProxyScript).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete" }));

    await waitFor(() => expect(client.deleteProxyScript).toHaveBeenCalledWith("s-iproyal"));
    expect(await screen.findByText("Profile alpha uses this script.")).toBeInTheDocument();
  });

  it("shows an empty state with no scripts", async () => {
    renderWithClient(<ProxyScripts />, makeFakeClient({ listProxyScripts: vi.fn(async () => []) }));

    expect(await screen.findByText("No scripts yet")).toBeInTheDocument();
  });
});

describe("ProxyScripts built-in scripts", () => {
  const BUILTIN = /IPRoyal sticky, gated/;

  it("labels a built-in in the list", async () => {
    await open();

    const item = within(screen.getByRole("navigation", { name: "Scripts" })).getByRole("button", { name: BUILTIN });
    expect(within(item).getByText("Built-in")).toBeInTheDocument();
    expect(within(item).queryByText("2 secrets")).not.toBeInTheDocument();
  });

  it("opens a built-in read-only with Duplicate and no Save or Delete", async () => {
    await open();

    fireEvent.click(screen.getByRole("button", { name: BUILTIN }));

    expect(screen.getByRole("note")).toHaveTextContent("Read-only. Duplicate it to change it.");
    expect(screen.getByLabelText("Script name")).toHaveAttribute("readonly");
    expect(screen.getByLabelText("Script source")).toHaveAttribute("readonly");
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Duplicate" })).toBeEnabled();
    expect(screen.getByText("ipv4, intel, google, microsoft", { selector: "dd" })).toBeInTheDocument();
  });

  it("duplicates a built-in and opens the copy as a user script", async () => {
    const copy = { ...sampleScripts()[2]!, id: "s-copy", name: "IPRoyal sticky, gated (copy)", builtin: false, version: null };
    const client = makeFakeClient({
      duplicateProxyScript: vi.fn(async () => copy),
      listProxyScripts: vi.fn().mockResolvedValueOnce(sampleScripts()).mockResolvedValue([...sampleScripts(), copy]),
    });
    await open(client);

    fireEvent.click(screen.getByRole("button", { name: BUILTIN }));
    fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));

    await waitFor(() => expect(client.duplicateProxyScript).toHaveBeenCalledWith("builtin:iproyal-sticky-gated"));
    await waitFor(() => expect(screen.getByLabelText("Script name")).toHaveValue("IPRoyal sticky, gated (copy)"));
    expect(screen.getByLabelText("Script name")).not.toHaveAttribute("readonly");
    expect(screen.getByRole("button", { name: "Save" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
    expect(await findToast(/^Duplicated .+ as IPRoyal sticky, gated \(copy\)$/)).toHaveAttribute("data-tone", "ok");
  });

  it("gives a user script Duplicate next to Save and Delete", async () => {
    const client = await open();

    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    expect(screen.getByText("Gate", { selector: "dt" }).nextElementSibling).toHaveTextContent("none");
    fireEvent.click(screen.getByRole("button", { name: "Duplicate" }));

    await waitFor(() => expect(client.duplicateProxyScript).toHaveBeenCalledWith("s-iproyal"));
  });
});

describe("ProxyScripts test", () => {
  it("shows the gate report of a checked test", async () => {
    const client = makeFakeClient({
      testProxyScript: vi.fn(async () => ({
        ...sampleScriptTest(),
        gate: {
          at: "2026-11-20T14:02:00Z",
          exitIp: "198.51.100.17",
          probes: [{ name: "google" as const, result: "fail" as const, reason: "429" }],
          rejected: "google: 429",
        },
      })),
    });
    await open(client);

    fireEvent.click(screen.getByRole("switch", { name: "Run the proxy check and the gate" }));
    fireEvent.click(screen.getByRole("button", { name: "Test" }));

    const gate = await screen.findByRole("group", { name: "Gate" });
    expect(within(gate).getByText("failed")).toBeInTheDocument();
    expect(within(gate).getByText("google: 429")).toBeInTheDocument();
  });

  it("shows the lease, the route and the logs", async () => {
    const client = await open();

    pickCountry("Test country", "us");
    fireEvent.click(screen.getByRole("switch", { name: "Run the proxy check and the gate" }));
    fireEvent.click(screen.getByRole("button", { name: "Test" }));

    const result = await screen.findByRole("status", { name: "Test result" });
    expect(client.testProxyScript).toHaveBeenCalledWith("s-iproyal", { country: "US", check: true });
    expect(within(result).getByText("Lease acquired")).toBeInTheDocument();
    expect(within(result).getByText("HTTP geo.iproyal.com:12321")).toBeInTheDocument();
    expect(within(result).getByText("PROXY UPSTREAM")).toBeInTheDocument();
    expect(within(result).getByLabelText("Script logs")).toHaveTextContent("acquire country us");
    expect(within(result).getByLabelText("Script logs")).toHaveTextContent("session for [secret]");
  });

  it("shows the script error of a failed test", async () => {
    const client = makeFakeClient({
      testProxyScript: vi.fn(async () => ({ lease: null, route: null, logs: [], check: null, error: "timeout: acquire ran over 2 s" })),
    });
    await open(client);

    fireEvent.click(screen.getByRole("button", { name: "Test" }));

    expect(await screen.findByText("Test failed")).toBeInTheDocument();
    expect(screen.getByText("timeout: acquire ran over 2 s")).toBeInTheDocument();
  });

  it("tests only a saved script", async () => {
    await open();

    fireEvent.change(screen.getByLabelText("Script source"), { target: { value: "changed" } });

    expect(screen.getByRole("button", { name: "Test" })).toBeDisabled();
    expect(screen.getByText(/Save the script to test it/)).toBeInTheDocument();
  });
});

describe("Scripts tab, script format and secrets (proxy screen spec 2.8)", () => {
  it("shows the list and the editor and no Secrets or Help section", async () => {
    await open();

    expect(screen.getByRole("tabpanel", { name: "Scripts" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Secrets" })).toBeNull();
    expect(screen.queryByRole("heading", { name: "Help" })).toBeNull();
    expect(screen.queryByLabelText(/New value for/)).toBeNull();
    expect(screen.queryByText(/warm-up/i)).toBeNull();
  });

  it("shows no docs/ path on the tab", async () => {
    await open();

    expect(document.body.textContent).not.toContain("docs/");
  });

  it("opens the script format from the header with a list of the sections", async () => {
    await open();

    fireEvent.click(screen.getByRole("button", { name: "Script format" }));

    const page = screen.getByRole("dialog", { name: "Proxy script format" });
    expect(page.textContent).not.toContain("docs/");
    const sections = within(page).getByRole("navigation", { name: "Sections" });
    const names = within(sections).getAllByRole("button").map((button) => button.textContent);
    expect(names[0]).toBe("What a script is");
    expect(names).toContain("The DIRECT rule");
    expect(within(page).getByRole("heading", { name: "The DIRECT rule", level: 4 })).toBeInTheDocument();
    expect(within(page).getByRole("heading", { name: "acquire(ctx, request)", level: 5 })).toBeInTheDocument();
    expect(within(page).getByRole("cell", { name: "DIRECT for any other host" })).toBeInTheDocument();
    fireEvent.click(within(page).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("scrolls to a section from the list", async () => {
    await open();
    const scrolled: Element[] = [];
    const scrollIntoView = vi.fn(function (this: Element) {
      scrolled.push(this);
    });
    Element.prototype.scrollIntoView = scrollIntoView;

    fireEvent.click(screen.getByRole("button", { name: "Script format" }));
    const page = screen.getByRole("dialog", { name: "Proxy script format" });
    fireEvent.click(within(within(page).getByRole("navigation", { name: "Sections" })).getByRole("button", { name: "The DIRECT rule" }));

    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrolled[0]).toBe(within(page).getByRole("heading", { name: "The DIRECT rule", level: 4 }));
  });

  it("opens the same dialog from the last words of the empty state", async () => {
    renderWithClient(<ProxyScripts />, makeFakeClient({ listProxyScripts: vi.fn(async () => []) }));

    expect(await screen.findByText(/A script is a PAC file with acquire and renew hooks\./)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Read the script format." }));
    expect(screen.getByRole("dialog", { name: "Proxy script format" })).toBeInTheDocument();
  });

  it("warns when a listed secret has the prefix of a provider account (spec 3.5)", async () => {
    await open();

    expect(screen.getByText(/iproyal.username, iproyal.password have the prefix of a provider account/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Office split/ }));
    expect(screen.queryByText(/prefix of a provider account/)).toBeNull();
  });

  it("gives no prefix warning to a built-in script, which reads the Default account on purpose", async () => {
    await open();

    fireEvent.click(screen.getByRole("button", { name: /IPRoyal sticky, gated/ }));
    expect(screen.getByText("iproyal.username, iproyal.password")).toBeInTheDocument();
    expect(screen.queryByText(/prefix of a provider account/)).toBeNull();
  });
});
