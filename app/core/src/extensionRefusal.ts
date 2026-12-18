// Why the library refuses a package (profile-extensions spec 2.6, 2.8). The 2.8 texts are verbatim.
// A refusal blocks the commit; the stager records it instead of throwing it.

export type ExtensionRefusalCode =
  | "manifest_v2"
  | "proxy_permission"
  | "minimum_chrome"
  | "not_signed_crx3"
  | "not_store_signed"
  | "app_or_theme"
  | "unsafe_archive"
  | "too_large"
  | "no_manifest"
  | "already_in_library"
  | "id_mismatch"
  | "invalid_version";

export interface ExtensionRefusal {
  code: ExtensionRefusalCode;
  message: string;
}

export class ExtensionRefusalError extends Error {
  readonly refusal: ExtensionRefusal;

  constructor(refusal: ExtensionRefusal) {
    super(refusal.message);
    this.name = "ExtensionRefusalError";
    this.refusal = refusal;
  }
}

// Bad input that is not a package property, such as a store link of another site or a
// relative folder path. The route layer answers it with 422.
export class ExtensionInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExtensionInputError";
  }
}

function chromeMajor(version: string): string {
  return version.split(".")[0] ?? version;
}

function megabytes(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

export const refusals = {
  manifestV2: (engineChromeVersion: string): ExtensionRefusal => ({
    code: "manifest_v2",
    message: `This extension uses Manifest V2. Chrome ${chromeMajor(engineChromeVersion)} runs Manifest V3 extensions only.`,
  }),
  proxyPermission: (): ExtensionRefusal => ({
    code: "proxy_permission",
    message: "It can change the proxy, so the profile proxy would stop applying.",
  }),
  minimumChrome: (required: string, engineChromeVersion: string): ExtensionRefusal => ({
    code: "minimum_chrome",
    message: `It needs Chrome ${required} or later. This engine is Chrome ${engineChromeVersion}.`,
  }),
  notSignedCrx3: (): ExtensionRefusal => ({
    code: "not_signed_crx3",
    message: "The file is not a signed CRX3 package.",
  }),
  notStoreSigned: (): ExtensionRefusal => ({
    code: "not_store_signed",
    message: "The download is not signed by the Chrome Web Store.",
  }),
  appOrTheme: (): ExtensionRefusal => ({
    code: "app_or_theme",
    message: "Apps and themes are not supported.",
  }),
  unsafeArchive: (detail: string): ExtensionRefusal => ({
    code: "unsafe_archive",
    message: `The package holds an unsafe entry: ${detail}.`,
  }),
  tooLarge: (what: "package" | "unpacked", limitBytes: number): ExtensionRefusal => ({
    code: "too_large",
    message:
      what === "package"
        ? `The package is larger than ${megabytes(limitBytes)}.`
        : `The unpacked extension is larger than ${megabytes(limitBytes)}.`,
  }),
  noManifest: (detail = "The package has no manifest.json at its top."): ExtensionRefusal => ({
    code: "no_manifest",
    message: detail,
  }),
  alreadyInLibrary: (id: string): ExtensionRefusal => ({
    code: "already_in_library",
    message: `The library already holds extension ${id}. Update or replace that entry instead.`,
  }),
  idMismatch: (expected: string, actual: string): ExtensionRefusal => ({
    code: "id_mismatch",
    message: `The package has id ${actual}, not ${expected}.`,
  }),
  invalidVersion: (version: string): ExtensionRefusal => ({
    code: "invalid_version",
    message: `The manifest version "${version}" is not valid. Chrome takes one to four numbers from 0 to 65535, split by dots.`,
  }),
};
