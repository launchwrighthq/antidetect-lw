// Checks a lease that a script returned, then applies the guard of D9 (spec 2.8).
// The caller passes the redact function, so no message holds a secret value.

import type { Lease } from "../lease/types.ts";
import { ScriptError, ScriptGuardError } from "./errors.ts";

const LEASE_TYPES = ["HTTP", "HTTPS", "SOCKS5"] as const;

type Redact = (text: string) => string;

function optionalString(raw: Record<string, unknown>, field: string, hook: string, redact: Redact): string | undefined {
  const value = raw[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") {
    throw new ScriptError(redact(`${hook} returned a ${field} that is not a string. Return a string or leave it out.`));
  }
  return value;
}

export function validateLease(raw: unknown, hook: string, acquiredAt: number, redact: Redact): Lease {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new ScriptError(`${hook} returned ${raw === null ? "null" : typeof raw}, not a lease object.`);
  }
  const record = raw as Record<string, unknown>;
  const type = record.type;
  if (!LEASE_TYPES.some((item) => item === type)) {
    throw new ScriptError(redact(`${hook} returned type ${JSON.stringify(type)}. Return "HTTP", "HTTPS" or "SOCKS5".`));
  }
  if (typeof record.host !== "string" || record.host.length === 0) {
    throw new ScriptError(`${hook} returned no host. Return the host as a non-empty string.`);
  }
  const port = record.port;
  if (typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new ScriptError(redact(`${hook} returned port ${JSON.stringify(port)}. Return an integer from 1 to 65535.`));
  }
  const lease: Lease = { type: type as Lease["type"], host: record.host, port, acquiredAt };
  const username = optionalString(record, "username", hook, redact);
  const password = optionalString(record, "password", hook, redact);
  if (username !== undefined) lease.username = username;
  if (password !== undefined) lease.password = password;
  const country = optionalString(record, "country", hook, redact);
  if (country !== undefined) {
    if (!/^[A-Za-z]{2}$/.test(country)) {
      throw new ScriptError(redact(`${hook} returned country "${country}". Return an ISO 3166-1 alpha-2 code such as "US".`));
    }
    lease.country = country.toUpperCase();
  }
  const expiresAt = record.expiresAt;
  if (expiresAt !== undefined && expiresAt !== null) {
    if (typeof expiresAt !== "number" || !Number.isFinite(expiresAt)) {
      throw new ScriptError(redact(`${hook} returned expiresAt ${JSON.stringify(expiresAt)}. Return epoch milliseconds.`));
    }
    lease.expiresAt = expiresAt;
  }
  return lease;
}

export function guardLease(lease: Lease, upstreamHosts: readonly string[], secretValues: readonly string[], redact: Redact): void {
  const host = lease.host.toLowerCase();
  const port = String(lease.port);
  for (const value of secretValues) {
    const needle = value.toLowerCase();
    if (needle.length > 0 && (host.includes(needle) || port.includes(needle))) {
      throw new ScriptGuardError("The lease host or port holds a secret value. Put a secret only in the username or password.");
    }
  }
  if (!upstreamHosts.some((allowed) => allowed.toLowerCase() === host)) {
    const listed = upstreamHosts.length === 0 ? "none" : upstreamHosts.join(", ");
    throw new ScriptGuardError(
      redact(`The lease host "${lease.host}" is not in meta.upstreamHosts (${listed}). Add it to meta.upstreamHosts.`),
    );
  }
}
