// One secret row of the Proxy screen, Config tab (proxy screen spec 2.5, D4). Empty shows a
// password input and Save. Set shows dots, the eye and copy buttons, Replace and Clear. The eye
// reads the value route and shows the value until the eye-off button, 30 seconds, a hidden window
// or an unmount, such as a tab change. Copy reads the value and writes the clipboard without
// showing it. The value lives in component state only while it shows.

import { useEffect, useState } from "react";
import { CoreApiError, type CoreClient } from "../../api/client.ts";
import type { ProxyProvider } from "../../api/types.ts";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/icons.tsx";
import { Chip } from "../../ui/layout.tsx";
import { useToasts } from "../../ui/ToastProvider.tsx";

export const REVEAL_MS = 30_000;
export const SECRET_MASK = "••••••••••••";
export const LOCAL_ONLY_TEXT = "Shown only on this computer";
export const ADMIN_ONLY_TEXT = "Only an owner or admin can see a value.";

export interface SecretActions {
  save(value: string): Promise<void>;
  clear(): Promise<void>;
  readValue(): Promise<string>;
}

export function proxySecretActions(client: CoreClient, name: string): SecretActions {
  return {
    save: (value) => client.setProxySecret(name, value),
    clear: () => client.deleteProxySecret(name),
    readValue: () => client.getProxySecretValue(name),
  };
}

export function providerKeyActions(client: CoreClient, provider: ProxyProvider): SecretActions {
  return {
    save: (value) => client.saveProviderKey(provider, value),
    clear: () => client.deleteProviderKey(provider),
    readValue: () => client.getProviderKeyValue(provider),
  };
}

export interface SecretRowProps {
  label: string;
  // A secret name shows in monospace. An import key shows the name of its provider.
  code: boolean;
  set: boolean;
  hint?: string;
  actions: SecretActions;
  onChanged(): void;
  onCopied(label: string): void;
}

export function SecretRow({ label, code, set, hint, actions, onChanged, onCopied }: SecretRowProps) {
  const [input, setInput] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [shown, setShown] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toasts = useToasts();

  useEffect(() => {
    if (shown === null) return;
    const timer = setTimeout(() => setShown(null), REVEAL_MS);
    function onVisibility() {
      if (document.hidden) setShown(null);
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [shown]);

  async function attempt(action: () => Promise<void>, readsValue: boolean) {
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (caught) {
      setError(readsValue ? valueRefusal(caught) : messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  function write(action: () => Promise<void>, done: string) {
    return attempt(async () => {
      await action();
      setInput("");
      setReplacing(false);
      setShown(null);
      toasts.show({ tone: "ok", text: done });
      onChanged();
    }, false);
  }

  function copy() {
    return attempt(async () => {
      const clipboard = navigator.clipboard as Clipboard | undefined;
      if (clipboard === undefined) throw new Error("This window has no clipboard access.");
      await clipboard.writeText(await actions.readValue());
      onCopied(label);
    }, true);
  }

  const editing = !set || replacing;
  return (
    <li className="secret-row" aria-label={label}>
      <span className={code ? "secret-name mono" : "secret-name"}>{label}</span>
      <Chip tone={set ? "ok" : "neutral"}>{set ? "set" : "empty"}</Chip>
      {editing ? (
        <>
          <input
            aria-label={`New value for ${label}`}
            type="password"
            autoComplete="new-password"
            placeholder="New value"
            value={input}
            onChange={(event) => setInput(event.target.value)}
          />
          <span className="secret-tools">
            <Button disabled={busy || input.length === 0} aria-label={`Save ${label}`} onClick={() => write(() => actions.save(input), `Saved ${label}`)}>
              Save
            </Button>
            {replacing ? (
              <Button
                aria-label={`Cancel replace of ${label}`}
                onClick={() => {
                  setReplacing(false);
                  setInput("");
                }}
              >
                Cancel
              </Button>
            ) : null}
          </span>
        </>
      ) : (
        <>
          {shown === null ? (
            <span className="secret-mask">{SECRET_MASK}</span>
          ) : (
            <code className="secret-value" aria-label={`Value of ${label}`}>
              {shown}
            </code>
          )}
          <span className="secret-tools">
            {shown === null ? (
              <Button variant="quiet" icon disabled={busy} aria-label={`Show ${label}`} onClick={() => attempt(async () => setShown(await actions.readValue()), true)}>
                <Icon name="eye" />
              </Button>
            ) : (
              <Button variant="quiet" icon aria-label={`Hide ${label}`} onClick={() => setShown(null)}>
                <Icon name="eye-off" />
              </Button>
            )}
            <Button variant="quiet" icon disabled={busy} aria-label={`Copy ${label}`} onClick={copy}>
              <Icon name="copy" />
            </Button>
            {shown === null ? (
              <>
                <Button size="sm" disabled={busy} aria-label={`Replace ${label}`} onClick={() => setReplacing(true)}>
                  Replace
                </Button>
                <Button size="sm" disabled={busy} aria-label={`Clear ${label}`} onClick={() => write(actions.clear, `Cleared ${label}`)}>
                  Clear
                </Button>
              </>
            ) : null}
          </span>
        </>
      )}
      {hint ? <p className="field-hint secret-hint">{hint}</p> : null}
      {error ? (
        <p className="field-error secret-error" role="alert">
          {error}
        </p>
      ) : null}
    </li>
  );
}

// A refused value route names its reason: another computer, or a team role under admin.
function valueRefusal(caught: unknown): string {
  if (caught instanceof CoreApiError && caught.code === "forbidden_host") return LOCAL_ONLY_TEXT;
  if (caught instanceof CoreApiError && caught.code === "forbidden_role") return ADMIN_ONLY_TEXT;
  return messageOf(caught);
}

function messageOf(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}
