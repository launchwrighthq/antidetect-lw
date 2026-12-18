// The notice of a tab or domain proxy that blocks its traffic, with a new try
// (tab-and-domain-proxy spec 2.7). A static proxy runs its check, and a lease renews.

import { useState } from "react";
import type { ProxyRuleDto } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { blockedText } from "../app/proxyRuleText.ts";
import { Button } from "../ui/Button.tsx";
import { Banner } from "../ui/layout.tsx";
import { RuleNotice } from "./ProxyRuleRow.tsx";

export interface BlockedNoticeProps {
  what: string;
  rule: ProxyRuleDto;
  profileId: string;
  // The core has a new state of the rule.
  onChecked(): void;
}

// A missing rule has no proxy to try, so only a set or a clear repairs it (spec 2.7).
export function BlockedNotice({ what, rule, profileId, onChecked }: BlockedNoticeProps) {
  const client = useCoreClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function tryAgain() {
    setError(null);
    setBusy(true);
    try {
      if (rule.proxy?.source === "static") await client.checkProxyRule(profileId, rule.id);
      else await client.renewProxyRule(profileId, rule.id);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
      onChecked();
    }
  }

  return (
    <>
      <RuleNotice
        notice={blockedText(what, rule)}
        action={
          rule.state === "missing" ? undefined : (
            <Button size="sm" disabled={busy} onClick={tryAgain}>
              {busy ? "Trying" : "Try again"}
            </Button>
          )
        }
      />
      {error ? <Banner tone="danger">{error}</Banner> : null}
    </>
  );
}
