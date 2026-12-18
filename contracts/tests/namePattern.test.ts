import { describe, expect, it } from "vitest";
import { hasNumberSlot, nextFreeNumber, patternName } from "../src/index.ts";

describe("hasNumberSlot", () => {
  it("needs the {n} slot", () => {
    expect(hasNumberSlot("Profile {n}")).toBe(true);
    expect(hasNumberSlot("Profile n")).toBe(false);
    expect(hasNumberSlot("Profile {N}")).toBe(false);
  });
});

describe("patternName", () => {
  it("pads the number to the digits of the last number", () => {
    expect(patternName("Shopper-US-{n}", 7, 16)).toBe("Shopper-US-07");
    expect(patternName("Shopper-US-{n}", 16, 16)).toBe("Shopper-US-16");
    expect(patternName("Profile {n}", 5, 9)).toBe("Profile 5");
    expect(patternName("P{n}", 3, 120)).toBe("P003");
  });
});

describe("nextFreeNumber", () => {
  it("starts after the highest matched number", () => {
    const names = ["Profile 1", "Profile 2", "Profile 3", "Other 9"];
    expect(nextFreeNumber("Profile {n}", names)).toBe(4);
  });

  it("gives 1 when no name matches", () => {
    expect(nextFreeNumber("Profile {n}", [])).toBe(1);
    expect(nextFreeNumber("Profile {n}", ["Profile", "Profile x", "My Profile 4"])).toBe(1);
  });

  it("ignores zero padding and gaps", () => {
    expect(nextFreeNumber("Shopper-US-{n}", ["Shopper-US-07", "Shopper-US-3"])).toBe(8);
  });

  it("reads a pattern with regex characters literally", () => {
    expect(nextFreeNumber("Shop (US) {n}.", ["Shop (US) 2.", "Shop xUSx 9."])).toBe(3);
  });
});
