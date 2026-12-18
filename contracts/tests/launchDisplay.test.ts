import { describe, expect, it } from "vitest";
import { LAUNCH_DISPLAYS, isLaunchDisplay } from "../src/index.ts";

describe("isLaunchDisplay", () => {
  it("accepts visible and hidden only", () => {
    expect(LAUNCH_DISPLAYS).toEqual(["visible", "hidden"]);
    expect(isLaunchDisplay("visible")).toBe(true);
    expect(isLaunchDisplay("hidden")).toBe(true);
    expect(isLaunchDisplay("Hidden")).toBe(false);
    expect(isLaunchDisplay("headless")).toBe(false);
    expect(isLaunchDisplay(undefined)).toBe(false);
    expect(isLaunchDisplay(1)).toBe(false);
  });
});
