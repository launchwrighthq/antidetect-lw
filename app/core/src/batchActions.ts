// The planners of the batch actions that act on existing profiles: launch, stop,
// delete, clone, selfTest, move and tags (bulk-actions spec 2.4, D3). Each item
// calls the CoreApi method of the single route, so one profile and many behave
// the same. A planner refuses bad params with 422 invalid_params before any write.

import { isLaunchDisplay, type BatchAction, type LaunchDisplay, type LaunchOrigin } from "@antidetect/contracts";
import { unprocessable } from "./errors.ts";
import type { BatchDeps, BatchPlan, ItemOutcome, OrganisationPort, PlannedItem } from "./batchPlan.ts";

export const PROFILE_ACTIONS = ["launch", "stop", "delete", "clone", "selfTest", "move", "tags"] as const;
export type ProfileAction = (typeof PROFILE_ACTIONS)[number];

export function isProfileAction(action: BatchAction): action is ProfileAction {
  return (PROFILE_ACTIONS as readonly string[]).includes(action);
}

type ItemRun = (profileId: string) => Promise<ItemOutcome>;

interface ActionPlan {
  run: ItemRun;
  storedParams: Record<string, unknown>;
  skip?: (profileId: string, label: string) => PlannedItem["skip"];
}

export function invalidParams(message: string): Error {
  return unprocessable(message, { code: "invalid_params" });
}

export async function planProfileAction(
  deps: BatchDeps,
  action: ProfileAction,
  profileIds: string[],
  params: Record<string, unknown>,
  origin?: LaunchOrigin,
): Promise<BatchPlan> {
  const plan = actionPlan(deps, action, params, origin);
  const names = new Map((await deps.ctx.profiles.list()).map((profile) => [profile.id, profile.name]));
  const items = [...new Set(profileIds)].map((profileId): PlannedItem => {
    const label = names.get(profileId) ?? profileId;
    const skip = plan.skip?.(profileId, label);
    return { profileId, row: null, label, proxyLabel: null, ...(skip ? { skip } : {}), run: () => plan.run(profileId) };
  });
  return { items, storedParams: plan.storedParams };
}

function actionPlan(deps: BatchDeps, action: ProfileAction, params: Record<string, unknown>, origin?: LaunchOrigin): ActionPlan {
  const { api } = deps;
  switch (action) {
    case "launch":
      return launchPlan(deps, params, origin);
    case "stop":
      return { storedParams: {}, run: (id) => stopAfterLaunch(deps, id) };
    case "delete":
      return { storedParams: {}, run: async (id) => (await api.deleteProfile(id), {}) };
    case "clone":
      return { storedParams: {}, run: async (id) => ({ resultProfileId: (await api.cloneProfile(id)).id }) };
    case "selfTest":
      return { storedParams: {}, run: async (id) => (await api.runSelfTest(id), {}) };
    case "move":
      return movePlan(deps, params);
    case "tags":
      return tagsPlan(deps, params);
  }
}

// A launch in flight ends first, so the stop leaves no engine (stop-all-restore 2.2, step 4).
async function stopAfterLaunch(deps: BatchDeps, profileId: string): Promise<ItemOutcome> {
  await deps.ctx.sessions.launchSettled?.(profileId);
  await deps.api.stopProfile(profileId);
  return {};
}

// origin comes from the request header, never from params (stop-all-restore D12).
function launchPlan(deps: BatchDeps, params: Record<string, unknown>, origin?: LaunchOrigin): ActionPlan {
  const display: unknown = params.display ?? "visible";
  if (!isLaunchDisplay(display)) throw invalidParams(`display ${JSON.stringify(display)} is not "visible" or "hidden"`);
  const chosen: LaunchDisplay = display;
  return {
    storedParams: { display: chosen, ...(origin ? { origin } : {}) },
    skip: (profileId, label) =>
      deps.ctx.sessions.get(profileId)
        ? { code: "already_running", message: `profile ${label} is already running` }
        : undefined,
    run: async (id) => (await deps.api.launchProfile(id, chosen, true, false, origin), {}),
  };
}

// {groupId: string | null} or {groupName}. A new name creates the group once.
function movePlan(deps: BatchDeps, params: Record<string, unknown>): ActionPlan {
  const { groupId, groupName } = params;
  if (groupName !== undefined) {
    if (typeof groupName !== "string" || groupName.trim() === "") throw invalidParams("groupName must be a non-empty string");
    const name = groupName.trim();
    let resolved: Promise<string> | undefined;
    const target = (): Promise<string> => (resolved ??= groupIdByName(deps, name));
    return { storedParams: { groupName: name }, run: async (id) => (await deps.api.updateProfile(id, { groupId: await target() }), {}) };
  }
  if (groupId !== null && typeof groupId !== "string") throw invalidParams("move needs {groupId: string or null} or {groupName}");
  return { storedParams: { groupId }, run: async (id) => (await deps.api.updateProfile(id, { groupId }), {}) };
}

async function groupIdByName(deps: BatchDeps, name: string): Promise<string> {
  const wanted = name.toLowerCase();
  const existing = (await deps.api.listGroups()).find((group) => group.name.toLowerCase() === wanted);
  return existing ? existing.id : (await deps.api.createGroup(name)).id;
}

function stringList(value: unknown, key: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string" && entry.trim() !== "")) {
    throw invalidParams(`${key} must be a list of tag names`);
  }
  return [...new Set(value.map((entry: string) => entry.trim()))];
}

// {add: string[], remove: string[]} through the tag service of profile-organisation (D16).
// The new tag set goes through updateProfile, so a team profile takes the team
// checks of an edit and its record goes to the server (team-sharing spec 2.6).
function tagsPlan(deps: BatchDeps, params: Record<string, unknown>): ActionPlan {
  const organisation = deps.organisation;
  if (!organisation) {
    throw invalidParams("the tags action needs profile-organisation, which this core does not have yet");
  }
  const add = stringList(params.add, "add");
  const remove = stringList(params.remove, "remove");
  if (add.length === 0 && remove.length === 0) throw invalidParams("tags needs at least one name in add or remove");
  let resolved: Promise<Map<string, string>> | undefined;
  const tagIds = (): Promise<Map<string, string>> => (resolved ??= tagIdsByName(organisation, add));
  return {
    storedParams: { add, remove },
    run: async (profileId) => {
      const ids = await tagIds();
      const held = new Set((await deps.ctx.profiles.get(profileId))?.tags?.map((tag) => tag.id) ?? []);
      for (const name of add) held.add(ids.get(name.toLowerCase()) as string);
      for (const name of remove) held.delete(ids.get(name.toLowerCase()) ?? "");
      await deps.api.updateProfile(profileId, { tagIds: [...held] });
      return {};
    },
  };
}

// Lower-case name to tag id. A tag to add that does not exist is created once.
async function tagIdsByName(organisation: OrganisationPort, add: string[]): Promise<Map<string, string>> {
  const ids = new Map((await organisation.listTags()).map((tag) => [tag.name.toLowerCase(), tag.id]));
  for (const name of add) {
    if (!ids.has(name.toLowerCase())) ids.set(name.toLowerCase(), (await organisation.createTag({ name })).id);
  }
  return ids;
}
