// The status bar along the bottom edge of the app window (hardware-leaks spec
// 2.9, A4, R7). It shows a check mark when every machine check passes, or a
// yellow warning mark with the number of failed checks. A click opens the
// machine checks dialog. Loading and a failed request each have their own
// state, so an error never reads as a pass.

import { useState } from "react";
import type { MachineCheckReport } from "../api/types.ts";
import { MachineChecksDialog } from "../components/MachineChecksDialog.tsx";
import { Icon, WarningMark } from "../ui/icons.tsx";
import { useCoreClient } from "./CoreClientContext.tsx";
import { useAsync, type AsyncState } from "./useAsync.ts";
import { useNewBuild } from "./useNewBuild.ts";

function ChecksButton({ state, onOpen }: { state: AsyncState<MachineCheckReport>; onOpen(): void }) {
  if (state.status === "loading") {
    return (
      <span className="statusbar-item" data-state="loading" role="status">
        Checking this machine
      </span>
    );
  }
  if (state.status === "error") {
    return (
      <button type="button" className="statusbar-item" data-state="error" onClick={onOpen} title={state.error.message}>
        <Icon name="warn" />
        Machine checks did not load
      </button>
    );
  }
  const total = state.data.checks.length;
  const failed = state.data.checks.filter((check) => !check.pass).length;
  if (failed === 0) {
    return (
      <button
        type="button"
        className="statusbar-item"
        data-state="pass"
        onClick={onOpen}
        aria-label={`Machine checks: all ${total} pass`}
        title={`All ${total} machine checks pass`}
      >
        <Icon name="check" />
      </button>
    );
  }
  return (
    <button
      type="button"
      className="statusbar-item"
      data-state="fail"
      onClick={onOpen}
      aria-label={`Machine checks: ${failed} of ${total} fail`}
      title={`${failed} of ${total} machine checks fail`}
    >
      <WarningMark />
      <span className="statusbar-count">{failed}</span>
    </button>
  );
}

export function StatusBar() {
  const client = useCoreClient();
  const { state, reload } = useAsync(() => client.getMachineChecks(), [client]);
  const [open, setOpen] = useState(false);
  const version = state.status === "ready" ? state.data.browserVersion : null;
  const newBuild = useNewBuild();

  // The dialog sits outside the footer, so it does not inherit the small bar type.
  return (
    <>
      <footer className="statusbar" aria-label="Status bar">
        <ChecksButton state={state} onOpen={() => setOpen(true)} />
        <span className="statusbar-end">
          {newBuild ? (
            <button type="button" className="statusbar-item" data-state="update" onClick={() => window.location.reload()}>
              <Icon name="sync" />
              New version ready. Reload
            </button>
          ) : null}
          {version ? <span className="statusbar-meta">Engine {version}</span> : null}
        </span>
      </footer>
      {open ? <MachineChecksDialog state={state} onReload={reload} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
