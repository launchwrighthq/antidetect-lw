// The bulk delete confirm (bulk-actions spec 2.4, D15). It names the count and the first five
// names. Without the trash of profile-organisation the delete is permanent, and 10 profiles or
// more need the count typed before the button enables. With the trash, no number is needed.

import { useState } from "react";
import { Button } from "../ui/Button.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { Field } from "../ui/controls.tsx";

const NAMES_SHOWN = 5;
const TYPED_COUNT_FROM = 10;

export interface DeleteConfirmProps {
  names: readonly string[];
  trash: boolean;
  onConfirm(): void;
  onClose(): void;
}

export function DeleteConfirm({ names, trash, onConfirm, onClose }: DeleteConfirmProps) {
  const [typed, setTyped] = useState("");
  const count = names.length;
  const noun = count === 1 ? "profile" : "profiles";
  const needsCount = !trash && count >= TYPED_COUNT_FROM;
  const ready = !needsCount || typed.trim() === String(count);

  return (
    <Dialog
      title={trash ? `Move ${count} ${noun} to the trash?` : `Delete ${count} ${noun}?`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" disabled={!ready} onClick={onConfirm}>
            {trash ? `Move ${count} to trash` : `Delete ${count} permanently`}
          </Button>
        </>
      }
    >
      <p className="delete-names">{nameList(names)}</p>
      {trash ? (
        <p>The trash can restore them. Running profiles stop first.</p>
      ) : (
        <>
          <p>Their cookies, history and proxies go too.</p>
          <p className="delete-final">This cannot be undone.</p>
        </>
      )}
      {needsCount ? (
        <Field label={`Type ${count} to confirm`}>
          <input
            inputMode="numeric"
            value={typed}
            autoFocus
            onChange={(event) => setTyped(event.target.value)}
          />
        </Field>
      ) : null}
    </Dialog>
  );
}

function nameList(names: readonly string[]): string {
  const shown = names.slice(0, NAMES_SHOWN).join(", ");
  const rest = names.length - NAMES_SHOWN;
  return rest > 0 ? `${shown} and ${rest} more.` : `${shown}.`;
}
