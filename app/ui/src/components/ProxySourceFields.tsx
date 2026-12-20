// The fields of a provider or script proxy source (programmable proxy spec 2.6,
// 2.9). Provider takes the provider, the account when the provider has two or
// more or the saved slug is missing (proxy screen spec 2.4), the country and, for IPRoyal mobile, the
// lifetime. Script takes a saved script, an optional country and JSON params.
// Both take the launch policy: reuse the stored lease or acquire a fresh one, and the recovery
// and fault fields that override the account and the core settings.

import type { LeaseProvider, ProxyAccountDto, ProxyCountriesQuery, ProxyScriptDto } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { accountsOf, DEFAULT_ACCOUNT, leaseSecretNames } from "../app/proxyAccounts.ts";
import { useAsync, type AsyncState } from "../app/useAsync.ts";
import {
  lifetimeError,
  paramsError,
  type ProxySourceDraft,
} from "../app/proxySourceDraft.ts";
import { Field, FieldGroup, Segmented } from "../ui/controls.tsx";
import { ProxyCountryField } from "./ProxyCountryField.tsx";
import { RecoveryPolicyFields } from "./RecoveryPolicyFields.tsx";

export interface SourceFieldsProps {
  draft: ProxySourceDraft;
  onChange(part: Partial<ProxySourceDraft>): void;
}

const PROVIDER_LABELS: Record<LeaseProvider, string> = {
  iproyal: "IPRoyal mobile",
  webshare: "Webshare",
};

export function ProviderSourceFields({ draft, onChange }: SourceFieldsProps) {
  const client = useCoreClient();
  const { state } = useAsync<ProxyAccountDto[]>(() => client.listProxyAccounts(), [client]);
  const accounts = state.status === "ready" ? accountsOf(state.data, draft.provider) : [];
  // A slug this core lacks (a restore or a team sync) needs the select to move off it.
  const accountMissing = state.status === "ready" && !accounts.some((account) => account.slug === draft.account);
  return (
    <>
      <div className="source-fields">
        <Field label="Provider" hint={providerHint(draft, accounts, state)}>
          <select
            aria-label="Lease provider"
            value={draft.provider}
            onChange={(event) => onChange({ provider: event.target.value as LeaseProvider, account: DEFAULT_ACCOUNT })}
          >
            {(Object.keys(PROVIDER_LABELS) as LeaseProvider[]).map((provider) => (
              <option key={provider} value={provider}>
                {PROVIDER_LABELS[provider]}
              </option>
            ))}
          </select>
        </Field>
        {accounts.length >= 2 || accountMissing ? (
          <Field label="Account">
            <select aria-label="Provider account" value={draft.account} onChange={(event) => onChange({ account: event.target.value })}>
              {accounts.map((account) => (
                <option key={account.id} value={account.slug}>
                  {account.label}
                </option>
              ))}
              {accountMissing ? <option value={draft.account}>{`${draft.account} (missing)`}</option> : null}
            </select>
          </Field>
        ) : null}
        <CountryField draft={draft} onChange={onChange} />
        {draft.provider === "iproyal" ? (
          <Field label="Lifetime (min)" error={lifetimeError(draft.lifetimeMinutes)}>
            <input
              aria-label="Lease lifetime minutes"
              className="mono"
              type="number"
              min={1}
              value={draft.lifetimeMinutes}
              onChange={(event) => onChange({ lifetimeMinutes: event.target.value })}
            />
          </Field>
        ) : null}
      </div>
      <LaunchPolicy draft={draft} onChange={onChange} />
      <RecoveryPolicyFields
        draft={draft}
        onChange={onChange}
        account={accounts.find((account) => account.slug === draft.account) ?? null}
      />
    </>
  );
}

export function ScriptSourceFields({ draft, onChange }: SourceFieldsProps) {
  const client = useCoreClient();
  const { state } = useAsync<ProxyScriptDto[]>(() => client.listProxyScripts(), [client]);
  const scripts = state.status === "ready" ? state.data : [];

  return (
    <>
      <div className="source-fields">
        <Field
          label="Script"
          hint={
            state.status === "error"
              ? `Could not list the scripts: ${state.error.message}`
              : state.status === "ready" && scripts.length === 0
                ? "No scripts yet. Write one in Proxy, Scripts."
                : undefined
          }
        >
          <select
            aria-label="Proxy script"
            value={draft.scriptId}
            onChange={(event) => onChange({ scriptId: event.target.value })}
          >
            <option value="">Pick a script</option>
            {scripts.map((script) => (
              <option key={script.id} value={script.id}>
                {script.name}
              </option>
            ))}
          </select>
        </Field>
        <CountryField draft={draft} onChange={onChange} />
      </div>
      <Field
        label="Parameters (JSON)"
        hint="Merged over the params of the script meta."
        error={paramsError(draft.paramsText)}
      >
        <textarea
          aria-label="Script parameters"
          className="mono"
          rows={2}
          spellCheck={false}
          placeholder='{ "lifetimeMinutes": 60 }'
          value={draft.paramsText}
          aria-invalid={paramsError(draft.paramsText) !== null}
          onChange={(event) => onChange({ paramsText: event.target.value })}
        />
      </Field>
      <LaunchPolicy draft={draft} onChange={onChange} />
      <RecoveryPolicyFields draft={draft} onChange={onChange} account={null} />
    </>
  );
}

function CountryField({ draft, onChange }: SourceFieldsProps) {
  const query: ProxyCountriesQuery | null =
    draft.source === "provider"
      ? { provider: draft.provider, ...(draft.account !== DEFAULT_ACCOUNT ? { account: draft.account } : {}) }
      : draft.scriptId.length > 0
        ? { script: draft.scriptId }
        : null;
  // An empty required country shows in the save banner, not under the field.
  return (
    <ProxyCountryField
      label="Country"
      ariaLabel="Lease country"
      value={draft.country.toUpperCase()}
      onChange={(country) => onChange({ country })}
      query={query}
      allowAny={draft.source !== "provider"}
    />
  );
}

function LaunchPolicy({ draft, onChange }: SourceFieldsProps) {
  return (
    <FieldGroup label="On launch" hint="Reuse keeps the exit IP across launches while the lease is valid.">
      <Segmented
        ariaLabel="Lease on launch"
        value={draft.onLaunch}
        onChange={(onLaunch) => onChange({ onLaunch: onLaunch as ProxySourceDraft["onLaunch"] })}
        options={[
          { value: "reuse", label: "Reuse the lease" },
          { value: "fresh", label: "Fresh lease" },
        ]}
      />
    </FieldGroup>
  );
}

// Names the secrets of the picked account, and where to set them.
function providerHint(draft: ProxySourceDraft, accounts: ProxyAccountDto[], state: AsyncState<ProxyAccountDto[]>): string {
  if (state.status === "error") return `Could not list the accounts: ${state.error.message}`;
  const account = accounts.find((entry) => entry.slug === draft.account);
  const label = account?.label ?? (draft.account === DEFAULT_ACCOUNT ? "Default" : draft.account);
  const names = leaseSecretNames(draft.provider, draft.account).join(" and ");
  const expiry = draft.provider === "webshare" ? " Webshare addresses do not expire." : "";
  return `The ${label} account reads ${names}. Set it in Proxy, Config.${expiry}`;
}
