// Readers for the tool arguments. A wrong type throws a ToolArgumentError. MCP
// turns it into an isError result the agent can read; HTTP answers 400.

import type { Box } from "@antidetect/contracts";
import { ToolArgumentError } from "./toolResults.ts";

export type ToolArgs = Record<string, unknown>;

export function requireString(args: ToolArgs, key: string): string {
  const value = args[key];
  if (typeof value !== "string") throw new ToolArgumentError(`${key} must be a string`);
  return value;
}

export function optionalString(args: ToolArgs, key: string): string | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new ToolArgumentError(`${key} must be a string`);
  return value;
}

export function requireNumber(args: ToolArgs, key: string): number {
  const value = args[key];
  if (typeof value !== "number") throw new ToolArgumentError(`${key} must be a number`);
  return value;
}

export function optionalNumber(args: ToolArgs, key: string): number | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== "number") throw new ToolArgumentError(`${key} must be a number`);
  return value;
}

export function requireBoolean(args: ToolArgs, key: string): boolean {
  const value = args[key];
  if (typeof value !== "boolean") throw new ToolArgumentError(`${key} must be a boolean`);
  return value;
}

export function optionalBoolean(args: ToolArgs, key: string): boolean | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") throw new ToolArgumentError(`${key} must be a boolean`);
  return value;
}

export function optionalStringArray(args: ToolArgs, key: string): string[] | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) {
    throw new ToolArgumentError(`${key} must be an array of strings`);
  }
  return value as string[];
}

// One string or an array of strings, read as an array.
export function optionalStringOrArray(args: ToolArgs, key: string): string[] | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value === "string") return [value];
  if (Array.isArray(value) && value.every((item) => typeof item === "string")) return value as string[];
  throw new ToolArgumentError(`${key} must be a string or an array of strings`);
}

export function optionalInteger(args: ToolArgs, key: string, minimum = 0): number | undefined {
  const value = optionalNumber(args, key);
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || value < minimum) {
    throw new ToolArgumentError(`${key} must be an integer of ${minimum} or more`);
  }
  return value;
}

export function optionalObject(args: ToolArgs, key: string): Record<string, unknown> | undefined {
  const value = args[key];
  if (value === undefined) return undefined;
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ToolArgumentError(`${key} must be an object`);
  }
  return value as Record<string, unknown>;
}

export function optionalBox(args: ToolArgs, key: string): Box | undefined {
  const value = optionalObject(args, key);
  if (value === undefined) return undefined;
  const box = { x: value["x"], y: value["y"], width: value["width"], height: value["height"] };
  const numbers = Object.values(box).every((part) => typeof part === "number" && Number.isFinite(part));
  if (!numbers || !((box.width as number) > 0) || !((box.height as number) > 0)) {
    throw new ToolArgumentError(`${key} must be { x, y, width, height } in CSS pixels with a positive width and height`);
  }
  return box as Box;
}

// Engine params with each undefined field left out, so the wire carries only
// what the caller gave.
export function compact<T extends object>(params: T): T {
  return Object.fromEntries(Object.entries(params).filter(([, value]) => value !== undefined)) as T;
}

export function optionalEnum<T extends string>(args: ToolArgs, key: string, allowed: readonly T[]): T | undefined {
  const value = optionalString(args, key);
  if (value === undefined) return undefined;
  if (!(allowed as readonly string[]).includes(value)) {
    throw new ToolArgumentError(`${key} must be one of ${allowed.join(", ")}`);
  }
  return value as T;
}
