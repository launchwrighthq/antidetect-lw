// Client.open and Client.openEphemeral on a real daemon with the fake engine (python-client spec
// D4, R3). Daemon only: the fake has no profile folder and no tile status.

import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Client } from "../../../src/client.ts";
import { AntidetectError } from "../../../src/errors.ts";
import { rejection } from "../backend.ts";
import type { DaemonTarget } from "../daemon_process.ts";

interface Summary {
  id: string;
  name: string;
  ephemeral?: boolean;
  tileStatus?: string;
}

interface Detail {
  deviceProfileId: string;
  device: { formFactor: string };
}

async function summaries(url: string): Promise<Map<string, Summary>> {
  const response = await fetch(`${url}/api/profiles`, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`GET /api/profiles answered ${response.status}`);
  return new Map(((await response.json()) as Summary[]).map((summary) => [summary.id, summary]));
}

async function send(method: string, url: string, body?: unknown): Promise<unknown> {
  const response = await fetch(url, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${url} answered ${response.status}: ${text}`);
  return text ? JSON.parse(text) : null;
}

export function ephemeralDaemonSuite(daemon: () => DaemonTarget): void {
  describe("ephemeral_daemon", () => {
    it("[ephemeral_daemon.close_deletes_the_ephemeral_profile_and_its_folder] close deletes the ephemeral profile and its folder", async () => {
      const target = daemon();
      const client = new Client({ baseUrl: target.url });
      const session = await client.openEphemeral({ deviceId: target.deviceId });
      const summary = (await summaries(target.url)).get(session.profileId);
      expect(session.ephemeral).toBe(true);
      expect(summary?.ephemeral).toBe(true);
      expect(summary?.name.startsWith("ephemeral-")).toBe(true);
      const folder = target.dataDir === null ? null : join(target.dataDir, "user-data", session.profileId);
      if (folder !== null) expect(statSync(folder).isDirectory()).toBe(true);

      await session.close();

      expect((await summaries(target.url)).has(session.profileId)).toBe(false);
      if (folder !== null) expect(existsSync(folder)).toBe(false);
      const refused = await rejection(client.open(session.profileId));
      expect(refused).toBeInstanceOf(AntidetectError);
      expect(refused.code).toBe("not_found");
    });

    it("[ephemeral_daemon.close_keeps_a_saved_profile] close keeps a saved profile", async () => {
      const target = daemon();
      const created = (await send("POST", `${target.url}/api/profiles`, { name: "contract-node-saved", deviceProfileId: target.deviceId })) as { id: string };
      try {
        const client = new Client({ baseUrl: target.url });
        {
          await using session = await client.open(created.id);
          expect(session.ephemeral).toBe(false);
          expect((await session.navigate("https://example.com/")).url).toBe("https://example.com/");
        }
        expect(["running", "paused"]).not.toContain((await summaries(target.url)).get(created.id)?.tileStatus);
      } finally {
        await send("DELETE", `${target.url}/api/profiles/${created.id}`);
      }
    });

    it("[ephemeral_daemon.a_listed_phone_opens_as_an_ephemeral_profile] a listed phone opens as an ephemeral profile", async () => {
      const target = daemon();
      const client = new Client({ baseUrl: target.url });
      const devices = await client.devices();
      expect(devices.map((device) => device.id)).toContain(target.deviceId);
      const phone = devices.find((device) => device.formFactor === "mobile");
      if (phone === undefined) throw new Error("the daemon lists no phone");
      expect(phone.os).toBe("Android");
      const session = await client.openEphemeral({ deviceId: phone.id });
      try {
        const detail = (await send("GET", `${target.url}/api/profiles/${session.profileId}`)) as Detail;
        expect([detail.deviceProfileId, detail.device.formFactor]).toEqual([phone.id, "mobile"]);
        expect((await session.navigate("https://example.com/")).url).toBe("https://example.com/");
      } finally {
        await session.close();
      }
      expect((await summaries(target.url)).has(session.profileId)).toBe(false);
    });
  });
}
