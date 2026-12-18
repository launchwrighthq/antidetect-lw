import { describe, expect, it } from "vitest";
import { AGENT_DISPLAYS, DEFAULT_AGENT_DISPLAY, isAgentDisplay } from "../src/index.ts";

describe("isAgentDisplay", () => {
  it("accepts hidden, auto and visible only, and the default is hidden (agent-display R1)", () => {
    expect(AGENT_DISPLAYS).toEqual(["hidden", "auto", "visible"]);
    expect(DEFAULT_AGENT_DISPLAY).toBe("hidden");
    for (const value of AGENT_DISPLAYS) expect(isAgentDisplay(value), value).toBe(true);
    for (const value of ["Auto", "", "headless", undefined, null, 1]) expect(isAgentDisplay(value), String(value)).toBe(false);
  });
});
