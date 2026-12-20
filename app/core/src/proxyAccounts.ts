// Provider accounts (proxy screen accounts spec D2, 2.3). An added account is a row
// of proxy_accounts. The Default account of each provider has no row and reads the
// names of before accounts existed. A value stays in the keychain, never in the row.
// The lease settings of every account, the Default account included, are rows of
// proxy_account_settings keyed by provider and slug.

import { randomUUID } from "node:crypto";
import type { Db } from "@antidetect/profiles";
import {
  ACCOUNT_SLUG_PATTERN,
  accountSecretNames,
  DEFAULT_ACCOUNT_SLUG,
  DEFAULT_PROVIDER_ACCOUNT,
  type AccountProvider,
  type ProviderAccount,
} from "@antidetect/proxy";
import { conflict, notFound, unprocessable } from "./errors.ts";
import type { ProxySecretStore } from "./proxySecrets.ts";

export type AccountAssignment = "random" | "unique";
export type AccountOnFault = "same" | "next";

export interface AccountLeaseSettings {
  assignment: AccountAssignment;
  maxProfilesPerAddress: number;
  onFault: AccountOnFault;
  // null inherits leaseLaunchRecovery of the core settings.
  launchRecovery: boolean | null;
}

export interface ProxyAccountDto extends AccountLeaseSettings {
  id: string;
  provider: AccountProvider;
  slug: string;
  label: string;
  builtin: boolean;
  profileCount: number;
  secrets: { name: string; set: boolean }[];
}

export interface ProxyAccountRow {
  id: string;
  provider: AccountProvider;
  slug: string;
  label: string;
  created_at: string;
}

// The order of the list: Webshare first, then IPRoyal.
export const ACCOUNT_PROVIDERS: readonly AccountProvider[] = ["webshare", "iproyal"];
export const ACCOUNT_LABEL_MAX = 64;
const SELECT_ROWS = "SELECT id, provider, slug, label, created_at FROM proxy_accounts";
export const MAX_PROFILES_PER_ADDRESS = 100;
const PATCH_SHAPE = "one or more of { label, assignment, maxProfilesPerAddress, onFault, launchRecovery }";

// A null onFault reads "same" under unique assignment and "next" under random.
interface StoredLeaseSettings {
  assignment: AccountAssignment;
  maxPerAddress: number;
  onFault: AccountOnFault | null;
  launchRecovery: boolean | null;
}

interface SettingsRow {
  assignment: AccountAssignment;
  max_per_address: number;
  on_fault: AccountOnFault | null;
  launch_recovery: number | null;
}

export function booleanColumn(value: boolean | null): number | null {
  return value === null ? null : value ? 1 : 0;
}

const NO_SETTINGS_ROW: StoredLeaseSettings = { assignment: "random", maxPerAddress: 1, onFault: null, launchRecovery: null };

// The live profiles whose provider proxy, or a proxy rule of theirs, names each account. An
// absent account is Default.
// A profile in the trash does not count: after a restore its lease fails with the missing
// slug, and the editor offers the Account select to move it.
const PROFILE_COUNTS = `SELECT json_extract(x.source_json, '$.provider') AS provider,
  COALESCE(json_extract(x.source_json, '$.account'), '${DEFAULT_ACCOUNT_SLUG}') AS slug, COUNT(DISTINCT p.id) AS count
  FROM profiles p JOIN proxies x
    ON x.id = p.proxy_id OR x.id IN (SELECT r.proxy_id FROM proxy_rules r WHERE r.profile_id = p.id)
  WHERE x.source = 'provider' AND p.deleted_at IS NULL GROUP BY 1, 2`;

export function defaultAccountId(provider: AccountProvider): string {
  return `default-${provider}`;
}

export function isAccountProvider(value: unknown): value is AccountProvider {
  return value === "iproyal" || value === "webshare";
}

export function checkAccountSlug(slug: unknown): string {
  if (typeof slug !== "string" || !ACCOUNT_SLUG_PATTERN.test(slug) || slug === DEFAULT_ACCOUNT_SLUG) {
    throw unprocessable(
      `account slug ${JSON.stringify(slug)} is not valid; use a lower-case letter or digit, then up to 31 lower-case letters, digits or "-", and not "default"`,
    );
  }
  return slug;
}

function checkLabel(label: unknown): string {
  const text = typeof label === "string" ? label.trim() : "";
  if (text.length === 0 || text.length > ACCOUNT_LABEL_MAX) {
    throw unprocessable(`account label ${JSON.stringify(label)} is not valid; send 1 to ${ACCOUNT_LABEL_MAX} characters`);
  }
  return text;
}

function bodyOf(body: unknown, shape: string): Record<string, unknown> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw unprocessable(`the account body is not an object; send ${shape}`);
  }
  return body as Record<string, unknown>;
}

function invalidAccountSetting(setting: string, message: string): never {
  throw unprocessable(message, { code: "invalid_setting", fields: { setting } });
}

function readAssignment(provider: AccountProvider, value: unknown): AccountAssignment {
  if (value !== "random" && value !== "unique") {
    invalidAccountSetting("assignment", `assignment ${JSON.stringify(value)} is not valid; send "random" or "unique"`);
  }
  if (value === "unique" && provider !== "webshare") {
    invalidAccountSetting(
      "assignment",
      `assignment "unique" applies to a Webshare account only; ${provider} builds each session on a gateway, so the core has no address list to divide. Send "random"`,
    );
  }
  return value;
}

function readMaxPerAddress(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_PROFILES_PER_ADDRESS) {
    invalidAccountSetting(
      "maxProfilesPerAddress",
      `maxProfilesPerAddress ${JSON.stringify(value)} is not valid; send a whole number from 1 to ${MAX_PROFILES_PER_ADDRESS}`,
    );
  }
  return value;
}

function readOnFault(value: unknown): AccountOnFault | null {
  if (value !== null && value !== "same" && value !== "next") {
    invalidAccountSetting("onFault", `onFault ${JSON.stringify(value)} is not valid; send "same", "next", or null for the default of the assignment`);
  }
  return value;
}

function readLaunchRecovery(value: unknown): boolean | null {
  if (value !== null && typeof value !== "boolean") {
    invalidAccountSetting(
      "launchRecovery",
      `launchRecovery ${JSON.stringify(value)} is not valid; send true, false, or null to inherit the core setting`,
    );
  }
  return value;
}

// The settings after a PATCH body, or null when the body names none of them.
function patchedSettings(provider: AccountProvider, input: Record<string, unknown>, stored: StoredLeaseSettings): StoredLeaseSettings | null {
  const named = [input.assignment, input.maxProfilesPerAddress, input.onFault, input.launchRecovery];
  if (named.every((value) => value === undefined)) return null;
  return {
    assignment: input.assignment === undefined ? stored.assignment : readAssignment(provider, input.assignment),
    maxPerAddress: input.maxProfilesPerAddress === undefined ? stored.maxPerAddress : readMaxPerAddress(input.maxProfilesPerAddress),
    onFault: input.onFault === undefined ? stored.onFault : readOnFault(input.onFault),
    launchRecovery: input.launchRecovery === undefined ? stored.launchRecovery : readLaunchRecovery(input.launchRecovery),
  };
}

function effectiveSettings(stored: StoredLeaseSettings): AccountLeaseSettings {
  return {
    assignment: stored.assignment,
    maxProfilesPerAddress: stored.maxPerAddress,
    onFault: stored.onFault ?? (stored.assignment === "unique" ? "same" : "next"),
    launchRecovery: stored.launchRecovery,
  };
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === "SQLITE_CONSTRAINT_UNIQUE";
}

function builtinRefusal(id: string): never {
  throw conflict(`account ${id} is the Default account; it cannot be renamed or removed`, { code: "account_builtin" });
}

export class ProxyAccountStore {
  constructor(
    private readonly db: Db,
    private readonly secrets: ProxySecretStore,
  ) {}

  rows(): ProxyAccountRow[] {
    return this.db.prepare(`${SELECT_ROWS} ORDER BY created_at, id`).all() as ProxyAccountRow[];
  }

  // Per provider: Default first, then the added accounts by creation time.
  async list(): Promise<ProxyAccountDto[]> {
    const counts = this.profileCounts();
    const rows = this.rows();
    const accounts: ProxyAccountDto[] = [];
    for (const provider of ACCOUNT_PROVIDERS) {
      accounts.push(await this.dto(provider, null, counts));
      for (const row of rows.filter((candidate) => candidate.provider === provider)) {
        accounts.push(await this.dto(provider, row, counts));
      }
    }
    return accounts;
  }

  async create(body: unknown): Promise<ProxyAccountDto> {
    const input = bodyOf(body, "{ provider, label, slug }");
    if (!isAccountProvider(input.provider)) {
      throw unprocessable(`provider ${JSON.stringify(input.provider)} has no accounts; use "webshare" or "iproyal"`);
    }
    const label = checkLabel(input.label);
    const slug = checkAccountSlug(input.slug);
    const row: ProxyAccountRow = {
      id: `account-${randomUUID()}`,
      provider: input.provider,
      slug,
      label,
      created_at: new Date().toISOString(),
    };
    try {
      this.db
        .prepare("INSERT INTO proxy_accounts (id, provider, slug, label, created_at) VALUES (@id, @provider, @slug, @label, @created_at)")
        .run(row);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw conflict(`a ${row.provider} account with slug ${slug} exists; pick another slug`, { code: "slug_taken", cause: error });
    }
    return this.dto(row.provider, row, this.profileCounts());
  }

  // The Default account takes the lease settings and refuses a label.
  async update(id: string, body: unknown): Promise<ProxyAccountDto> {
    const input = bodyOf(body, PATCH_SHAPE);
    const builtin = this.builtinProvider(id);
    if (builtin && input.label !== undefined) builtinRefusal(id);
    const row = builtin ? null : this.findRow(id);
    const provider = builtin ?? row!.provider;
    const slug = row?.slug ?? DEFAULT_ACCOUNT_SLUG;
    const label = input.label === undefined ? undefined : checkLabel(input.label);
    const settings = patchedSettings(provider, input, this.storedSettings(provider, slug));
    if (label === undefined && settings === null) {
      throw unprocessable(`the account body names no field to change; send ${PATCH_SHAPE}`);
    }
    this.db.transaction(() => {
      if (label !== undefined) this.db.prepare("UPDATE proxy_accounts SET label = ? WHERE id = ?").run(label, id);
      if (settings !== null) this.saveSettings(provider, slug, settings);
    })();
    return this.dto(provider, row && label !== undefined ? { ...row, label } : row, this.profileCounts());
  }

  // No row reads random, 1 and the onFault of the assignment. An absent slug is Default.
  leaseSettings(provider: AccountProvider, slug: string | undefined): AccountLeaseSettings {
    return effectiveSettings(this.storedSettings(provider, slug ?? DEFAULT_ACCOUNT_SLUG));
  }

  // The provider and account of an account id, Default included.
  byId(id: string): { provider: AccountProvider; account: ProviderAccount } {
    const builtin = this.builtinProvider(id);
    if (builtin) return { provider: builtin, account: DEFAULT_PROVIDER_ACCOUNT };
    const row = this.findRow(id);
    return { provider: row.provider, account: { slug: row.slug, label: row.label } };
  }

  private storedSettings(provider: AccountProvider, slug: string): StoredLeaseSettings {
    const row = this.db
      .prepare("SELECT assignment, max_per_address, on_fault, launch_recovery FROM proxy_account_settings WHERE provider = ? AND slug = ?")
      .get(provider, slug) as SettingsRow | undefined;
    if (!row) return NO_SETTINGS_ROW;
    const launchRecovery = row.launch_recovery === null ? null : row.launch_recovery === 1;
    return { assignment: row.assignment, maxPerAddress: row.max_per_address, onFault: row.on_fault, launchRecovery };
  }

  private saveSettings(provider: AccountProvider, slug: string, settings: StoredLeaseSettings): void {
    this.db
      .prepare(
        `INSERT INTO proxy_account_settings (provider, slug, assignment, max_per_address, on_fault, launch_recovery) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (provider, slug) DO UPDATE SET assignment = excluded.assignment,
           max_per_address = excluded.max_per_address, on_fault = excluded.on_fault, launch_recovery = excluded.launch_recovery`,
      )
      .run(provider, slug, settings.assignment, settings.maxPerAddress, settings.onFault, booleanColumn(settings.launchRecovery));
  }

  // Refused while a profile names the account. The in-use check and the row delete run in
  // one synchronous transaction, so no profile save lands between them. The values go after.
  async remove(id: string): Promise<void> {
    const row = this.db.transaction(() => {
      const found = this.requireRow(id);
      const profiles = this.profileCounts().get(`${found.provider}/${found.slug}`) ?? 0;
      if (profiles > 0) {
        throw conflict(`account ${found.label} is the proxy account of ${profiles} profiles; move them to another account first`, {
          code: "account_in_use",
          fields: { profiles },
        });
      }
      this.db.prepare("DELETE FROM proxy_accounts WHERE id = ?").run(id);
      this.db.prepare("DELETE FROM proxy_account_settings WHERE provider = ? AND slug = ?").run(found.provider, found.slug);
      return found;
    })();
    await this.removeValues(row);
  }

  private async removeValues(row: ProxyAccountRow): Promise<void> {
    const left: string[] = [];
    let cause: unknown;
    for (const name of accountSecretNames(row.provider, row.slug)) {
      try {
        await this.secrets.remove(name);
      } catch (error) {
        left.push(name);
        cause ??= error;
      }
    }
    if (left.length > 0) {
      throw new Error(`account ${row.label} is removed, but the keychain still holds ${left.join(", ")}: ${String(cause)}`, { cause });
    }
  }

  // The account a provider source names. An absent slug is Default.
  resolve(provider: AccountProvider, slug: string | undefined): ProviderAccount {
    if (slug === undefined || slug === DEFAULT_ACCOUNT_SLUG) return DEFAULT_PROVIDER_ACCOUNT;
    const row = this.db.prepare(`${SELECT_ROWS} WHERE provider = ? AND slug = ?`).get(provider, slug) as ProxyAccountRow | undefined;
    if (!row) {
      throw unprocessable(`the ${provider} account ${slug} does not exist; pick an account in the profile's proxy settings`);
    }
    return { slug: row.slug, label: row.label };
  }

  // Every secret name of every account, Default included.
  secretNames(): string[] {
    const defaults = ACCOUNT_PROVIDERS.flatMap((provider) => accountSecretNames(provider, DEFAULT_ACCOUNT_SLUG));
    return [...defaults, ...this.rows().flatMap((row) => accountSecretNames(row.provider, row.slug))];
  }

  private requireRow(id: string): ProxyAccountRow {
    if (this.builtinProvider(id)) builtinRefusal(id);
    return this.findRow(id);
  }

  private builtinProvider(id: string): AccountProvider | undefined {
    return ACCOUNT_PROVIDERS.find((provider) => defaultAccountId(provider) === id);
  }

  private findRow(id: string): ProxyAccountRow {
    const row = this.db.prepare(`${SELECT_ROWS} WHERE id = ?`).get(id) as ProxyAccountRow | undefined;
    if (!row) throw notFound(`proxy account ${id} does not exist`);
    return row;
  }

  private profileCounts(): Map<string, number> {
    const rows = this.db.prepare(PROFILE_COUNTS).all() as { provider: string | null; slug: string; count: number }[];
    return new Map(rows.map((row) => [`${row.provider}/${row.slug}`, row.count]));
  }

  private async dto(provider: AccountProvider, row: ProxyAccountRow | null, counts: Map<string, number>): Promise<ProxyAccountDto> {
    const slug = row?.slug ?? DEFAULT_ACCOUNT_SLUG;
    const secrets: ProxyAccountDto["secrets"] = [];
    for (const name of accountSecretNames(provider, slug)) secrets.push({ name, set: await this.secrets.isSet(name) });
    return {
      id: row?.id ?? defaultAccountId(provider),
      provider,
      slug,
      label: row?.label ?? DEFAULT_PROVIDER_ACCOUNT.label,
      builtin: row === null,
      profileCount: counts.get(`${provider}/${slug}`) ?? 0,
      secrets,
      ...this.leaseSettings(provider, slug),
    };
  }
}
