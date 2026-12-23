// Route one tool call to the profile and tab it names (agent-control spec 2.10,
// 2.13). The dispatcher resolves the optional profile argument to a controller.
// A tab-scoped tool with no tab resolves the default tab's id once from
// listTabs. The handler then runs on that tab's lane with a controller bound to
// the tab, so a call with no tab queues behind a call that names its tab. One
// dispatcher serves the MCP server and the HTTP tool route, so their calls to
// one tab queue behind each other (python-client spec D2). call is the MCP form: an unknown tool name is a
// protocol error, and any other failure becomes an isError result. call also
// applies the agent guard (app spec D26). run is the form of the HTTP route and
// the core's own warm-up robot: it reads no agent guard, and it returns the
// handler result or throws the error as it is.
// import_cookies and export_cookies call the cookie file service of the options
// with the resolved profile id, on the profile lane, so they too need a launched profile.
// captcha_state and solve_captcha call the captcha solver port with the resolved
// profile and tab, outside the tab lane (captchaToolHandlers.ts says why).
// The profile lifecycle tools, such as launch_profile and hide_profile, call the
// profile lifecycle port with a profile that need not run, on no lane. The extension lifecycle tools
// call the extension lifecycle port the same way. wait_for_extension_surface
// polls for up to 120 s, so it runs on no lane and blocks no other tool.
// The backup and transfer tools, such as backup_profile and import_profile, call
// the backup port with a profile that need not run, on no lane. import_profile
// takes no profile.
// The proxy tools call the proxy rule port (tab-and-domain-proxy spec 2.9): the
// tab tools on the lane of their tab, the others with a profile that need not
// run, on no lane. new_tab calls that port only when it has a proxy argument.

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { mcpTools } from "@antidetect/contracts";
import type { TabId } from "@antidetect/contracts";
import { backupToolHandlers, type BackupPort, type BackupToolHandler } from "./backupToolHandlers.ts";
import { captchaToolHandlers, type CaptchaSolverPort, type CaptchaToolHandler } from "./captchaToolHandlers.ts";
import { cookieFileToolHandlers, type CookieFileService, type CookieFileToolHandler } from "./cookieFileToolHandlers.ts";
import type { ControllerResolver, EngineController, ProfileListFilter, ResolvedController } from "./engineController.ts";
import {
  extensionLifecycleToolHandlers,
  type ExtensionLifecyclePort,
  type ExtensionLifecycleToolHandler,
} from "./extensionToolHandlers.ts";
import { isInputTool } from "./inputTools.ts";
import { PROFILE_LANE, ProfileQueue } from "./profileQueue.ts";
import {
  launchedArgument,
  profileLifecycleToolHandlers,
  type ProfileLifecyclePort,
  type ProfileLifecycleToolHandler,
} from "./profileToolHandlers.ts";
import {
  newTabWithProxy,
  proxyProfileToolHandlers,
  proxyTabToolHandlers,
  type ProxyProfileToolHandler,
  type ProxyRulePort,
  type ProxyTabToolHandler,
} from "./proxyToolHandlers.ts";
import { onTab, resolveDefaultTab } from "./tabTarget.ts";
import { compact, optionalString, optionalStringOrArray, requireString, type ToolArgs } from "./toolArgs.ts";
import { toolHandlers } from "./toolHandlers.ts";
import { errorResult, jsonResult, ToolError } from "./toolResults.ts";

export interface ToolDispatcher {
  call(name: string, args: ToolArgs): Promise<CallToolResult>;
  // Throws ToolError unknown_tool for a name no handler serves.
  run(name: string, args: ToolArgs): Promise<CallToolResult>;
  has(name: string): boolean;
  // Run task on the lane of one tab, the lane that tab-scoped tools use, so a
  // CDP gesture and an MCP click on that tab queue (automation-port 2.6, R10).
  runOnTab<T>(profileId: string, tab: TabId, task: () => Promise<T>): Promise<T>;
}

const LIST_PROFILES = "list_profiles";
const NEW_TAB = "new_tab";

// The contract gives tab to every tab-scoped tool and to close_tab (spec 2.13).
// A tool with no tab property acts on the whole profile.
const TOOLS_WITH_TAB: ReadonlySet<string> = new Set(
  mcpTools.filter((tool) => Object.hasOwn(tool.inputSchema.properties, "tab")).map((tool) => tool.name),
);

const TOOLS_REQUIRING_TAB: ReadonlySet<string> = new Set(
  mcpTools.filter((tool) => tool.inputSchema.required?.includes("tab")).map((tool) => tool.name),
);

const TOOLS_WITHOUT_LANE: ReadonlySet<string> = new Set(["wait_for_extension_surface"]);

function tabArgument(name: string, args: ToolArgs): TabId | undefined {
  return TOOLS_REQUIRING_TAB.has(name) ? requireString(args, "tab") : optionalString(args, "tab");
}

// The filters of list_profiles (profile-organisation spec 2.11) and its launched
// argument, left out when absent.
function listFilter(args: ToolArgs): ProfileListFilter {
  return compact({
    search: optionalString(args, "search"),
    tag: optionalStringOrArray(args, "tag"),
    status: optionalString(args, "status"),
    launched: launchedArgument(args),
  });
}

async function targetTab(tab: TabId | undefined, controller: EngineController): Promise<TabId> {
  return tab ?? resolveDefaultTab(controller);
}

// The core answers the sync leader's name for a profile that a running sync
// holds, and undefined for any other profile (window-synchronizer spec 2.11).
export type InputGuard = (profileId: string) => { leaderName: string } | undefined;

// The core answers the profile name for a profile whose Allow agents switch is
// off, and undefined for a profile that an outside agent may drive.
export type AgentGuard = (profileId: string) => { profileName: string } | undefined;

export interface ToolDispatcherOptions {
  inputGuard?: InputGuard;
  agentGuard?: AgentGuard;
  cookieFiles?: CookieFileService;
  captcha?: CaptchaSolverPort;
  profiles?: ProfileLifecyclePort;
  extensionLifecycle?: ExtensionLifecyclePort;
  backups?: BackupPort;
  proxyRules?: ProxyRulePort;
}

function refuseDuringSync(name: string, profileId: string, guard: InputGuard | undefined): void {
  if (!guard || !isInputTool(name)) return;
  const sync = guard(profileId);
  if (!sync) return;
  throw new ToolError("sync_active", `${name} is refused: a sync led by ${sync.leaderName} drives this profile`);
}

function refuseWithoutAgents(profileId: string, guard: AgentGuard | undefined): void {
  const refused = guard?.(profileId);
  if (!refused) return;
  throw new ToolError(
    "agents_not_allowed",
    `profile "${refused.profileName}" (${profileId}) does not allow agents; turn on "Allow agents to drive this profile" in its editor, Automation group`,
  );
}

// The lifecycle port with each found profile checked against the guard.
function guardedPort(port: ProfileLifecyclePort, guard: AgentGuard | undefined): ProfileLifecyclePort {
  if (!guard) return port;
  return {
    ...port,
    find(profile) {
      const found = port.find(profile);
      refuseWithoutAgents(found.id, guard);
      return found;
    },
  };
}

export function createToolDispatcher(resolver: ControllerResolver, options: ToolDispatcherOptions = {}): ToolDispatcher {
  const queue = new ProfileQueue();
  const { inputGuard } = options;

  function has(name: string): boolean {
    return (
      name === LIST_PROFILES ||
      Object.hasOwn(toolHandlers, name) ||
      Object.hasOwn(cookieFileToolHandlers, name) ||
      Object.hasOwn(captchaToolHandlers, name) ||
      Object.hasOwn(profileLifecycleToolHandlers, name) ||
      Object.hasOwn(extensionLifecycleToolHandlers, name) ||
      Object.hasOwn(backupToolHandlers, name) ||
      Object.hasOwn(proxyTabToolHandlers, name) ||
      Object.hasOwn(proxyProfileToolHandlers, name)
    );
  }

  function resolve(args: ToolArgs, guard: AgentGuard | undefined): ResolvedController {
    const resolved = resolver.resolve(optionalString(args, "profile"));
    refuseWithoutAgents(resolved.id, guard);
    return resolved;
  }

  async function runCookieFileTool(name: string, handler: CookieFileToolHandler, args: ToolArgs, guard: AgentGuard | undefined): Promise<CallToolResult> {
    const service = options.cookieFiles;
    if (!service) throw new ToolError("cookie_files_unavailable", `${name} needs the core cookie service, and this server has none`);
    const { id } = resolve(args, guard);
    return queue.run(id, PROFILE_LANE, () => handler(service, id, args));
  }

  async function runCaptchaTool(name: string, handler: CaptchaToolHandler, args: ToolArgs, guard: AgentGuard | undefined): Promise<CallToolResult> {
    const port = options.captcha;
    if (!port) throw new ToolError("solvers_unavailable", `${name} needs the core solver service, and this server has none`);
    const named = tabArgument(name, args);
    const { id, controller } = resolve(args, guard);
    refuseDuringSync(name, id, inputGuard);
    return handler(port, id, await targetTab(named, controller), args);
  }

  async function runLifecycleTool(name: string, handler: ProfileLifecycleToolHandler, args: ToolArgs, guard: AgentGuard | undefined): Promise<CallToolResult> {
    const port = options.profiles;
    if (!port) throw new ToolError("profiles_unavailable", `${name} needs the core profile service, and this server has none`);
    return handler(guardedPort(port, guard), args);
  }

  // A named profile may be stopped, so the profile port finds it. With no
  // profile port, or no profile named, the resolver names a launched one.
  function lifecycleProfileId(args: ToolArgs, guard: AgentGuard | undefined): string {
    const profile = optionalString(args, "profile");
    if (profile === undefined || !options.profiles) return resolve(args, guard).id;
    const { id } = options.profiles.find(profile);
    refuseWithoutAgents(id, guard);
    return id;
  }

  async function runExtensionLifecycleTool(
    name: string,
    handler: ExtensionLifecycleToolHandler,
    args: ToolArgs,
    guard: AgentGuard | undefined,
  ): Promise<CallToolResult> {
    const port = options.extensionLifecycle;
    if (!port) throw new ToolError("extensions_unavailable", `${name} needs the core extension service, and this server has none`);
    return handler(port, lifecycleProfileId(args, guard), args);
  }

  async function runBackupTool(name: string, handler: BackupToolHandler, args: ToolArgs, guard: AgentGuard | undefined): Promise<CallToolResult> {
    const port = options.backups;
    if (!port) throw new ToolError("backups_unavailable", `${name} needs the core backup service, and this server has none`);
    return handler(port, { profileId: () => lifecycleProfileId(args, guard), allow: (id) => refuseWithoutAgents(id, guard) }, args);
  }

  function proxyRulePort(name: string): ProxyRulePort {
    const port = options.proxyRules;
    if (!port) throw new ToolError("proxies_unavailable", `${name} needs the core proxy service, and this server has none`);
    return port;
  }

  async function runProxyTabTool(name: string, handler: ProxyTabToolHandler, args: ToolArgs, guard: AgentGuard | undefined): Promise<CallToolResult> {
    const port = proxyRulePort(name);
    const tab = requireString(args, "tab");
    const { id } = resolve(args, guard);
    refuseDuringSync(name, id, inputGuard);
    return queue.run(id, { tab }, () => handler(port, id, tab, args));
  }

  async function runProxyProfileTool(name: string, handler: ProxyProfileToolHandler, args: ToolArgs, guard: AgentGuard | undefined): Promise<CallToolResult> {
    const port = proxyRulePort(name);
    return handler(port, lifecycleProfileId(args, guard), args);
  }

  async function runNewTabWithProxy(args: ToolArgs, guard: AgentGuard | undefined): Promise<CallToolResult> {
    const port = proxyRulePort(NEW_TAB);
    const { id } = resolve(args, guard);
    refuseDuringSync(NEW_TAB, id, inputGuard);
    return queue.run(id, PROFILE_LANE, () => newTabWithProxy(port, id, args));
  }

  async function listProfiles(args: ToolArgs, guard: AgentGuard | undefined): Promise<CallToolResult> {
    const profiles = await resolver.list(listFilter(args));
    return jsonResult({ profiles: guard ? profiles.filter((profile) => !guard(profile.id)) : profiles });
  }

  async function dispatch(name: string, args: ToolArgs, guard: AgentGuard | undefined): Promise<CallToolResult> {
    if (name === LIST_PROFILES) return listProfiles(args, guard);
    const lifecycleHandler = Object.hasOwn(profileLifecycleToolHandlers, name)
      ? profileLifecycleToolHandlers[name as keyof typeof profileLifecycleToolHandlers]
      : undefined;
    if (lifecycleHandler) return runLifecycleTool(name, lifecycleHandler, args, guard);
    const extensionLifecycleHandler = Object.hasOwn(extensionLifecycleToolHandlers, name)
      ? extensionLifecycleToolHandlers[name as keyof typeof extensionLifecycleToolHandlers]
      : undefined;
    if (extensionLifecycleHandler) return runExtensionLifecycleTool(name, extensionLifecycleHandler, args, guard);
    const backupHandler = Object.hasOwn(backupToolHandlers, name) ? backupToolHandlers[name as keyof typeof backupToolHandlers] : undefined;
    if (backupHandler) return runBackupTool(name, backupHandler, args, guard);
    const proxyTabHandler = Object.hasOwn(proxyTabToolHandlers, name) ? proxyTabToolHandlers[name as keyof typeof proxyTabToolHandlers] : undefined;
    if (proxyTabHandler) return runProxyTabTool(name, proxyTabHandler, args, guard);
    const proxyProfileHandler = Object.hasOwn(proxyProfileToolHandlers, name)
      ? proxyProfileToolHandlers[name as keyof typeof proxyProfileToolHandlers]
      : undefined;
    if (proxyProfileHandler) return runProxyProfileTool(name, proxyProfileHandler, args, guard);
    if (name === NEW_TAB && args["proxy"] !== undefined) return runNewTabWithProxy(args, guard);
    const cookieHandler = Object.hasOwn(cookieFileToolHandlers, name) ? cookieFileToolHandlers[name] : undefined;
    if (cookieHandler) return runCookieFileTool(name, cookieHandler, args, guard);
    const captchaHandler = Object.hasOwn(captchaToolHandlers, name) ? captchaToolHandlers[name] : undefined;
    if (captchaHandler) return runCaptchaTool(name, captchaHandler, args, guard);
    const handler = has(name) ? toolHandlers[name] : undefined;
    if (!handler) throw new ToolError("unknown_tool", `unknown tool ${name}`);
    if (!TOOLS_WITH_TAB.has(name)) {
      const { id, controller } = resolve(args, guard);
      refuseDuringSync(name, id, inputGuard);
      if (TOOLS_WITHOUT_LANE.has(name)) return handler(controller, args);
      return queue.run(id, PROFILE_LANE, () => handler(controller, args));
    }
    const named = tabArgument(name, args);
    const { id, controller } = resolve(args, guard);
    refuseDuringSync(name, id, inputGuard);
    const tab = await targetTab(named, controller);
    return queue.run(id, { tab }, () => handler(onTab(controller, tab), args));
  }

  return {
    has,
    run: (name, args) => dispatch(name, args, undefined),
    runOnTab: (profileId, tab, task) => queue.run(profileId, { tab }, task),
    async call(name, args) {
      if (!has(name)) throw new Error(`unknown tool ${name}`);
      try {
        return await dispatch(name, args, options.agentGuard);
      } catch (err) {
        return errorResult(err);
      }
    },
  };
}
