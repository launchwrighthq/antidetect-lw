// Whether an engine binary can route proxy rules (tab-and-domain-proxy D14), read from its
// files with no engine start.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createEngineRouteSupport, FAKE_ENGINE_NO_ROUTES } from "../../src/proxyRules/engineRouteSupport.ts";
import { NO_PROXY_ROUTES_SWITCH } from "@antidetect/fake-engine";

const MARKER = "antidetect-proxy-routes";
const CHUNK = 8 * 1024 * 1024;

describe("the route support of an engine", () => {
  let dir: string;
  const engine = (path: string | null) => ({ path, version: "159.0.8154.58" }); // publish-audit: allow version string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "antidetect-engine-routes-"));
    await writeFile(join(dir, "chrome"), "an engine of before --antidetect-extension-policy");
  });

  afterEach(() => rm(dir, { recursive: true, force: true }));

  it("is read from the binary, also across the seam of two reads", async () => {
    const supports = createEngineRouteSupport();
    expect(await supports(engine(join(dir, "chrome")))).toBe(false);
    const path = join(dir, "seam");
    await writeFile(path, Buffer.concat([Buffer.alloc(CHUNK - 9, "x"), Buffer.from(MARKER), Buffer.alloc(100, "y")]));
    expect(await supports(engine(path))).toBe(true);
  });

  it.each([
    ["chrome.dll beside a Windows binary", "chrome.dll"],
    ["a library of a component build", "libchrome_browser.so"],
    ["the framework of a macOS app", join("..", "Frameworks", "Engine Framework.framework", "Versions", "159", "Engine Framework")],
  ])("is read from %s", async (_name, file) => {
    const folder = join(dir, "MacOS");
    await mkdir(folder);
    await mkdir(join(folder, file, ".."), { recursive: true });
    await writeFile(join(folder, "chrome"), "a small starter");
    await writeFile(join(folder, file), `code ${MARKER} code`);
    expect(await createEngineRouteSupport()(engine(join(folder, "chrome")))).toBe(true);
  });

  it("is read again for a rebuilt binary", async () => {
    const supports = createEngineRouteSupport();
    const path = join(dir, "chrome");
    expect(await supports(engine(path))).toBe(false);
    await writeFile(path, `a rebuilt engine with ${MARKER} in its code`);
    expect(await supports(engine(path))).toBe(true);
  });

  it("fails for a binary that cannot be read, so a rule never launches on a guess", async () => {
    await expect(createEngineRouteSupport()(engine(join(dir, "absent")))).rejects.toThrow(/ENOENT/);
  });

  it("follows the switch of the fake engine", async () => {
    expect(FAKE_ENGINE_NO_ROUTES).toBe(NO_PROXY_ROUTES_SWITCH);
    expect(await createEngineRouteSupport()(engine(null))).toBe(true);
    expect(await createEngineRouteSupport([NO_PROXY_ROUTES_SWITCH])(engine(null))).toBe(false);
  });
});
