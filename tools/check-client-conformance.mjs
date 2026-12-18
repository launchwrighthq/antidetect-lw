#!/usr/bin/env node
// The conformance check of the language clients (client-languages spec 2.6, D8).
// contracts/conformance/scenarios.json lists { id, title }. An id is <group>.<test name without test_>.
// The group is the Python contract file name without test_ and _contract, and
// "core" for test_contract.py (test_ephemeral_daemon.py gives ephemeral_daemon).
// Python tags a test with @pytest.mark.scenario("<id>"). Node starts the name of
// an it(...) or test(...) with "[<id>]"; a skipped test does not count. The check
// fails on a missing id, an unknown id, or an id that one client uses twice.
// Usage: node tools/check-client-conformance.mjs [--client python|node|all]
//   [--scenarios FILE] [--python-tests DIR] [--node-tests DIR]

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const ID_PATTERN = /^[a-z0-9_]+\.[a-z0-9_]+$/;

const CLIENTS = {
  python: {
    defaultDir: "packages/antidetect-client-python/tests",
    fileFilter: (name) => name.endsWith(".py"),
    pattern: /@pytest\.mark\.scenario\(\s*["']([^"']*)["']\s*\)/g,
  },
  node: {
    defaultDir: "packages/antidetect-client-node/tests",
    fileFilter: (name) => /\.(test|spec)\.(ts|mts|js|mjs)$/.test(name),
    pattern: /\b(?:it|test)(?:\.concurrent)?\(\s*["'`]\[([^\]]*)\]/g,
  },
};

function parseArgs(argv) {
  const options = { client: "all", scenarios: join(ROOT, "contracts/conformance/scenarios.json"), dirs: {} };
  for (let index = 0; index < argv.length; index += 2) {
    const [flag, value] = [argv[index], argv[index + 1]];
    if (value === undefined) throw new Error(`${flag} needs a value`);
    if (flag === "--client") options.client = value;
    else if (flag === "--scenarios") options.scenarios = value;
    else if (flag === "--python-tests") options.dirs.python = value;
    else if (flag === "--node-tests") options.dirs.node = value;
    else throw new Error(`unknown option ${flag}`);
  }
  if (!["python", "node", "all"].includes(options.client)) {
    throw new Error(`--client must be python, node or all, not ${options.client}`);
  }
  return options;
}

function loadScenarios(file) {
  const list = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(list)) throw new Error(`${file} is not a JSON array`);
  const problems = [];
  const ids = new Set();
  for (const [index, entry] of list.entries()) {
    const id = entry?.id;
    if (typeof id !== "string" || !ID_PATTERN.test(id)) problems.push(`entry ${index}: id ${JSON.stringify(id)} is not <group>.<name>`);
    else if (ids.has(id)) problems.push(`entry ${index}: id ${id} is listed twice`);
    else ids.add(id);
    if (typeof entry?.title !== "string" || entry.title.trim() === "") problems.push(`entry ${index}: no title`);
  }
  return { ids: [...ids], problems };
}

function testFiles(dir, fileFilter) {
  return readdirSync(dir).sort().flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "node_modules" || name.startsWith(".") ? [] : testFiles(path, fileFilter);
    return fileFilter(name) ? [path] : [];
  });
}

// Every tag in the client's tests, as id -> ["file:line", ...].
function scanClient(spec, dir) {
  const uses = new Map();
  for (const file of testFiles(dir, spec.fileFilter)) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(spec.pattern)) {
      const line = text.slice(0, match.index).split("\n").length;
      const where = `${relative(ROOT, file)}:${line}`;
      uses.set(match[1], [...(uses.get(match[1]) ?? []), where]);
    }
  }
  return uses;
}

function checkClient(name, dir, ids) {
  if (!existsSync(dir)) return { name, missingDir: dir, uses: new Map(), problems: [`${name}: no test folder ${dir}`] };
  const uses = scanClient(CLIENTS[name], dir);
  const known = new Set(ids);
  const problems = [];
  for (const id of ids) {
    const found = uses.get(id) ?? [];
    if (found.length === 0) problems.push(`${name}: missing ${id}`);
    if (found.length > 1) problems.push(`${name}: ${id} is used ${found.length} times (${found.join(", ")})`);
  }
  for (const [id, found] of uses) {
    if (!known.has(id)) problems.push(`${name}: unknown id ${JSON.stringify(id)} at ${found.join(", ")}`);
  }
  return { name, uses, problems };
}

function cell(result, id) {
  if (result.missingDir) return "no folder";
  const count = result.uses.get(id)?.length ?? 0;
  return count === 1 ? "ok" : count === 0 ? "MISSING" : `${count}x`;
}

function printTable(ids, results) {
  const width = Math.max("scenario".length, ...ids.map((id) => id.length));
  const header = ["scenario".padEnd(width), ...results.map((result) => result.name.padEnd(9))].join("  ");
  const lines = [header, "-".repeat(header.length)];
  for (const id of ids) lines.push([id.padEnd(width), ...results.map((result) => cell(result, id).padEnd(9))].join("  "));
  process.stdout.write(`${lines.join("\n")}\n`);
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const { ids, problems } = loadScenarios(options.scenarios);
  const names = options.client === "all" ? ["python", "node"] : [options.client];
  const results = names.map((name) => checkClient(name, options.dirs[name] ?? join(ROOT, CLIENTS[name].defaultDir), ids));
  printTable(ids, results);
  const all = [...problems, ...results.flatMap((result) => result.problems)];
  if (all.length === 0) {
    process.stdout.write(`conformance: ${ids.length} scenarios, each tagged once in ${names.join(" and ")}\n`);
    return;
  }
  process.stderr.write(`conformance: ${all.length} problem(s)\n${all.map((problem) => `  ${problem}`).join("\n")}\n`);
  process.exitCode = 1;
}

try {
  main();
} catch (error) {
  process.stderr.write(`check-client-conformance: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 2;
}
