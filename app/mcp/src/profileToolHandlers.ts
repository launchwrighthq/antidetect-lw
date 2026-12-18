// launch_profile, stop_profile and focus_profile (agent-windows-without-frames
// spec 2.4, D4), show_profile and hide_profile (agent-display spec 2.7), and
// delete_profile (agent-delete-profile spec). Each takes a profile that need not
// run, so the dispatcher resolves no controller for them. The core implements
// the port over the functions of POST /api/profiles/:id/launch, /stop, /focus,
// /show, /hide and DELETE /api/profiles/:id, and its error codes go to the agent
// as they are.

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import {
  type DeleteProfileToolResult,
  isLaunchDisplay,
  LIST_PROFILES_LAUNCHED_VALUES,
  type FocusProfileToolResult,
  type LaunchDisplay,
  type LaunchProfileToolResult,
  type ListProfilesLaunched,
  type ProfileLifecycleToolName,
  type StopProfileToolResult,
} from "@antidetect/contracts";
import { ProfileFilterError } from "./engineController.ts";
import { optionalBoolean, requireString, type ToolArgs } from "./toolArgs.ts";
import { jsonResult, ToolError } from "./toolResults.ts";

export interface ProfileRef {
  id: string;
  name: string;
}

export interface ProfileLifecyclePort {
  // The live profile with this id, else with this exact name, launched or not.
  // No match and a name that two profiles share throw with code invalid_argument.
  find(profile: string): ProfileRef;
  // An undefined display follows the agentDisplay setting (agent-display spec 2.2).
  launch(
    id: string,
    display: LaunchDisplay | undefined,
    startPages: boolean,
  ): Promise<Pick<LaunchProfileToolResult, "display" | "displayReason" | "startPagesOpened">>;
  // A profile that does not run stops with no error.
  stop(id: string): Promise<void>;
  focus(id: string): Promise<FocusProfileToolResult>;
  show(id: string): Promise<{ display: LaunchDisplay; restarted: boolean }>;
  hide(id: string): Promise<{ display: LaunchDisplay }>;
  // A running profile stops first. trashed is true when the profile went to the trash.
  delete(id: string, permanent: boolean): Promise<{ trashed: boolean }>;
}

export type ProfileLifecycleToolHandler = (port: ProfileLifecyclePort, args: ToolArgs) => Promise<CallToolResult>;

function displayArgument(args: ToolArgs): LaunchDisplay | undefined {
  const display = args["display"];
  if (display === undefined) return undefined;
  if (!isLaunchDisplay(display)) {
    throw new ToolError("invalid_display", `display ${JSON.stringify(display)} is not "visible" or "hidden"`);
  }
  return display;
}

// The launched argument of list_profiles, undefined when absent.
export function launchedArgument(args: ToolArgs): ListProfilesLaunched | undefined {
  const launched = args["launched"];
  if (launched === undefined) return undefined;
  if (!LIST_PROFILES_LAUNCHED_VALUES.includes(launched as ListProfilesLaunched)) {
    throw new ProfileFilterError('launched must be true, false or "all"');
  }
  return launched as ListProfilesLaunched;
}

export const profileLifecycleToolHandlers: Readonly<Record<ProfileLifecycleToolName, ProfileLifecycleToolHandler>> = {
  launch_profile: async (port, args) => {
    const display = displayArgument(args);
    const startPages = optionalBoolean(args, "startPages") ?? true;
    const { id, name } = port.find(requireString(args, "profile"));
    const { display: opened, displayReason, startPagesOpened } = await port.launch(id, display, startPages);
    const result: LaunchProfileToolResult = {
      id,
      name,
      display: opened,
      ...(displayReason === undefined ? {} : { displayReason }),
      startPagesOpened,
    };
    return jsonResult(result);
  },
  stop_profile: async (port, args) => {
    const { id, name } = port.find(requireString(args, "profile"));
    await port.stop(id);
    const result: StopProfileToolResult = { id, name };
    return jsonResult(result);
  },
  focus_profile: async (port, args) => {
    const { id } = port.find(requireString(args, "profile"));
    const focused = await port.focus(id);
    const result: FocusProfileToolResult = { id, display: focused.display };
    return jsonResult(result);
  },
  show_profile: async (port, args) => {
    const { id } = port.find(requireString(args, "profile"));
    const { display, restarted } = await port.show(id);
    return jsonResult({ id, display, restarted });
  },
  hide_profile: async (port, args) => {
    const { id } = port.find(requireString(args, "profile"));
    const { display } = await port.hide(id);
    return jsonResult({ id, display });
  },
  delete_profile: async (port, args) => {
    const permanent = optionalBoolean(args, "permanent") ?? false;
    const { id, name } = port.find(requireString(args, "profile"));
    const { trashed } = await port.delete(id, permanent);
    const result: DeleteProfileToolResult = { id, name, trashed };
    return jsonResult(result);
  },
};
