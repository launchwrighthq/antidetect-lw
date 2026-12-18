// The shape check of one device file (spec 2.3). Each error names the file.

import { DEVICE_CLASSES, PLATFORMS, type DeviceFile } from "./types.ts";

// The release fields of spec 1.3, as paths inside the device object.
export const RELEASE_FIELDS = [
  "chromeVersion",
  "navigator.userAgent",
  "navigator.appVersion",
  "navigator.userAgentData.brands",
  "navigator.userAgentData.fullVersionList",
  "plugins",
  "mimeTypes",
  "tls",
] as const;

const REQUIRED_STRINGS = ["id", "label", "source"] as const;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasPath(root: unknown, path: string): boolean {
  let node: unknown = root;
  for (const segment of path.split(".")) {
    if (!isObject(node) || !(segment in node)) return false;
    node = node[segment];
  }
  return true;
}

function shapeErrors(value: Record<string, unknown>): string[] {
  const errors: string[] = [];
  for (const field of REQUIRED_STRINGS) {
    if (typeof value[field] !== "string" || value[field] === "") errors.push(`missing field ${field}`);
  }
  if (!DEVICE_CLASSES.includes(value.class as never)) errors.push(`unknown class ${String(value.class)}`);
  if (!PLATFORMS.includes(value.platform as never)) errors.push(`unknown platform ${String(value.platform)}`);
  if ("retired" in value && typeof value.retired !== "boolean") errors.push("field retired must be a boolean");
  if (!isObject(value.device)) {
    errors.push("missing field device");
    return errors;
  }
  for (const path of RELEASE_FIELDS) {
    if (hasPath(value.device, path)) errors.push(`holds the release field device.${path}`);
  }
  return errors;
}

export function checkDeviceFile(value: unknown, fileName: string): DeviceFile {
  if (!isObject(value)) throw new Error(`device file ${fileName} must hold a JSON object`);
  const errors = shapeErrors(value);
  if (errors.length === 0 && fileName !== `${String(value.id)}.json`) {
    errors.push(`file name differs from the id ${String(value.id)}`);
  }
  if (errors.length > 0) throw new Error(`device file ${fileName} is invalid: ${errors.join("; ")}`);
  return value as unknown as DeviceFile;
}
