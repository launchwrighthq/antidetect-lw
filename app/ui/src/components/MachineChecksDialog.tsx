// The machine checks dialog of the status bar (hardware-leaks spec 2.9, A4).
// Every check is a disclosure row: collapsed when it passes, open when it
// fails. A failed check informs only, so the lead says that every profile
// still runs. Presentation only.

import type { MachineCheck, MachineCheckReport } from "../api/types.ts";
import type { AsyncState } from "../app/useAsync.ts";
import { Button } from "../ui/Button.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { Icon, WarningMark } from "../ui/icons.tsx";
import { Banner, Chip } from "../ui/layout.tsx";

export interface MachineChecksDialogProps {
  state: AsyncState<MachineCheckReport>;
  onReload(): void;
  onClose(): void;
}

function count(value: number, noun: string): string {
  return `${value} ${noun}${value === 1 ? "" : "s"}`;
}

function lead(report: MachineCheckReport): string {
  const failed = report.checks.filter((check) => !check.pass).length;
  if (failed === 0) {
    return `All ${report.checks.length} checks pass. This machine backs every claim of the ${count(report.completeDevices, "complete device")}.`;
  }
  return `${failed} of ${report.checks.length} checks fail. Every profile still runs. Where this machine falls short, pages read the claimed value and the profile uses what the machine has.`;
}

function CheckRow({ check }: { check: MachineCheck }) {
  return (
    <li>
      <details className="check-row" open={!check.pass} data-pass={check.pass}>
        <summary>
          <span className="check-mark">{check.pass ? <Icon name="check" /> : <WarningMark />}</span>
          <span className="check-title">{check.title}</span>
          <Chip tone={check.pass ? "ok" : "warn"}>{check.pass ? "Pass" : "Fail"}</Chip>
          {check.shortfalls.length > 0 ? <span className="check-meta">{count(check.shortfalls.length, "shortfall")}</span> : null}
          <span className="check-chevron">
            <Icon name="chevron" />
          </span>
        </summary>
        <div className="check-body">
          <p>{check.explanation}</p>
          {check.shortfalls.length > 0 ? (
            <ul className="shortfall-list">
              {check.shortfalls.map((shortfall) => (
                <li key={shortfall.what} className="shortfall">
                  <span className="shortfall-what">{shortfall.what}</span>
                  <span className="shortfall-devices">{count(shortfall.devices, "device")}</span>
                  <span className="shortfall-instead">{shortfall.instead}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      </details>
    </li>
  );
}

export function MachineChecksDialog({ state, onReload, onClose }: MachineChecksDialogProps) {
  return (
    <Dialog
      title="Machine checks"
      wide
      onClose={onClose}
      footer={
        <Button onClick={onReload} disabled={state.status === "loading"}>
          Check again
        </Button>
      }
    >
      {state.status === "loading" ? <p role="status">Checking this machine.</p> : null}
      {state.status === "error" ? (
        <Banner tone="danger">The machine checks did not load: {state.error.message}</Banner>
      ) : null}
      {state.status === "ready" ? (
        <>
          <p className="checks-lead">{lead(state.data)}</p>
          <ul className="check-list">
            {state.data.checks.map((check) => (
              <CheckRow key={check.id} check={check} />
            ))}
          </ul>
        </>
      ) : null}
    </Dialog>
  );
}
