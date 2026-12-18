// The "Paste proxy" input. A paste, Enter or the Fill button parses the line and
// hands the fields to the form. An unknown line shows the accepted formats.

import { useId, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { parseProxy, type ParsedProxy } from "@antidetect/contracts";
import { Button } from "../ui/Button.tsx";

export function ProxyPaste({ onParsed }: { onParsed(proxy: ParsedProxy): void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();
  const errorId = useId();

  function apply(line: string) {
    const result = parseProxy(line);
    if (!result.ok) {
      setText(line);
      setError(result.error);
      return;
    }
    setText("");
    setError(null);
    onParsed(result.proxy);
  }

  function onPaste(event: ClipboardEvent<HTMLInputElement>) {
    const pasted = event.clipboardData.getData("text");
    if (pasted.trim().length === 0) return;
    event.preventDefault();
    apply(pasted);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    apply(text);
  }

  return (
    <div className="field">
      <label className="field-label" htmlFor={inputId}>
        Paste proxy
      </label>
      <div className="proxy-paste-row">
        <input
          id={inputId}
          className="mono"
          value={text}
          placeholder="socks5://user:pass@host:port or host:port:user:pass"
          aria-invalid={error !== null}
          aria-describedby={error ? errorId : undefined}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setText(event.target.value);
            setError(null);
          }}
          onPaste={onPaste}
          onKeyDown={onKeyDown}
        />
        <Button onClick={() => apply(text)} disabled={text.trim().length === 0}>
          Fill
        </Button>
      </div>
      {error ? (
        <span id={errorId} className="field-error" role="alert">
          {error}
        </span>
      ) : (
        <span className="field-hint">The line fills the type, host, port, username and password.</span>
      )}
    </div>
  );
}
