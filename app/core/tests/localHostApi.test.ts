// The Host check of every route (cookie spec A3). A loopback core answers only a
// local host name, so a DNS-rebinding page reads nothing. A core bound beyond
// loopback (ANTIDETECT_HOST) answers the names its workers use.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildHttpApi } from "../src/index.ts";
import { startApiHarness, type ApiHarness } from "./support/coreHarness.ts";

describe("local Host on every route (cookie spec A3)", () => {
  let dir: string;
  let harness: ApiHarness;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "local-host-api-"));
    harness = await startApiHarness(dir);
  });

  afterEach(async () => {
    await harness.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("answers 403 forbidden_host to a foreign Host on GET /api/profiles", async () => {
    for (const host of ["evil.example", "evil.example:4765", "attacker.test:4765"]) {
      const answer = await harness.app.inject({ method: "GET", url: "/api/profiles", headers: { host } });
      expect(answer.statusCode, host).toBe(403);
      expect(answer.json(), host).toMatchObject({ code: "forbidden_host" });
    }
  });

  it("refuses a foreign Host on other routes, an unknown route and a write", async () => {
    const calls = [
      { method: "GET", url: "/api/health" },
      { method: "GET", url: "/api/settings" },
      { method: "GET", url: "/api/no-such-route" },
      { method: "POST", url: "/api/groups", payload: { name: "Rebound" } },
    ] as const;
    for (const call of calls) {
      const answer = await harness.app.inject({ ...call, headers: { host: "evil.example:4765" } });
      expect(answer.statusCode, call.url).toBe(403);
    }
    expect(await harness.api.listGroups()).not.toContainEqual(expect.objectContaining({ name: "Rebound" }));
  });

  it("leaves a CDP route to its own check, so a foreign Host keeps cdp_bad_host", async () => {
    const answer = await harness.app.inject({ method: "GET", url: "/cdp/p1/token/json/version", headers: { host: "evil.example" } });
    expect(answer.json()).toMatchObject({ code: "cdp_bad_host" });
  });

  it("answers localhost, 127.0.0.1 and [::1] with any port", async () => {
    for (const host of ["localhost:4765", "127.0.0.1:4765", "[::1]:4765", "localhost", "127.0.0.1:14775"]) {
      const answer = await harness.app.inject({ method: "GET", url: "/api/profiles", headers: { host } });
      expect(answer.statusCode, host).toBe(200);
    }
  });

  it("checks the served UI as well", async () => {
    const uiDir = join(dir, "ui");
    await mkdir(uiDir);
    await writeFile(join(uiDir, "index.html"), "<!doctype html><title>ui</title>");
    const app = buildHttpApi(harness.api, { uiDir });
    try {
      expect((await app.inject({ method: "GET", url: "/", headers: { host: "evil.example" } })).statusCode).toBe(403);
      expect((await app.inject({ method: "GET", url: "/", headers: { host: "127.0.0.1:4765" } })).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it("answers any Host on a core bound beyond loopback, as the server container", async () => {
    const app = buildHttpApi(harness.api, { bindHost: "0.0.0.0" });
    try {
      const answer = await app.inject({ method: "GET", url: "/api/profiles", headers: { host: "antidetect-core:4765" } });
      expect(answer.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
