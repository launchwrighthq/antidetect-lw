// install() and launch() against a local fake release (public-open-source spec 2.7, R7). The
// fake release has the layouts of tools/font-store.py release-pack and tools/build-core-bundle.sh.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { main } from "../../src/cli.ts";
import { AntidetectError } from "../../src/errors.ts";
import { CORE_VERSION, ENGINE_VERSION, FONTS_COMMIT, install, platformTarget } from "../../src/installer.ts";
import { launch } from "../../src/launcher.ts";

const ENGINE = "159.0.8000.1";
const FONTS = "f".repeat(40);
const CORE = "9.9.9";
const TARGET = "linux-x64";
const BUNDLE = `antidetect-lw-core-${CORE}-${TARGET}`;
const PYTHON_INSTALLER = fileURLToPath(new URL("../../../antidetect-client-python/python/antidetect_client_python/installer.py", import.meta.url));
const FAKE_CORE = `
import { createServer } from "node:http";
const port = Number(process.env.ANTIDETECT_PORT);
createServer((request, response) => {
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify({ status: "ok", engine: "real", enginePath: process.env.ANTIDETECT_ENGINE_PATH,
    fontStore: process.env.ANTIDETECT_FONT_STORE, uiDir: process.env.ANTIDETECT_UI_DIR, dataDir: process.env.ANTIDETECT_DATA_DIR }));
}).listen(port, "127.0.0.1", () => console.log("fake core on", port));
`;

let work = "";

function writeTree(root: string, files: Record<string, string>): void {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), content);
    chmodSync(join(root, name), 0o755);
  }
}

function tarOf(files: Record<string, string>): Buffer {
  const root = mkdtempSync(join(work, "tree-"));
  writeTree(root, files);
  return execFileSync("tar", ["-czf", "-", "-C", root, ...Object.keys(files)]);
}

function sumsOf(files: Record<string, Buffer>): Buffer {
  return Buffer.from(Object.entries(files).map(([name, data]) => `${createHash("sha256").update(data).digest("hex")}  ${name}\n`).join(""));
}

function fakeRelease(coreScript = FAKE_CORE): Map<string, Buffer> {
  const node = `#!/bin/sh\nexec "${process.execPath}" "$@"\n`;
  const engine = { [`antidetect-engine-${ENGINE}-${TARGET}.tar.gz`]: tarOf({ chrome: "engine" }) };
  const fontsTar = tarOf({ "linux/manifest.json": '{"fonts": []}' });
  const half = Math.floor(fontsTar.length / 2);
  const fonts: Record<string, Buffer> = {
    [`fonts-${FONTS}.tar.gz.part00`]: fontsTar.subarray(0, half),
    [`fonts-${FONTS}.tar.gz.part01`]: fontsTar.subarray(half),
  };
  fonts[`fonts-${FONTS}.json`] = Buffer.from(JSON.stringify({ name: `fonts-${FONTS}`, parts: Object.keys(fonts).map((file) => ({ file })) }));
  const core = {
    [`${BUNDLE}.tar.gz`]: tarOf({
      [`${BUNDLE}/node/bin/node`]: node,
      [`${BUNDLE}/core/main.mjs`]: coreScript,
      [`${BUNDLE}/bundle.json`]: JSON.stringify({ runtime: "node/bin/node", cwd: "core", args: ["main.mjs"], env: { ANTIDETECT_UI_DIR: "ui" } }),
    }),
  };
  const release = new Map<string, Buffer>();
  for (const [tag, files] of [[`engine-v${ENGINE}`, engine], [`fonts-${FONTS}`, fonts], [`core-v${CORE}`, core]] as const) {
    for (const [name, data] of Object.entries(files)) release.set(`/${tag}/${name}`, data);
    release.set(`/${tag}/SHA256SUMS`, sumsOf(files));
  }
  release.set(`/engine-v${ENGINE}/engine-${TARGET}.json`, Buffer.from(JSON.stringify({ version: ENGINE, target: TARGET, binary: "chrome" })));
  return release;
}

class ReleaseServer {
  readonly requests: string[] = [];

  private constructor(readonly files: Map<string, Buffer>, private readonly server: Server) {}

  static async start(files: Map<string, Buffer>): Promise<ReleaseServer> {
    const server = createServer();
    const release = new ReleaseServer(files, server);
    server.on("request", (request, response) => {
      const path = request.url ?? "";
      release.requests.push(path);
      // GitHub answers a release download with a redirect to the file host.
      if (!path.startsWith("/blob")) {
        response.writeHead(302, { location: `/blob${path}` }).end();
        return;
      }
      const data = files.get(path.slice("/blob".length));
      response.writeHead(data === undefined ? 404 : 200).end(data ?? "not found");
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    return release;
  }

  get url(): string {
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  downloads(): string[] {
    return this.requests.filter((path) => path.startsWith("/blob"));
  }

  async close(): Promise<void> {
    await new Promise<void>((done) => this.server.close(() => done()));
  }
}

const fakeOptions = { target: TARGET, engineVersion: ENGINE, fontsCommit: FONTS, coreVersion: CORE };
let release: ReleaseServer | undefined;

async function serve(files: Map<string, Buffer>): Promise<ReleaseServer> {
  release = await ReleaseServer.start(files);
  vi.stubEnv("ANTIDETECT_LW_RELEASE_URL", release.url);
  return release;
}

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), "antidetect-lw-install-"));
  vi.stubEnv("ANTIDETECT_LW_CACHE", join(work, "cache"));
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await release?.close();
  release = undefined;
  rmSync(work, { recursive: true, force: true });
});

describe("install", () => {
  it("fills the cache, and a second run downloads nothing", async () => {
    const server = await serve(fakeRelease());
    const first = await install(fakeOptions);
    const cache = join(work, "cache");
    expect(first.engine).toBe(join(cache, "engines", ENGINE, "chrome"));
    expect(readFileSync(first.engine, "utf8")).toBe("engine");
    expect(JSON.parse(readFileSync(join(cache, "engines", ENGINE, "engine.json"), "utf8")).binary).toBe("chrome");
    expect(first.fonts).toBe(join(cache, "fonts", FONTS));
    expect(readFileSync(join(first.fonts, "linux", "manifest.json"), "utf8")).toBe('{"fonts": []}');
    expect(first.core).toBe(join(cache, "core", CORE, BUNDLE));
    expect(existsSync(join(first.core, "bundle.json"))).toBe(true);
    expect(server.downloads().sort()).toEqual([...server.files.keys()].map((path) => `/blob${path}`).sort());
    expect(readdirSync(cache).sort()).toEqual(["core", "engines", "fonts"]);

    server.requests.length = 0;
    const second = await install(fakeOptions);
    expect(second.downloaded).toEqual([]);
    expect(server.requests).toEqual([]);
    expect([second.engine, second.fonts, second.core]).toEqual([first.engine, first.fonts, first.core]);
  });

  it("refuses a part whose checksum differs and leaves no folder", async () => {
    const files = fakeRelease();
    const name = `/core-v${CORE}/${BUNDLE}.tar.gz`;
    files.set(name, Buffer.concat([files.get(name)!, Buffer.from("tampered")]));
    await serve(files);
    const error = await install(fakeOptions).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AntidetectError);
    expect((error as AntidetectError).code).toBe("checksum_mismatch");
    expect((error as AntidetectError).message).toContain(`core-v${CORE}/${BUNDLE}.tar.gz`);
    expect(readdirSync(join(work, "cache", "core"))).toEqual([]);
  });

  it("names the URL of a missing release file", async () => {
    const files = fakeRelease();
    files.delete(`/fonts-${FONTS}/SHA256SUMS`);
    await serve(files);
    const error = (await install(fakeOptions).catch((caught: unknown) => caught)) as AntidetectError;
    expect(error.code).toBe("download_failed");
    expect(error.message).toContain(`/fonts-${FONTS}/SHA256SUMS answered 404`);
  });

  it("maps each platform to its release target", () => {
    expect(platformTarget("linux", "x64")).toBe("linux-x64");
    expect(platformTarget("darwin", "arm64")).toBe("mac-arm64");
    expect(platformTarget("win32", "x64")).toBe("windows-x64");
    expect(() => platformTarget("darwin", "x64")).toThrow(/no engine release for darwin x64/);
  });

  it("pins the release files of the Python client", () => {
    const python = readFileSync(PYTHON_INSTALLER, "utf8");
    const pin = (name: string) => new RegExp(`^${name} = "([^"]+)"$`, "m").exec(python)?.[1];
    expect({ ENGINE_VERSION, FONTS_COMMIT, CORE_VERSION }).toEqual({
      ENGINE_VERSION: pin("ENGINE_VERSION"),
      FONTS_COMMIT: pin("FONTS_COMMIT"),
      CORE_VERSION: pin("CORE_VERSION"),
    });
  });
});

describe("the antidetect-lw command", () => {
  it("prints the paths, then downloads nothing on a second run", async () => {
    await serve(fakeRelease());
    const out = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const args = ["install", "--target", TARGET, "--engine-version", ENGINE, "--fonts-commit", FONTS, "--core-version", CORE];
    let printed = "";
    try {
      expect(await main(args)).toBe(0);
      expect(await main(args)).toBe(0);
      printed = out.mock.calls.map((call) => String(call[0])).join("");
    } finally {
      out.mockRestore();
    }
    expect(printed).toContain(`engines/${ENGINE}/chrome`);
    expect(printed).toContain(`fonts/${FONTS}`);
    expect(printed).toContain(`core/${CORE}/${BUNDLE}`);
    expect(printed).toContain("downloaded: 0 files");
  });

  it("reports a failure on stderr with exit code 1", async () => {
    const files = fakeRelease();
    files.delete(`/engine-v${ENGINE}/SHA256SUMS`);
    await serve(files);
    const err = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    let printed = "";
    try {
      expect(await main(["install", "--target", TARGET, "--engine-version", ENGINE])).toBe(1);
      printed = err.mock.calls.map((call) => String(call[0])).join("");
    } finally {
      err.mockRestore();
    }
    expect(printed).toContain("download_failed");
  });
});

describe.skipIf(process.platform === "win32")("launch", () => {
  it("starts the cached core, and close stops it", async () => {
    await serve(fakeRelease());
    const installation = await install(fakeOptions);
    const client = await launch({ installation, dataDir: join(work, "data") });
    try {
      const health = await client.health();
      expect(health).toMatchObject({ status: "ok", enginePath: installation.engine, fontStore: installation.fonts, uiDir: join(installation.core, "ui"), dataDir: join(work, "data") });
    } finally {
      await client.close();
    }
    expect(client.process.exitCode !== null || client.process.signalCode !== null).toBe(true);
    await expect(fetch(`${client.baseUrl}/api/health`)).rejects.toThrow();
  });

  it("reports a core that exits before it is healthy", async () => {
    await serve(fakeRelease('console.log("no engine here"); process.exit(3);'));
    const installation = await install(fakeOptions);
    const error = (await launch({ installation, timeoutMs: 20_000 }).catch((caught: unknown) => caught)) as AntidetectError;
    expect(error.code).toBe("core_exited");
    expect(error.message).toContain("code 3");
    expect(error.message).toContain("no engine here");
  });
});
