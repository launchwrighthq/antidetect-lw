// Pure rules of the Assign proxies dialog (bulk-actions spec 2.7, D11, D21): line
// parsing with line numbers, pairing for "each" and "roundRobin", the unused line
// count and the shared-exit check. No secret leaves a line: a pair holds a label only.

import { parseProxy, proxyEndpointLabel } from "@antidetect/contracts";
import type { ProviderEndpoint, ProxyType } from "../api/types.ts";

export interface ProxyLine {
  // 1-based position in the pasted text, blank lines counted.
  lineNumber: number;
  text: string;
  type: ProxyType;
  host: string;
  port: number;
}

export interface ParsedLines {
  lines: ProxyLine[];
  // Line numbers that do not parse. Never the line text: it can hold a password.
  badLineNumbers: number[];
}

export function parseLines(text: string): ParsedLines {
  const lines: ProxyLine[] = [];
  const badLineNumbers: number[] = [];
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (line.length === 0) return;
    const result = parseProxy(line);
    if (!result.ok) {
      badLineNumbers.push(index + 1);
      return;
    }
    const { type, host, port } = result.proxy;
    lines.push({ lineNumber: index + 1, text: line, type: type ?? "HTTP", host, port });
  });
  return { lines, badLineNumbers };
}

export function lineLabel(line: ProxyLine): string {
  return proxyEndpointLabel(line);
}

export interface Pair<P> {
  profile: P;
  line: ProxyLine;
}

// "each" pairs profile i with line i and needs a line per profile; the caller
// checks the count first. "roundRobin" starts again at line 1 after the last line.
export function pairProfiles<P>(mode: "each" | "roundRobin", profiles: P[], lines: ProxyLine[]): Pair<P>[] {
  if (lines.length === 0) return [];
  const count = mode === "each" ? Math.min(profiles.length, lines.length) : profiles.length;
  return profiles.slice(0, count).map((profile, index) => ({ profile, line: lines[index % lines.length]! }));
}

export function unusedLineCount(profileCount: number, lineCount: number): number {
  return Math.max(0, lineCount - profileCount);
}

export interface SharedExit<P> {
  endpoint: string;
  profiles: P[];
}

// One exit serves several profiles when two pairs reach the same host and port.
export function sharedExits<P>(pairs: Pair<P>[]): SharedExit<P>[] {
  const byEndpoint = new Map<string, P[]>();
  for (const { profile, line } of pairs) {
    const key = `${line.host}:${line.port}`;
    byEndpoint.set(key, [...(byEndpoint.get(key) ?? []), profile]);
  }
  return [...byEndpoint]
    .filter(([, profiles]) => profiles.length > 1)
    .map(([endpoint, profiles]) => ({ endpoint, profiles }));
}

// The provider list gives no password (spec 2.7), so an imported line ends in
// an empty password that applyPassword fills.
export function endpointLine(endpoint: ProviderEndpoint): string {
  const user = endpoint.username ?? "";
  if (endpoint.type === "HTTP") return `${endpoint.host}:${endpoint.port}:${user}:`;
  return `${endpoint.type.toLowerCase()}://${encodeURIComponent(user)}:@${endpoint.host}:${endpoint.port}`;
}

export function applyPassword(line: string, password: string): string {
  if (password.length === 0) return line;
  if (line.includes("://")) return line.replace(":@", `:${encodeURIComponent(password)}@`);
  return line.endsWith(":") ? `${line}${password}` : line;
}
