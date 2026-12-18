// "Parser moved" (bulk-actions spec D12): the core turns every shared parser case
// into the proxy input it stores. A line with no scheme becomes HTTP.

import { describe, expect, it } from "vitest";
import { parseProxy } from "@antidetect/contracts";
import { PROXY_LINE_CASES } from "../../../contracts/tests/proxyLineCases.ts";
import { proxyInputFromLine } from "../src/proxyAssign.ts";

describe("proxyInputFromLine", () => {
  it.each(PROXY_LINE_CASES)("converts $line", ({ line, expected }) => {
    const parsed = parseProxy(line);
    if (!parsed.ok) throw new Error(`parser case ${line} did not parse: ${parsed.error}`);
    const input = proxyInputFromLine(parsed.proxy);
    expect(input).toEqual({
      type: expected.type ?? "HTTP",
      host: expected.host,
      port: expected.port,
      ...(expected.username !== undefined ? { username: expected.username } : {}),
      ...(expected.password !== undefined ? { password: expected.password } : {}),
    });
  });
});
