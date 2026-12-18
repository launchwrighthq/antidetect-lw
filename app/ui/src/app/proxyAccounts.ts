// Provider accounts on the UI side (proxy screen spec 2.3, D2, D3). The core owns the rules; the
// UI checks the same slug and label rules before a request and names the secrets of an account.

import type { LeaseProvider, ProxyAccountDto } from "../api/types.ts";

export const DEFAULT_ACCOUNT = "default";

// Webshare first, then IPRoyal, the order of GET /api/proxy-accounts.
export const ACCOUNT_PROVIDERS: readonly LeaseProvider[] = ["webshare", "iproyal"];

export const ACCOUNT_PROVIDER_LABELS: Record<LeaseProvider, string> = {
  webshare: "Webshare",
  iproyal: "IPRoyal",
};

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,31}$/;

export function slugFromLabel(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 32)
    .replace(/-+$/, "");
}

export function slugError(slug: string, taken: readonly string[]): string | null {
  if (!SLUG_PATTERN.test(slug)) return "Use 1 to 32 lowercase letters, digits and hyphens, starting with a letter or digit.";
  if (slug === DEFAULT_ACCOUNT) return "The slug default belongs to the Default account.";
  return taken.includes(slug) ? `An account of this provider already has the slug ${slug}.` : null;
}

export function labelError(label: string): string | null {
  const length = label.trim().length;
  return length >= 1 && length <= 64 ? null : "Use 1 to 64 characters.";
}

// The secret names a lease of the account reads. iproyal.apiToken lists countries only.
export function leaseSecretNames(provider: LeaseProvider, slug: string): string[] {
  const fields = provider === "webshare" ? ["apiKey"] : ["username", "password"];
  return fields.map((field) => (slug === DEFAULT_ACCOUNT ? `${provider}.${field}` : `${provider}.${slug}.${field}`));
}

export function accountsOf(accounts: readonly ProxyAccountDto[], provider: LeaseProvider): ProxyAccountDto[] {
  return accounts.filter((account) => account.provider === provider);
}
