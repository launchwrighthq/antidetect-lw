// The proxy rules of a profile (tab-and-domain-proxy spec 2.9), read again every RULES_POLL_MS, so
// a rule that starts or fails shows its new state. A failed read keeps the last good rules.

import { useCallback, useState } from "react";
import type { ProxyRulesDto } from "../api/types.ts";
import { useCoreClient } from "./CoreClientContext.tsx";
import { usePoll } from "./usePoll.ts";

export const RULES_POLL_MS = 2000;

export interface ProxyRulesState {
  // null before the first answer, and for a profile that is not saved yet.
  rules: ProxyRulesDto | null;
  error: string | null;
  // Reads now. It drops an answer that is on its way, because a write can be newer.
  reload(): void;
}

export function useProxyRules(profileId: string | null): ProxyRulesState {
  const client = useCoreClient();
  const [rules, setRules] = useState<ProxyRulesDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [run, setRun] = useState(0);
  const reload = useCallback(() => setRun((value) => value + 1), []);
  // run is a dependency on purpose: a new function restarts the poll.
  const read = useCallback(() => client.listProxyRules(profileId!), [client, profileId, run]);
  usePoll(profileId === null ? null : read, RULES_POLL_MS, setRules, setError);
  return { rules, error, reload };
}
