// "Send text" variants (window-synchronizer spec 2.7, D16).

import { describe, expect, it } from "vitest";
import { expandText } from "../../src/sync/textVariants.ts";

function fixed(...values: number[]): () => number {
  let index = 0;
  return () => values[index++ % values.length]!;
}

describe("expandText", () => {
  it("picks one spintax option per group with the random source", () => {
    expect(expandText("{Hi|Hello|Hey} there", "Alice", fixed(0))).toBe("Hi there");
    expect(expandText("{Hi|Hello|Hey} there", "Alice", fixed(0.5))).toBe("Hello there");
    expect(expandText("{Hi|Hello|Hey} there", "Alice", fixed(0.99))).toBe("Hey there");
  });

  it("replaces {profile} with the profile name, which is never read as spintax", () => {
    expect(expandText("Hi from {profile}", "{a|b}", fixed(0))).toBe("Hi from {a|b}");
  });

  it("expands nested groups and keeps text with no group", () => {
    expect(expandText("{a|{b|c}}!", "P", fixed(0.9, 0.9))).toBe("c!");
    expect(expandText("plain text", "P", fixed(0.3))).toBe("plain text");
  });

  it("gives each profile its own variant from its own source", () => {
    const text = "{one|two|three|four} {profile}";
    const first = expandText(text, "A", fixed(0.1));
    const second = expandText(text, "B", fixed(0.8));
    expect(first).toBe("one A");
    expect(second).toBe("four B");
  });
});
