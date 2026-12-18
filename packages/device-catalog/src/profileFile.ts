// The shape checks of the OS profile, GPU profile and OS key files (hardware-leaks
// spec 2.8). Each error names the file. The Python reader runs the same checks.

import {
  GPU_OVERRIDE_FIELDS,
  OS_PROFILE_FIELDS,
  PLATFORMS,
  SPEAK_EVENTS,
  type GpuProfile,
  type OsKeyRule,
  type OsProfile,
} from "./types.ts";

type Check = (value: unknown) => boolean;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isString: Check = (value) => typeof value === "string" && value !== "";
const isNumber: Check = (value) => typeof value === "number" && Number.isFinite(value);
const isBoolean: Check = (value) => typeof value === "boolean";
const isText: Check = (value) => typeof value === "string";
const isStringList: Check = (value) => Array.isArray(value) && value.every((item) => typeof item === "string");

const SOURCE_FIELDS: ReadonlyArray<readonly [string, Check]> = [
  ["source", isString],
  ["chromeVersion", isString],
  ["date", isString],
  ["file", isString],
  ["inferred", isBoolean],
];
const VOICE_FIELDS: ReadonlyArray<readonly [string, Check]> = [
  ["name", isString],
  ["lang", isString],
  ["localService", isBoolean],
  ["default", isBoolean],
  ["voiceURI", isString],
];
const GENERIC_FONTS = ["sansSerif", "serif", "monospace", "systemUi"] as const;

// Chrome on Android with the passthrough command decoder reports the driver
// renderer inside "ANGLE (<vendor>, <renderer>, OpenGL ES <version>)"; the
// validating decoder reports <renderer> alone. Both forms give one gpu key.
const ANGLE_GLES = /^ANGLE \([^,]+, (.+), OpenGL ES [0-9.]+\)$/;

// The gpu key of a WebGL renderer: lowercase, each run of other characters a "-".
export function gpuKey(unmaskedRenderer: string): string {
  const renderer = ANGLE_GLES.exec(unmaskedRenderer)?.[1] ?? unmaskedRenderer;
  return renderer.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function fieldErrors(value: unknown, fields: ReadonlyArray<readonly [string, Check]>, where: string): string[] {
  if (!isObject(value)) return [`${where} must be an object`];
  return fields.filter(([field, check]) => !check(value[field])).map(([field]) => `invalid field ${where}.${field}`);
}

function webglErrors(value: unknown, where: string): string[] {
  return fieldErrors(value, [["parameters", isObject], ["extensions", isStringList]], where);
}

// architecture may be "": Dawn reports that for a device id outside its table.
function webgpuErrors(value: unknown, where: string): string[] {
  if (value === undefined) return [];
  const errors = fieldErrors(value, [["info", isObject], ["features", isStringList], ["limits", isObject]], where);
  if (errors.length > 0) return errors;
  const webgpu = value as Record<string, Record<string, unknown>>;
  errors.push(...fieldErrors(webgpu.info, [["vendor", isString], ["architecture", isText]], `${where}.info`));
  for (const [name, limit] of Object.entries(webgpu.limits!)) {
    if (!isNumber(limit)) errors.push(`invalid field ${where}.limits.${name}`);
  }
  return errors;
}

const OVERRIDE_KEYS: readonly string[] = [...GPU_OVERRIDE_FIELDS, "check", "source"];

function overrideErrors(value: unknown): string[] {
  if (value === undefined) return [];
  if (!isObject(value)) return ["osOverrides must be an object"];
  return Object.entries(value).flatMap(([osKey, override]) => {
    const where = `osOverrides.${osKey}`;
    if (!isObject(override)) return [`${where} must be an object`];
    const errors = Object.keys(override)
      .filter((field) => !OVERRIDE_KEYS.includes(field))
      .map((field) => `unknown field ${where}.${field}`);
    for (const field of ["webgl", "webgl2"]) {
      if (field in override) errors.push(...webglErrors(override[field], `${where}.${field}`));
    }
    errors.push(...webgpuErrors(override.webgpu, `${where}.webgpu`));
    errors.push(...fieldErrors(override.source, SOURCE_FIELDS, `${where}.source`));
    return errors;
  });
}

function speakEventErrors(value: unknown): string[] {
  if (value === undefined) return [];
  const valid = Array.isArray(value) && value.length > 0 && value.every((event) => SPEAK_EVENTS.includes(event));
  return valid ? [] : [`invalid field profile.speakEvents, expected a list of ${SPEAK_EVENTS.join(", ")}`];
}

function extraFontErrors(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return ["invalid field profile.extraFonts, expected a list"];
  const errors = value.flatMap((entry, index) => fieldErrors(entry, [["family", isString], ["source", isString]], `extraFonts[${index}]`));
  const families = value.filter((entry) => isObject(entry) && isString(entry.family)).map((entry) => entry.family);
  if (new Set(families).size !== families.length) errors.push("profile.extraFonts names a family twice");
  return errors;
}

function osErrors(value: Record<string, unknown>, key: string): string[] {
  const errors = fieldErrors(value, [["osKey", isString], ["label", isString], ["firstCallVoiceCount", isNumber], ["emojiFamily", isString]], "profile");
  if (value.osKey !== key) errors.push(`osKey ${String(value.osKey)} differs from the file name`);
  if (!Array.isArray(value.voices)) errors.push("invalid field profile.voices");
  else value.voices.forEach((voice, index) => errors.push(...fieldErrors(voice, VOICE_FIELDS, `voices[${index}]`)));
  errors.push(...fieldErrors(value.voiceTiming, [["charsPerSecond", isNumber]], "voiceTiming"));
  errors.push(...speakEventErrors(value.speakEvents));
  errors.push(...fieldErrors(value.genericFonts, GENERIC_FONTS.map((name) => [name, isString] as const), "genericFonts"));
  errors.push(...extraFontErrors(value.extraFonts));
  errors.push(...fieldErrors(value.check, [["emojiShapeHash", isString], ["fontWidths", isString]], "check"));
  const sources = isObject(value.sources) ? value.sources : {};
  for (const field of OS_PROFILE_FIELDS) errors.push(...fieldErrors(sources[field], SOURCE_FIELDS, `sources.${field}`));
  return errors;
}

function gpuErrors(value: Record<string, unknown>, key: string): string[] {
  const errors = fieldErrors(value, [["gpuKey", isString], ["unmaskedVendor", isString], ["unmaskedRenderer", isString]], "profile");
  if (value.gpuKey !== key) errors.push(`gpuKey ${String(value.gpuKey)} differs from the file name`);
  if (typeof value.unmaskedRenderer === "string" && gpuKey(value.unmaskedRenderer) !== key) {
    errors.push(`file name differs from the gpu key of the renderer, ${gpuKey(value.unmaskedRenderer)}`);
  }
  errors.push(...webglErrors(value.webgl, "webgl"), ...webglErrors(value.webgl2, "webgl2"), ...webgpuErrors(value.webgpu, "webgpu"));
  errors.push(...overrideErrors(value.osOverrides));
  errors.push(...fieldErrors(value.source, SOURCE_FIELDS, "source"));
  return errors;
}

function checked<T>(value: unknown, fileName: string, kind: string, errorsOf: (value: Record<string, unknown>, key: string) => string[]): T {
  if (!isObject(value)) throw new Error(`${kind} file ${fileName} must hold a JSON object`);
  const errors = errorsOf(value, fileName.replace(/\.json$/, ""));
  if (errors.length > 0) throw new Error(`${kind} file ${fileName} is invalid: ${errors.join("; ")}`);
  return value as unknown as T;
}

export function checkOsProfile(value: unknown, fileName: string): OsProfile {
  return checked<OsProfile>(value, fileName, "OS profile", osErrors);
}

export function checkGpuProfile(value: unknown, fileName: string): GpuProfile {
  return checked<GpuProfile>(value, fileName, "GPU profile", gpuErrors);
}

function ruleErrors(rule: unknown, index: number): string[] {
  const where = `rules[${index}]`;
  const errors = fieldErrors(rule, [["osKey", isString]], where);
  if (!isObject(rule)) return errors;
  if (!PLATFORMS.includes(rule.platform as never)) errors.push(`unknown platform ${String(rule.platform)} in ${where}`);
  for (const bound of ["minMajor", "maxMajor"]) {
    if (bound in rule && !Number.isInteger(rule[bound])) errors.push(`invalid field ${where}.${bound}`);
  }
  if ("modelPrefix" in rule && !isString(rule.modelPrefix)) errors.push(`invalid field ${where}.modelPrefix`);
  return errors;
}

export function checkOsKeyRules(value: unknown, fileName: string): OsKeyRule[] {
  if (!isObject(value) || !Array.isArray(value.rules)) throw new Error(`OS key file ${fileName} must hold a rules list`);
  const errors = value.rules.flatMap(ruleErrors);
  if (errors.length > 0) throw new Error(`OS key file ${fileName} is invalid: ${errors.join("; ")}`);
  return value.rules as OsKeyRule[];
}
