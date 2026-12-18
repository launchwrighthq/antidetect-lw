// The Gate line of a lease or a script test (proxy exit gate spec 2.9, R2):
// "passed" with its time, or "failed" with each probe that did not pass.

import type { GateReport } from "../api/types.ts";
import { gateLines } from "../app/formatLease.ts";
import { Chip } from "../ui/layout.tsx";

export function GateResult({ report }: { report: GateReport }) {
  const passed = report.rejected === null;
  return (
    <div className="gate-result" role="group" aria-label="Gate">
      <span className="field-label">Gate</span>
      <div className="gate-result-body">
        <Chip tone={passed ? "ok" : "danger"}>{passed ? "passed" : "failed"}</Chip>
        <ul className={passed ? "gate-lines" : "gate-lines gate-lines-failed mono"}>
          {gateLines(report).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
