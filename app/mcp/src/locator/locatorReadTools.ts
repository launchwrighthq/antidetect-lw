// The locator tools that read a match and send no input (browser-client spec
// 2.4): locator_wait_for, locator_query and locator_evaluate. They run in the
// isolated world, so the page sees nothing.

import type { LocatorEvaluateResult, LocatorQueryResult } from "@antidetect/contracts";
import type { ToolHandler } from "../engineController.ts";
import { deadlineFrom, pollUntil } from "../polling.ts";
import { optionalEnum, optionalString, requireString } from "../toolArgs.ts";
import { jsonResult } from "../toolResults.ts";
import { describeTarget, hasArea, inspect, LocatorScriptError, readTarget, runScript, type ElementState } from "./locatorState.ts";

const WAIT_STATES = ["attached", "detached", "visible", "hidden"] as const;
type WaitState = (typeof WAIT_STATES)[number];

const isVisible = (state: ElementState) => state.found && state.visible === true && hasArea(state.box);

const REACHED: Record<WaitState, (state: ElementState) => boolean> = {
  attached: (state) => state.found,
  detached: (state) => !state.found,
  visible: isVisible,
  hidden: (state) => !isVisible(state),
};

function queryResult(state: ElementState, attribute: string | undefined): LocatorQueryResult {
  if (!state.found) return { count: state.count };
  const result: LocatorQueryResult = {
    count: state.count,
    visible: isVisible(state),
    text: state.text ?? "",
    innerText: state.innerText ?? "",
  };
  if (result.visible) result.box = state.box;
  if (state.checked !== null && state.checked !== undefined) result.checked = state.checked;
  if (state.value !== null && state.value !== undefined) result.value = state.value;
  if (attribute !== undefined) result.attribute = state.attribute ?? null;
  return result;
}

export const locatorReadTools: Readonly<Record<string, ToolHandler>> = {
  locator_wait_for: async (controller, args) => {
    const wanted = optionalEnum(args, "state", WAIT_STATES) ?? "visible";
    const target = readTarget(args);
    const deadline = deadlineFrom(args);
    const state = await pollUntil(deadline, `${describeTarget(target)} did not become ${wanted}`, async () => {
      const current = await inspect(controller, target);
      return REACHED[wanted](current) ? current : undefined;
    });
    return jsonResult({ ok: true, count: state.count });
  },
  locator_query: async (controller, args) => {
    const attribute = optionalString(args, "attribute");
    const state = await inspect(controller, readTarget(args), attribute);
    return jsonResult(queryResult(state, attribute));
  },
  locator_evaluate: async (controller, args) => {
    const script = requireString(args, "script");
    const target = readTarget(args);
    const deadline = deadlineFrom(args);
    const request = { ...target, op: "evaluate" as const, arg: args["arg"] ?? null };
    const result = await pollUntil<LocatorEvaluateResult>(deadline, `${describeTarget(target)} did not become attached`, async () => {
      try {
        const answer = await runScript(controller, request, script);
        return answer["found"] === true ? { ok: true, json: answer["value"] } : undefined;
      } catch (error) {
        if (error instanceof LocatorScriptError) return { ok: false, error: error.message };
        throw error;
      }
    });
    return jsonResult(result);
  },
};
