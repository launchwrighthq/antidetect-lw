// Scripts that ship with the app (spec 2026-11-20-proxy-exit-gate 2.6). The core seeds them
// read-only and updates a stored copy whose version is lower.

import { DATAIMPULSE_STICKY_GATED } from "./dataimpulseStickyGated.ts";
import { IPROYAL_STICKY_GATED } from "./iproyalStickyGated.ts";

export interface BuiltinScript {
  // Starts with "builtin:".
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly source: string;
}

export const BUILTIN_SCRIPTS: readonly BuiltinScript[] = [
  { id: "builtin:iproyal-sticky-gated", version: 1, name: "IPRoyal sticky, gated", source: IPROYAL_STICKY_GATED },
  { id: "builtin:dataimpulse-sticky-gated", version: 1, name: "DataImpulse sticky, gated", source: DATAIMPULSE_STICKY_GATED },
];
