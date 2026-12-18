// The source of one proxy and its fields: Manual, Provider or Script (programmable proxy spec D1),
// with the reputation gate of a lease (proxy exit gate spec A1). The profile editor uses it for
// the profile proxy, and the two rule dialogs for a tab or domain proxy (tab-and-domain-proxy
// spec 2.10). The caller owns the draft.

import type { GateConfig, ProxyInput, ProxySource } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { DEFAULT_PROXY } from "../app/proxyDraft.ts";
import type { ProxyChoice } from "../app/proxyRuleDraft.ts";
import type { ProxySourceDraft } from "../app/proxySourceDraft.ts";
import { useAsync } from "../app/useAsync.ts";
import { FieldGroup, Segmented } from "../ui/controls.tsx";
import { ProxyForm, type ProxyFormProps } from "./ProxyForm.tsx";
import { ProviderSourceFields, ScriptSourceFields } from "./ProxySourceFields.tsx";
import { ReputationGate } from "./ReputationGate.tsx";

export interface ProxySourceFormProps {
  value: ProxyChoice;
  onChange(part: Partial<ProxyChoice>): void;
  // The manual proxy that a pick of Manual starts from when the draft has none.
  manualStart?: ProxyInput;
  // The rest of the manual form.
  form?: Omit<ProxyFormProps, "value" | "onChange" | "modeControl">;
}

export function ProxySourceForm({ value, onChange, manualStart = DEFAULT_PROXY, form }: ProxySourceFormProps) {
  const client = useCoreClient();
  const source = value.proxySource;
  const scriptId = source.source === "script" ? source.scriptId : "";
  const { state: script } = useAsync<GateConfig | null>(
    async () => (scriptId.length > 0 ? ((await client.getProxyScript(scriptId)).meta?.gate ?? null) : null),
    [client, scriptId],
  );
  const scriptGate = script.status === "ready" ? script.data : null;

  function patchSource(part: Partial<ProxySourceDraft>) {
    onChange({ proxySource: { ...source, ...part } });
  }

  function pickSource(next: ProxySource) {
    onChange({
      proxySource: { ...source, source: next },
      ...(next === "static" ? { proxy: value.proxy ?? manualStart } : {}),
    });
  }

  return (
    <>
      <FieldGroup label="Source">
        <Segmented
          ariaLabel="Proxy source"
          value={source.source}
          onChange={(next) => pickSource(next as ProxySource)}
          options={[
            { value: "static", label: "Manual" },
            { value: "provider", label: "Provider" },
            { value: "script", label: "Script" },
          ]}
        />
      </FieldGroup>
      {source.source === "provider" ? <ProviderSourceFields draft={source} onChange={patchSource} /> : null}
      {source.source === "script" ? <ScriptSourceFields draft={source} onChange={patchSource} /> : null}
      {source.source === "static" ? (
        <ProxyForm {...form} value={value.proxy} onChange={(proxy) => onChange({ proxy })} modeControl={false} />
      ) : (
        <FieldGroup label="Reputation gate">
          <ReputationGate
            value={source.gate}
            scriptGate={scriptGate}
            onHint={
              source.source === "provider" && source.provider === "webshare"
                ? "A Webshare datacenter plan needs Hosting and Datacenter off."
                : "Each new, renewed or reused lease must pass the checked probes."
            }
            onChange={(gate) => patchSource({ gate })}
          />
          {script.status === "error" ? (
            <p className="field-error">{`Could not read the meta.gate of the script: ${script.error.message}`}</p>
          ) : null}
        </FieldGroup>
      )}
    </>
  );
}
