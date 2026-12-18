// The team actor of the request in flight (team-sharing spec 2.4 steps 6 and
// 7). The HTTP hook and the MCP gate both run a request inside it, so deep
// code, such as a launch that the session manager gates or a cookie export from
// an MCP tool, checks and logs as the right caller. Undefined outside a request.

import { AsyncLocalStorage } from "node:async_hooks";
import type { TeamActor } from "./teamAuth.ts";

const requestActor = new AsyncLocalStorage<TeamActor | null>();

export function currentRequestActor(): TeamActor | null | undefined {
  return requestActor.getStore();
}

export function runAsActor<T>(actor: TeamActor | null, task: () => T): T {
  return requestActor.run(actor, task);
}
