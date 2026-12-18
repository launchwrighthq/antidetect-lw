// The Proxy group (spec section 2.5, option 3, D25; programmable proxy spec R3).
// The Connection control picks No proxy, Proxy or TOR. TOR is options.tor, and the
// core then takes no lease and checks no proxy, so the proxy settings stay as they
// are. Under Proxy, the Source selector picks Manual, Provider or Script. Manual is
// the shared ProxyForm with the exit country of the profile options.
// Provider and Script take a source, and a saved one shows its lease below.
// The check result goes up to the editor, which compares the exit with the
// locale and shows it in the time zone and location section of Identity.
// Provider and Script also take a Reputation gate (proxy exit gate spec A1).
// The domain proxies sit below each connection (tab-and-domain-proxy spec 2.10).

import { useRef } from "react";
import type { ProxyCheckResult, ProxyInput, ProxyRecord, ProxySource } from "../../api/types.ts";
import { DEFAULT_PROXY, proxyRecordToInput } from "../../app/proxyDraft.ts";
import type { ProxyRulesState } from "../../app/useProxyRules.ts";
import { LeasePanel } from "../../components/LeasePanel.tsx";
import { ProxySourceForm } from "../../components/ProxySourceForm.tsx";
import { FieldGroup, Segmented } from "../../ui/controls.tsx";
import { Section } from "../../ui/layout.tsx";
import { DomainProxies } from "./DomainProxies.tsx";
import type { GroupProps } from "./types.ts";

export interface ProxyGroupProps extends GroupProps {
  profileId: string | null;
  saved: ProxyRecord | null;
  check: ProxyCheckResult | null;
  onCheckResult(result: ProxyCheckResult | null): void;
  // The time zone of the profile, or null when the editor does not know it.
  timezone: string | null;
  rules: ProxyRulesState;
}

type Connection = "none" | "proxy" | "tor";

const CONNECTION_NOTES: Record<Exclude<Connection, "proxy">, string> = {
  none: "The profile connects directly, from the IP address of this computer.",
  tor: "The profile connects through the TOR network. Its exit country changes, so warm-up does not run. The proxy settings stay saved and come back when you pick Proxy.",
};

function connectionOf(draft: GroupProps["draft"]): Connection {
  if (draft.options.tor) return "tor";
  return draft.proxySource.source === "static" && draft.proxy === null ? "none" : "proxy";
}

export function ProxyGroup({ draft, patch, profileId, saved, check, onCheckResult, timezone, rules }: ProxyGroupProps) {
  const source = draft.proxySource;
  const connection = connectionOf(draft);
  // What a pick of Proxy restores after No proxy cleared it.
  const lastProxy = useRef<ProxyInput | null>(draft.proxy ?? proxyRecordToInput(saved));
  const lastSource = useRef<ProxySource>(source.source);

  // Manual needs an endpoint, or the draft reads as No proxy.
  function manualProxy(): ProxyInput {
    return draft.proxy ?? lastProxy.current ?? DEFAULT_PROXY;
  }

  function pickConnection(next: Connection) {
    if (draft.proxy !== null) lastProxy.current = draft.proxy;
    if (connection === "proxy") lastSource.current = source.source;
    const options = { ...draft.options, tor: next === "tor" };
    if (next === "none") {
      patch({ options, proxy: null, proxySource: { ...source, source: "static" } });
    } else if (next === "tor") {
      patch({ options });
    } else {
      const restored = connection === "none" ? lastSource.current : source.source;
      patch({
        options,
        proxySource: { ...source, source: restored },
        ...(restored === "static" ? { proxy: manualProxy() } : {}),
      });
    }
  }

  // The lease belongs to the saved source. A changed, unsaved source has none yet.
  const showLease =
    connection === "proxy" &&
    profileId !== null &&
    saved !== null &&
    saved.source !== "static" &&
    saved.source === source.source;
  const hasRules = (rules.rules?.domainRules.length ?? 0) + draft.domainRules.edits.length > 0;

  return (
    <Section title="Proxy">
      <div className="proxy-form">
        <Segmented
          ariaLabel="Connection"
          value={connection}
          onChange={(next) => pickConnection(next as Connection)}
          options={[
            { value: "none", label: "No proxy" },
            { value: "proxy", label: "Proxy" },
            { value: "tor", label: "TOR" },
          ]}
        />
        {connection === "proxy" ? (
          <div className="proxy-source">
            {hasRules ? <p className="field-hint">The profile proxy. It serves everything that no rule below takes.</p> : null}
            <ProxySourceForm
              value={draft}
              onChange={patch}
              manualStart={lastProxy.current ?? DEFAULT_PROXY}
              form={{
                saved,
                profileId,
                initialCheck: check,
                onCheckResult,
                exitCountry: draft.options.exitCountry,
                onExitCountryChange: (exitCountry) => patch({ options: { ...draft.options, exitCountry } }),
              }}
            />
            {showLease && profileId !== null ? (
              <FieldGroup label="Lease">
                <LeasePanel profileId={profileId} />
              </FieldGroup>
            ) : null}
          </div>
        ) : (
          <p className="proxy-note">{CONNECTION_NOTES[connection]}</p>
        )}
        <DomainProxies
          profileId={profileId}
          timezone={timezone}
          saved={rules}
          draft={draft.domainRules}
          onChange={(domainRules) => patch({ domainRules })}
        />
      </div>
    </Section>
  );
}
