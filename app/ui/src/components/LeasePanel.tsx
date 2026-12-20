// The lease of a provider or script source (programmable proxy spec 2.4, 2.9).
// It shows the exit, the country, the time left, the renewals, the gate result
// (proxy exit gate spec 2.9) and the last events, and Renew now forces a
// renewal. The lease never holds a credential.

import { useState } from "react";
import type { LeaseDto, LeaseEventDto } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { useAsync } from "../app/useAsync.ts";
import { clockTime, expiresIn, recoveringText } from "../app/formatLease.ts";
import { Button } from "../ui/Button.tsx";
import { CheckItem } from "./ProxyCheck.tsx";
import { GateResult } from "./GateResult.tsx";
import { Banner, Chip } from "../ui/layout.tsx";

export interface LeasePanelProps {
  profileId: string;
  // The clock of the time left. A test passes a fixed time.
  now?: () => number;
}

interface LeaseData {
  lease: LeaseDto | null;
  events: LeaseEventDto[];
}

const SHOWN_EVENTS = 5;

// Events of a lease that works as planned. Every other fault shows in red.
const ROUTINE_EVENTS = new Set(["acquired", "reused", "expired", "manual", "recovered"]);

export function LeasePanel({ profileId, now = Date.now }: LeasePanelProps) {
  const client = useCoreClient();
  const { state, reload } = useAsync<LeaseData>(
    async () => {
      const [lease, events] = await Promise.all([
        client.getProxyLease(profileId),
        client.listProxyEvents(profileId),
      ]);
      return { lease, events };
    },
    [client, profileId],
  );
  const [renewed, setRenewed] = useState<LeaseDto | null>(null);
  const [renewing, setRenewing] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  async function renew() {
    setFailure(null);
    setRenewing(true);
    try {
      setRenewed(await client.renewProxyLease(profileId));
      reload();
    } catch (caught) {
      setFailure(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setRenewing(false);
    }
  }

  if (state.status === "loading") return <div className="lease-panel lease-empty">Loading lease</div>;
  if (state.status === "error") return <Banner tone="danger">{state.error.message}</Banner>;

  const lease = renewed ?? state.data.lease;
  const renewButton = (
    <Button onClick={renew} disabled={renewing}>
      {renewing ? "Renewing" : "Renew now"}
    </Button>
  );

  if (lease === null) {
    return (
      <div className="lease-panel lease-empty" role="status">
        <div className="lease-head">
          <div>
            <p className="lease-title">No lease yet</p>
            <p className="lease-note">Launch the profile or press Renew now to acquire one.</p>
          </div>
          {renewButton}
        </div>
        {failure ? <p className="lease-fail">{failure}</p> : null}
      </div>
    );
  }

  const left = expiresIn(lease.expiresAt, now());
  return (
    <div className="lease-panel" role="status" aria-label="Proxy lease">
      <div className="lease-head">
        {failure ? (
          <Chip tone="danger">Failed</Chip>
        ) : lease.recovering ? (
          <Chip tone="warn">{recoveringText(lease.nextAttemptAt)}</Chip>
        ) : left === "expired" ? (
          <Chip tone="warn">Expired</Chip>
        ) : (
          <Chip tone="ok">Active</Chip>
        )}
        {renewButton}
      </div>
      {failure ? <p className="lease-fail">{failure}</p> : null}
      <dl className="check-grid">
        <CheckItem label="Exit IP" value={lease.exitIp ?? "unknown"} mono />
        <CheckItem label="Country" value={lease.country ?? "unknown"} />
        <CheckItem label="Expires in" value={left} />
        <CheckItem label="Renewals" value={String(lease.renewals)} />
      </dl>
      {lease.gate ? <GateResult report={lease.gate} /> : null}
      <dl className="check-grid">
        <CheckItem label="Upstream" value={`${lease.type} ${lease.host}:${lease.port}`} mono />
        <CheckItem label="Last fault" value={lease.lastFault ?? "none"} />
      </dl>
      <LeaseEvents events={state.data.events.slice(0, SHOWN_EVENTS)} />
    </div>
  );
}


function LeaseEvents({ events }: { events: LeaseEventDto[] }) {
  if (events.length === 0) return null;
  return (
    <div className="lease-events">
      <span className="field-label">Last events</span>
      <ul>
        {events.map((event, index) => (
          <li key={`${event.at}-${index}`}>
            <span className="mono lease-time">{clockTime(event.at)}</span>
            <Chip tone={ROUTINE_EVENTS.has(event.fault) ? "neutral" : "danger"}>
              {event.fault}
            </Chip>
            <span className="mono">
              {event.fromExit ?? "none"} {"->"} {event.toExit ?? "none"}
            </span>
            {event.message ? <span className="lease-note">{event.message}</span> : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
