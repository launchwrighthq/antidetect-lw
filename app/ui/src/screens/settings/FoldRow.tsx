// A settings row whose long content opens under it: the label, a one-line summary, optional
// actions and a Show or Hide toggle. The body stays mounted while closed, so an edit in it
// keeps its state.

import { useId, useState, type ReactNode } from "react";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/icons.tsx";
import { SettingRow } from "../../ui/layout.tsx";

export interface FoldRowProps {
  label: string;
  summary: ReactNode;
  // The toggle is named "Show <what>" and "Hide <what>".
  what: string;
  actions?: ReactNode;
  children: ReactNode;
}

export function FoldRow({ label, summary, what, actions, children }: FoldRowProps) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <div className="fold-row">
      <SettingRow label={label} description={summary}>
        {actions}
        <Button
          variant="quiet"
          className="fold-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          aria-label={`${open ? "Hide" : "Show"} ${what}`}
          onClick={() => setOpen(!open)}
        >
          {open ? "Hide" : "Show"}
          <Icon name="chevron" />
        </Button>
      </SettingRow>
      <div id={bodyId} className="fold-body" hidden={!open}>
        {children}
      </div>
    </div>
  );
}
