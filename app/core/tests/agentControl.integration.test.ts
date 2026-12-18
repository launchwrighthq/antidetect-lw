// Agent control through the running core (agent-control spec 2.10, 2.12, 2.6).
// Each session uses the default EngineInputInjector over the fake engine, so a
// gesture reaches the engine as one dispatchGesture call. Rows: R22, R27, and the
// core halves of R13, R17 and R26.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { A11yNode, Cookie, Snapshot } from "@antidetect/contracts";
import { EngineInputInjector } from "@antidetect/engine-host";
import { createMcpServer, type ProfileInfo } from "@antidetect/mcp";
import type { ProfileSummary } from "../src/index.ts";
import { postJson, startCoreHarness, type CoreHarness } from "./support/coreHarness.ts";

function findNode(node: A11yNode, ref: string): A11yNode | undefined {
  if (node.ref === ref) return node;
  for (const child of node.children) {
    const hit = findNode(child, ref);
    if (hit) return hit;
  }
  return undefined;
}

function textOf(result: CallToolResult): string {
  const first = result.content[0];
  return first && first.type === "text" ? first.text : "";
}

describe("agent control through the core", () => {
  let dir: string;
  let harness: CoreHarness;
  let client: Client;

  async function createProfile(name: string, deviceProfileId = "dev-desktop"): Promise<ProfileSummary> {
    return postJson<ProfileSummary>(harness.base, "/api/profiles", { name, deviceProfileId });
  }

  async function launch(profile: ProfileSummary): Promise<void> {
    await postJson(harness.base, `/api/profiles/${profile.id}/launch`);
  }

  async function call(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
    return (await client.callTool({ name, arguments: args })) as CallToolResult;
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-agent-"));
    harness = await startCoreHarness(dir);
    const server = createMcpServer(harness.resolver);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    client = new Client({ name: "agent-control-test", version: "0.0.0" });
    await client.connect(clientTransport);
  });

  afterEach(async () => {
    await client.close();
    await harness.service.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it("builds each session on the engine input injector with the device's touch flag", async () => {
    const desktop = await createProfile("Desktop");
    const phone = await createProfile("Phone", "dev-mobile");
    await launch(desktop);
    await launch(phone);
    expect(harness.sessions.get(desktop.id)!.injector).toBeInstanceOf(EngineInputInjector);
    expect(harness.sessions.get(desktop.id)!.injector.platform).toBe("engine");

    await call("navigate", { url: "https://example.com/", profile: phone.id });
    const hover = await call("hover", { ref: "e3", profile: phone.id });
    expect(textOf(hover)).toMatch(/^hover_not_supported_on_touch: /);
    expect((await call("hover", { ref: "e3", profile: desktop.id })).isError).toBeFalsy();
  });

  it("deletes a running profile in one call, after its engine has exited", async () => {
    const profile = await createProfile("Delete-Running");
    await launch(profile);
    const pid = harness.sessions.get(profile.id)!.pid;
    const removed = await fetch(`${harness.base}/api/profiles/${profile.id}`, { method: "DELETE" });
    expect(removed.status).toBe(204);
    expect(() => process.kill(pid, 0)).toThrow();
    const trashed = await fetch(`${harness.base}/api/profiles/${profile.id}`);
    expect(((await trashed.json()) as { deletedAt: string | null }).deletedAt).not.toBeNull();
    const purged = await fetch(`${harness.base}/api/profiles/${profile.id}?permanent=true`, { method: "DELETE" });
    expect(purged.status).toBe(204);
    expect((await fetch(`${harness.base}/api/profiles/${profile.id}`)).status).toBe(404);
  });

  it("focuses a running profile with no restart and answers 409 for a stopped one", async () => {
    const first = await createProfile("First");
    const second = await createProfile("Second");
    const stopped = await createProfile("Stopped");
    await launch(first);
    await launch(second);
    const before = harness.sessions.get(first.id)!;
    expect(harness.sessions.focused()?.profileId).toBe(second.id);

    const response = await fetch(`${harness.base}/api/profiles/${first.id}/focus`, { method: "POST" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: first.id, display: "visible" });
    expect(harness.sessions.focused()?.profileId).toBe(first.id);
    expect(harness.sessions.get(first.id)).toBe(before);
    expect(harness.sessions.get(first.id)!.pid).toBe(before.pid);

    // A call that names no profile now goes to the focused profile.
    await call("navigate", { url: "https://example.com/focused" });
    const snap = await call("snapshot", { profile: first.id });
    expect((snap.structuredContent as unknown as Snapshot).title).toBe("example.com/focused");

    const refused = await fetch(`${harness.base}/api/profiles/${stopped.id}/focus`, { method: "POST" });
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { message: string }).message).toMatch(/not running/);
    expect((await fetch(`${harness.base}/api/profiles/missing/focus`, { method: "POST" })).status).toBe(404);
  });

  it("routes a tool by profile id and by exact name, and lists the launched profiles", async () => {
    const alpha = await createProfile("Alpha");
    const beta = await createProfile("Beta");
    await launch(alpha);
    await launch(beta);

    const [byId, byName] = await Promise.all([
      call("navigate", { url: "https://alpha.example/", profile: alpha.id }),
      call("navigate", { url: "https://beta.example/", profile: "Beta" }),
    ]);
    expect(byId.isError).toBeFalsy();
    expect(byName.isError).toBeFalsy();

    const alphaSnap = await call("snapshot", { profile: "Alpha" });
    const betaSnap = await call("snapshot", { profile: beta.id });
    expect((alphaSnap.structuredContent as unknown as Snapshot).title).toBe("alpha.example");
    expect((betaSnap.structuredContent as unknown as Snapshot).title).toBe("beta.example");

    const listed = await call("list_profiles", {});
    const profiles = (listed.structuredContent as { profiles: ProfileInfo[] }).profiles;
    expect([...profiles].sort((a, b) => a.name.localeCompare(b.name))).toEqual([
      { id: alpha.id, name: "Alpha", focused: false, launched: true, engine: "fake", status: "New", tags: [], cdp: null },
      { id: beta.id, name: "Beta", focused: true, launched: true, engine: "fake", status: "New", tags: [], cdp: null },
    ]);
  });

  it("refuses a shared name with invalid_profile and an unlaunched profile with no_such_profile", async () => {
    const twinA = await createProfile("Twin");
    await createProfile("Twin");
    const idle = await createProfile("Idle");
    await launch(twinA);

    expect(textOf(await call("snapshot", { profile: "Twin" }))).toMatch(/^invalid_profile: /);
    expect(textOf(await call("snapshot", { profile: "Nobody" }))).toMatch(/^no_such_profile: /);
    expect(textOf(await call("snapshot", { profile: idle.id }))).toMatch(/^no_such_profile: /);
    expect(textOf(await call("snapshot", { profile: "Idle" }))).toMatch(/^no_such_profile: /);
    expect((await call("snapshot", { profile: twinA.id })).isError).toBeFalsy();
  });

  it("drives set_input_files and get_cookies on the fake engine through the core", async () => {
    const poster = await createProfile("Poster");
    await launch(poster);
    const photo = join(dir, "photo.png");
    const clip = join(dir, "clip.mp4");
    await writeFile(photo, "12345");
    await writeFile(clip, "0123456789");

    await call("navigate", { url: "https://example.com/upload", profile: "Poster" });
    const upload = await call("set_input_files", { ref: "e5", paths: [photo, clip], profile: "Poster" });
    expect(upload.isError).toBeFalsy();
    expect(upload.structuredContent).toEqual({
      ok: true,
      files: [
        { name: "photo.png", size: 5 },
        { name: "clip.mp4", size: 10 },
      ],
    });
    const snap = await call("snapshot", { profile: "Poster" });
    expect(findNode((snap.structuredContent as unknown as Snapshot).tree, "e6")?.value).toBe("photo.png, clip.mp4");

    const cookies = await call("get_cookies", { urls: ["https://example.com/"], profile: poster.id });
    const list = (cookies.structuredContent as { cookies: Cookie[] }).cookies;
    expect(list.find((cookie) => cookie.name === "sid")).toMatchObject({
      domain: "example.com",
      httpOnly: true,
      secure: true,
    });
  });
});
