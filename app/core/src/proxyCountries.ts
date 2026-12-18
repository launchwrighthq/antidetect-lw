// The exit countries a provider or script proxy can lease (programmable proxy spec
// A2). Webshare answers from the address list of the account in the query. IPRoyal
// answers from its residential API when the account's API token is set. A script with
// the IPRoyal gateway in meta.upstreamHosts reads the list of the Default account.
// Every other case answers countries null, and the UI then offers every country with the note.

import {
  accountSecretName,
  DEFAULT_PROVIDER_ACCOUNT,
  listIproyalCountries,
  listWebshareCountries,
  type JsonHttpClient,
  type ProviderAccount,
  type SecretReader,
} from "@antidetect/proxy";
import { badRequest, HttpError } from "./errors.ts";
import type { LeaseProvider } from "./proxySourceConfig.ts";
import type { ProxyScriptStore } from "./scriptStore.ts";

export interface ProxyCountriesDto {
  countries: string[] | null;
  note: string | null;
}

export interface ProxyCountriesQuery {
  provider?: string;
  // The slug of a provider account. Absent means the Default account.
  account?: string;
  script?: string;
}

export interface ProxyCountryDeps {
  secrets: SecretReader;
  http: JsonHttpClient;
  scripts: ProxyScriptStore;
  account: (provider: LeaseProvider, slug: string | undefined) => ProviderAccount;
}

const IPROYAL_GATEWAY = "geo.iproyal.com";

export class ProxyCountryService {
  constructor(private readonly deps: ProxyCountryDeps) {}

  async list(query: ProxyCountriesQuery): Promise<ProxyCountriesDto> {
    if (query.provider === "iproyal") return this.iproyal(this.deps.account("iproyal", query.account));
    if (query.provider === "webshare") return this.webshare(this.deps.account("webshare", query.account));
    if (query.provider !== undefined) {
      throw badRequest(`provider ${query.provider} has no country list; use iproyal or webshare`);
    }
    if (query.script !== undefined) return this.script(query.script);
    throw badRequest("name a provider or a script: ?provider=iproyal, ?provider=webshare or ?script=<id>");
  }

  private async iproyal(account: ProviderAccount): Promise<ProxyCountriesDto> {
    const name = accountSecretName("iproyal", account.slug, "apiToken");
    const token = await this.deps.secrets.get(name);
    if (token === null || token.length === 0) {
      return {
        countries: null,
        note: `Set the secret ${name} in Proxy, Config to list only the countries IPRoyal serves.`,
      };
    }
    return { countries: await upstream("IPRoyal", listIproyalCountries(this.deps.http, token)), note: null };
  }

  private async webshare(account: ProviderAccount): Promise<ProxyCountriesDto> {
    const name = accountSecretName("webshare", account.slug, "apiKey");
    const key = await this.deps.secrets.get(name);
    if (key === null || key.length === 0) {
      return { countries: null, note: `Set the secret ${name} in Proxy, Config to list your Webshare countries.` };
    }
    const countries = await upstream("Webshare", listWebshareCountries({ secrets: this.deps.secrets, http: this.deps.http, account }));
    return { countries, note: countries.length === 0 ? "The Webshare account holds no valid address." : null };
  }

  private script(id: string): Promise<ProxyCountriesDto> {
    const hosts = this.deps.scripts.get(id).meta?.upstreamHosts ?? [];
    if (hosts.includes(IPROYAL_GATEWAY)) return this.iproyal(DEFAULT_PROVIDER_ACCOUNT);
    return Promise.resolve({ countries: null, note: "This script names no provider with a country list." });
  }
}

// A provider fault is a 502 that names the provider, so the UI can show it under the field.
async function upstream<T>(provider: string, call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : String(caught);
    throw new HttpError(502, `${provider} country list: ${message}`, { cause: caught });
  }
}
