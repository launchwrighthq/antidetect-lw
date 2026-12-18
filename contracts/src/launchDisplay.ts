// Where a session draws (hidden-display spec 2.5): the user's desktop, or a
// private screen that no person sees. A launch with no display is visible (D5).

export type LaunchDisplay = "visible" | "hidden";

export const LAUNCH_DISPLAYS: readonly LaunchDisplay[] = ["visible", "hidden"];

export function isLaunchDisplay(value: unknown): value is LaunchDisplay {
  return typeof value === "string" && (LAUNCH_DISPLAYS as readonly string[]).includes(value);
}

// The code field of a launch, show, hide or focus failure (spec 2.5, 2.7). The
// HTTP statuses are 422, 409, 422, 503, 409 and 409 in this order. engine_too_old
// is a hide on an engine without setDesktopPresence (agent-display spec 2.7).
export type LaunchErrorCode =
  | "invalid_display"
  | "already_running"
  | "display_unavailable"
  | "display_failed"
  | "not_launched"
  | "engine_too_old";
