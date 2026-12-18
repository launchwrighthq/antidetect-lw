// The General section of Settings (spec sections 2.4, 3.1): start at login, the MCP server
// and its listen address, the agent browser window (agent-display spec 2.2), the TOR SOCKS
// endpoint, the device freshness window, and the data locations read-only.
// Settings owns the draft and the save.

import { AGENT_DISPLAYS, isAgentDisplay, type AgentDisplay } from "@antidetect/contracts";
import type { AppSettings } from "../../api/types.ts";
import { Switch } from "../../ui/controls.tsx";
import { Section, SettingList, SettingRow } from "../../ui/layout.tsx";
import { FoldRow } from "./FoldRow.tsx";

export type GeneralFields = Pick<
  AppSettings,
  | "autostart"
  | "mcpEnabled"
  | "mcpListenAddress"
  | "agentDisplay"
  | "hiddenDisplayGap"
  | "torSocksEndpoint"
  | "freshnessWindowDays"
  | "dataDir"
  | "deviceDbPath"
>;

// The label and the hint of each value (agent-display spec 2.2).
export const AGENT_DISPLAY_TEXT: Record<AgentDisplay, { label: string; hint: string }> = {
  hidden: { label: "Hidden", hint: "Agents work off screen. Press Show to see a profile." },
  auto: { label: "Auto", hint: "Agents work off screen and show the window when they need you." },
  visible: { label: "Visible", hint: "Agents open a window on your desktop." },
};

export function hiddenDisplayReason(gap: string): string {
  return `Agent windows open on your desktop, because ${gap}.`;
}

export interface GeneralSectionProps {
  fields: GeneralFields;
  onChange(patch: Partial<GeneralFields>): void;
}

export function GeneralSection({ fields, onChange }: GeneralSectionProps) {
  return (
    <Section title="General" note="How the app starts, how an AI agent connects and where the data lives.">
      <SettingList>
        <SettingRow label="Start at login" description="Profiles keep running when the window is closed.">
          <Switch label="Start at login" checked={fields.autostart} onChange={(next) => onChange({ autostart: next })} />
        </SettingRow>
        <SettingRow label="MCP server" description="Lets an AI agent drive a profile over the Model Context Protocol.">
          <Switch
            label="Enable MCP server"
            checked={fields.mcpEnabled}
            onChange={(next) => onChange({ mcpEnabled: next })}
          />
        </SettingRow>
        <SettingRow label="Listen address" description="Keep it on 127.0.0.1 unless the agent runs on another host.">
          <input
            className="input-address"
            aria-label="MCP listen address"
            value={fields.mcpListenAddress}
            disabled={!fields.mcpEnabled}
            onChange={(event) => onChange({ mcpListenAddress: event.target.value })}
          />
        </SettingRow>
        <SettingRow
          label="Agent browser window"
          description={
            <>
              {AGENT_DISPLAY_TEXT[fields.agentDisplay].hint}
              {fields.hiddenDisplayGap !== null ? (
                <span className="setting-reason">{hiddenDisplayReason(fields.hiddenDisplayGap)}</span>
              ) : null}
            </>
          }
        >
          <select
            aria-label="Agent browser window"
            value={fields.agentDisplay}
            onChange={(event) => onChange({ agentDisplay: agentDisplayOf(event.target.value) })}
          >
            {AGENT_DISPLAYS.map((value) => (
              <option key={value} value={value}>
                {AGENT_DISPLAY_TEXT[value].label}
              </option>
            ))}
          </select>
        </SettingRow>
        <SettingRow
          label="TOR SOCKS endpoint"
          description="The local tor daemon that a profile with the TOR flag routes over, such as 127.0.0.1:9050. Empty, a TOR launch fails."
        >
          <input
            className="input-address"
            aria-label="TOR SOCKS endpoint"
            placeholder="127.0.0.1:9050"
            value={fields.torSocksEndpoint}
            onChange={(event) => onChange({ torSocksEndpoint: event.target.value })}
          />
        </SettingRow>
        <SettingRow label="Device freshness" description="A device older than this many days shows as stale.">
          <span className="with-unit">
            <input
              className="input-num"
              aria-label="Freshness window days"
              type="number"
              min={1}
              value={fields.freshnessWindowDays}
              onChange={(event) => onChange({ freshnessWindowDays: Number(event.target.value) })}
            />
            <span className="unit" aria-hidden="true">
              days
            </span>
          </span>
        </SettingRow>
        <FoldRow label="Data locations" what="data locations" summary="The data directory and the device database.">
          <dl className="settings-paths">
            <dt>Data directory</dt>
            <dd>
              <code className="setting-path">{fields.dataDir}</code>
            </dd>
            <dt>Device database</dt>
            <dd>
              <code className="setting-path">{fields.deviceDbPath}</code>
            </dd>
          </dl>
        </FoldRow>
      </SettingList>
    </Section>
  );
}

function agentDisplayOf(value: string): AgentDisplay {
  if (!isAgentDisplay(value)) throw new Error(`The agent display select gave ${JSON.stringify(value)}, not hidden, auto or visible`);
  return value;
}
