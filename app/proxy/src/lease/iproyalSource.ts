// The built-in IPRoyal mobile source (spec 2.6, D5). The gateway takes the session
// parameters in the password: <base>_country-<cc>_session-<key>_lifetime-<n>m.
// The username carries no parameters. Renew keeps the country and takes a new key.

import { randomInt } from "node:crypto";
import { accountSecretName, DEFAULT_PROVIDER_ACCOUNT, readAccountSecret, type ProviderAccount } from "./providerAccount.ts";
import type { Lease, LeaseRequest, ProxySource, SecretReader } from "./types.ts";

export interface IproyalSourceOptions {
  secrets: SecretReader;
  // The account whose gateway login the source reads. Absent, the Default account.
  account?: ProviderAccount;
  host?: string;
  port?: number;
  lifetimeMinutes?: number;
  type?: "HTTP" | "SOCKS5";
  randomKey?: () => string;
  now?: () => number;
}

const SESSION_PARAMETERS = ["_country-", "_session-", "_lifetime-"] as const;
const KEY_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const KEY_LENGTH = 8;

export function randomSessionKey(): string {
  let key = "";
  for (let i = 0; i < KEY_LENGTH; i += 1) key += KEY_ALPHABET[randomInt(KEY_ALPHABET.length)];
  return key;
}

export function createIproyalSource(options: IproyalSourceOptions): ProxySource {
  const host = options.host ?? "geo.iproyal.com";
  const port = options.port ?? 12321;
  const type = options.type ?? "HTTP";
  const randomKey = options.randomKey ?? randomSessionKey;
  const now = options.now ?? Date.now;
  const defaultLifetime = readLifetime(options.lifetimeMinutes ?? 120, "the lifetimeMinutes option");
  const account = options.account ?? DEFAULT_PROVIDER_ACCOUNT;

  async function lease(country: string | undefined, request: LeaseRequest): Promise<Lease> {
    const code = readCountry(country);
    const minutes = request.params.lifetimeMinutes === undefined
      ? defaultLifetime
      : readLifetime(request.params.lifetimeMinutes, "the lifetimeMinutes setting");
    const username = await readAccountSecret(options.secrets, "iproyal", account, "username");
    const base = readBasePassword(await readAccountSecret(options.secrets, "iproyal", account, "password"), account);
    const key = randomKey();
    if (!/^[A-Za-z0-9]{8}$/.test(key)) {
      throw new Error("iproyal source: the session key must be 8 letters and digits; fix the randomKey option");
    }
    const acquiredAt = now();
    return {
      type,
      host,
      port,
      username,
      password: `${base}_country-${code.toLowerCase()}_session-${key}_lifetime-${minutes}m`,
      country: code.toUpperCase(),
      acquiredAt,
      expiresAt: acquiredAt + minutes * 60_000,
    };
  }

  return {
    kind: "provider",
    name: "iproyal",
    acquire: (request) => lease(request.country, request),
    // Every fault gets a new session key in the same country.
    renew: (current, _fault, request) => lease(current.country ?? request.country, request),
  };
}

function readCountry(country: string | undefined): string {
  if (country === undefined || country.length === 0) {
    throw new Error("iproyal source: the country setting is missing; set an ISO country code such as US");
  }
  if (!/^[A-Za-z]{2}$/.test(country)) {
    throw new Error(`iproyal source: country "${country}" is not a 2-letter ISO code such as US`);
  }
  return country;
}

function readLifetime(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error(`iproyal source: ${label} is ${String(value)}; set a whole number of minutes of 1 or more`);
  }
  return value;
}

function readBasePassword(password: string, account: ProviderAccount): string {
  const found = SESSION_PARAMETERS.find((parameter) => password.includes(parameter));
  if (found !== undefined) {
    const name = accountSecretName("iproyal", account.slug, "password");
    throw new Error(`iproyal source: the secret ${name} holds the parameter ${found}; store the base password only`);
  }
  return password;
}
