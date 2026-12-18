// The inline name field of the Groups section. New group opens it empty, and a rename puts it
// in place of the group row with the name selected (group-rename spec 2.3). Enter or the submit
// button sends the trimmed name, Escape or the X closes the field.

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { CoreApiError } from "../api/client.ts";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/icons.tsx";
import { toError } from "./useAsync.ts";

export interface GroupNameFieldProps {
  label: string;
  initial: string;
  submitLabel: string;
  // The field closes when the submit resolves. A rejection keeps it open with the error.
  onSubmit(name: string): Promise<void> | void;
  onClose(): void;
}

function refusalText(error: unknown, name: string): string {
  if (error instanceof CoreApiError && error.code === "group_name_taken") {
    return `A group named ${name} exists. Pick another name.`;
  }
  return toError(error).message;
}

export function GroupNameField(props: GroupNameFieldProps) {
  const [name, setName] = useState(props.initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const trimmed = name.trim();
  const ready = trimmed.length > 0 && trimmed !== props.initial && !busy;

  useEffect(() => {
    input.current?.select();
  }, []);

  async function submit() {
    if (!ready) return;
    setBusy(true);
    try {
      await props.onSubmit(trimmed);
    } catch (thrown) {
      setError(refusalText(thrown, trimmed));
      setBusy(false);
      return;
    }
    props.onClose();
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter") void submit();
    if (event.key === "Escape") {
      event.preventDefault();
      props.onClose();
    }
  }

  return (
    <div>
      <div className="side-add">
        <input
          ref={input}
          className="side-add-input"
          aria-label={props.label}
          aria-invalid={error === null ? undefined : true}
          aria-describedby={error === null ? undefined : errorId}
          placeholder="Group name"
          value={name}
          autoFocus
          onChange={(event) => {
            setName(event.target.value);
            setError(null);
          }}
          onKeyDown={onKeyDown}
        />
        <Button size="sm" variant="primary" disabled={!ready} onClick={() => void submit()}>
          {props.submitLabel}
        </Button>
        <Button size="sm" variant="quiet" icon aria-label="Cancel" title="Cancel" onClick={props.onClose}>
          <Icon name="close" />
        </Button>
      </div>
      {error === null ? null : (
        <p className="side-error" id={errorId} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
