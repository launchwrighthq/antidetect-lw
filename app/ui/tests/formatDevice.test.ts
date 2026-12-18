import { describe, expect, it } from "vitest";
import {
  chromeLabel,
  deviceLine,
  proxyStateLabel,
  scoreBand,
  trustScoreLabel,
} from "../src/app/formatDevice.ts";

describe("deviceLine", () => {
  it("joins the device label with the exit country", () => {
    const line = deviceLine(
      { os: "Windows 11", osShort: "Win11", chromeVersion: "141", formFactor: "desktop" },
      "US",
    );
    expect(line).toBe("Win11  Chrome 141  US");
  });

  it("drops the country when there is none", () => {
    const line = deviceLine(
      { os: "Windows 11", osShort: "Win11", chromeVersion: "141", formFactor: "desktop" },
      null,
    );
    expect(line).toBe("Win11  Chrome 141");
  });
});

describe("chromeLabel (engine-version-updates R1)", () => {
  it("names the major and says when the profile pins it", () => {
    expect(chromeLabel("158", { mode: "latest" })).toBe("Chrome 158");
    expect(chromeLabel("156", { mode: "pinned" })).toBe("Chrome 156, pinned");
  });
});

describe("labels and bands", () => {
  it("labels the proxy state", () => {
    expect(proxyStateLabel("ok")).toBe("proxy ok");
    expect(proxyStateLabel("none")).toBe("no proxy");
  });

  it("labels the trust score and its absence", () => {
    expect(trustScoreLabel(98)).toBe("trust 98");
    expect(trustScoreLabel(null)).toBe("trust n/a");
  });

  it("maps a score to a band", () => {
    expect(scoreBand(95)).toBe("high");
    expect(scoreBand(75)).toBe("medium");
    expect(scoreBand(40)).toBe("low");
    expect(scoreBand(null)).toBe("none");
  });
});
