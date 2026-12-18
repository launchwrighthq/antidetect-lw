// The ControllerResolver the MCP server drives (agent-control spec 2.10). A
// profile argument is a profile id or an exact profile name; with none, the call
// goes to the focused session, the one the session manager last launched or the
// UI last focused. list narrows the launched profiles by the list_profiles
// filters (profile-organisation spec 2.11), and with launched false or "all" it
// also lists the profiles that do not run. profileLifecycle is the port of
// launch_profile, stop_profile and focus_profile (agent-windows-without-frames
// spec 2.4), show_profile and hide_profile (agent-display spec 2.7) and
// delete_profile (agent-delete-profile spec). allowAgentsGuard reads the Allow
// agents switch of a profile (app spec D26) for the MCP form of the dispatcher.

import {
  ProfileFilterError,
  type AgentGuard,
  ProfileSelectionError,
  ToolError,
  type ControllerResolver,
  type ProfileInfo,
  type ProfileLifecyclePort,
  type ProfileListFilter,
  type ProfileRef,
  type ResolvedController,
} from "@antidetect/mcp";
import type { Db } from "@antidetect/profiles";
import type { AgentDisplay, LaunchDisplay } from "@antidetect/contracts";
import type { CoreApi } from "./coreApi.ts";
import { HttpError } from "./errors.ts";
import type { ProfileOptionsStore } from "./profileOptionsStore.ts";
import type { ProfileDirectory } from "./profileNames.ts";
import { cdpEndpointOf, type LaunchedSession, type SessionManager } from "./sessionManager.ts";

// The part of ProfileQuery (profileQuery.ts) that list_profiles sets: ids only.
export interface ResolverProfileQuery {
  search?: string;
  tag?: string[];
  status?: string[];
}

export interface ResolverDeps {
  sessions: SessionManager;
  // Every live profile, launched or not, so a shared name is caught.
  profileNames: ProfileDirectory;
  // The engine every launch starts, the same value GET /api/health reports.
  engine: "real" | "fake";
  // The filter of GET /api/profiles. A harness that never filters leaves it out.
  queryProfiles?: (query: ResolverProfileQuery) => Promise<readonly { id: string }[]>;
}

function idOf(ref: string, lookup: (ref: string) => string | undefined, kind: "tag" | "status"): string {
  const id = lookup(ref);
  if (id === undefined) throw new ProfileFilterError(`no ${kind} "${ref}"; pass a ${kind} id or an exact ${kind} name`);
  return id;
}

// The query for a filter with tag and status names turned into ids, or null
// when the filter sets nothing.
function profileQuery(filter: ProfileListFilter, directory: ProfileDirectory): ResolverProfileQuery | null {
  const query: ResolverProfileQuery = {};
  if (filter.search !== undefined) query.search = filter.search;
  if (filter.tag !== undefined) query.tag = filter.tag.map((ref) => idOf(ref, (value) => directory.tagId(value), "tag"));
  if (filter.status !== undefined) query.status = [idOf(filter.status, (value) => directory.statusId(value), "status")];
  return Object.keys(query).length === 0 ? null : query;
}

export function sessionResolver(deps: ResolverDeps): ControllerResolver {
  const { sessions } = deps;

  function resolved(session: LaunchedSession): ResolvedController {
    return { id: session.profileId, controller: session.controller };
  }

  function byName(profile: string): LaunchedSession {
    const matches = deps.profileNames.names().filter((entry) => entry.name === profile);
    if (matches.length > 1) {
      const ids = matches.map((entry) => entry.id).join(", ");
      throw new ProfileSelectionError("invalid_profile", `profile name "${profile}" matches ${ids}; pass the id`);
    }
    const session = matches.length === 1 ? sessions.get(matches[0]!.id) : undefined;
    if (!session) throw new ProfileSelectionError("no_such_profile", `profile "${profile}" is not launched`);
    return session;
  }

  return {
    resolve(profile?: string): ResolvedController {
      if (profile === undefined) {
        const focused = sessions.focused();
        if (!focused) throw new Error("no launched profile to drive; launch a profile first");
        return resolved(focused);
      }
      return resolved(sessions.get(profile) ?? byName(profile));
    },
    async list(filter: ProfileListFilter = {}): Promise<ProfileInfo[]> {
      const query = profileQuery(filter, deps.profileNames);
      let matched: Set<string> | null = null;
      if (query !== null) {
        if (!deps.queryProfiles) throw new Error("list_profiles filters need queryProfiles in the resolver deps");
        matched = new Set((await deps.queryProfiles(query)).map((profile) => profile.id));
      }
      const wanted = filter.launched ?? true;
      const running = new Map(sessions.listActive().map((session) => [session.profileId, session]));
      const all = deps.profileNames.names();
      const names = new Map(all.map((entry) => [entry.id, entry.name]));
      // The launched profiles come first, in session order.
      const ids = [
        ...(wanted === false ? [] : running.keys()),
        ...(wanted === true ? [] : all.map((entry) => entry.id).filter((id) => !running.has(id))),
      ].filter((id) => matched === null || matched.has(id));
      const labels = deps.profileNames.labels(ids);
      const focusedId = sessions.focused()?.profileId;
      return ids.map((id) => {
        const session = running.get(id);
        return {
          id,
          name: names.get(id) ?? id,
          focused: id === focusedId,
          launched: session !== undefined,
          engine: deps.engine,
          status: labels.get(id)?.status ?? "",
          tags: labels.get(id)?.tags ?? [],
          cdp: session ? cdpEndpointOf(session) : null,
        };
      });
    },
  };
}

export interface LifecycleDeps {
  // Every live profile, launched or not. A trashed profile matches nothing.
  profileNames: ProfileDirectory;
  // The functions of POST /api/profiles/:id/launch, /stop, /focus, /show, /hide
  // and of DELETE /api/profiles/:id. A getter, because buildCore makes the core
  // context after the dispatcher.
  api: () => Pick<
    CoreApi,
    "launchProfile" | "stopProfile" | "focusProfile" | "showProfile" | "hideProfile" | "deleteProfile" | "hiddenDisplayGap"
  >;
  // The running sessions, for not_launched and not_agent_session.
  sessions: Pick<SessionManager, "get">;
  // The agentDisplay setting, read at each call (agent-display spec 2.2).
  agentDisplay: () => AgentDisplay;
}

interface AgentLaunchDisplay {
  display: LaunchDisplay;
  displayReason?: string;
}

// An explicit display wins. Hidden and Auto ask for the hidden display, and a
// host with none opens the profile visible and says why.
async function agentLaunchDisplay(deps: LifecycleDeps, id: string, display: LaunchDisplay | undefined): Promise<AgentLaunchDisplay> {
  if (display !== undefined) return { display };
  if (deps.agentDisplay() === "visible") return { display: "visible" };
  const gap = await deps.api().hiddenDisplayGap(id);
  return gap === null ? { display: "hidden" } : { display: "visible", displayReason: gap };
}

function requireRunning(deps: LifecycleDeps, id: string): LaunchedSession {
  const session = deps.sessions.get(id);
  if (!session) throw new ToolError("not_launched", `profile ${id} is not running; launch it first`);
  return session;
}

function findProfile(directory: ProfileDirectory, profile: string): ProfileRef {
  const entries = directory.names();
  const byId = entries.find((entry) => entry.id === profile);
  if (byId) return byId;
  const matches = entries.filter((entry) => entry.name === profile);
  if (matches.length > 1) {
    const ids = matches.map((entry) => entry.id).join(", ");
    throw new ToolError("invalid_argument", `profile name "${profile}" matches ${ids}; pass the id`);
  }
  const [match] = matches;
  if (!match) throw new ToolError("invalid_argument", `no profile "${profile}"; pass a profile id or an exact profile name`);
  return match;
}

export function profileLifecycle(deps: LifecycleDeps): ProfileLifecyclePort {
  return {
    find: (profile) => findProfile(deps.profileNames, profile),
    async launch(id, display, startPages) {
      const chosen = await agentLaunchDisplay(deps, id, display);
      const ack = await deps.api().launchProfile(id, chosen.display, startPages, true);
      const reason = chosen.displayReason === undefined ? {} : { displayReason: chosen.displayReason };
      return { display: ack.display, ...reason, startPagesOpened: ack.startPages.opened.length };
    },
    async show(id) {
      if (deps.agentDisplay() === "hidden") {
        throw new ToolError(
          "show_not_allowed",
          "Settings keeps agent windows hidden; ask the person to press Show on the profile in the app, or to choose Auto for the agent browser window in Settings",
        );
      }
      requireRunning(deps, id);
      const ack = await deps.api().showProfile(id, undefined, true);
      return { display: ack.display, restarted: ack.restarted };
    },
    async hide(id) {
      const session = requireRunning(deps, id);
      if (!session.agentSession && !session.agentShown) {
        throw new ToolError("not_agent_session", `profile ${id} runs in a window that a person opened; only a profile that an agent launched or showed can be hidden`);
      }
      return { display: (await deps.api().hideProfile(id)).display };
    },
    async stop(id) {
      await deps.api().stopProfile(id);
    },
    focus: (id) => deps.api().focusProfile(id),
    async delete(id, permanent) {
      try {
        return await deps.api().deleteProfile(id, permanent);
      } catch (err) {
        // The 409 of a busy profile has no code; the agent reads it as conflict.
        if (err instanceof HttpError && err.statusCode === 409 && err.code === undefined) throw new ToolError("conflict", err.message);
        throw err;
      }
    },
  };
}

export function allowAgentsGuard(options: Pick<ProfileOptionsStore, "get">, db: Db): AgentGuard {
  const nameOf = db.prepare("SELECT name FROM profiles WHERE id = ?");
  return (profileId) => {
    if (options.get(profileId).automation.allowAgents) return undefined;
    const row = nameOf.get(profileId) as { name: string } | undefined;
    return { profileName: row?.name ?? profileId };
  };
}
