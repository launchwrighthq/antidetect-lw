// The proxies that a profile, a tab or a domain rule takes. A password and the params of a script
// stay out of inspect and of String(proxy).

export type StaticProxyType = "HTTP" | "HTTPS" | "SOCKS5";

export interface ProxyOptions {
  type: StaticProxyType;
  host: string;
  port: number;
  username?: string;
  password?: string;
}

export class Proxy {
  readonly type: StaticProxyType;
  readonly host: string;
  readonly port: number;
  readonly username: string | null;
  readonly #password: string | null;

  constructor(options: ProxyOptions) {
    this.type = options.type;
    this.host = options.host;
    this.port = options.port;
    this.username = options.username ?? null;
    this.#password = options.password ?? null;
  }

  get password(): string | null {
    return this.#password;
  }

  /** The proxy body of POST /api/profiles and of the proxy tools. */
  toJson(): Record<string, unknown> {
    const body: Record<string, unknown> = { type: this.type, host: this.host, port: this.port };
    if (this.username !== null) body.username = this.username;
    if (this.#password !== null) body.password = this.#password;
    return body;
  }

  toString(): string {
    return `Proxy(${this.type} ${this.host}:${this.port})`;
  }
}

export type ProxyProviderId = "iproyal" | "webshare";

export interface ProviderProxyOptions {
  provider: ProxyProviderId;
  /** A two-letter country code, such as US. */
  country: string;
  account?: string;
  lifetimeMinutes?: number;
}

/** A lease from a provider account that the core holds. */
export class ProviderProxy {
  readonly provider: ProxyProviderId;
  readonly country: string;
  readonly account: string | null;
  readonly lifetimeMinutes: number | null;

  constructor(options: ProviderProxyOptions) {
    this.provider = options.provider;
    this.country = options.country;
    this.account = options.account ?? null;
    this.lifetimeMinutes = options.lifetimeMinutes ?? null;
  }

  toJson(): Record<string, unknown> {
    const body: Record<string, unknown> = { source: "provider", provider: this.provider, country: this.country };
    if (this.account !== null) body.account = this.account;
    if (this.lifetimeMinutes !== null) body.lifetimeMinutes = this.lifetimeMinutes;
    return body;
  }

  toString(): string {
    return `ProviderProxy(${this.provider} ${this.country})`;
  }
}

export interface ScriptProxyOptions {
  scriptId: string;
  country?: string;
  params?: Record<string, unknown>;
}

/** A proxy script of the core. */
export class ScriptProxy {
  readonly scriptId: string;
  readonly country: string | null;
  readonly #params: Record<string, unknown> | null;

  constructor(options: ScriptProxyOptions) {
    this.scriptId = options.scriptId;
    this.country = options.country ?? null;
    this.#params = options.params ?? null;
  }

  get params(): Record<string, unknown> | null {
    return this.#params;
  }

  toJson(): Record<string, unknown> {
    const body: Record<string, unknown> = { source: "script", scriptId: this.scriptId };
    if (this.country !== null) body.country = this.country;
    if (this.#params !== null) body.params = { ...this.#params };
    return body;
  }

  toString(): string {
    return `ScriptProxy(${this.scriptId})`;
  }
}

/** A string is a proxy line, such as http://user:pass@host:port or host:port. */
export type ProxyInput = string | Proxy | ProviderProxy | ScriptProxy;

/** The proxy argument of a tool. The error names the type only: the value can hold a login. */
export function proxyArgument(proxy: ProxyInput): string | Record<string, unknown> {
  if (typeof proxy === "string") return proxy;
  if (proxy instanceof Proxy || proxy instanceof ProviderProxy || proxy instanceof ScriptProxy) return proxy.toJson();
  throw new TypeError(`proxy is a proxy line, a Proxy, a ProviderProxy or a ScriptProxy, not ${typeof proxy}`);
}
