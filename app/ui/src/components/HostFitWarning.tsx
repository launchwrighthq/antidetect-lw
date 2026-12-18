// The note for a device with claims this machine does not back (hardware-leaks
// spec D9, A4), or with no measured GPU or OS data (D12). The device still
// runs: pages read the claims, and the engine keeps the real limits. The core
// lists each gap. Presentation only.

import type { DeviceSummary } from "../api/types.ts";
import { Banner } from "../ui/layout.tsx";

type FitFields = Pick<DeviceSummary, "shortfalls" | "complete">;

export function HostFitWarning({ device }: { device: FitFields | null | undefined }) {
  if (!device) return null;
  const incomplete = device.complete === false;
  const shortfalls = device.shortfalls ?? [];
  if (!incomplete && shortfalls.length === 0) return null;
  return (
    <div className="host-fit">
      <Banner tone="warn">
        {incomplete ? (
          <p className="host-fit-title">
            No measured GPU/OS data for this device. Its WebGL2, WebGPU, voices and emoji do not match the real device.
          </p>
        ) : null}
        {shortfalls.length > 0 ? (
          <>
            <p className="host-fit-title">
              This machine does not back every claim of this device. Pages still read the claimed values.
            </p>
            <details className="host-fit-details">
              <summary>Show {shortfalls.length} details</summary>
              <ul className="host-fit-list">
                {shortfalls.map((shortfall) => (
                  <li key={shortfall}>{shortfall}</li>
                ))}
              </ul>
            </details>
          </>
        ) : null}
      </Banner>
    </div>
  );
}
