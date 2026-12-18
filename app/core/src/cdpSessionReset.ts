// The reset after a CDP client leaves (automation-port spec 2.7, D7). The core
// keeps the browser session of the pipe for the whole launch, so a client's
// settings on it stay unless the core undoes them, in this order.

import type { CdpReply } from "./cdpBridge.ts";

export type CdpCall = (method: string, params: Record<string, unknown>) => Promise<CdpReply>;

export interface ResetFailure {
  method: string;
  message: string;
}

// Chrome's answer to a detach of a session that already went, for example a
// child session that detached with its parent.
const GONE_SESSION = /no session with given id/iu;

// Returns the steps Chrome refused, so the caller can log them.
export async function resetCdpSession(call: CdpCall, clientSessionIds: readonly string[]): Promise<ResetFailure[]> {
  const failures: ResetFailure[] = [];
  const step = async (method: string, params: Record<string, unknown>): Promise<void> => {
    const reply = await call(method, params);
    if (!reply.error) return;
    if (method === "Target.detachFromTarget" && GONE_SESSION.test(reply.error.message)) return;
    failures.push({ method, message: reply.error.message });
  };
  for (const sessionId of clientSessionIds) await step("Target.detachFromTarget", { sessionId });
  await step("Target.setAutoAttach", { autoAttach: false, waitForDebuggerOnStart: false, flatten: true });
  await step("Target.setDiscoverTargets", { discover: false });
  await step("Browser.setDownloadBehavior", { behavior: "default" });
  return failures;
}
