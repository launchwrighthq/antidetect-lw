// The release script refuses a dirty tree and an untagged HEAD (client-languages D9). Each test
// copies the script and package.json into a new git repository, so both checks run on a tree the
// test controls. Both refusals happen before the compile, so no toolchain is copied.
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const PACKAGE = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT_NAME = "build-antidetect-client-node-tarball.sh";
const SCRIPT = resolve(PACKAGE, "..", "..", "tools", SCRIPT_NAME);
const TAG = `antidetect-lw-node-v${(JSON.parse(readFileSync(join(PACKAGE, "package.json"), "utf8")) as { version: string }).version}`;
const GIT = ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "core.hooksPath=/dev/null",
  "-c", "commit.gpgsign=false"];

const repos: string[] = [];

function releaseRepo(): string {
  const repo = mkdtempSync(join(tmpdir(), "client-node-release-"));
  repos.push(repo);
  mkdirSync(join(repo, "tools"));
  copyFileSync(SCRIPT, join(repo, "tools", SCRIPT_NAME));
  mkdirSync(join(repo, "packages", "antidetect-client-node"), { recursive: true });
  copyFileSync(join(PACKAGE, "package.json"), join(repo, "packages", "antidetect-client-node", "package.json"));
  git(repo, "init", "-q", "-b", "main");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "release");
  return repo;
}

function git(repo: string, ...args: string[]): void {
  execFileSync("git", [...GIT, ...args], { cwd: repo, stdio: "pipe" });
}

function build(repo: string): { status: number | null; stderr: string } {
  const result = spawnSync("bash", [join(repo, "tools", SCRIPT_NAME)], { cwd: repo, encoding: "utf8" });
  return { status: result.status, stderr: result.stderr };
}

afterEach(() => {
  for (const repo of repos.splice(0)) rmSync(repo, { recursive: true, force: true });
});

describe("build-antidetect-client-node-tarball.sh", () => {
  it("refuses a dirty tree", () => {
    const repo = releaseRepo();
    git(repo, "tag", TAG);
    writeFileSync(join(repo, "stray.txt"), "dirty\n");
    const result = build(repo);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("refused: clean tree");
  });

  it("refuses a HEAD without the release tag", () => {
    const repo = releaseRepo();
    const result = build(repo);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(`refused: release tag: ${TAG} does not point at HEAD`);
  });
});
