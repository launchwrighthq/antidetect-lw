// A progress bar (warm-up spec 2.11): a 6 px track in the sunken token with
// the accent fill. The kit has no progress bar, and kit.css stays unchanged,
// so the style is inline on the existing tokens.

import type { CSSProperties } from "react";

const TRACK: CSSProperties = {
  display: "block",
  width: "100%",
  minWidth: "4rem",
  height: "6px",
  borderRadius: "3px",
  background: "var(--sunken)",
  overflow: "hidden",
};

const FILL: CSSProperties = {
  display: "block",
  height: "100%",
  background: "var(--accent)",
};

export interface ProgressProps {
  value: number;
  max: number;
  label: string;
}

export function Progress({ value, max, label }: ProgressProps) {
  const top = Math.max(0, max);
  const now = Math.min(Math.max(0, value), top);
  const share = top === 0 ? 0 : (now / top) * 100;
  return (
    <span
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={top}
      aria-valuenow={now}
      aria-valuetext={`${now} of ${top}`}
      style={TRACK}
    >
      <span data-part="fill" style={{ ...FILL, width: `${share}%` }} />
    </span>
  );
}
