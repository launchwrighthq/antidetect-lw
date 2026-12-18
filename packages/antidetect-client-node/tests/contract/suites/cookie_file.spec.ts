// Client.importCookies and Client.exportCookies on a daemon with the fake engine (cookie-import-export
// spec R20). Daemon only, as in the Python suite.

import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "../../../src/client.ts";
import { NotLaunched } from "../../../src/errors.ts";
import type { Cookie } from "../../../src/types/results.ts";
import { rejection } from "../backend.ts";
import type { DaemonTarget } from "../daemon_process.ts";

const EXPIRES = Math.floor(Date.now() / 1000) + 30 * 86400;

function cookieFile(folder: string, name: string): string {
  const path = join(folder, name);
  writeFileSync(path, JSON.stringify([
    { name: "sid", value: "contract-sid", domain: ".example.com", path: "/", httpOnly: true, secure: true, sameSite: "lax", expirationDate: EXPIRES },
    { name: "pref", value: "dark", domain: "shop.example.com", hostOnly: true, expirationDate: EXPIRES },
  ]));
  return path;
}

function names(cookies: Cookie[]): Record<string, boolean> {
  return Object.fromEntries(cookies.map((cookie) => [cookie.name, cookie.httpOnly]));
}

export function cookieFileSuite(daemon: () => DaemonTarget): void {
  describe("cookie_file", () => {
    let client: Client;
    let profileId: string;
    let folder: string;

    beforeEach(async (context) => {
      client = new Client({ baseUrl: daemon().url });
      profileId = await client.createProfile(daemon().deviceId, { name: `cookies-${context.task.id}` });
      folder = mkdtempSync(join(tmpdir(), "antidetect-lw-node-cookies-"));
    });

    afterEach(async () => {
      rmSync(folder, { recursive: true, force: true });
      await client.deleteProfile(profileId);
    });

    it("[cookie_file.import_and_export_on_a_running_profile] import and export on a running profile", async () => {
      const source = cookieFile(folder, "in.json");
      await using session = await client.open(profileId);
      const preview = await client.importCookies(profileId, source, { dryRun: true });
      expect(preview.state).toBe("preview");
      expect(preview.entries.map((entry) => entry.status)).toEqual(["ready", "ready"]);
      expect(names(await session.getCookies())).not.toHaveProperty("sid");

      const report = await client.importCookies(profileId, source);
      expect(report.state).toBe("written");
      expect(report.summary.written).toBe(2);
      expect(JSON.stringify(report)).not.toContain("contract-sid");
      expect(names(await session.getCookies())).toEqual({ sid: true, pref: false });

      const target = join(folder, "out.json");
      const exported = await client.exportCookies(profileId, target);
      expect([exported.path, exported.count]).toEqual([target, 2]);
      expect(new Set(Object.keys(exported.leftOut))).toEqual(new Set(["partitioned", "unrepresentable", "sameSiteLost"]));
      if (process.platform !== "win32") expect(statSync(target).mode & 0o777).toBe(0o600);
      const entries = new Map((JSON.parse(readFileSync(target, "utf8")) as Cookie[]).map((entry) => [entry.name, entry]));
      expect(entries.get("sid")?.httpOnly).toBe(true);
      expect(entries.get("sid")?.value).toBe("contract-sid");

      const netscape = join(folder, "out.txt");
      const summary = await client.exportCookies(profileId, netscape, { format: "netscape", domains: ["shop.example.com"] });
      expect(summary.count).toBe(1);
      expect(readFileSync(netscape, "utf8").startsWith("# Netscape HTTP Cookie File")).toBe(true);
    });

    it("[cookie_file.import_into_a_stopped_profile_waits_for_its_start] import into a stopped profile waits for its start", async () => {
      const source = cookieFile(folder, "in.json");
      const report = await client.importCookies(profileId, source);
      expect(report.state).toBe("pending");
      expect(report.entries.map((entry) => entry.status)).toEqual(["ready", "ready"]);

      const target = join(folder, "out.json");
      expect(await rejection(client.exportCookies(profileId, target))).toBeInstanceOf(NotLaunched);
      expect(existsSync(target)).toBe(false);

      await using session = await client.open(profileId);
      expect(names(await session.getCookies())).toEqual({ sid: true, pref: false });
    });
  });
}
