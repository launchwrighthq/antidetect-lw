// The engine.json manifest of one installed engine (engine-version-updates 2.7).
// The release build writes it beside the binary; the core reads it at each scan
// and refuses a folder whose manifest is missing a field or names another version.

export interface EngineManifest {
  version: string;
  major: number;
  target: string;
  // The path of the binary inside the engine folder.
  binary: string;
  sha256: string;
  commit: string;
  stableDate: string;
  nextStableDate: string;
  // One key per gating check, such as {"verify-spoof": "pass"}.
  checks: Record<string, string>;
}

export const CHROME_VERSION = /^(\d+)\.\d+\.\d+\.\d+$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SHA256 = /^[0-9a-f]{64}$/;

export class EngineManifestError extends Error {
  constructor(folder: string, problems: readonly string[]) {
    super(`engine.json of ${folder} is invalid: ${problems.join("; ")}`);
    this.name = "EngineManifestError";
  }
}

function text(record: Record<string, unknown>, field: string, problems: string[], pattern?: RegExp): string {
  const value = record[field];
  if (typeof value !== "string" || value.length === 0) {
    problems.push(`field ${field} must be a non-empty string`);
    return "";
  }
  if (pattern && !pattern.test(value)) problems.push(`field ${field} "${value}" does not match ${pattern.source}`);
  return value;
}

function binaryPath(record: Record<string, unknown>, problems: string[]): string {
  const binary = text(record, "binary", problems);
  if (binary.startsWith("/") || binary.split(/[\\/]/).includes("..")) {
    problems.push(`field binary "${binary}" must be a path inside the engine folder`);
  }
  return binary;
}

function checksOf(record: Record<string, unknown>, problems: string[]): Record<string, string> {
  const checks = record.checks;
  if (typeof checks !== "object" || checks === null || Array.isArray(checks)) {
    problems.push("field checks must be an object");
    return {};
  }
  const entries = Object.entries(checks);
  if (entries.some(([, result]) => typeof result !== "string")) problems.push("every value of field checks must be a string");
  return Object.fromEntries(entries.map(([name, result]) => [name, String(result)]));
}

// The release build lists this check for each engine that has the automation
// endpoint, as "pending" where the build host could not run it.
export function hasAutomationEndpoint(checks: Record<string, unknown>): boolean {
  return "verify-automation" in checks;
}

// folderName is the store folder, which must equal the manifest version.
export function parseEngineManifest(value: unknown, folderName: string): EngineManifest {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new EngineManifestError(folderName, ["the file is not a JSON object"]);
  }
  const record = value as Record<string, unknown>;
  const problems: string[] = [];
  const version = text(record, "version", problems, CHROME_VERSION);
  const major = record.major;
  if (typeof major !== "number" || !Number.isInteger(major)) problems.push("field major must be an integer");
  else if (version && Number(version.split(".")[0]) !== major) problems.push(`field major ${major} differs from version ${version}`);
  if (version && version !== folderName) problems.push(`field version ${version} differs from the folder name ${folderName}`);
  const manifest: EngineManifest = {
    version,
    major: major as number,
    target: text(record, "target", problems),
    binary: binaryPath(record, problems),
    sha256: text(record, "sha256", problems, SHA256),
    commit: text(record, "commit", problems),
    stableDate: text(record, "stableDate", problems, DATE),
    nextStableDate: text(record, "nextStableDate", problems, DATE),
    checks: checksOf(record, problems),
  };
  if (problems.length > 0) throw new EngineManifestError(folderName, problems);
  return manifest;
}
