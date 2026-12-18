import { describe, expect, it } from "vitest";
import { createIproyalSource, randomSessionKey } from "../src/lease/iproyalSource.ts";
import type { LeaseRequest, SecretReader } from "../src/lease/types.ts";

const PASSWORD = /^base_country-us_session-[A-Za-z0-9]{8}_lifetime-120m$/;

function secretsOf(values: Record<string, string>): SecretReader {
  return { get: async (name) => values[name] ?? null };
}

const secrets = secretsOf({ "iproyal.username": "iruser", "iproyal.password": "base" });
const request: LeaseRequest = { profileId: "p1", country: "US", params: {} };

async function errorOf(promise: Promise<unknown>): Promise<Error> {
  return promise.then(
    () => {
      throw new Error("expected a rejection");
    },
    (caught: unknown) => caught as Error,
  );
}

describe("IPRoyal source", () => {
  it("is a provider source named iproyal", () => {
    const source = createIproyalSource({ secrets });
    expect(source.kind).toBe("provider");
    expect(source.name).toBe("iproyal");
  });

  it("puts the session parameters in the password and none in the username", async () => {
    const source = createIproyalSource({ secrets, now: () => 1_000 });
    const lease = await source.acquire(request);
    expect(lease.password).toMatch(PASSWORD);
    expect(lease.username).toBe("iruser");
    expect(lease).toMatchObject({
      type: "HTTP",
      host: "geo.iproyal.com",
      port: 12321,
      country: "US",
      acquiredAt: 1_000,
      expiresAt: 1_000 + 120 * 60_000,
    });
  });

  it("takes the host, port, type and lifetime options", async () => {
    const source = createIproyalSource({
      secrets,
      host: "gw.example.net",
      port: 9000,
      type: "SOCKS5",
      lifetimeMinutes: 30,
      randomKey: () => "Abc12345",
      now: () => 0,
    });
    const lease = await source.acquire({ profileId: "p1", country: "de", params: {} });
    expect(lease).toMatchObject({ type: "SOCKS5", host: "gw.example.net", port: 9000, country: "DE" });
    expect(lease.password).toBe("base_country-de_session-Abc12345_lifetime-30m");
    expect(lease.expiresAt).toBe(30 * 60_000);
  });

  it("lets request.params.lifetimeMinutes override the option", async () => {
    const source = createIproyalSource({ secrets, lifetimeMinutes: 30, now: () => 0 });
    const lease = await source.acquire({ ...request, params: { lifetimeMinutes: 1440 } });
    expect(lease.password).toMatch(/_lifetime-1440m$/);
    expect(lease.expiresAt).toBe(1440 * 60_000);
  });

  it("refuses a lifetime that is not a whole number of minutes", async () => {
    const source = createIproyalSource({ secrets });
    await expect(source.acquire({ ...request, params: { lifetimeMinutes: "2h" } })).rejects.toThrow(
      /lifetimeMinutes setting is 2h/,
    );
    expect(() => createIproyalSource({ secrets, lifetimeMinutes: 0 })).toThrow(/lifetimeMinutes option/);
  });

  it("renews with a new session key in the same country for every fault", async () => {
    const keys = ["AAAA1111", "BBBB2222", "CCCC3333"];
    const source = createIproyalSource({ secrets, randomKey: () => keys.shift() ?? "ZZZZ9999" });
    const first = await source.acquire({ ...request, country: "FR" });
    const renewed = await source.renew(first, "auth_rejected", request);
    expect(renewed?.country).toBe("FR");
    expect(renewed?.password).toBe("base_country-fr_session-BBBB2222_lifetime-120m");
    const again = await source.renew(renewed!, "expired", request);
    expect(again?.password).toContain("_session-CCCC3333_");
  });

  it("gives a different random session key on each renew by default", async () => {
    const source = createIproyalSource({ secrets });
    const first = await source.acquire(request);
    const renewed = await source.renew(first, "unavailable", request);
    expect(renewed?.password).toMatch(PASSWORD);
    expect(renewed?.password).not.toBe(first.password);
  });

  it("makes a key of 8 letters and digits", () => {
    for (let i = 0; i < 50; i += 1) expect(randomSessionKey()).toMatch(/^[A-Za-z0-9]{8}$/);
  });

  it("refuses a missing country with a message that names the setting", async () => {
    const source = createIproyalSource({ secrets });
    await expect(source.acquire({ profileId: "p1", params: {} })).rejects.toThrow(/country setting is missing/);
  });

  it("refuses a base password that already holds session parameters", async () => {
    for (const stored of ["s3cret_session-abc", "s3cret_lifetime-10m", "s3cret_country-us"]) {
      const source = createIproyalSource({
        secrets: secretsOf({ "iproyal.username": "iruser", "iproyal.password": stored }),
      });
      const error = await errorOf(source.acquire(request));
      expect(error.message).toMatch(/store the base password only/);
      expect(error.message).not.toContain("s3cret");
    }
  });

  it("names a missing secret and never prints a secret value", async () => {
    const noPassword = createIproyalSource({ secrets: secretsOf({ "iproyal.username": "topsecretuser" }) });
    const error = await errorOf(noPassword.acquire(request));
    expect(error.message).toContain("iproyal.password");
    expect(error.message).not.toContain("topsecretuser");
    const noUser = createIproyalSource({ secrets: secretsOf({ "iproyal.password": "topsecretpass" }) });
    const userError = await errorOf(noUser.acquire(request));
    expect(userError.message).toContain("iproyal.username");
    expect(userError.message).not.toContain("topsecretpass");
  });

  it("reads the gateway login of the account option (proxy screen accounts D3)", async () => {
    const values = secretsOf({
      "iproyal.username": "default-user",
      "iproyal.password": "defaultbase",
      "iproyal.mobile.username": "mobile-user",
      "iproyal.mobile.password": "mobilebase",
    });
    const account = { slug: "mobile", label: "Mobile" };
    const lease = await createIproyalSource({ secrets: values, account }).acquire(request);
    expect(lease.username).toBe("mobile-user");
    expect(lease.password).toMatch(/^mobilebase_country-us_/);
    expect((await createIproyalSource({ secrets: values }).acquire(request)).username).toBe("default-user");

    const empty = createIproyalSource({ secrets: secretsOf({ "iproyal.mobile.username": "mobile-user" }), account });
    expect((await errorOf(empty.acquire(request))).message).toMatch(/iproyal\.mobile\.password is not set for account "Mobile"/);
    const tagged = createIproyalSource({
      secrets: secretsOf({ "iproyal.mobile.username": "u", "iproyal.mobile.password": "p_session-x" }),
      account,
    });
    expect((await errorOf(tagged.acquire(request))).message).toMatch(/the secret iproyal\.mobile\.password holds the parameter/);
  });

  it("refuses a randomKey option that does not give 8 letters and digits", async () => {
    const source = createIproyalSource({ secrets, randomKey: () => "short" });
    await expect(source.acquire(request)).rejects.toThrow(/session key must be 8 letters and digits/);
  });
});
