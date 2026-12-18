// The mark of a profile with an open CDP endpoint, the same signal as the CDP chip of a tile.

export function AgentMark() {
  return (
    <span className="pbar-agent" title="An agent can drive this profile over CDP">
      Agent
    </span>
  );
}
