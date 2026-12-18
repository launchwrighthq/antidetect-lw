// The tarball install test of client-languages spec 3.3 and D3. It builds and packs the package,
// installs the tarball into an empty project with npm and no registry, then loads it through
// import and require and type-checks a consumer file. It runs only through `pnpm test:tarball`,
// which sets ANTIDETECT_CLIENT_TARBALL_TEST=1, because a pack and an install take seconds.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const PACKAGE_DIR = fileURLToPath(new URL("..", import.meta.url));
const BIN = join(PACKAGE_DIR, "node_modules", ".bin");
const ALLOWED_ENTRY = /^package\/(build\/.+|package\.json|README\.md|LICENSE)$/;
const STEP_TIMEOUT_MS = 180000;

const ESM_CHECK = `
import { Client, DaemonUnreachable, NoSuchRef } from "@launchwrighthq/antidetect-lw";
import { FakeSession } from "@launchwrighthq/antidetect-lw/testing";
const fake = new FakeSession();
fake.answer("click", new NoSuchRef("no_such_ref", "no element e9", 422));
const navigated = await fake.navigate("https://example.com/");
let refused = "";
try { await fake.click("e9"); } catch (error) { refused = error.code; }
let unreachable = "";
try { await new Client({ baseUrl: "http://127.0.0.1:9", timeoutMs: 2000 }).health(); } catch (error) {
  unreachable = error instanceof DaemonUnreachable ? error.message : String(error);
}
console.log(JSON.stringify({ url: navigated.url, refused, unreachable }));
`;

const CJS_CHECK = `
const client = require("@launchwrighthq/antidetect-lw");
const testing = require("@launchwrighthq/antidetect-lw/testing");
console.log(JSON.stringify({ client: typeof client.Client, error: typeof client.NoSuchRef, fake: typeof testing.FakeSession }));
`;

const TYPE_CHECK = `
import { Client, NoSuchRef, type Session, type Snapshot } from "@launchwrighthq/antidetect-lw";
import { FakeSession } from "@launchwrighthq/antidetect-lw/testing";
export async function run(session: Session): Promise<Snapshot> {
  const popup = await session.expectPopup(() => session.locator("text=Docs").click());
  const response = await session.expectResponse("**/api", () => session.keyboard.press("Enter"));
  const body: Buffer = await response.body();
  console.log(popup.id, body.length, NoSuchRef.name, new FakeSession().profileId);
  return session.snapshot();
}
export const client: Client = new Client({ timeoutMs: 1000 });
`;

const TSCONFIG = {
  compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, noEmit: true, skipLibCheck: false, types: ["node"] },
  include: ["use.ts"],
};

function run(command: string, args: string[], cwd: string): string {
  return execFileSync(command, args, { cwd, encoding: "utf8", timeout: STEP_TIMEOUT_MS, stdio: ["ignore", "pipe", "pipe"] });
}

describe.runIf(process.env.ANTIDETECT_CLIENT_TARBALL_TEST === "1")("the packed tarball in an empty project", () => {
  let work = "";
  let consumer = "";
  let tarball = "";

  beforeAll(() => {
    work = mkdtempSync(join(tmpdir(), "antidetect-lw-node-tarball-"));
    run(join(BIN, "tsc"), ["-p", "tsconfig.build.json"], PACKAGE_DIR);
    run("pnpm", ["pack", "--pack-destination", work], PACKAGE_DIR);
    const version = (JSON.parse(readFileSync(join(PACKAGE_DIR, "package.json"), "utf8")) as { version: string }).version;
    tarball = join(work, `launchwrighthq-antidetect-lw-${version}.tgz`);
    consumer = join(work, "consumer");
    mkdirSync(consumer);
    writeFileSync(join(consumer, "package.json"), JSON.stringify({ name: "consumer", version: "1.0.0", type: "module", private: true }));
    run("npm", ["install", "--no-audit", "--no-fund", "--offline", tarball], consumer);
  }, STEP_TIMEOUT_MS * 3);

  afterAll(() => {
    if (work) rmSync(work, { recursive: true, force: true });
  });

  it("holds the build, package.json, README.md and LICENSE, no source map and no dependency", () => {
    const entries = run("tar", ["-tzf", tarball], work).trim().split("\n");
    expect(entries.filter((entry) => !ALLOWED_ENTRY.test(entry) || entry.endsWith(".map"))).toEqual([]);
    expect(entries).toEqual(expect.arrayContaining(["package/package.json", "package/build/index.js", "package/build/index.d.ts", "package/build/testing.js", "package/build/testing.d.ts"]));
    if (existsSync(join(PACKAGE_DIR, "README.md"))) expect(entries).toContain("package/README.md");
    const packed = JSON.parse(run("tar", ["-xzOf", tarball, "package/package.json"], work)) as Record<string, unknown>;
    expect(Object.keys((packed.dependencies as object | undefined) ?? {})).toEqual([]);
    expect(JSON.stringify(packed)).not.toContain("@antidetect/");
  });

  it("loads through import on Node 22 or later", () => {
    expect(Number(process.versions.node.split(".")[0])).toBeGreaterThanOrEqual(22);
    writeFileSync(join(consumer, "esm.mjs"), ESM_CHECK);
    const result = JSON.parse(run("node", ["esm.mjs"], consumer)) as Record<string, string>;
    expect(result.url).toBe("https://example.com/");
    expect(result.refused).toBe("no_such_ref");
    expect(result.unreachable).toContain("http://127.0.0.1:9");
  });

  it("loads through require", () => {
    writeFileSync(join(consumer, "cjs.cjs"), CJS_CHECK);
    expect(JSON.parse(run("node", ["cjs.cjs"], consumer))).toEqual({ client: "function", error: "function", fake: "function" });
  });

  it("resolves its types for tsc with skipLibCheck off", () => {
    const types = join(consumer, "node_modules", "@types");
    mkdirSync(types, { recursive: true });
    symlinkSync(join(PACKAGE_DIR, "node_modules", "@types", "node"), join(types, "node"));
    writeFileSync(join(consumer, "use.ts"), TYPE_CHECK);
    writeFileSync(join(consumer, "tsconfig.json"), JSON.stringify(TSCONFIG));
    expect(run(join(BIN, "tsc"), ["-p", "tsconfig.json"], consumer)).toBe("");
  });

  it("links the antidetect-lw command", () => {
    const usage = spawnSync(join(consumer, "node_modules", ".bin", "antidetect-lw"), [], { cwd: consumer, encoding: "utf8" });
    expect(usage.status).toBe(2);
    expect(usage.stderr).toContain("usage: antidetect-lw install");
  });
});
