// The pool use of a Webshare account: per country, the listed addresses, how many have a
// holder and how many sit below the holder cap. Each call reads the live provider list, so
// the account list route stays a database read.

import { accountSecretName, listWebshareAddresses, type JsonHttpClient, type SecretReader } from "@antidetect/proxy";
import { HttpError, unprocessable } from "./errors.ts";
import type { ProxyAccountStore } from "./proxyAccounts.ts";

export interface AccountPoolCountry {
  country: string;
  addresses: number;
  held: number;
  free: number;
}

export interface AccountPoolDto {
  accountId: string;
  provider: "webshare";
  maxProfilesPerAddress: number;
  countries: AccountPoolCountry[];
}

export interface AccountPoolDeps {
  accounts: ProxyAccountStore;
  secrets: SecretReader;
  http: JsonHttpClient;
  baseUrl?: string;
}

export class AccountPool {
  constructor(private readonly deps: AccountPoolDeps) {}

  // holderCounts is keyed `${host}:${port}` across every account, because sites link accounts by IP.
  async pool(id: string, holderCounts: () => Map<string, number>): Promise<AccountPoolDto> {
    const { provider, account } = this.deps.accounts.byId(id);
    if (provider !== "webshare") {
      throw unprocessable(`account ${id} is a ${provider} account; the pool lists the addresses of a Webshare account only`);
    }
    const keyName = accountSecretName(provider, account.slug, "apiKey");
    const key = await this.deps.secrets.get(keyName);
    if (key === null || key.length === 0) {
      throw unprocessable(`the secret ${keyName} of account "${account.label}" is not set; store it in Proxy, Config to read the pool`);
    }
    const cap = this.deps.accounts.leaseSettings(provider, account.slug).maxProfilesPerAddress;
    const listOptions = { secrets: this.deps.secrets, http: this.deps.http, account, ...(this.deps.baseUrl ? { baseUrl: this.deps.baseUrl } : {}) };
    let addresses: Awaited<ReturnType<typeof listWebshareAddresses>>;
    try {
      addresses = await listWebshareAddresses(listOptions);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught);
      throw new HttpError(502, `Webshare address list: ${message}`, { cause: caught });
    }
    const counts = holderCounts();
    const byCountry = new Map<string, AccountPoolCountry>();
    for (const address of addresses) {
      const row = byCountry.get(address.country) ?? { country: address.country, addresses: 0, held: 0, free: 0 };
      const holders = counts.get(`${address.host}:${address.port}`) ?? 0;
      row.addresses += 1;
      if (holders > 0) row.held += 1;
      if (holders < cap) row.free += 1;
      byCountry.set(address.country, row);
    }
    const countries = [...byCountry.values()].sort((a, b) => a.country.localeCompare(b.country));
    return { accountId: id, provider, maxProfilesPerAddress: cap, countries };
  }
}
