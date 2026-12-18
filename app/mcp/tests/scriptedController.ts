// A controller that records every engine call and answers from a per-method
// script. A test reads calls to check the order and the params a tool sent.
// With no listTabs in the script, listTabs answers one tab, DEFAULT_TAB, that
// is the default, so a call with no tab resolves to it (agent-control spec 2.13).

import type { EngineMethod, EngineParams, EngineResult, Ok, TabInfo } from "@antidetect/contracts";
import type { EngineController, KeyAction, PointAction } from "../src/engineController.ts";

export interface RecordedCall {
  method: EngineMethod | "pointAt" | "keyboard";
  params: unknown;
}

type Answers = { [M in EngineMethod]?: (params: EngineParams<M>) => Promise<EngineResult<M>> | EngineResult<M> } & {
  pointAt?: (action: PointAction) => Promise<Ok> | Ok;
  keyboard?: (action: KeyAction) => Promise<Ok> | Ok;
};

export const DEFAULT_TAB = "tab-1";

// The call a tool with no tab makes first to resolve the default tab.
export const RESOLVE_DEFAULT_TAB: RecordedCall = { method: "listTabs", params: {} };

export function tabInfo(id: string, fields: Partial<TabInfo> = {}): TabInfo {
  return { id, url: "about:blank", title: "blank", windowId: "window-1", active: true, default: true, ...fields };
}

// The recorded calls past the listTabs reads that resolve the default tab.
export function actionCalls(controller: ScriptedController): RecordedCall[] {
  return controller.calls.filter((entry) => entry.method !== "listTabs");
}

const defaultTabs = (): { tabs: TabInfo[] } => ({ tabs: [tabInfo(DEFAULT_TAB)] });

export interface ScriptedController extends EngineController {
  calls: RecordedCall[];
}

export function scriptedController(script: Answers): ScriptedController {
  const answers: Answers = { listTabs: defaultTabs, ...script };
  const calls: RecordedCall[] = [];
  return {
    calls,
    async call<M extends EngineMethod>(method: M, params: EngineParams<M>): Promise<EngineResult<M>> {
      calls.push({ method, params });
      const answer = answers[method] as ((p: EngineParams<M>) => Promise<EngineResult<M>> | EngineResult<M>) | undefined;
      if (!answer) throw new Error(`unscripted call ${method}`);
      return answer(params);
    },
    async pointAt(action) {
      calls.push({ method: "pointAt", params: action });
      if (!answers.pointAt) throw new Error("unscripted call pointAt");
      return answers.pointAt(action);
    },
    async keyboard(action) {
      calls.push({ method: "keyboard", params: action });
      if (!answers.keyboard) throw new Error("unscripted call keyboard");
      return answers.keyboard(action);
    },
  };
}
