// Moves a proxy between the stored record and the editor draft. The record never
// holds the password, so a draft without a password means "keep the stored one",
// and the save leaves the password key out of the request.

import type { ProxyInput, ProxyRecord } from "../api/types.ts";
import { isValidHost } from "@antidetect/contracts";

// A provider or script record has no manual endpoint, so it gives null.
// The fields a new manual proxy starts from.
export const DEFAULT_PROXY: ProxyInput = { type: "HTTP", host: "", port: 8080 };

export function proxyRecordToInput(record: ProxyRecord | null): ProxyInput | null {
  if (record === null || record.source !== "static") return null;
  return {
    type: record.type,
    host: record.host,
    port: record.port,
    username: record.username ?? undefined,
    provider: record.provider,
  };
}

export function proxyForSave(input: ProxyInput | null): ProxyInput | null {
  if (input === null) return null;
  const { password, ...rest } = input;
  return password !== undefined && password.length > 0 ? { ...rest, password } : rest;
}

// True when the draft still matches the stored proxy, so the per-profile check,
// which reads the stored password, tests what the draft shows.
export function matchesSavedProxy(input: ProxyInput, saved: ProxyRecord | null): boolean {
  if (saved === null) return false;
  return (
    input.type === saved.type &&
    input.host.trim() === saved.host &&
    input.port === saved.port &&
    (input.username ?? "") === (saved.username ?? "") &&
    (input.password ?? "").length === 0
  );
}

export function hostError(host: string): string | null {
  if (host.trim().length === 0) return "Enter the proxy host.";
  return isValidHost(host.trim()) ? null : "Use a hostname or an IPv4 address.";
}

export function portError(port: number): string | null {
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? null : "Use a port from 1 to 65535.";
}

// The first reason the proxy cannot be saved, or null when it can.
export function proxyProblem(input: ProxyInput | null): string | null {
  if (input === null) return null;
  const host = hostError(input.host);
  if (host) return `Proxy host: ${host}`;
  const port = portError(input.port);
  return port ? `Proxy port: ${port}` : null;
}
