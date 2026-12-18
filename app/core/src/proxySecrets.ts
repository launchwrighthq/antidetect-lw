// Named proxy secrets (spec 2026-11-19-programmable-proxy D10, 2.9). A value lives
// in the keychain under proxy-secret/<name>. The list reports only whether a name is
// set. One guarded route reads one value (proxy screen accounts spec D5).

import type { KeychainStore, SecretReader } from "@antidetect/proxy";
import { unprocessable } from "./errors.ts";

export interface ProxySecretDto {
  name: string;
  set: boolean;
  // The names of the saved scripts whose meta.secrets list the name.
  usedBy: string[];
}

// The names the built-in IPRoyal and Webshare sources read (spec 2.6), and the
// IPRoyal API token of the country list (spec A2).
export const BUILT_IN_SECRET_NAMES: readonly string[] = [
  "iproyal.username",
  "iproyal.password",
  "iproyal.apiToken",
  "webshare.apiKey",
];

const NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/;

function secretKey(name: string): string {
  return `proxy-secret/${name}`;
}

export function checkSecretName(name: string): string {
  if (!NAME_PATTERN.test(name)) {
    throw unprocessable(
      `secret name ${JSON.stringify(name)} is not valid; use a letter, then up to 63 letters, digits, "_", "." or "-"`,
    );
  }
  return name;
}

export class ProxySecretStore {
  constructor(private readonly keychain: KeychainStore) {}

  // The built-in names first, then the declared names in the order given.
  // declared maps a secret name to the names of the scripts that read it.
  async list(declared: ReadonlyMap<string, readonly string[]>): Promise<ProxySecretDto[]> {
    const names = [...new Set([...BUILT_IN_SECRET_NAMES, ...declared.keys()])];
    const rows: ProxySecretDto[] = [];
    for (const name of names) {
      rows.push({ name, set: await this.isSet(name), usedBy: [...(declared.get(name) ?? [])] });
    }
    return rows;
  }

  async isSet(name: string): Promise<boolean> {
    return (await this.value(name)) !== null;
  }

  // The stored value, or null when the name is empty.
  async value(name: string): Promise<string | null> {
    const value = await this.keychain.get(secretKey(name));
    return value !== null && value.length > 0 ? value : null;
  }

  async set(name: string, value: unknown): Promise<void> {
    checkSecretName(name);
    if (typeof value !== "string" || value.length === 0) {
      throw unprocessable(`the value of secret ${name} is empty or not a string; send { "value": "<text>" }`);
    }
    await this.keychain.set(secretKey(name), value);
  }

  async remove(name: string): Promise<void> {
    await this.keychain.remove(secretKey(checkSecretName(name)));
  }

  reader(): SecretReader {
    return { get: (name) => this.keychain.get(secretKey(name)) };
  }
}
