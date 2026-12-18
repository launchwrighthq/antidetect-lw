// The merge rules and the write check of managed settings (extension-settings
// spec 2.5, 2.6). Pure functions over plain JSON values.

export type ManagedValues = Record<string, unknown>;

const SCHEMA_TYPES = ["boolean", "string", "number", "integer", "array", "object"] as const;
type SchemaType = (typeof SCHEMA_TYPES)[number];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// The defaults entry, then each user key on top. A user null removes the key.
export function effectiveSettings(defaults: ManagedValues | undefined, user: ManagedValues | null): ManagedValues {
  const effective: ManagedValues = { ...defaults };
  for (const [key, value] of Object.entries(user ?? {})) {
    if (value === null) delete effective[key];
    else effective[key] = value;
  }
  return effective;
}

function matchesType(value: unknown, type: SchemaType): boolean {
  switch (type) {
    case "boolean":
    case "string":
      return typeof value === type;
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return Number.isInteger(value);
    case "array":
      return Array.isArray(value);
    case "object":
      return isObject(value);
  }
}

function schemaType(property: unknown): SchemaType | null {
  const type = isObject(property) ? property.type : undefined;
  return (SCHEMA_TYPES as readonly unknown[]).includes(type) ? (type as SchemaType) : null;
}

// One message per refused key, empty when the write passes. A null value
// passes: it removes the key. A property with no plain type, such as a $ref,
// passes any value; Chromium's schema registry filters it.
export function settingsProblems(schema: Record<string, unknown>, settings: ManagedValues): string[] {
  const properties = isObject(schema.properties) ? schema.properties : {};
  const problems: string[] = [];
  for (const [key, value] of Object.entries(settings)) {
    if (!Object.hasOwn(properties, key)) {
      problems.push(`key ${JSON.stringify(key)} is not a property of the managed schema`);
      continue;
    }
    const type = schemaType(properties[key]);
    if (value !== null && type !== null && !matchesType(value, type)) {
      problems.push(`key ${JSON.stringify(key)} takes a value of type ${type}`);
    }
  }
  return problems;
}
