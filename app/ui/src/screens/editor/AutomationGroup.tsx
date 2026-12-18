// The Automation group (spec section 2.5, option 4, D26). It shows the one local
// MCP endpoint and an allow-agents toggle (off by default), then the connectors
// that drive the profile through that endpoint: Playwright MCP, Google MCP and a
// custom HTTP API (R32, R33, R34). A connector toggles only while agents are
// allowed, so nothing drives the profile with the top switch off. The Playwright and
// Puppeteer section (automation-port spec 2.10, D9) sits under Connectors and does not
// depend on Allow agents: it opens a CDP endpoint at launch for the user's own scripts. The
// Captchas section (captcha-solvers spec 2.2, R2) sits between them. The Extensions section
// (extension-automation spec 2.10, D17) sits between Connectors and Captchas.

import { useState } from "react";
import { isSolverMode } from "@antidetect/contracts";
import type {
  AutomationConnectors,
  CdpConfig,
  CdpEndpoint,
  CoreHealth,
  ExtensionAutomationEngine,
  SolverMode,
} from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { CdpAccessDocLink } from "../../app/DocLink.tsx";
import { useAsync } from "../../app/useAsync.ts";
import { Button } from "../../ui/Button.tsx";
import { Segmented, Switch } from "../../ui/controls.tsx";
import { Banner, Chip, Section, SettingList, SettingRow } from "../../ui/layout.tsx";
import type { GroupProps } from "./types.ts";

export interface AutomationGroupProps extends GroupProps {
  mcpListenAddress: string;
  // The endpoint of the running launch; null when none is open.
  cdp: CdpEndpoint | null;
  running: boolean;
  engine: CoreHealth["engine"];
  // null when the profile does not run.
  extensionAutomationEngine: ExtensionAutomationEngine | null;
}

export const EXTENSIONS_WARNING =
  "Agents can confirm wallet transactions, read extension storage and change site access. " +
  "Turn this on only for a profile whose extensions an agent may use.";

export const EXTENSIONS_ENGINE_HINT = "This engine has no extension automation. Update the engine.";

export const CDP_WARNING =
  "Pages can detect a connected script. Playwright and Puppeteer call Runtime.enable on every page, " +
  "and their own clicks and typing have no human timing. Keep human input on. " +
  "Connect with noDefaults: true (Playwright) or defaultViewport: null (Puppeteer).";

interface ConnectorRow {
  key: keyof AutomationConnectors;
  label: string;
  hint: string;
}

const CONNECTORS: ConnectorRow[] = [
  { key: "playwright", label: "Playwright MCP", hint: "Standard browser tools with human-like input." },
  { key: "google", label: "Google MCP", hint: "The Google browser MCP." },
  { key: "customHttp", label: "Custom HTTP API", hint: "REST calls to the local endpoint." },
];

export function AutomationGroup({
  draft,
  patch,
  mcpListenAddress,
  cdp,
  running,
  engine,
  extensionAutomationEngine,
}: AutomationGroupProps) {
  const automation = draft.options.automation;

  function setCdp(next: Partial<CdpConfig>) {
    patch({
      options: { ...draft.options, automation: { ...automation, cdp: { ...automation.cdp, ...next } } },
    });
  }

  function setConnector(key: keyof AutomationConnectors, next: boolean) {
    patch({
      options: {
        ...draft.options,
        automation: { ...automation, connectors: { ...automation.connectors, [key]: next } },
      },
    });
  }

  return (
    <>
      <Section title="Agent control">
        <SettingList>
          <SettingRow
            label="Allow agents to drive this profile"
            description={
              <>
                Endpoint <code className="mono">{mcpListenAddress}/mcp</code>
              </>
            }
          >
            <Switch
              label="Allow agents"
              checked={automation.allowAgents}
              onChange={(next) =>
                patch({ options: { ...draft.options, automation: { ...automation, allowAgents: next } } })
              }
            />
          </SettingRow>
        </SettingList>
      </Section>

      <Section
        title="Connectors"
        note={automation.allowAgents ? undefined : "Allow agents first to turn on a connector."}
      >
        <SettingList>
          {CONNECTORS.map((connector) => {
            const on = automation.connectors[connector.key];
            return (
              <SettingRow key={connector.key} label={connector.label} description={connector.hint}>
                <Switch
                  label={connector.label}
                  checked={on}
                  disabled={!automation.allowAgents}
                  onChange={(next) => setConnector(connector.key, next)}
                />
              </SettingRow>
            );
          })}
        </SettingList>
      </Section>

      <ExtensionsSection
        enabled={automation.extensions}
        engineMissing={extensionAutomationEngine === "missing"}
        onChange={(next) =>
          patch({ options: { ...draft.options, automation: { ...automation, extensions: next } } })
        }
      />

      <CaptchaSection
        mode={draft.options.solverMode}
        onChange={(solverMode) => patch({ options: { ...draft.options, solverMode } })}
      />

      <CdpSection config={automation.cdp} onChange={setCdp} cdp={cdp} running={running} engine={engine} />
    </>
  );
}

interface ExtensionsSectionProps {
  enabled: boolean;
  engineMissing: boolean;
  onChange(next: boolean): void;
}

// The switch does not depend on Allow agents, and a save reaches a running profile at once (D1, D2).
function ExtensionsSection({ enabled, engineMissing, onChange }: ExtensionsSectionProps) {
  return (
    <Section title="Extensions" note="Agents and scripts drive extension popups, pages, side panels and workers.">
      <SettingList>
        <SettingRow
          label="Let agents drive extensions"
          description={
            <>
              {enabled
                ? "Applies at once, also while the profile runs."
                : "Off: extension pages stay hidden from every agent and script."}
              {engineMissing ? ` ${EXTENSIONS_ENGINE_HINT}` : null}
            </>
          }
        >
          <Switch label="Let agents drive extensions" checked={enabled} onChange={onChange} />
        </SettingRow>
        {enabled ? <Banner tone="warn">{EXTENSIONS_WARNING}</Banner> : null}
      </SettingList>
    </Section>
  );
}

// "Use app setting" shows the master switch of the Solvers tab in brackets (D1).
function CaptchaSection({ mode, onChange }: { mode: SolverMode; onChange(next: SolverMode): void }) {
  const client = useCoreClient();
  const { state } = useAsync(() => client.getSolvers(), [client]);
  const app = state.status === "ready" ? ` (${state.data.settings.enabled ? "On" : "Off"})` : "";
  const description =
    state.status === "error"
      ? `Could not read the app setting: ${state.error.message}`
      : "Solves with the order of the Solvers tab.";
  return (
    <Section title="Captchas">
      <SettingList>
        <SettingRow label="Captcha solving" description={description}>
          <Segmented
            ariaLabel="Captcha solving"
            value={mode}
            options={[
              { value: "inherit", label: `Use app setting${app}` },
              { value: "on", label: "On" },
              { value: "off", label: "Off" },
            ]}
            onChange={(next) => {
              if (isSolverMode(next)) onChange(next);
            }}
          />
        </SettingRow>
      </SettingList>
    </Section>
  );
}

interface CdpSectionProps {
  config: CdpConfig;
  onChange(next: Partial<CdpConfig>): void;
  cdp: CdpEndpoint | null;
  running: boolean;
  engine: CoreHealth["engine"];
}

function CdpSection({ config, onChange, cdp, running, engine }: CdpSectionProps) {
  return (
    <Section
      title="Playwright and Puppeteer"
      note={
        <>
          Scripts connect over the Chrome DevTools Protocol (CDP). <CdpAccessDocLink />
        </>
      }
    >
      <SettingList>
        <SettingRow
          label="Open a CDP endpoint at launch"
          description={
            <>
              {config.enabled
                ? "Each launch opens a local endpoint with a new secret."
                : "Off: a launch opens no endpoint and the browser runs no CDP."}
              {running ? " The profile runs, so a change applies at the next launch." : null}
            </>
          }
        >
          <Switch
            label="Open a CDP endpoint at launch"
            checked={config.enabled}
            onChange={(next) => onChange({ enabled: next })}
          />
        </SettingRow>
        {config.enabled ? <Banner tone="warn">{CDP_WARNING}</Banner> : null}
        {config.enabled ? (
          <SettingRow
            label="Human input for script clicks and typing"
            description="Script mouse, wheel and key events go through the human input planner."
          >
            <Switch
              label="Human input for script clicks and typing"
              checked={config.humanInput}
              onChange={(next) => onChange({ humanInput: next })}
            />
          </SettingRow>
        ) : null}
        {config.enabled || cdp !== null ? <EndpointRow cdp={cdp} running={running} engine={engine} /> : null}
      </SettingList>
    </Section>
  );
}

// The endpoint of this launch (spec 2.9, D12). A profile that runs with no endpoint was
// launched with the switch off, so its endpoint opens at the next launch.
function EndpointRow({ cdp, running, engine }: Omit<CdpSectionProps, "config" | "onChange">) {
  const [copyNote, setCopyNote] = useState<string | null>(null);

  if (engine === "fake") {
    return <SettingRow label="Endpoint" description="The fake engine has no CDP endpoint.">{null}</SettingRow>;
  }
  if (cdp === null) {
    const text = running ? "The endpoint opens at the next launch." : "Launch the profile to open its endpoint.";
    return <SettingRow label="Endpoint" description={text}>{null}</SettingRow>;
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopyNote("Copied.");
    } catch (error) {
      setCopyNote(`Copy failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return (
    <SettingRow
      label="Endpoint"
      description={
        <>
          <code className="mono eg-cdp-url">{cdp.wsEndpoint}</code>
          {copyNote ? <span className="eg-cdp-note"> {copyNote}</span> : null}
        </>
      }
    >
      <Chip tone="warn">{cdp.connected ? "CDP in use" : "CDP open"}</Chip>
      <Button size="sm" onClick={() => void copy(cdp.wsEndpoint)}>
        Copy
      </Button>
    </SettingRow>
  );
}
