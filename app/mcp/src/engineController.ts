// The automation client the MCP server drives: one typed call per engine method
// of engineIpc.ts, pointAt for a coordinate action and keyboard for keys. The MCP package depends
// on this interface, never on app/engine-host, so the integrator injects the
// real controller and a test injects the reference fake engine.

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type {
  CdpEndpoint,
  EngineMethod,
  EngineParams,
  EngineResult,
  KeyModifier,
  ListProfilesLaunched,
  Ok,
  Point,
  PointerButton,
  TabTarget,
} from "@antidetect/contracts";
import { ToolArgumentError } from "./toolResults.ts";

// A pointer action at a point in viewport CSS pixels of the top-level page
// (python-client spec 2.4). No engine method takes a point, so the controller
// plans the path from the last pointer point and sends dispatchGesture. A
// point outside the viewport fails with out_of_viewport and sends nothing. A
// drag presses at (x, y) and releases at (toX, toY) (browser-client spec 2.4).
// A tab sends the gesture to that tab; with none it goes to the default tab.
// A click or a drag holds each of its modifiers around the button press. A drag
// passes through each via point in order with the button held. A hold presses at
// (x, y) and releases durationMs later with the button held on the point. down
// and up hold the button across calls, at the last pointer point with no x and
// y. pinch and rotate move two fingers around (x, y) on a touch profile
// (agent-input-gaps spec 2.8, 2.14).
export type PointAction = (
  | { kind: "move"; x: number; y: number }
  | { kind: "click" | "doubleClick"; x: number; y: number; button: PointerButton; modifiers?: KeyModifier[] }
  | { kind: "drag"; x: number; y: number; toX: number; toY: number; button: PointerButton; modifiers?: KeyModifier[]; via?: Point[] }
  | { kind: "hold"; x: number; y: number; button: PointerButton; durationMs: number }
  | { kind: "down"; x?: number; y?: number; button: PointerButton }
  | { kind: "up"; x?: number; y?: number; button: PointerButton }
  | { kind: "pinch"; x: number; y: number; scale: number; durationMs: number }
  | { kind: "rotate"; x: number; y: number; degrees: number; durationMs: number }
) &
  TabTarget;

// Keys for the element that holds focus now, with human timing and no click.
// A press holds each modifier around the key, as a chord such as Control+a.
// down and up hold one key across calls; insertText commits text with no key
// event (agent-input-gaps spec 2.9, 2.10).
export type KeyAction = (
  | { kind: "type"; text: string }
  | { kind: "press"; key: string; modifiers?: KeyModifier[] }
  | { kind: "down"; key: string }
  | { kind: "up"; key: string }
  | { kind: "insertText"; text: string }
) &
  TabTarget;

export interface EngineController {
  call<M extends EngineMethod>(method: M, params: EngineParams<M>): Promise<EngineResult<M>>;
  pointAt(action: PointAction): Promise<Ok>;
  keyboard(action: KeyAction): Promise<Ok>;
}

export type ToolHandler = (controller: EngineController, args: Record<string, unknown>) => Promise<CallToolResult>;

export interface ProfileInfo {
  id: string;
  name: string;
  focused: boolean;
  // False for a profile that does not run; it then has focused false and cdp null.
  launched: boolean;
  engine: "real" | "fake";
  // The status name and the tag names (profile-organisation spec 2.11).
  status?: string;
  tags?: string[];
  // The open CDP endpoint, or null (automation-port D10). The core resolver fills it.
  cdp: CdpEndpoint | null;
}

// The list_profiles filters. tag and status hold an id or an exact name each;
// several tags match a profile that holds any of them. launched absent or true
// lists the launched profiles, false the profiles that do not run, "all" both.
export interface ProfileListFilter {
  search?: string;
  tag?: string[];
  status?: string;
  launched?: ListProfilesLaunched;
}

export interface ResolvedController {
  id: string;
  controller: EngineController;
}

// The core implements this (agent-control spec 2.10). resolve takes a profile id
// or an exact name; undefined means the focused session. It throws a
// ProfileSelectionError, or a plain Error when no profile is launched.
export interface ControllerResolver {
  resolve(profile?: string): ResolvedController;
  list(filter?: ProfileListFilter): Promise<ProfileInfo[]> | ProfileInfo[];
}

export type ProfileSelectionCode = "no_such_profile" | "invalid_profile";

export class ProfileSelectionError extends Error {
  readonly code: ProfileSelectionCode;

  constructor(code: ProfileSelectionCode, message: string) {
    super(message);
    this.name = "ProfileSelectionError";
    this.code = code;
  }
}

// An unknown tag or status name in a list_profiles filter. MCP reads
// "invalid_argument: <message>"; the HTTP tool route answers 400 invalid_argument.
export class ProfileFilterError extends ToolArgumentError {
  readonly code = "invalid_argument";

  constructor(message: string) {
    super(message);
    this.name = "ProfileFilterError";
  }
}
