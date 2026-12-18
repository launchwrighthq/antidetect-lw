// The editor of one proxy script (programmable proxy spec 2.7, 2.9). Save sends
// the text; the core parses it and refuses a syntax error or a bad meta with a
// 422, whose message shows here while the text stays. The hosts, the secrets
// and the gate come from the meta of the saved script. A built-in opens
// read-only with Duplicate only (proxy exit gate spec 2.6, 2.9). A secret name with the prefix of a
// provider account shows a warning (proxy screen spec 3.5, name collision). A saved write shows a toast.

import { useState } from "react";
import type { ProxyScriptDto } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { Button } from "../../ui/Button.tsx";
import { Field } from "../../ui/controls.tsx";
import { Banner, Chip } from "../../ui/layout.tsx";
import { useToasts } from "../../ui/ToastProvider.tsx";
import { ScriptTest } from "./ScriptTest.tsx";

export interface ScriptEditorProps {
  // null edits a new script.
  script: ProxyScriptDto | null;
  onSaved(script: ProxyScriptDto): void;
  onDeleted(): void;
}

export function ScriptEditor({ script, onSaved, onDeleted }: ScriptEditorProps) {
  const client = useCoreClient();
  const [name, setName] = useState(script?.name ?? "");
  const [source, setSource] = useState(script?.source ?? "");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toasts = useToasts();
  const builtin = script?.builtin === true;
  const dirty = script === null || name !== script.name || source !== script.source;

  async function run(action: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  function save() {
    const input = { source, ...(name.trim().length > 0 ? { name: name.trim() } : {}) };
    return run(async () => {
      const saved = script === null ? await client.createProxyScript(input) : await client.updateProxyScript(script.id, input);
      toasts.show({ tone: "ok", text: `${script === null ? "Created" : "Saved"} script ${saved.name}` });
      onSaved(saved);
    });
  }

  function duplicate() {
    if (script === null) return;
    void run(async () => {
      const copy = await client.duplicateProxyScript(script.id);
      toasts.show({ tone: "ok", text: `Duplicated ${script.name} as ${copy.name}` });
      onSaved(copy);
    });
  }

  function remove() {
    if (script === null) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setConfirmDelete(false);
    void run(async () => {
      await client.deleteProxyScript(script.id);
      toasts.show({ tone: "ok", text: `Deleted script ${script.name}` });
      onDeleted();
    });
  }

  return (
    <div className="script-editor">
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {builtin ? (
        <div className="script-builtin" role="note">
          <Chip>Built-in</Chip>
          <span>Read-only. Duplicate it to change it.</span>
        </div>
      ) : null}
      <Field label="Name" hint={script === null ? "Left empty, the name comes from meta.name." : undefined}>
        <input
          aria-label="Script name"
          value={name}
          readOnly={builtin}
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      <Field label="Source">
        <textarea
          aria-label="Script source"
          className="mono script-source"
          rows={16}
          spellCheck={false}
          placeholder={'function FindProxyForURL(url, host) {\n  return "PROXY UPSTREAM";\n}'}
          aria-invalid={error !== null}
          readOnly={builtin}
          value={source}
          onChange={(event) => setSource(event.target.value)}
        />
      </Field>
      {script ? <ScriptMeta script={script} /> : null}
      <div className="proxy-form-actions">
        {builtin ? null : (
          <Button variant="primary" disabled={busy || !dirty || source.trim().length === 0} onClick={save}>
            {busy ? "Saving" : "Save"}
          </Button>
        )}
        {script ? (
          <Button variant={builtin ? "primary" : "secondary"} disabled={busy} onClick={duplicate}>
            Duplicate
          </Button>
        ) : null}
        {script && !builtin ? (
          <Button variant="danger" disabled={busy} onClick={remove}>
            {confirmDelete ? "Confirm delete" : "Delete"}
          </Button>
        ) : null}
      </div>
      {script ? <ScriptTest scriptId={script.id} dirty={dirty} /> : null}
    </div>
  );
}

function ScriptMeta({ script }: { script: ProxyScriptDto }) {
  if (script.plainPac || script.meta === null) {
    return (
      <div className="script-meta">
        <Chip>Plain PAC</Chip>
        <span className="field-hint">No acquire hook, so it routes to fixed proxies only.</span>
      </div>
    );
  }
  // A built-in script reads the Default account names on purpose, so it gets no warning.
  const providerNames = script.builtin ? [] : script.meta.secrets.filter((name) => /^(webshare|iproyal)\./.test(name));
  return (
    <>
      <dl className="script-meta">
        <dt>Hosts</dt>
        <dd className="mono">{script.meta.upstreamHosts.length > 0 ? script.meta.upstreamHosts.join(", ") : "none"}</dd>
        <dt>Secrets</dt>
        <dd className="mono">{script.meta.secrets.length > 0 ? script.meta.secrets.join(", ") : "none"}</dd>
        <dt>Gate</dt>
        <dd className="mono">{script.meta.gate ? script.meta.gate.probes.join(", ") || "no probes" : "none"}</dd>
      </dl>
      {providerNames.length > 0 ? (
        <Banner tone="warn">
          {`${providerNames.join(", ")} ${providerNames.length === 1 ? "has" : "have"} the prefix of a provider account. The script and the account with that name read one value, so a change in Proxy, Config changes both.`}
        </Banner>
      ) : null}
    </>
  );
}
