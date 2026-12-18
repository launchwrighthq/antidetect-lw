// The test of a saved proxy script (programmable proxy spec 2.9). It runs acquire
// and one FindProxyForURL for example.com, and with the switch on also the proxy
// check and the gate through the lease. The result holds no username or password.

import { useState } from "react";
import type { ProxyScriptTestResult } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { clockTime } from "../../app/formatLease.ts";
import { GateResult } from "../../components/GateResult.tsx";
import { ProxyCountryField } from "../../components/ProxyCountryField.tsx";
import { CheckItem, CheckResultPanel } from "../../components/ProxyCheck.tsx";
import { Button } from "../../ui/Button.tsx";
import { Switch } from "../../ui/controls.tsx";
import { Banner, Chip, Section } from "../../ui/layout.tsx";

export interface ScriptTestProps {
  scriptId: string;
  // The editor holds unsaved text. The test runs the saved script only.
  dirty: boolean;
}

export function ScriptTest({ scriptId, dirty }: ScriptTestProps) {
  const client = useCoreClient();
  const [country, setCountry] = useState("");
  const [check, setCheck] = useState(false);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ProxyScriptTestResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setError(null);
    setResult(null);
    setRunning(true);
    try {
      setResult(
        await client.testProxyScript(scriptId, {
          ...(country.length > 0 ? { country } : {}),
          check,
        }),
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setRunning(false);
    }
  }

  return (
    <Section title="Test">
      <div className="script-test-bar">
        <ProxyCountryField
          label="Country"
          ariaLabel="Test country"
          value={country}
          onChange={setCountry}
          query={{ script: scriptId }}
          allowAny
        />
        <label className="script-test-switch">
          <Switch label="Run the proxy check and the gate" checked={check} onChange={setCheck} />
          <span>Run the proxy check and the gate</span>
        </label>
        <Button onClick={run} disabled={running || dirty}>
          {running ? "Testing" : "Test"}
        </Button>
      </div>
      {dirty ? <p className="field-hint">Save the script to test it. The test runs the saved version.</p> : null}
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {result ? <TestResult result={result} /> : null}
    </Section>
  );
}

function TestResult({ result }: { result: ProxyScriptTestResult }) {
  const lease = result.lease;
  return (
    <div className="check-result" role="status" aria-label="Test result">
      <div className="check-head">
        {result.error ? (
          <Chip tone="danger">Test failed</Chip>
        ) : lease ? (
          <Chip tone="ok">Lease acquired</Chip>
        ) : (
          <Chip>No lease</Chip>
        )}
      </div>
      {result.error ? <p className="check-note">{result.error}</p> : null}
      <dl className="check-grid">
        {lease ? (
          <>
            <CheckItem label="Lease" value={`${lease.type} ${lease.host}:${lease.port}`} mono />
            <CheckItem label="Country" value={lease.country ?? "any"} />
            <CheckItem label="Expires" value={lease.expiresAt ? clockTime(lease.expiresAt) : "no expiry"} />
          </>
        ) : null}
        <CheckItem label="Route for example.com" value={result.route ?? "none"} mono />
      </dl>
      <div className="script-logs">
        <span className="field-label">Logs</span>
        {result.logs.length === 0 ? (
          <p className="field-hint">No log lines.</p>
        ) : (
          <pre aria-label="Script logs">{result.logs.join("\n")}</pre>
        )}
      </div>
      {result.gate ? <GateResult report={result.gate} /> : null}
      {result.check ? <CheckResultPanel result={result.check} /> : null}
    </div>
  );
}
