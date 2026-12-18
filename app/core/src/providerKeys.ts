// The API keys of the proxy-list import (proxy screen accounts spec D6, 2.7). Each
// key lives in the keychain under proxy-provider/<provider>/api-key. The list says
// set or empty only. One guarded route reads one value (D5).

import { providerApiKeyName, type KeychainStore } from "@antidetect/proxy";
import { notFound } from "./errors.ts";
import type { ProxyProvider } from "./proxyStore.ts";

export interface ProviderKeyDto {
  provider: ProxyProvider;
  set: boolean;
}

const IMPORT_PROVIDERS: readonly ProxyProvider[] = ["iproyal", "webshare", "dataimpulse"];

export function checkImportProvider(provider: string): ProxyProvider {
  const found = IMPORT_PROVIDERS.find((candidate) => candidate === provider);
  if (!found) throw notFound(`proxy provider ${provider} has no import key; use iproyal, webshare or dataimpulse`);
  return found;
}

export class ProviderKeyStore {
  constructor(private readonly keychain: KeychainStore) {}

  async list(): Promise<ProviderKeyDto[]> {
    const rows: ProviderKeyDto[] = [];
    for (const provider of IMPORT_PROVIDERS) rows.push({ provider, set: (await this.read(provider)) !== null });
    return rows;
  }

  async value(provider: string): Promise<string> {
    const value = await this.read(checkImportProvider(provider));
    if (value === null) throw notFound(`the import key of ${provider} is empty`);
    return value;
  }

  async remove(provider: string): Promise<void> {
    await this.keychain.remove(providerApiKeyName(checkImportProvider(provider)));
  }

  private async read(provider: ProxyProvider): Promise<string | null> {
    const value = await this.keychain.get(providerApiKeyName(provider));
    return value !== null && value.length > 0 ? value : null;
  }
}
