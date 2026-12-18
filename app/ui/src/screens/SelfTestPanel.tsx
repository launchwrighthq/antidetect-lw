// The self-test panel (spec sections 2.6, 2.8). It runs the self-test against
// the public detection sites and shows the per-site verdict and the combined
// trust score. A low score names the failing signal. The run launches the
// profile on its engine build, so the call can take a while.

import { useState } from "react";
import type { SelfTestRun } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { useAsync } from "../app/useAsync.ts";
import { scoreBand } from "../app/formatDevice.ts";
import { Button } from "../ui/Button.tsx";
import { Banner } from "../ui/layout.tsx";

export interface SelfTestPanelProps {
  profileId: string;
}

export function SelfTestPanel({ profileId }: SelfTestPanelProps) {
  const client = useCoreClient();
  const { state, reload } = useAsync<SelfTestRun | null>(
    () => client.getLatestSelfTest(profileId),
    [client, profileId],
  );
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function runTest() {
    setError(null);
    setRunning(true);
    try {
      await client.runSelfTest(profileId);
      reload();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setRunning(false);
    }
  }

  const latest = state.status === "ready" ? state.data : null;
  return (
    <div className="self-test">
      <div className="self-test-head">
        <div>
          {latest ? (
            <>
              <span className={`score-big band-${scoreBand(latest.combinedScore)}`}>
                {latest.combinedScore ?? "n/a"}
              </span>
              <span className="muted">
                {" "}
                combined trust, {latest.runAt.slice(0, 16).replace("T", " ")}
              </span>
            </>
          ) : (
            <span className="muted">No self-test run yet.</span>
          )}
        </div>
        <Button variant="primary" disabled={running} onClick={runTest}>
          {running ? "Running" : "Run self-test"}
        </Button>
      </div>
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {state.status === "loading" ? <p className="muted">Loading last run</p> : null}
      {latest && latest.sites.length > 0 ? (
        <div className="table-wrap">
        <table className="table">
          <thead>
            <tr>
              <th>Site</th>
              <th>Verdict</th>
              <th>Score</th>
              <th>Failing signal</th>
            </tr>
          </thead>
          <tbody>
            {latest.sites.map((site) => (
              <tr key={site.site}>
                <td>{site.site}</td>
                <td>{site.verdict}</td>
                <td className={`band-${scoreBand(site.trustScore)}`}>{site.trustScore ?? "n/a"}</td>
                <td className="muted">{site.failingSignal ?? "none"}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      ) : null}
    </div>
  );
}
