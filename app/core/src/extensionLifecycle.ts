// The extension lifecycle port of the MCP tools list_extensions,
// install_extension, set_extension_enabled and remove_extension_data
// (extension-automation spec 2.8, D14). Each call reads the switch of the
// profile from profile_options, so it works on a stopped profile too. The
// library service writes the rows and runs the live load and unload.

import { readFile } from "node:fs/promises";
import { basename, isAbsolute, join } from "node:path";
import type { EngineExtensionInfo, ExtensionEntry, ProfileOptions } from "@antidetect/contracts";
import { ToolError, type ExtensionLifecyclePort } from "@antidetect/mcp";
import { manifestExtensionInfo } from "./extensionEntryInfo.ts";
import type { ExtensionLibraryService, StageRequest } from "./extensionLibrary.ts";
import { extensionHttpError } from "./extensionRoutes.ts";
import { requireStoreRef } from "./storeRef.ts";
import type { LaunchedSession } from "./sessionManager.ts";
import type { LiveLoadEntry, ProfileExtensions } from "./dto.ts";

export interface ExtensionLifecycleDeps {
  library: ExtensionLibraryService;
  optionsFor: (profileId: string) => ProfileOptions;
  session: (profileId: string) => Pick<LaunchedSession, "controller" | "extensionAutomationEngine"> | undefined;
  // <dataDir>/extensions (profile-extensions spec 2.4).
  libraryDir: string;
}

// A store link or id, else an absolute path of a .crx file or a folder (spec 2.8).
async function stageRequest(source: string): Promise<StageRequest> {
  if (!isAbsolute(source)) return { source: "store", ref: requireStoreRef(source) };
  if (!source.toLowerCase().endsWith(".crx")) return { source: "folder", path: source };
  return { source: "crx", bytes: await readFile(source), fileName: basename(source) };
}

function liveLoadOf(state: ProfileExtensions, extensionId: string): LiveLoadEntry | undefined {
  return state.liveLoad?.find((entry) => entry.profileId === state.profileId && entry.extensionId === extensionId);
}

export function extensionLifecycle(deps: ExtensionLifecycleDeps): ExtensionLifecyclePort {
  const { library } = deps;

  function requireSwitch(profileId: string): void {
    if (deps.optionsFor(profileId).automation.extensions) return;
    throw new ToolError(
      "extension_automation_off",
      `profile ${profileId} does not let agents drive extensions; turn on "Let agents drive extensions" in its editor, Automation group`,
    );
  }

  // The extensions the running engine holds, or null for a stopped profile.
  async function engineExtensions(profileId: string): Promise<EngineExtensionInfo[] | null> {
    const session = deps.session(profileId);
    if (!session) return null;
    return (await session.controller.call("listExtensions", {})).extensions;
  }

  // A running profile on an engine without the methods refuses every tool (spec 2.2).
  async function guard(profileId: string): Promise<void> {
    requireSwitch(profileId);
    const session = deps.session(profileId);
    if (session?.extensionAutomationEngine !== "missing") return;
    throw new ToolError(
      "engine_without_extension_automation",
      `the engine of profile ${profileId} has no extension automation; update the engine and launch the profile again`,
    );
  }

  async function entries(profileId: string, alsoIds: readonly string[] = []): Promise<ExtensionEntry[]> {
    const state = await library.profileExtensions(profileId);
    const loaded = new Map((await engineExtensions(profileId))?.map((info) => [info.id, info]) ?? []);
    // The agent contract names an inherited extension "group", All profiles included.
    const origins = new Map(
      state.launchSet.map((entry) => [entry.id, entry.origin === "profile" ? ("profile" as const) : ("group" as const)]),
    );
    const versions = new Map(state.entries.map((entry) => [entry.id, entry.version]));
    const ids = [...new Set([...origins.keys(), ...loaded.keys(), ...alsoIds])];
    return Promise.all(
      ids.map(async (id): Promise<ExtensionEntry> => {
        const engine = loaded.get(id);
        const version = versions.get(id);
        if (!engine && version === undefined) throw notInLibrary(id);
        const info = engine ?? (await manifestExtensionInfo(id, join(deps.libraryDir, id, version!)));
        return { ...info, loaded: engine !== undefined, inLaunchSet: origins.has(id), source: origins.get(id) ?? null };
      }),
    );
  }

  async function entryOf(profileId: string, extensionId: string): Promise<ExtensionEntry> {
    const found = (await entries(profileId, [extensionId])).find((entry) => entry.id === extensionId);
    if (!found) throw new Error(`extension ${extensionId} left the list of profile ${profileId} during the call`);
    return found;
  }

  async function requireInLibrary(profileId: string, extensionId: string): Promise<void> {
    const state = await library.profileExtensions(profileId);
    if (!state.entries.some((entry) => entry.id === extensionId)) throw notInLibrary(extensionId);
  }

  // A stage refusal answers its code, as the Add dialog shows it (profile-extensions 2.6).
  async function stageAndCommit(source: string): Promise<{ id: string; permissions: string[] }> {
    const context = `install_extension ${source}`;
    try {
      const staged = await library.stage(await stageRequest(source));
      const existing = staged.refusal?.code === "already_in_library";
      if (staged.refusal && !existing) {
        await library.cancel(staged.stageId);
        throw new ToolError(staged.refusal.code, staged.refusal.message);
      }
      const risk = staged.risks[0];
      if (risk && !existing) {
        await library.cancel(staged.stageId);
        throw new ToolError(risk.code, `${risk.message} Only a person accepts this risk, in the app.`);
      }
      if (staged.id === null) throw new Error(`stage ${staged.stageId} of ${source} holds no extension id and no refusal`);
      if (existing) await library.cancel(staged.stageId);
      else await library.commit(staged.stageId);
      return { id: staged.id, permissions: [...staged.permissions, ...staged.hostPermissions] };
    } catch (error) {
      throw extensionHttpError(error, context);
    }
  }

  return {
    async list(profileId) {
      await guard(profileId);
      return entries(profileId);
    },
    async install(profileId, source) {
      await guard(profileId);
      const { id, permissions } = await stageAndCommit(source);
      await library.setProfileState(profileId, id, "on");
      return { entry: await entryOf(profileId, id), permissions };
    },
    async setEnabled(profileId, extensionId, enabled) {
      await guard(profileId);
      await requireInLibrary(profileId, extensionId);
      const state = await library.setProfileState(profileId, extensionId, enabled ? "on" : "off");
      const load = liveLoadOf(state, extensionId);
      if (load?.status === "failed" || load?.status === "unload_failed") {
        throw new ToolError(load.status === "failed" ? "live_load_failed" : "unload_failed", load.message ?? `the engine refused extension ${extensionId}`);
      }
      return entryOf(profileId, extensionId);
    },
    async removeData(profileId, extensionId) {
      await guard(profileId);
      await requireInLibrary(profileId, extensionId);
      await library.removeData(profileId, extensionId);
      return { removesAt: "next_launch" };
    },
  };
}

function notInLibrary(extensionId: string): ToolError {
  return new ToolError("extension_not_in_library", `no extension ${extensionId} in the library; install it with install_extension first`);
}
