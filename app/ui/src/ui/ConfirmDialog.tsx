// The confirm dialog of the kit: a question as the title, an optional explanation, Cancel and one
// confirm button. Cancel holds the focus first, so Enter alone never confirms.

import type { ReactNode } from "react";
import { Button } from "./Button.tsx";
import { Dialog } from "./Dialog.tsx";

export interface ConfirmDialogProps {
  title: string;
  confirmLabel: string;
  children?: ReactNode;
  // The confirm button reads as a destructive action.
  danger?: boolean;
  // The action runs: both buttons wait.
  busy?: boolean;
  onConfirm(): void;
  onClose(): void;
}

export function ConfirmDialog({ title, confirmLabel, children, danger, busy, onConfirm, onClose }: ConfirmDialogProps) {
  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button autoFocus disabled={busy} onClick={onClose}>
            Cancel
          </Button>
          <Button variant={danger ? "danger" : "primary"} disabled={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Dialog>
  );
}
