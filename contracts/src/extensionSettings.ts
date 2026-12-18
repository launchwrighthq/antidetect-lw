// Managed settings per extension (extension-settings spec 2.2, 2.3, 2.8): the
// engine switch, the setExtensionPolicy params and the managed-settings answer.

// Names a JSON file of ExtensionPolicy shape. The engine reads it once, before
// the first extension loads.
export const EXTENSION_POLICY_SWITCH = "--antidetect-extension-policy";

// Extension id to its managed storage values. The engine skips an id that is
// not 32 letters a to p.
export type ExtensionPolicy = Record<string, Record<string, unknown>>;

// The policy replaces the whole extension bundle of the engine.
export interface SetExtensionPolicyParams {
  policy: ExtensionPolicy;
}

// One running profile that a library change reached. "applied" is a settings
// write that reached the engine. message is the reason of a needs_restart or a
// failed entry.
export interface LiveLoadEntry {
  profileId: string;
  profileName: string;
  extensionId: string;
  status: "loaded" | "unloaded" | "applied" | "needs_restart" | "failed" | "unload_failed";
  message: string | null;
}

// schema is null for an extension with no storage.managed_schema. user is the
// managed_settings column. liveApply comes only with the answer of a write.
export interface ExtensionManagedSettings {
  extensionId: string;
  schema: Record<string, unknown> | null;
  defaults: Record<string, unknown>;
  user: Record<string, unknown> | null;
  effective: Record<string, unknown>;
  liveApply?: LiveLoadEntry[];
}
