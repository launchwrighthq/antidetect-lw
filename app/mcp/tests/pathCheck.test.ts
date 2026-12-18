// The path refusals of agent-control spec 2.7 (R16). set_input_files and
// drop_files refuse a bad list before any engine call, with invalid_paths or
// not_a_file, and pass only real paths to the engine.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { createToolDispatcher } from "../src/index.ts";
import { checkUploadPaths } from "../src/pathCheck.ts";
import { singleResolver } from "./fakeController.ts";
import { actionCalls, scriptedController } from "./scriptedController.ts";

function text(result: CallToolResult): string {
  return (result.content as { text: string }[])[0]?.text ?? "";
}

describe("checkUploadPaths", () => {
  let dir: string;
  let file: string;
  let folder: string;

  beforeAll(async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), "antidetect-paths-")));
    file = join(dir, "photo.png");
    folder = join(dir, "album");
    await writeFile(file, "png");
    await mkdir(folder);
    await symlink(file, join(dir, "link.png"));
    await symlink(folder, join(dir, "link-folder"));
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it("returns the real path of a symlink to a file", async () => {
    expect(await checkUploadPaths([file, join(dir, "link.png")])).toEqual([file, file]);
  });

  it.each([
    ["an empty list", () => []],
    ["a missing list", () => undefined],
    ["a relative path", () => ["photo.png"]],
    ["a non-string path", () => [42]],
  ])("refuses %s with invalid_paths", async (_label, paths) => {
    await expect(checkUploadPaths(paths())).rejects.toMatchObject({ code: "invalid_paths" });
  });

  it.each([
    ["a folder", () => [folder]],
    ["a symlink to a folder", () => [join(dir, "link-folder")]],
    ["a missing file", () => [join(dir, "absent.png")]],
    ["a path under a file", () => [join(file, "child")]],
  ])("refuses %s with not_a_file", async (_label, paths) => {
    await expect(checkUploadPaths(paths())).rejects.toMatchObject({ code: "not_a_file" });
  });

  it("checks every path for invalid_paths before it reads the disk", async () => {
    await expect(checkUploadPaths([join(dir, "absent.png"), "relative.png"])).rejects.toMatchObject({
      code: "invalid_paths",
    });
  });

  it.each(["set_input_files", "drop_files"])("%s refuses each bad list before any engine action", async (tool) => {
    const controller = scriptedController({});
    const dispatcher = createToolDispatcher(singleResolver(controller));
    const cases: [unknown, string][] = [
      [[], "invalid_paths"],
      [["photo.png"], "invalid_paths"],
      [[folder], "not_a_file"],
      [[join(dir, "absent.png")], "not_a_file"],
    ];
    for (const [paths, code] of cases) {
      const result = await dispatcher.call(tool, { ref: "e1", paths });
      expect(result.isError).toBe(true);
      expect(text(result).startsWith(`${code}: `)).toBe(true);
    }
    expect(actionCalls(controller)).toEqual([]);
  });
});
