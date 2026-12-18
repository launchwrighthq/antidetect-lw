import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import { useState } from "react";
import type { CdpEndpoint, CoreHealth, ExtensionAutomationEngine } from "../src/api/types.ts";
import { defaultProfileOptions } from "../src/api/types.ts";
import { emptySourceDraft } from "../src/app/proxySourceDraft.ts";
import {
  AutomationGroup,
  CDP_WARNING,
  EXTENSIONS_ENGINE_HINT,
  EXTENSIONS_WARNING,
} from "../src/screens/editor/AutomationGroup.tsx";
import type { EditorDraft } from "../src/screens/editor/types.ts";
import { makeFakeClient, sampleCdp } from "./fakeClient.ts";
import { renderWithClient } from "./renderWithClient.tsx";

interface Setup {
  enabled?: boolean;
  cdp?: CdpEndpoint | null;
  running?: boolean;
  engine?: CoreHealth["engine"];
  extensionAutomationEngine?: ExtensionAutomationEngine | null;
}

function draftWith(enabled: boolean): EditorDraft {
  const options = defaultProfileOptions();
  return {
    name: "Shopper-US-01",
    groupId: null,
    color: "",
    notes: "",
    status: "active",
    tags: [],
    deviceProfileId: "dev-win",
    device: null,
    proxy: null,
    proxySource: emptySourceDraft(),
    domainRules: { edits: [], removed: [] },
    regionMode: "locale",
    regionPicked: true,
    timezoneOverride: "",
    geoLat: "",
    geoLon: "",
    options: { ...options, automation: { ...options.automation, cdp: { enabled, humanInput: true } } },
  };
}

function renderGroup({
  enabled = false,
  cdp = null,
  running = false,
  engine = "real",
  extensionAutomationEngine = null,
}: Setup = {}) {
  const seen: EditorDraft[] = [];
  function Harness() {
    const [draft, setDraft] = useState(() => draftWith(enabled));
    return (
      <AutomationGroup
        draft={draft}
        patch={(part) => {
          const next = { ...draft, ...part };
          seen.push(next);
          setDraft(next);
        }}
        mcpListenAddress="127.0.0.1:4766"
        cdp={cdp}
        running={running}
        engine={engine}
        extensionAutomationEngine={extensionAutomationEngine}
      />
    );
  }
  renderWithClient(<Harness />, makeFakeClient());
  return seen;
}

function cdpSection(): HTMLElement {
  return screen.getByRole("heading", { name: "Playwright and Puppeteer" }).closest("section")!;
}

describe("AutomationGroup Playwright and Puppeteer section (automation-port 2.10)", () => {
  it("sits after Connectors and does not depend on Allow agents (D9)", () => {
    renderGroup();
    const headings = screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
    expect(headings).toEqual(["Agent control", "Connectors", "Extensions", "Captchas", "Playwright and Puppeteer"]);
    expect(screen.getByRole("switch", { name: "Allow agents" })).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("switch", { name: "Open a CDP endpoint at launch" })).toBeEnabled();
  });

  it("shows no warning, no human input and no endpoint while the switch is off", () => {
    renderGroup();
    const section = cdpSection();
    expect(within(section).getByRole("switch", { name: "Open a CDP endpoint at launch" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
    expect(within(section).getByText("Off: a launch opens no endpoint and the browser runs no CDP.")).toBeInTheDocument();
    expect(within(section).queryByText(CDP_WARNING)).not.toBeInTheDocument();
    expect(within(section).queryByRole("switch", { name: "Human input for script clicks and typing" })).toBeNull();
    expect(within(section).queryByText("Endpoint")).toBeNull();
  });

  it("turns on: the warning and human input appear, and the draft holds enabled true (R3, R12)", () => {
    const seen = renderGroup();
    fireEvent.click(screen.getByRole("switch", { name: "Open a CDP endpoint at launch" }));

    const section = cdpSection();
    expect(within(section).getByRole("status")).toHaveTextContent(CDP_WARNING);
    expect(within(section).getByText("Each launch opens a local endpoint with a new secret.")).toBeInTheDocument();
    const human = within(section).getByRole("switch", { name: "Human input for script clicks and typing" });
    expect(human).toHaveAttribute("aria-checked", "true");
    expect(seen.at(-1)!.options.automation.cdp).toEqual({ enabled: true, humanInput: true });

    fireEvent.click(human);
    expect(seen.at(-1)!.options.automation.cdp).toEqual({ enabled: true, humanInput: false });
  });

  it("says to launch the profile while it is stopped", () => {
    renderGroup({ enabled: true });
    expect(within(cdpSection()).getByText("Launch the profile to open its endpoint.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copy" })).toBeNull();
  });

  it("shows the ws endpoint, the open chip and Copy while the profile runs", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const cdp = sampleCdp(false);
    renderGroup({ enabled: true, cdp, running: true });

    const section = cdpSection();
    expect(within(section).getByText(cdp.wsEndpoint)).toBeInTheDocument();
    expect(within(section).getByText("CDP open")).toHaveAttribute("data-tone", "warn");
    expect(within(section).getByText(/a change applies at the next launch/)).toBeInTheDocument();

    fireEvent.click(within(section).getByRole("button", { name: "Copy" }));
    expect(writeText).toHaveBeenCalledWith(cdp.wsEndpoint);
    expect(await within(section).findByText(/Copied\./)).toBeInTheDocument();
  });

  it("shows the in-use chip while a script holds the endpoint", () => {
    renderGroup({ enabled: true, cdp: sampleCdp(true), running: true });
    expect(within(cdpSection()).getByText("CDP in use")).toHaveAttribute("data-tone", "warn");
  });

  it("says the endpoint opens at the next launch when the profile runs without one", () => {
    renderGroup({ enabled: true, running: true });
    expect(within(cdpSection()).getByText("The endpoint opens at the next launch.")).toBeInTheDocument();
  });

  it("says the fake engine has no endpoint (D12, R16)", () => {
    renderGroup({ enabled: true, running: true, engine: "fake" });
    const section = cdpSection();
    expect(within(section).getByText("The fake engine has no CDP endpoint.")).toBeInTheDocument();
    expect(within(section).queryByRole("button", { name: "Copy" })).toBeNull();
  });

  it("opens the operator help with both connect snippets (R17)", () => {
    renderGroup();
    expect(cdpSection().textContent).not.toContain("docs/");
    fireEvent.click(screen.getByRole("link", { name: "Playwright and Puppeteer snippets" }));
    const doc = screen.getByRole("dialog", { name: "Playwright and Puppeteer access" });
    expect(doc.textContent).not.toContain("docs/");
    expect(within(doc).getByText(/connectOverCDP\(wsEndpoint, \{ noDefaults: true \}\)/)).toBeInTheDocument();
    expect(within(doc).getByText(/browser\.contexts\(\)\[0\]\.pages\(\)\[0\]/)).toBeInTheDocument();
    expect(
      within(doc).getByText(/puppeteer\.connect\(\{ browserWSEndpoint: wsEndpoint, defaultViewport: null \}\)/),
    ).toBeInTheDocument();
  });
});

function extensionsSection(): HTMLElement {
  return screen.getByRole("heading", { name: "Extensions" }).closest("section")!;
}

describe("AutomationGroup Extensions section (extension-automation 2.10, D17)", () => {
  it("is off by default with the off hint and no warning", () => {
    renderGroup();
    const section = extensionsSection();
    expect(
      within(section).getByText("Agents and scripts drive extension popups, pages, side panels and workers."),
    ).toBeInTheDocument();
    const toggle = within(section).getByRole("switch", { name: "Let agents drive extensions" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(toggle).toBeEnabled();
    expect(within(section).getByText("Off: extension pages stay hidden from every agent and script.")).toBeInTheDocument();
    expect(within(section).queryByRole("status")).toBeNull();
    expect(within(section).queryByText(EXTENSIONS_ENGINE_HINT, { exact: false })).toBeNull();
  });

  it("turns on: the on hint and the wallet warning appear, and the draft holds extensions true (D1)", () => {
    const seen = renderGroup();
    fireEvent.click(screen.getByRole("switch", { name: "Let agents drive extensions" }));

    const section = extensionsSection();
    expect(within(section).getByRole("switch", { name: "Let agents drive extensions" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    expect(within(section).getByText("Applies at once, also while the profile runs.")).toBeInTheDocument();
    expect(within(section).getByRole("status")).toHaveTextContent(EXTENSIONS_WARNING);
    expect(seen.at(-1)!.options.automation.extensions).toBe(true);
    expect(seen.at(-1)!.options.automation.allowAgents).toBe(false);

    fireEvent.click(within(section).getByRole("switch", { name: "Let agents drive extensions" }));
    expect(seen.at(-1)!.options.automation.extensions).toBe(false);
    expect(within(extensionsSection()).queryByRole("status")).toBeNull();
  });

  it("shows the engine hint beside the switch when the running engine lacks the methods (R4)", () => {
    renderGroup({ running: true, extensionAutomationEngine: "missing" });
    const section = extensionsSection();
    expect(within(section).getByText(EXTENSIONS_ENGINE_HINT, { exact: false })).toBeInTheDocument();
    expect(within(section).getByRole("switch", { name: "Let agents drive extensions" })).toBeEnabled();
  });

  it("shows no engine hint on a ready engine", () => {
    renderGroup({ running: true, extensionAutomationEngine: "ready" });
    expect(within(extensionsSection()).queryByText(EXTENSIONS_ENGINE_HINT, { exact: false })).toBeNull();
  });
});
