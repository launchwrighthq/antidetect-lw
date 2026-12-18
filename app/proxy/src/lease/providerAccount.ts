// The provider account of a built-in source (proxy screen accounts spec D2, 2.3).
// The Default account reads the names <provider>.<field>. An added account with
// slug s reads <provider>.<s>.<field>, so the stored Default values need no migration.

import type { SecretReader } from "./types.ts";

export type AccountProvider = "iproyal" | "webshare";

export interface ProviderAccount {
  slug: string;
  label: string;
}

export const DEFAULT_ACCOUNT_SLUG = "default";
// The slug of an added account. It holds no dot, so it cannot split a secret name.
export const ACCOUNT_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;
export const DEFAULT_PROVIDER_ACCOUNT: ProviderAccount = { slug: DEFAULT_ACCOUNT_SLUG, label: "Default" };

// The secret fields of each provider, in the order a list shows them.
export const PROVIDER_ACCOUNT_FIELDS: Readonly<Record<AccountProvider, readonly string[]>> = {
  webshare: ["apiKey"],
  iproyal: ["username", "password", "apiToken"],
};

export function accountSecretName(provider: AccountProvider, slug: string, field: string): string {
  return slug === DEFAULT_ACCOUNT_SLUG ? `${provider}.${field}` : `${provider}.${slug}.${field}`;
}

export function accountSecretNames(provider: AccountProvider, slug: string): string[] {
  return PROVIDER_ACCOUNT_FIELDS[provider].map((field) => accountSecretName(provider, slug, field));
}

// The value of one field of an account. An empty value fails with the name and the label.
export async function readAccountSecret(
  secrets: SecretReader,
  provider: AccountProvider,
  account: ProviderAccount,
  field: string,
): Promise<string> {
  const name = accountSecretName(provider, account.slug, field);
  const value = await secrets.get(name);
  if (value === null || value.length === 0) {
    throw new Error(
      `${provider} source: the secret ${name} is not set for account "${account.label}"; store it in Proxy, Config before you use this source`,
    );
  }
  return value;
}
