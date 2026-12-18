// Validates the engine patch series, the gn args and the pinned Chromium tag.
// The structural checks and the temp-tree git apply run everywhere. The
// pinned-tree apply runs only when depot_tools and CHROMIUM_SRC are present,
// and skips with a clear message otherwise. A skipped test is not a pass.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const engineDir = join(here, "..", "..");
const patchesDir = join(engineDir, "patches");
const argsDir = join(engineDir, "args");
const buildDir = join(engineDir, "build");

const TARGETS = [
  "linux-x64",
  "linux-arm64",
  "win-x64",
  "mac-arm64",
  "win-arm64",
  "android-arm64",
];

function readSeries() {
  const text = readFileSync(join(patchesDir, "series"), "utf8");
  return text
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !s.startsWith("#"));
}

function hasGit() {
  return spawnSync("git", ["--version"], { encoding: "utf8" }).status === 0;
}

function hasDepotTools() {
  if (process.env.DEPOT_TOOLS_DIR && existsSync(process.env.DEPOT_TOOLS_DIR)) return true;
  return spawnSync("gclient", ["--version"], { encoding: "utf8" }).status === 0;
}

function pinnedTree() {
  const src = process.env.CHROMIUM_SRC;
  if (src && existsSync(join(src, ".git"))) return src;
  return null;
}

test("the series lists every patch once, in ascending order", () => {
  const series = readSeries();
  const onDisk = readdirSync(patchesDir)
    .filter((f) => f.endsWith(".patch"))
    .sort();
  assert.deepEqual([...series].sort(), onDisk, "series and .patch files must match");

  const numbers = series.map((n) => Number(n.slice(0, 4)));
  for (let i = 0; i < numbers.length; i++) {
    assert.equal(numbers[i], i + 1, `patch ${i + 1} is out of order: ${series[i]}`);
  }
  assert.equal(series[0].slice(0, 4), "0001", "the base patch is 0001");
});

test("every patch names its target files, mechanism and the edits to make", () => {
  for (const name of readSeries()) {
    const text = readFileSync(join(patchesDir, name), "utf8");
    assert.match(text, /Target files/, `${name} must name its target files`);
    assert.match(text, /Mechanism:/, `${name} must state its mechanism`);
    assert.match(text, /Config fields:/, `${name} must list its config fields`);
    assert.match(text, /IMPLEMENT:/, `${name} must mark the call-site edit`);
    assert.match(text, /^diff --git /m, `${name} must hold a unified diff`);
  }
});

test("every patch is a new-file diff, so it applies onto any tree", () => {
  for (const name of readSeries()) {
    const text = readFileSync(join(patchesDir, name), "utf8");
    const fileHeaders = text.match(/^diff --git /gm) ?? [];
    const newMarkers = text.match(/^new file mode /gm) ?? [];
    const devNulls = text.match(/^--- \/dev\/null$/gm) ?? [];
    assert.ok(fileHeaders.length > 0, `${name} has no diff`);
    assert.equal(newMarkers.length, fileHeaders.length, `${name}: every file is new`);
    assert.equal(devNulls.length, fileHeaders.length, `${name}: every file is from /dev/null`);
  }
});

test("the series applies cleanly to a fresh tree with git apply", (t) => {
  if (!hasGit()) {
    t.skip("git is not on PATH; cannot run git apply");
    return;
  }
  const workdir = mkdtempSync(join(tmpdir(), "antidetect-apply-"));
  try {
    const init = spawnSync("git", ["init", "-q", workdir], { encoding: "utf8" });
    assert.equal(init.status, 0, init.stderr);
    for (const name of readSeries()) {
      const patch = join(patchesDir, name);
      const res = spawnSync("git", ["-C", workdir, "apply", "--whitespace=nowarn", patch], {
        encoding: "utf8",
      });
      assert.equal(res.status, 0, `${name} did not apply:\n${res.stderr}`);
    }
    assert.ok(
      existsSync(join(workdir, "components/antidetect/device_profile.h")),
      "the base patch did not create the device profile header",
    );
    assert.ok(
      existsSync(join(workdir, "components/antidetect/surfaces/navigator_surface.cc")),
      "the navigator patch did not create its surface file",
    );
  } finally {
    rmSync(workdir, { recursive: true, force: true });
  }
});

test("the series applies to the pinned Chromium tree", (t) => {
  const tree = pinnedTree();
  if (!tree || !hasDepotTools()) {
    t.skip(
      "set CHROMIUM_SRC to a synced checkout and put depot_tools on PATH to run " +
        "the pinned-tree apply; skipped, not passed",
    );
    return;
  }
  const tag = readFileSync(join(buildDir, "CHROMIUM_TAG"), "utf8").trim();
  const head = spawnSync("git", ["-C", tree, "describe", "--tags"], { encoding: "utf8" });
  assert.ok(
    (head.stdout || "").includes(tag),
    `CHROMIUM_SRC is at ${head.stdout.trim()}, not the pinned tag ${tag}`,
  );
  const patches = readSeries().map((n) => join(patchesDir, n));
  const res = spawnSync("git", ["-C", tree, "apply", "--check", ...patches], { encoding: "utf8" });
  assert.equal(res.status, 0, `the series did not apply to ${tag}:\n${res.stderr}`);
});

test("one gn args file per target imports the shared args and sets os and cpu", () => {
  for (const target of TARGETS) {
    const file = join(argsDir, `${target}.gn`);
    assert.ok(existsSync(file), `missing args file for ${target}`);
    const text = readFileSync(file, "utf8");
    assert.match(text, /import\("\/\/antidetect_args_common\.gni"\)/, `${target} must import common.gni`);
    assert.match(text, /target_os = "/, `${target} must set target_os`);
    assert.match(text, /target_cpu = "/, `${target} must set target_cpu`);
  }
});

test("the shared gn args present as Chrome with codecs and component-updater Widevine", () => {
  const text = readFileSync(join(argsDir, "common.gni"), "utf8");
  assert.match(text, /proprietary_codecs = true/, "proprietary codecs must be on (D16)");
  assert.match(text, /ffmpeg_branding = "Chrome"/, "ffmpeg branding must be Chrome (D16)");
  assert.match(text, /enable_widevine = true/, "Widevine must be on (D16)");
  assert.match(text, /bundle_widevine_cdm = false/, "the CDM must not be bundled (D16)");
});

test("the pinned Chromium tag is set", () => {
  const tag = readFileSync(join(buildDir, "CHROMIUM_TAG"), "utf8").trim();
  assert.match(tag, /^\d+\.\d+\.\d+\.\d+$/, `CHROMIUM_TAG must be a version, got ${tag}`);
});
