// The agentDisplay setting (agent-display spec 2.2): where an agent launch with
// no display argument draws. auto starts off the desktop, and the agent may
// call show_profile.

export type AgentDisplay = "hidden" | "auto" | "visible";

export const AGENT_DISPLAYS: readonly AgentDisplay[] = ["hidden", "auto", "visible"];

export const DEFAULT_AGENT_DISPLAY: AgentDisplay = "hidden";

export function isAgentDisplay(value: unknown): value is AgentDisplay {
  return typeof value === "string" && (AGENT_DISPLAYS as readonly string[]).includes(value);
}
