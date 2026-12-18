import { describe, expect, it } from "vitest";
import { PROFILE_PALETTE, hexToRgb, profileColor, profileInitials } from "../src/profileIdentity.ts";

describe("profileInitials", () => {
  it("takes the first letters of two words, or two letters of one word", () => {
    expect(profileInitials("alpha")).toBe("AL");
    expect(profileInitials("Shop US-01")).toBe("SU");
    expect(profileInitials("research_de")).toBe("RD");
    expect(profileInitials("  x ")).toBe("X");
    expect(profileInitials("")).toBe("?");
    expect(profileInitials("élan")).toBe("ÉL");
  });

  it("skips brackets and marks, and keeps a name of marks only", () => {
    expect(profileInitials("alpha94 (beta)")).toBe("AB");
    expect(profileInitials("user66@example.com")).toBe("UC");
    expect(profileInitials("(x)")).toBe("X");
    expect(profileInitials("🙂")).toBe("🙂");
  });
});

describe("profileColor", () => {
  it("keeps a chosen #RRGGBB color", () => {
    expect(profileColor("p1", "#a855f7")).toBe("#A855F7");
  });

  it("gives a stable palette color when none is chosen or it is not #RRGGBB", () => {
    const first = profileColor("00000000-0000-4000-8000-000000000001", null);
    expect(PROFILE_PALETTE).toContain(first);
    expect(profileColor("00000000-0000-4000-8000-000000000001", "purple")).toBe(first);
  });
});

describe("hexToRgb", () => {
  it("splits a color into its channels and refuses other forms", () => {
    expect(hexToRgb("#A855F7")).toEqual([168, 85, 247]);
    expect(() => hexToRgb("red")).toThrow(/#RRGGBB/);
  });
});
