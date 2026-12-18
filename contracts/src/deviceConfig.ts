// The per-profile device config type and a shape validator. The validator
// checks that a config fills every surface of spec section 2.2 with the right
// kind. It does not check cross-field consistency (Windows UA with macOS
// fonts); that is the app consistency validator of spec section 2.8.

export interface Brand {
  brand: string;
  version: string;
}

export interface UserAgentData {
  brands: Brand[];
  mobile: boolean;
  model: string;
  platform: string;
  platformVersion: string;
  fullVersionList: Brand[];
  architecture: string;
  bitness: string;
  wow64: boolean;
}

export interface NavigatorConfig {
  userAgent: string;
  appVersion: string;
  platform: string;
  vendor: string;
  hardwareConcurrency: number;
  deviceMemory: number;
  languages: string[];
  maxTouchPoints: number;
  userAgentData: UserAgentData;
  // navigator.webdriver. The core sets false on every launch, because the engine
  // reads it before the AutomationControlled feature (automation-port D5).
  webdriver?: boolean;
}

export interface ScreenOrientationConfig {
  type: "portrait-primary" | "portrait-secondary" | "landscape-primary" | "landscape-secondary";
  angle: 0 | 90 | 180 | 270;
}

export interface ScreenConfig {
  width: number;
  height: number;
  availWidth: number;
  availHeight: number;
  colorDepth: number;
  pixelDepth: number;
  devicePixelRatio: number;
  orientation: ScreenOrientationConfig;
  // The refresh rate of the device in Hz. With none, the engine presents 60.
  refreshRate?: number;
}

export const REFRESH_RATE_MIN_HZ = 1;
export const REFRESH_RATE_MAX_HZ = 500;

export type WebglParameterValue = number | string | number[];

export interface ShaderPrecision {
  rangeMin: number;
  rangeMax: number;
  precision: number;
}

// The values of one WebGL context version. A parameter key is a WebGL constant
// name such as MAX_TEXTURE_SIZE. A shaderPrecision key is "<shader>.<type>", for
// example "VERTEX_SHADER.HIGH_FLOAT".
export interface WebglProfileConfig {
  parameters: Record<string, WebglParameterValue>;
  extensions: string[];
  shaderPrecision?: Record<string, ShaderPrecision>;
}

export interface WebglConfig extends WebglProfileConfig {
  unmaskedVendor: string;
  unmaskedRenderer: string;
}

export interface WebgpuAdapterInfo {
  vendor: string;
  architecture: string;
  device: string;
  description: string;
  subgroupMinSize?: number;
  subgroupMaxSize?: number;
  isFallbackAdapter?: boolean;
}

// Without a webgpu block, requestAdapter() returns null on every host (hardware-leaks D13).
export interface WebgpuConfig {
  info: WebgpuAdapterInfo;
  features: string[];
  limits: Record<string, number>;
}

export interface NoiseSeeds {
  canvas: string;
  audio: string;
  webgl: string;
  rects: string;
}

export interface MediaDevice {
  kind: "audioinput" | "audiooutput" | "videoinput";
  label: string;
  groupId: string;
}

export interface NetworkInfo {
  effectiveType: "slow-2g" | "2g" | "3g" | "4g";
  downlink: number;
  rtt: number;
  saveData: boolean;
}

export interface SensorConfig {
  available: boolean;
  sampleRateHz: number;
  deviceMotion: boolean;
  deviceOrientation: boolean;
  accelerometer: boolean;
  gyroscope: boolean;
  magnetometer: boolean;
}

export interface PluginConfig {
  name: string;
  description: string;
  filename: string;
}

export interface MimeTypeConfig {
  type: string;
  description: string;
  suffixes: string;
}

export interface BatteryConfig {
  charging: boolean;
  level: number;
  chargingTime: number;
  dischargingTime: number;
}

export interface TlsConfig {
  templateId: string;
  ja3?: string;
  ja4?: string;
  h2SettingsId?: string;
}

export interface VoiceConfig {
  name: string;
  lang: string;
  localService: boolean;
  default: boolean;
  voiceURI: string;
}

// The speaking rate of a silent speak(), from a measured run on the claimed OS.
export interface VoiceTimingConfig {
  charsPerSecond: number;
}

// The family that each CSS generic family resolves to on the claimed OS.
export interface GenericFontsConfig {
  sansSerif: string;
  serif: string;
  monospace: string;
  systemUi: string;
  cursive?: string;
  fantasy?: string;
}

// The navigator.geolocation answer of a launch (spec D41). The core sets it from
// the manual override, the proxy exit or the locale capital. Accuracy is in meters.
export interface GeolocationConfig {
  latitude: number;
  longitude: number;
  accuracy: number;
}

// The disk of the claimed device (host-signal-consistency spec 2.4). capacityGB
// lists the marketed sizes in decimal GB. The core sets volumeBytes per profile
// at launch, and the engine computes the storage quota from it.
export interface StorageConfig {
  capacityGB: number[];
  volumeBytes?: number;
}

// The answer of navigator.bluetooth.getAvailability() on every host.
export interface BluetoothConfig {
  adapterPresent: boolean;
}

// The user preferences that a page reads. An absent prefersReducedMotion reads
// false on every host (agent-display spec 2.5).
export interface MediaPreferencesConfig {
  prefersReducedMotion?: boolean;
}

export const STORAGE_BLOCK_BYTES = 4096;

export interface DeviceConfig {
  chromeVersion: string;
  navigator: NavigatorConfig;
  screen: ScreenConfig;
  webgl: WebglConfig;
  noiseSeeds: NoiseSeeds;
  fonts: string[];
  timezone: string;
  locale: string;
  firstDayOfWeek: number;
  mediaDevices: MediaDevice[];
  networkInfo: NetworkInfo;
  sensors: SensorConfig;
  plugins: PluginConfig[];
  mimeTypes: MimeTypeConfig[];
  battery: BatteryConfig;
  tls: TlsConfig;
  webgl2?: WebglProfileConfig;
  webgpu?: WebgpuConfig;
  voices?: VoiceConfig[];
  voiceTiming?: VoiceTimingConfig;
  emojiFamily?: string;
  genericFonts?: GenericFontsConfig;
  geolocation?: GeolocationConfig;
  storage?: StorageConfig;
  bluetooth?: BluetoothConfig;
  media?: MediaPreferencesConfig;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

type FieldKind = "string" | "number" | "boolean" | "string[]" | "object" | "array";

// Required field paths and their kind. The validator walks this list, so one
// table drives the whole shape check and stays next to the type above.
const REQUIRED_FIELDS: ReadonlyArray<readonly [string, FieldKind]> = [
  ["chromeVersion", "string"],
  ["navigator", "object"],
  ["navigator.userAgent", "string"],
  ["navigator.appVersion", "string"],
  ["navigator.platform", "string"],
  ["navigator.vendor", "string"],
  ["navigator.hardwareConcurrency", "number"],
  ["navigator.deviceMemory", "number"],
  ["navigator.languages", "string[]"],
  ["navigator.maxTouchPoints", "number"],
  ["navigator.userAgentData", "object"],
  ["navigator.userAgentData.brands", "array"],
  ["navigator.userAgentData.mobile", "boolean"],
  ["navigator.userAgentData.fullVersionList", "array"],
  ["navigator.userAgentData.architecture", "string"],
  ["screen", "object"],
  ["screen.width", "number"],
  ["screen.height", "number"],
  ["screen.devicePixelRatio", "number"],
  ["screen.orientation", "object"],
  ["webgl", "object"],
  ["webgl.unmaskedVendor", "string"],
  ["webgl.unmaskedRenderer", "string"],
  ["webgl.parameters", "object"],
  ["webgl.extensions", "string[]"],
  ["noiseSeeds", "object"],
  ["noiseSeeds.canvas", "string"],
  ["noiseSeeds.audio", "string"],
  ["noiseSeeds.webgl", "string"],
  ["noiseSeeds.rects", "string"],
  ["fonts", "string[]"],
  ["timezone", "string"],
  ["locale", "string"],
  ["firstDayOfWeek", "number"],
  ["mediaDevices", "array"],
  ["networkInfo", "object"],
  ["networkInfo.effectiveType", "string"],
  ["sensors", "object"],
  ["sensors.available", "boolean"],
  ["plugins", "array"],
  ["mimeTypes", "array"],
  ["battery", "object"],
  ["battery.level", "number"],
  ["tls", "object"],
  ["tls.templateId", "string"],
];

// Optional field paths: each is checked only when its parent object is present.
const OPTIONAL_FIELDS: ReadonlyArray<readonly [string, string, FieldKind]> = [
  ["geolocation", "geolocation.latitude", "number"],
  ["geolocation", "geolocation.longitude", "number"],
  ["geolocation", "geolocation.accuracy", "number"],
  ["webgl2", "webgl2.parameters", "object"],
  ["webgl2", "webgl2.extensions", "string[]"],
  ["webgpu", "webgpu.info", "object"],
  ["webgpu", "webgpu.info.vendor", "string"],
  ["webgpu", "webgpu.info.architecture", "string"],
  ["webgpu", "webgpu.info.device", "string"],
  ["webgpu", "webgpu.info.description", "string"],
  ["webgpu", "webgpu.features", "string[]"],
  ["webgpu", "webgpu.limits", "object"],
  ["voices", "voices", "array"],
  ["voiceTiming", "voiceTiming.charsPerSecond", "number"],
  ["emojiFamily", "emojiFamily", "string"],
  ["navigator.webdriver", "navigator.webdriver", "boolean"],
  ["genericFonts", "genericFonts.sansSerif", "string"],
  ["genericFonts", "genericFonts.serif", "string"],
  ["genericFonts", "genericFonts.monospace", "string"],
  ["genericFonts", "genericFonts.systemUi", "string"],
  ["storage", "storage", "object"],
  ["bluetooth", "bluetooth.adapterPresent", "boolean"],
  ["media", "media", "object"],
  ["media.prefersReducedMotion", "media.prefersReducedMotion", "boolean"],
];

const VOICE_FIELDS: ReadonlyArray<readonly [keyof VoiceConfig, FieldKind]> = [
  ["name", "string"],
  ["lang", "string"],
  ["localService", "boolean"],
  ["default", "boolean"],
  ["voiceURI", "string"],
];

function readPath(root: unknown, path: string): unknown {
  let node: unknown = root;
  for (const segment of path.split(".")) {
    if (typeof node !== "object" || node === null) return undefined;
    node = (node as Record<string, unknown>)[segment];
  }
  return node;
}

function matchesKind(value: unknown, kind: FieldKind): boolean {
  switch (kind) {
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "string[]":
      return Array.isArray(value) && value.every((item) => typeof item === "string");
    case "array":
      return Array.isArray(value);
    case "object":
      return typeof value === "object" && value !== null && !Array.isArray(value);
  }
}

export function validateDeviceConfig(value: unknown): ValidationResult {
  const errors: string[] = [];
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { valid: false, errors: ["device config must be an object"] };
  }
  for (const [path, kind] of REQUIRED_FIELDS) {
    const field = readPath(value, path);
    if (field === undefined) {
      errors.push(`missing field: ${path}`);
    } else if (!matchesKind(field, kind)) {
      errors.push(`field ${path} must be ${kind}`);
    }
  }
  for (const [parent, path, kind] of OPTIONAL_FIELDS) {
    if (readPath(value, parent) === undefined) continue;
    if (!matchesKind(readPath(value, path), kind)) errors.push(`field ${path} must be ${kind}`);
  }
  errors.push(...voiceErrors(readPath(value, "voices")), ...limitErrors(readPath(value, "webgpu.limits")));
  errors.push(...storageErrors(readPath(value, "storage")), ...refreshRateErrors(readPath(value, "screen.refreshRate")));
  return { valid: errors.length === 0, errors };
}

function voiceErrors(voices: unknown): string[] {
  if (!Array.isArray(voices)) return [];
  const errors: string[] = [];
  voices.forEach((voice, index) => {
    for (const [field, kind] of VOICE_FIELDS) {
      if (!matchesKind(readPath(voice, field), kind)) errors.push(`field voices[${index}].${field} must be ${kind}`);
    }
  });
  return errors;
}

function limitErrors(limits: unknown): string[] {
  if (!matchesKind(limits, "object")) return [];
  return Object.entries(limits as Record<string, unknown>)
    .filter(([, limit]) => !matchesKind(limit, "number"))
    .map(([name]) => `field webgpu.limits.${name} must be number`);
}

function refreshRateErrors(rate: unknown): string[] {
  if (rate === undefined) return [];
  const inRange = typeof rate === "number" && rate >= REFRESH_RATE_MIN_HZ && rate <= REFRESH_RATE_MAX_HZ;
  return inRange ? [] : [`field screen.refreshRate must be a number from ${REFRESH_RATE_MIN_HZ} to ${REFRESH_RATE_MAX_HZ}`];
}

function storageErrors(storage: unknown): string[] {
  if (!matchesKind(storage, "object")) return [];
  const { capacityGB, volumeBytes } = storage as Record<string, unknown>;
  const errors: string[] = [];
  const sizes = Array.isArray(capacityGB) && capacityGB.length > 0 && capacityGB.every((size) => matchesKind(size, "number") && size > 0);
  if (!sizes) errors.push("field storage.capacityGB must be a list of positive numbers");
  const whole = Number.isSafeInteger(volumeBytes) && (volumeBytes as number) > 0 && (volumeBytes as number) % STORAGE_BLOCK_BYTES === 0;
  if (volumeBytes !== undefined && !whole) {
    errors.push(`field storage.volumeBytes must be a positive multiple of ${STORAGE_BLOCK_BYTES}`);
  }
  return errors;
}
