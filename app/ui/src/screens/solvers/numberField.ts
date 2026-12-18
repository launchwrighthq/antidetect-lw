// Reads a numeric solver setting typed in a field against its range of spec 2.2. The core
// checks the same ranges (R3); this check only gives the message before the request.

import type { SOLVER_SETTING_RANGES } from "@antidetect/contracts";

export type SettingRange = (typeof SOLVER_SETTING_RANGES)[keyof typeof SOLVER_SETTING_RANGES];

export type NumberRead = { ok: true; value: number | null } | { ok: false; message: string };

export function rangeHint(range: SettingRange): string {
  return `${range.min} to ${range.max}`;
}

// allowEmpty reads an empty field as null, the "no limit" of Paid solves per day.
export function readNumber(text: string, range: SettingRange, allowEmpty: boolean): NumberRead {
  const trimmed = text.trim();
  const kind = range.integer ? "a whole number" : "a number";
  const expected = `Enter ${kind} from ${range.min} to ${range.max}`;
  if (trimmed.length === 0) {
    return allowEmpty ? { ok: true, value: null } : { ok: false, message: `${expected}.` };
  }
  const value = Number(trimmed);
  const fits = Number.isFinite(value) && value >= range.min && value <= range.max && (!range.integer || Number.isInteger(value));
  if (fits) return { ok: true, value };
  return { ok: false, message: allowEmpty ? `${expected}, or leave it empty for no limit.` : `${expected}.` };
}
