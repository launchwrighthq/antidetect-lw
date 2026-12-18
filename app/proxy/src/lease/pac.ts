// Parse a PAC result string (spec 2.5, D4) into the targets the relay tries in
// order. "PROXY UPSTREAM" names the current lease. "SOCKS" reads as SOCKS5.
// A malformed entry is skipped, as browsers skip it.

export type PacTarget =
  | { kind: "upstream" }
  | { kind: "direct" }
  | { kind: "proxy"; type: "HTTP" | "HTTPS" | "SOCKS5"; host: string; port: number };

const PROXY_TYPES: Record<string, "HTTP" | "HTTPS" | "SOCKS5"> = {
  PROXY: "HTTP",
  HTTPS: "HTTPS",
  SOCKS5: "SOCKS5",
  SOCKS: "SOCKS5",
};

export function parsePacResult(result: string): PacTarget[] {
  const targets: PacTarget[] = [];
  for (const entry of result.split(";")) {
    const target = parseEntry(entry.trim());
    if (target) targets.push(target);
  }
  return targets;
}

function parseEntry(entry: string): PacTarget | null {
  const [keyword = "", address, ...rest] = entry.split(/\s+/);
  const word = keyword.toUpperCase();
  if (word === "DIRECT") return address === undefined ? { kind: "direct" } : null;
  const type = PROXY_TYPES[word];
  if (!type || address === undefined || rest.length > 0) return null;
  if (word === "PROXY" && address.toUpperCase() === "UPSTREAM") return { kind: "upstream" };
  const match = /^(?:\[([0-9a-fA-F:.]+)\]|([^\s:[\]]+)):(\d{1,5})$/.exec(address);
  if (!match) return null;
  const port = Number(match[3]);
  if (port < 1 || port > 65535) return null;
  return { kind: "proxy", type, host: match[1] ?? match[2]!, port };
}
