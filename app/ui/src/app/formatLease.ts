// Text for the lease panel: the time left on a lease, the clock time of an event
// and the lines of a gate report.

import type { GateReport } from "../api/types.ts";

export function expiresIn(expiresAt: string | null, now: number): string {
  if (expiresAt === null) return "no expiry";
  const left = Date.parse(expiresAt) - now;
  if (Number.isNaN(left)) return "unknown";
  if (left <= 0) return "expired";
  const minutes = Math.floor(left / 60000);
  if (minutes < 1) return "under 1 min";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours > 0 ? `${hours} h ${rest} min` : `${rest} min`;
}

// The proxy text of a recovering profile. A core that sends no next try time gives the word alone.
export function recoveringText(nextAttemptAt: string | null | undefined): string {
  return nextAttemptAt ? `Recovering, next try ${clockTime(nextAttemptAt)}` : "Recovering";
}

export function clockTime(at: string): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return at;
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

// The detail lines of a gate report: the passed probes in one line, or each probe
// that did not pass with its reason. A rejection by the accept hook names no probe.
export function gateLines(report: GateReport): string[] {
  if (report.rejected === null) {
    const names = report.probes.map((probe) => probe.name);
    const which = names.length === 4 ? "all four probes" : names.length === 0 ? "no probes" : names.join(", ");
    return [`at ${clockTime(report.at)}, ${which}`];
  }
  const failed = report.probes.filter((probe) => probe.result !== "pass");
  return failed.length > 0 ? failed.map((probe) => `${probe.name}: ${probe.reason}`) : [report.rejected];
}
