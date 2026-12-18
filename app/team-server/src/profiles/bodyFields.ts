// Field readers for request bodies and params. Each one answers the value or
// throws 400 invalid_request that names the field.
import { badRequest } from "../errors.ts";

export type Fields = Record<string, unknown>;

export const PROFILE_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;

export function asFields(value: unknown, what: string): Fields {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw badRequest(`${what} must be an object`);
  return value as Fields;
}

export function int(fields: Fields, name: string, min: number, max = Number.MAX_SAFE_INTEGER): number {
  const value = fields[name];
  const number = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof number !== "number" || !Number.isInteger(number) || number < min || number > max) {
    throw badRequest(`${name} must be an integer from ${min} to ${max}`, { field: name });
  }
  return number;
}

export function text(fields: Fields, name: string, pattern?: RegExp): string {
  const value = fields[name];
  if (typeof value !== "string" || value === "" || (pattern && !pattern.test(value))) {
    throw badRequest(`${name} must be ${pattern ? "a matching" : "a non-empty"} string`, { field: name });
  }
  return value;
}

export function sha256(fields: Fields, name: string): string {
  return text(fields, name, SHA256_HEX);
}

export function profileIdParam(params: unknown): string {
  return text(asFields(params, "params"), "id", PROFILE_ID);
}
