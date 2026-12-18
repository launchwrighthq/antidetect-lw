// A determinate progress bar (profile-backup-transfer spec 2.17): no kit piece shows progress.
// The label names the work, and screen readers read the aria values.

export interface ProgressBarProps {
  value: number;
  max: number;
  label: string;
}

export function ProgressBar({ value, max, label }: ProgressBarProps) {
  const bounded = max > 0 ? Math.min(Math.max(value, 0), max) : 0;
  const percent = max > 0 ? (bounded / max) * 100 : 0;
  return (
    <div
      className="progress"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={bounded}
    >
      <div className="progress-fill" style={{ width: `${percent}%` }} />
    </div>
  );
}

// Decimal units, as a file manager shows them: 58000000 bytes read "58 MB".
export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  if (bytes >= 1e3) return `${Math.round(bytes / 1e3)} KB`;
  return `${bytes} B`;
}
