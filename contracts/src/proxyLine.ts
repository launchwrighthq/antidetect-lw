// Parses one proxy line into endpoint fields. The UI paste field and the core both
// call it. The URL form percent-decodes the username and the password, so a secret
// with ":" or "@" arrives as %3A or %40. The colon form host:port:user:pass keeps
// every colon after the user in the password. Only the URL form sets `type`: the
// paste field keeps its type select, and the core reads a missing type as HTTP.

import type { ProxyType } from "./engineIpc.ts";
export interface ParsedProxy {
  // Set only by the URL form. The other forms leave the type field as it is.
  type?: ProxyType;
  host: string;
  port: number;
  username?: string;
  password?: string;
}

export type ParseResult = { ok: true; proxy: ParsedProxy } | { ok: false; error: string };

export const ACCEPTED_FORMATS =
  "http://user:pass@host:port, https://..., socks5://user:pass@host:port, host:port, host:port:user:pass, user:pass@host:port";

const SCHEMES: Record<string, ProxyType> = {
  http: "HTTP",
  https: "HTTPS",
  socks5: "SOCKS5",
  socks5h: "SOCKS5",
};

class ProxyParseError extends Error {}

export function parseProxy(text: string): ParseResult {
  const line = text.trim();
  if (line.length === 0) return unknownFormat();
  try {
    const scheme = /^([a-z][a-z0-9+.-]*):\/\/(.*)$/i.exec(line);
    if (scheme) return { ok: true, proxy: parseUrlForm(scheme[1]!.toLowerCase(), scheme[2]!) };
    if (line.includes("@")) return { ok: true, proxy: parseAtForm(line) };
    return { ok: true, proxy: parseColonForm(line) };
  } catch (caught) {
    if (caught instanceof ProxyParseError) return { ok: false, error: caught.message };
    throw caught;
  }
}

function unknownFormat(): ParseResult {
  return { ok: false, error: unknownFormatMessage() };
}

function parseUrlForm(scheme: string, rest: string): ParsedProxy {
  const type = SCHEMES[scheme];
  if (!type) {
    throw new ProxyParseError(`Unsupported proxy type "${scheme}". Use http, https or socks5.`);
  }
  const authority = rest.replace(/\/.*$/, "");
  const at = authority.lastIndexOf("@");
  const endpoint = splitHostPort(at >= 0 ? authority.slice(at + 1) : authority);
  if (at < 0) return { type, ...endpoint };
  const credentials = authority.slice(0, at);
  const colon = credentials.indexOf(":");
  const username = decode(colon >= 0 ? credentials.slice(0, colon) : credentials);
  const password = colon >= 0 ? decode(credentials.slice(colon + 1)) : undefined;
  return { type, ...endpoint, ...credentialFields(username, password) };
}

function parseAtForm(line: string): ParsedProxy {
  const at = line.lastIndexOf("@");
  const credentials = line.slice(0, at);
  const colon = credentials.indexOf(":");
  if (colon <= 0) throw new ProxyParseError(unknownFormatMessage());
  const endpoint = splitHostPort(line.slice(at + 1));
  return {
    ...endpoint,
    ...credentialFields(credentials.slice(0, colon), credentials.slice(colon + 1)),
  };
}

function parseColonForm(line: string): ParsedProxy {
  const parts = line.split(":");
  if (parts.length === 2 || line.startsWith("[")) return splitHostPort(line);
  if (parts.length >= 4) {
    const [host, port, username, ...rest] = parts;
    return {
      ...checkEndpoint(host!, port!),
      ...credentialFields(username!, rest.join(":")),
    };
  }
  throw new ProxyParseError(unknownFormatMessage());
}

function splitHostPort(text: string): { host: string; port: number } {
  if (text.startsWith("[")) {
    const close = text.indexOf("]");
    if (close < 0 || text[close + 1] !== ":") throw new ProxyParseError(unknownFormatMessage());
    return checkEndpoint(text.slice(0, close + 1), text.slice(close + 2));
  }
  const colon = text.lastIndexOf(":");
  if (colon <= 0 || text.slice(0, colon).includes(":")) {
    throw new ProxyParseError(unknownFormatMessage());
  }
  return checkEndpoint(text.slice(0, colon), text.slice(colon + 1));
}

function checkEndpoint(host: string, portText: string): { host: string; port: number } {
  if (!isValidHost(host)) {
    throw new ProxyParseError(`"${host}" is not a valid host. Use a hostname or an IPv4 address.`);
  }
  return { host: host.toLowerCase(), port: parsePort(portText) };
}

function parsePort(text: string): number {
  const port = /^\d{1,5}$/.test(text) ? Number(text) : NaN;
  if (!(port >= 1 && port <= 65535)) {
    throw new ProxyParseError(`Port "${text}" is out of range. Use a number from 1 to 65535.`);
  }
  return port;
}

export function isValidHost(host: string): boolean {
  if (/^\[[0-9a-f:.]+\]$/i.test(host)) return host.includes(":");
  if (/^[\d.]+$/.test(host)) return isIpv4(host);
  if (host.length > 253) return false;
  return host
    .split(".")
    .every((label) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
}

function isIpv4(host: string): boolean {
  const octets = host.split(".");
  return (
    octets.length === 4 &&
    octets.every((octet) => /^\d{1,3}$/.test(octet) && Number(octet) <= 255)
  );
}

function credentialFields(
  username: string,
  password: string | undefined,
): { username?: string; password?: string } {
  return {
    ...(username.length > 0 ? { username } : {}),
    ...(password !== undefined && password.length > 0 ? { password } : {}),
  };
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch (caught) {
    if (!(caught instanceof URIError)) throw caught;
    throw new ProxyParseError(`"${text}" has a broken percent escape. Encode ":" as %3A and "@" as %40.`);
  }
}

function unknownFormatMessage(): string {
  return `Unknown proxy format. Use one of: ${ACCEPTED_FORMATS}.`;
}

// The endpoint as a reply, a batch row or a dialog shows it. It never holds a
// username or a password.
export function proxyEndpointLabel(p: { type: ProxyType; host: string; port: number }): string {
  return `${p.type} ${p.host}:${p.port}`;
}
