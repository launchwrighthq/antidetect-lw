import { describe, expect, it } from "vitest";
import {
  applyPassword,
  endpointLine,
  lineLabel,
  pairProfiles,
  parseLines,
  sharedExits,
  unusedLineCount,
} from "../src/screens/assignProxy.ts";

const FOUR = [
  "socks5://u1:pw1@203.0.113.21:1080",
  "203.0.113.22:8000:u2:pw2",
  "203.0.113.23:8000",
  "u4:pw4@203.0.113.24:8000",
].join("\n");

describe("parseLines", () => {
  it("parses each line, takes HTTP without a scheme and counts blank lines in the numbers", () => {
    const parsed = parseLines(`${FOUR}\n\nnot a proxy\n`);
    expect(parsed.lines.map(lineLabel)).toEqual([
      "SOCKS5 203.0.113.21:1080",
      "HTTP 203.0.113.22:8000",
      "HTTP 203.0.113.23:8000",
      "HTTP 203.0.113.24:8000",
    ]);
    expect(parsed.badLineNumbers).toEqual([6]);
  });
});

describe("pairProfiles", () => {
  const lines = parseLines(FOUR).lines;

  it("pairs one line each in order", () => {
    const pairs = pairProfiles("each", ["a", "b", "c"], lines);
    expect(pairs.map((p) => [p.profile, p.line.host])).toEqual([
      ["a", "203.0.113.21"],
      ["b", "203.0.113.22"],
      ["c", "203.0.113.23"],
    ]);
    expect(unusedLineCount(3, lines.length)).toBe(1);
  });

  it("wraps to line 1 in round robin", () => {
    const pairs = pairProfiles("roundRobin", ["a", "b", "c", "d", "e", "f"], lines);
    expect(pairs.map((p) => p.line.lineNumber)).toEqual([1, 2, 3, 4, 1, 2]);
    expect(unusedLineCount(6, lines.length)).toBe(0);
  });

  it("never pairs past the last line in each mode", () => {
    expect(pairProfiles("each", ["a", "b", "c", "d", "e"], lines)).toHaveLength(4);
  });
});

describe("sharedExits", () => {
  it("finds one endpoint that serves several profiles", () => {
    const lines = parseLines("203.0.113.9:8000:a:1\nsocks5://b:2@203.0.113.9:8000\n203.0.113.10:8000").lines;
    const pairs = pairProfiles("each", ["a", "b", "c"], lines);
    expect(sharedExits(pairs)).toEqual([{ endpoint: "203.0.113.9:8000", profiles: ["a", "b"] }]);
  });

  it("reports nothing when every profile has its own exit", () => {
    expect(sharedExits(pairProfiles("each", ["a", "b"], parseLines(FOUR).lines))).toEqual([]);
  });
});

describe("imported provider lines", () => {
  it("writes host:port:username: and fills the shared password", () => {
    const line = endpointLine({ provider: "iproyal", type: "HTTP", host: "geo.example.net", port: 12321, username: "cust1" });
    expect(line).toBe("geo.example.net:12321:cust1:");
    expect(applyPassword(line, "s3cret")).toBe("geo.example.net:12321:cust1:s3cret");
  });

  it("keeps a SOCKS5 type through the URL form", () => {
    const line = endpointLine({ provider: "webshare", type: "SOCKS5", host: "p.example.net", port: 1080, username: "u" });
    expect(parseLines(line).lines[0]!.type).toBe("SOCKS5");
    expect(applyPassword(line, "a@b")).toBe("socks5://u:a%40b@p.example.net:1080");
  });
});
