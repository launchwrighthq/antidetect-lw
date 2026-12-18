// The kit page parts: a page header, a flat
// section, a settings row, a status chip, a banner and an empty state. Presentation only.

import type { CSSProperties, ReactNode } from "react";
import { Icon } from "./icons.tsx";

// `media` sits before the title, such as a profile avatar.
export function PageHeader({
  title,
  help,
  media,
  actions,
}: {
  title: string;
  help?: ReactNode;
  media?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="page-head">
      <div className="page-head-lead">
        {media}
        <div className="page-head-text">
          <h1>{title}</h1>
          {help ? <p>{help}</p> : null}
        </div>
      </div>
      {actions ? <div className="actions">{actions}</div> : null}
    </header>
  );
}

export function Section({
  title,
  note,
  children,
}: {
  title: string;
  note?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="section">
      <div className="section-head">
        <h2>{title}</h2>
        {note ? <p className="section-note">{note}</p> : null}
      </div>
      {children}
    </section>
  );
}

// One option: the label and a one-line description on the left, the control on the right.
export function SettingRow({
  label,
  description,
  children,
}: {
  label: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="setting-row">
      <div className="setting-text">
        <span className="setting-label">{label}</span>
        {description ? <span className="setting-help">{description}</span> : null}
      </div>
      <div className="setting-control">{children}</div>
    </div>
  );
}

export function SettingList({ children }: { children: ReactNode }) {
  return <div className="setting-list">{children}</div>;
}

export type Tone = "neutral" | "ok" | "warn" | "danger";

// A chip that acts on a click. It keeps the look of Chip, with a pointer and a hover ring.
export function ChipButton({
  tone = "neutral",
  title,
  label,
  onClick,
  children,
}: {
  tone?: Tone;
  title: string;
  // The accessible name. Absent, the text of the chip is the name.
  label?: string;
  onClick(): void;
  children: ReactNode;
}) {
  return (
    <button type="button" className="chip chip-button" data-tone={tone} title={title} aria-label={label} onClick={onClick}>
      {children}
    </button>
  );
}

// A status tag: a dot and a word. `dot` gives the dot a color of its own, such as a tag
// color. With `onRemove`, a close button follows the word; `removeLabel` names it.
export function Chip({
  tone = "neutral",
  dot,
  title,
  onRemove,
  removeLabel,
  children,
}: {
  tone?: Tone;
  dot?: string | null;
  title?: string;
  onRemove?: () => void;
  removeLabel?: string;
  children: ReactNode;
}) {
  const style = dot ? ({ "--chip-dot": dot } as CSSProperties) : undefined;
  return (
    <span className="chip" data-tone={tone} data-dot={dot ? "" : undefined} style={style} title={title}>
      {children}
      {onRemove ? (
        <button type="button" className="chip-remove" aria-label={removeLabel ?? "Remove"} onClick={onRemove}>
          <Icon name="close" size={12} />
        </button>
      ) : null}
    </span>
  );
}

// A decorative color dot; the text beside it names the thing.
export function Dot({ color }: { color: string }) {
  return <span className="dot" style={{ "--dot": color } as CSSProperties} aria-hidden="true" />;
}

// A count beside a label. Every tone has one box, so a column of counts lines up.
export function Count({ value, tone = "quiet" }: { value: number; tone?: "quiet" | "live" }) {
  return (
    <span className="count" data-tone={tone}>
      {value}
    </span>
  );
}

const BANNER_ICON = { ok: "check", info: "info", warn: "info", danger: "warn" } as const;

export function Banner({ tone, children }: { tone: "ok" | "info" | "warn" | "danger"; children: ReactNode }) {
  return (
    <div className="banner" data-tone={tone} role={tone === "danger" ? "alert" : "status"}>
      <Icon name={BANNER_ICON[tone]} />
      <div className="banner-body">{children}</div>
    </div>
  );
}

export function Empty({
  title,
  text,
  actions,
}: {
  title: string;
  text?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="empty">
      <p className="empty-title">{title}</p>
      {text ? <p className="empty-text">{text}</p> : null}
      {actions ? <div className="actions">{actions}</div> : null}
    </div>
  );
}
