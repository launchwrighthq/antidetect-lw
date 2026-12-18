// The settings form of an extension (extension-settings spec 2.9). One field per top-level
// property of storage.managed_schema. A draft holds text per key: "default", "on" or "off" for a
// boolean, and the typed text for every other field, where "" means the default.

export type SettingKind = "boolean" | "string" | "number" | "integer" | "array" | "object" | "any";

export interface SettingField {
  key: string;
  kind: SettingKind;
  title: string;
  description: string | null;
  // undefined when the defaults file has no value for the key.
  defaultValue: unknown;
}

export type SettingsDraft = Record<string, string>;

export type ParsedSetting = { ok: true; value: unknown } | { ok: false; error: string };

const KINDS: readonly SettingKind[] = ["boolean", "string", "number", "integer", "array", "object"];

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

// A property with no type or a type out of the spec table gets a JSON field: the core checks
// only the six types of spec 2.6.
export function settingFields(schema: Record<string, unknown>, defaults: Record<string, unknown>): SettingField[] {
  const properties = record(schema.properties) ?? {};
  return Object.entries(properties).map(([key, raw]) => {
    const property = record(raw) ?? {};
    const type = property.type;
    return {
      key,
      kind: KINDS.find((kind) => kind === type) ?? "any",
      title: typeof property.title === "string" && property.title.length > 0 ? property.title : key,
      description: typeof property.description === "string" && property.description.length > 0 ? property.description : null,
      defaultValue: defaults[key],
    };
  });
}

function draftText(field: SettingField, value: unknown): string {
  if (field.kind === "boolean") return value === true ? "on" : value === false ? "off" : "default";
  if (value === undefined || value === null) return "";
  if (field.kind === "string" && typeof value === "string") return value;
  if ((field.kind === "number" || field.kind === "integer") && typeof value === "number") return String(value);
  return JSON.stringify(value, null, 2);
}

export function initialDraft(fields: SettingField[], user: Record<string, unknown> | null): SettingsDraft {
  return Object.fromEntries(fields.map((field) => [field.key, draftText(field, user?.[field.key])]));
}

// value undefined: the field shows the default, so the key stays out of the user's values.
export function parseSetting(field: SettingField, text: string): ParsedSetting {
  if (field.kind === "boolean") {
    return { ok: true, value: text === "on" ? true : text === "off" ? false : undefined };
  }
  if (field.kind === "string") return { ok: true, value: text.length > 0 ? text : undefined };
  const trimmed = text.trim();
  if (trimmed.length === 0) return { ok: true, value: undefined };
  if (field.kind === "number" || field.kind === "integer") {
    const value = Number(trimmed);
    if (!Number.isFinite(value)) return { ok: false, error: "Enter a number." };
    if (field.kind === "integer" && !Number.isInteger(value)) return { ok: false, error: "Enter a whole number." };
    return { ok: true, value };
  }
  let value: unknown;
  try {
    value = JSON.parse(trimmed);
  } catch (caught) {
    return { ok: false, error: `This is not valid JSON. ${caught instanceof Error ? caught.message : String(caught)}` };
  }
  if (field.kind === "array" && !Array.isArray(value)) return { ok: false, error: "Enter a JSON array." };
  if (field.kind === "object" && record(value) === null) return { ok: false, error: "Enter a JSON object." };
  return { ok: true, value };
}

// A user value of null removes the key from the effective settings (spec 2.5). The form has no
// control for it, so a null stays while its field shows the default.
export function settingsFromDraft(
  fields: SettingField[],
  draft: SettingsDraft,
  user: Record<string, unknown> | null,
): Record<string, unknown> {
  const settings: Record<string, unknown> = {};
  for (const field of fields) {
    const parsed = parseSetting(field, draft[field.key] ?? "");
    if (!parsed.ok) throw new Error(`${field.title}: ${parsed.error}`);
    if (parsed.value !== undefined) settings[field.key] = parsed.value;
    else if (user?.[field.key] === null) settings[field.key] = null;
  }
  return settings;
}

export function defaultText(field: SettingField): string {
  if (field.defaultValue === undefined) return "Default: not set.";
  if (field.kind === "boolean" && typeof field.defaultValue === "boolean") {
    return `Default: ${field.defaultValue ? "on" : "off"}.`;
  }
  return `Default: ${JSON.stringify(field.defaultValue)}.`;
}
