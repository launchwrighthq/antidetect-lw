// Turns a proxy input of a request into what ProxyStore writes. A profile proxy and a proxy
// rule share it. A provider or script input becomes validated settings.

import { unprocessable } from "./errors.ts";
import type { ProxyAccountStore } from "./proxyAccounts.ts";
import { isSourceInput, refuseStaticGate, sourceConfigFromInput } from "./proxySourceConfig.ts";
import type { ProxyInput, StoredProxyInput } from "./proxyStore.ts";
import type { ProxyScriptStore } from "./scriptStore.ts";

export interface ProxyInputDeps {
  proxyScripts: Pick<ProxyScriptStore, "exists">;
  proxyAccounts: Pick<ProxyAccountStore, "resolve">;
}

// The script and the provider account that the input names must exist.
export function storedProxyInput(proxy: ProxyInput, deps: ProxyInputDeps): StoredProxyInput {
  if (!isSourceInput(proxy)) {
    refuseStaticGate(proxy);
    return proxy;
  }
  const config = sourceConfigFromInput(proxy);
  if (config.scriptId !== undefined && !deps.proxyScripts.exists(config.scriptId)) {
    throw unprocessable(`proxy script ${config.scriptId} does not exist; save the script first`);
  }
  if (config.provider !== undefined) deps.proxyAccounts.resolve(config.provider, config.account);
  return { source: proxy.source, config };
}
