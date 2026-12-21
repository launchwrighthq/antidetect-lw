// The random device kind of a profile created with no device picked.
export const NEW_PROFILE_DEVICES = ["random", "random-desktop", "random-mobile"] as const;
export type NewProfileDevice = (typeof NEW_PROFILE_DEVICES)[number];
export const DEFAULT_NEW_PROFILE_DEVICE: NewProfileDevice = "random";

export function isNewProfileDevice(value: unknown): value is NewProfileDevice {
  return typeof value === "string" && (NEW_PROFILE_DEVICES as readonly string[]).includes(value);
}
