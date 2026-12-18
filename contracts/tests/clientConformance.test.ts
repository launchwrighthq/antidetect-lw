import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const SCRIPT = fileURLToPath(new URL("../../tools/check-client-conformance.mjs", import.meta.url));
const SCENARIOS = fileURLToPath(new URL("../conformance/scenarios.json", import.meta.url));
const IDS = ["tab.popup_returns_new_tab", "core.navigate_returns_the_url"];

let root = "";

afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = "";
});

function fixture(python: string, node: string) {
  root = mkdtempSync(join(tmpdir(), "conformance-"));
  const scenarios = join(root, "scenarios.json");
  writeFileSync(scenarios, JSON.stringify(IDS.map((id) => ({ id, title: id }))));
  mkdirSync(join(root, "py/contract"), { recursive: true });
  mkdirSync(join(root, "node/contract"), { recursive: true });
  writeFileSync(join(root, "py/contract/test_tab_contract.py"), python);
  writeFileSync(join(root, "node/contract/tab.test.ts"), node);
  return ["--scenarios", scenarios, "--python-tests", join(root, "py"), "--node-tests", join(root, "node")];
}

function run(args: string[]) {
  const result = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
  return { status: result.status, out: result.stdout, err: result.stderr };
}

const PYTHON_OK = IDS.map((id) => `@pytest.mark.scenario("${id}")\ndef test_x(): pass\n`).join("\n");
const NODE_OK = IDS.map((id) => `it("[${id}] works", async () => {});`).join("\n");

describe("check-client-conformance", () => {
  it("passes when each client tags each scenario once, and prints the table", () => {
    const result = run(fixture(PYTHON_OK, NODE_OK));
    expect(result.err).toBe("");
    expect(result.status).toBe(0);
    expect(result.out).toMatch(/tab\.popup_returns_new_tab\s+ok\s+ok/);
    expect(result.out).toContain("2 scenarios, each tagged once in python and node");
  });

  it("fails on a missing, an unknown and a doubled id, per client", () => {
    const node = `it("[${IDS[0]}] a", () => {});\ntest("[${IDS[0]}] b", () => {});\nit("[tab.not_listed] c", () => {});`;
    const result = run(fixture(PYTHON_OK, node));
    expect(result.status).toBe(1);
    expect(result.err).toContain(`node: missing ${IDS[1]}`);
    expect(result.err).toContain(`node: ${IDS[0]} is used 2 times`);
    expect(result.err).toContain('node: unknown id "tab.not_listed"');
    expect(result.err).not.toContain("python:");
  });

  it("does not count a skipped Node test", () => {
    const node = `it.skip("[${IDS[0]}] a", () => {});\nit("[${IDS[1]}] b", () => {});`;
    const result = run(fixture(PYTHON_OK, node));
    expect(result.status).toBe(1);
    expect(result.err).toContain(`node: missing ${IDS[0]}`);
  });

  it("checks one client with --client", () => {
    const result = run([...fixture(PYTHON_OK, ""), "--client", "python"]);
    expect(result.status).toBe(0);
    expect(result.out).not.toMatch(/\bnode\b/);
  });

  it("fails when the client test folder does not exist", () => {
    const args = fixture(PYTHON_OK, NODE_OK);
    const result = run([...args, "--node-tests", join(root, "absent")]);
    expect(result.status).toBe(1);
    expect(result.err).toContain("node: no test folder");
  });

  it("refuses an unknown client with exit code 2", () => {
    const result = run(["--client", "ruby"]);
    expect(result.status).toBe(2);
    expect(result.err).toContain("--client must be python, node or all");
  });

  it("lists unique, well-formed ids with a title", () => {
    const list = JSON.parse(readFileSync(SCENARIOS, "utf8")) as { id: string; title: string }[];
    expect(new Set(list.map((entry) => entry.id)).size).toBe(list.length);
    for (const entry of list) {
      expect(entry.id).toMatch(/^[a-z0-9_]+\.[a-z0-9_]+$/);
      expect(entry.title.length).toBeGreaterThan(0);
    }
  });
});
