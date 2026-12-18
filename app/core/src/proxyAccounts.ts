// Provider accounts (proxy screen accounts spec D2, 2.3). An added account is a row
// of proxy_accounts. The Default account of each provider has no row and reads the
// names of before accounts existed. A value stays in the keychain, never in the row.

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

export interface ProxyAccountDto {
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

  async rename(id: string, body: unknown): Promise<ProxyAccountDto> {
    const row = this.requireRow(id);
    const label = checkLabel(bodyOf(body, "{ label }").label);
    this.db.prepare("UPDATE proxy_accounts SET label = ? WHERE id = ?").run(label, id);
    return this.dto(row.provider, { ...row, label }, this.profileCounts());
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
    const builtin = ACCOUNT_PROVIDERS.find((provider) => defaultAccountId(provider) === id);
    if (builtin) builtinRefusal(id);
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
    };
  }
}
