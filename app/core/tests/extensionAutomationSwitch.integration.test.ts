// The extension switch through the profile routes on a running core with the
// fake engine (extension-automation spec 2.2, D1, D2, R4). A save that changes
// the switch of a running profile reaches its engine at once, the options route
// refuses a value that is no boolean, and the profile detail names an engine
// without extension automation, so the editor shows its hint.

import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEngineHost } from "@antidetect/engine-host";
import { fakeOpenExtensionWindow, writeProbeExtension } from "@antidetect/fake-engine";
import type { ProfileDetail, ProfileSummary } from "../src/index.ts";
import { postJson, requestJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";

const SWITCH_ON = { automation: { allowAgents: false, connectors: { playwright: true, google: false, customHttp: false }, cdp: { enabled: false, humanInput: true }, extensions: true } };

describe("the extension switch on a running core", { timeout: 60_000 }, () => {
  let dir: string;
  let harness: CoreHarness;

  async function start(engineArgs: string[] = []): Promise<void> {
    dir = await mkdtemp(join(tmpdir(), "antidetect-ext-switch-"));
    harness = await startCoreHarness(dir, undefined, { wrapEngineHost: () => createEngineHost({ engineArgs }) });
  }

  async function profile(options?: Record<string, unknown>): Promise<string> {
    const body = { name: "Wallet", deviceProfileId: "dev-desktop", ...(options ? { options } : {}) };
    return (await postJson<ProfileSummary>(harness.base, "/api/profiles", body)).id;
  }

  async function detail(id: string): Promise<ProfileDetail> {
    return (await requestJson<ProfileDetail>(harness.base, "GET", `/api/profiles/${id}`)).body;
  }

  // listExtensions answers with the switch on and extension_automation_off with it off.
  async function engineSwitch(id: string): Promise<boolean> {
    try {
      await harness.sessions.get(id)!.controller.call("listExtensions", {});
      return true;
    } catch (error) {
      if ((error as { code?: string }).code === "extension_automation_off") return false;
      throw error;
    }
  }

  afterEach(async () => {
    await harness.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it("starts a new profile off, launches with the saved value and changes a running engine at once", async () => {
    await start();
    const id = await profile();
    expect((await detail(id)).options.automation.extensions).toBe(false);
    expect((await detail(id)).extensionAutomationEngine).toBeNull();

    await postJson(harness.base, `/api/profiles/${id}/launch`);
    expect(await engineSwitch(id)).toBe(false);
    expect((await detail(id)).extensionAutomationEngine).toBe("ready");

    const on = await requestJson(harness.base, "PATCH", `/api/profiles/${id}`, { options: SWITCH_ON });
    expect(on.status).toBe(200);
    expect(await engineSwitch(id)).toBe(true);
    expect((await detail(id)).options.automation.extensions).toBe(true);

    const off = { automation: { ...SWITCH_ON.automation, extensions: false } };
    expect((await requestJson(harness.base, "PATCH", `/api/profiles/${id}`, { options: off })).status).toBe(200);
    expect(await engineSwitch(id)).toBe(false);

    await postJson(harness.base, `/api/profiles/${id}/stop`);
    await requestJson(harness.base, "PATCH", `/api/profiles/${id}`, { options: SWITCH_ON });
    await postJson(harness.base, `/api/profiles/${id}/launch`);
    expect(await engineSwitch(id)).toBe(true);
  });

  it("refuses a value that is no boolean with invalid_automation_extensions and keeps the stored value", async () => {
    await start();
    const id = await profile(SWITCH_ON);
    const bad = { automation: { ...SWITCH_ON.automation, extensions: "yes" } };

    const refused = await requestJson<{ code: string }>(harness.base, "PATCH", `/api/profiles/${id}`, { options: bad });
    const created = await requestJson<{ code: string }>(harness.base, "POST", "/api/profiles", {
      name: "Bad",
      deviceProfileId: "dev-desktop",
      options: bad,
    });

    expect([refused.status, refused.body.code]).toEqual([422, "invalid_automation_extensions"]);
    expect([created.status, created.body.code]).toEqual([422, "invalid_automation_extensions"]);
    expect((await detail(id)).options.automation.extensions).toBe(true);
  });

  it("answers wait_for_extension_surface with the window an extension opens, and timeout after its deadline (D19)", async () => {
    await start();
    const id = await profile(SWITCH_ON);
    await postJson(harness.base, `/api/profiles/${id}/launch`);
    const session = harness.sessions.get(id)!;
    const probe = writeProbeExtension(join(dir, "probe"));
    expect((await session.loadExtensions!([probe.folder])).loaded.map((entry) => entry.id)).toEqual([probe.id]);
    const wait = (args: Record<string, unknown>) =>
      requestJson<{ id?: string; kind?: string; extensionId?: string; code?: string }>(
        harness.base,
        "POST",
        `/api/profiles/${id}/tools/wait_for_extension_surface`,
        args,
      );

    const waiting = wait({ extension: probe.id, timeoutMs: 10_000 });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const opened = await fakeOpenExtensionWindow(session.socketPath!, `chrome-extension://${probe.id}/popup.html`);
    const answer = await waiting;
    expect([answer.status, answer.body.id, answer.body.kind, answer.body.extensionId]).toEqual([200, opened, "extension_window", probe.id]);

    const late = await wait({ kind: "side_panel", timeoutMs: 300 });
    expect([late.status, late.body.code]).toEqual([408, "timeout"]);
  });

  it("names an engine without extension automation in the profile detail and saves the switch with no engine call (R4)", async () => {
    await start(["--fake-engine-no-extension-automation"]);
    const id = await profile(SWITCH_ON);
    await postJson(harness.base, `/api/profiles/${id}/launch`);

    expect((await detail(id)).extensionAutomationEngine).toBe("missing");
    const off = { automation: { ...SWITCH_ON.automation, extensions: false } };
    expect((await requestJson(harness.base, "PATCH", `/api/profiles/${id}`, { options: off })).status).toBe(200);
    await expect(harness.sessions.get(id)!.controller.call("listExtensions", {})).rejects.toMatchObject({
      code: "engine_without_extension_automation",
    });
  });
});
