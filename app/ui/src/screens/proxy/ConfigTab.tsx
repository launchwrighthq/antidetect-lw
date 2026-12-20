// The Config tab of the Proxy screen (proxy screen spec 2.3, 2.7, D2, D6). One card per lease
// provider with its accounts, then the secrets that only scripts read, then the keys of the
// static proxy-list import. A copy shows the toast "Copied <name>" and never the value. An account
// write shows its toast here; a secret write shows its own in SecretRow.

import { useState, type ReactNode } from "react";
import type { ProviderKeyDto, ProxyAccountDto, ProxyProvider, ProxySecretDto } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { HelpPanel } from "../../app/HelpPanel.tsx";
import { ACCOUNT_PROVIDERS, accountsOf } from "../../app/proxyAccounts.ts";
import { useAsync, type AsyncState } from "../../app/useAsync.ts";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/icons.tsx";
import { Banner, PageHeader, Section } from "../../ui/layout.tsx";
import { useToasts } from "../../ui/ToastProvider.tsx";
import { providerKeyActions, proxySecretActions, SecretRow } from "../scripts/SecretsForm.tsx";
import { AccountCard } from "./AccountCard.tsx";
import { AddAccountDialog, RemoveAccountDialog, RenameAccountDialog } from "./AccountDialogs.tsx";

const IMPORT_KEY_LABELS: Record<ProxyProvider, string> = {
  iproyal: "IPRoyal API key",
  webshare: "Webshare API key",
  dataimpulse: "DataImpulse API key",
};

type AccountDialog =
  | { kind: "none" }
  | { kind: "add" }
  | { kind: "rename"; account: ProxyAccountDto }
  | { kind: "remove"; account: ProxyAccountDto };

export function ConfigTab({ tabs }: { tabs: ReactNode }) {
  const client = useCoreClient();
  const accounts = useAsync<ProxyAccountDto[]>(() => client.listProxyAccounts(), [client]);
  const secrets = useAsync<ProxySecretDto[]>(() => client.listProxySecrets(), [client]);
  const keys = useAsync<ProviderKeyDto[]>(() => client.listProviderKeys(), [client]);
  const [dialog, setDialog] = useState<AccountDialog>({ kind: "none" });
  const toasts = useToasts();

  function reloadAll() {
    accounts.reload();
    secrets.reload();
    keys.reload();
  }

  function dialogDone(text: string) {
    setDialog({ kind: "none" });
    toasts.show({ tone: "ok", text });
    reloadAll();
  }

  const onCopied = (label: string) => toasts.show({ key: "proxy-copied", tone: "ok", text: `Copied ${label}` });
  const accountList = accounts.state.status === "ready" ? accounts.state.data : null;

  return (
    <div className="page proxy-page">
      <PageHeader
        title="Proxy"
        help="Provider accounts and the secrets that proxy sources read. Values stay on this computer."
        actions={
          <Button variant="primary" disabled={accountList === null} onClick={() => setDialog({ kind: "add" })}>
            <Icon name="plus" />
            Add account
          </Button>
        }
      />
      {tabs}
      <div className="proxy-panel" role="tabpanel" aria-label="Config">
        <Loading state={accounts.state} what="accounts" />
        {accountList
          ? ACCOUNT_PROVIDERS.map((provider) => (
              <AccountCard
                key={provider}
                provider={provider}
                accounts={accountsOf(accountList, provider)}
                onRename={(account) => setDialog({ kind: "rename", account })}
                onRemove={(account) => setDialog({ kind: "remove", account })}
                onChanged={reloadAll}
                onCopied={onCopied}
                onLeaseSaved={(account) => {
                  toasts.show({ tone: "ok", text: `Saved the lease settings of ${account.label}` });
                  accounts.reload();
                }}
              />
            ))
          : null}
        <Section title="Script secrets" note="The names that the meta.secrets of a saved script list and no account owns.">
          <Loading state={secrets.state} what="secrets" />
          {accountList && secrets.state.status === "ready" ? (
            <ScriptSecrets secrets={scriptSecrets(secrets.state.data, accountList)} onChanged={reloadAll} onCopied={onCopied} />
          ) : null}
        </Section>
        <Section title="Proxy list import keys" note="The import of a static proxy list uses these keys. A lease reads the accounts above.">
          <Loading state={keys.state} what="import keys" />
          {keys.state.status === "ready" ? (
            <ul className="secret-list">
              {keys.state.data.map((key) => (
                <SecretRow
                  key={key.provider}
                  label={IMPORT_KEY_LABELS[key.provider]}
                  code={false}
                  set={key.set}
                  actions={providerKeyActions(client, key.provider)}
                  onChanged={reloadAll}
                  onCopied={onCopied}
                />
              ))}
            </ul>
          ) : null}
        </Section>
        <HelpPanel topic="proxies" />
      </div>
      {dialog.kind === "add" && accountList ? (
        <AddAccountDialog accounts={accountList} onClose={() => setDialog({ kind: "none" })} onAdded={(account) => dialogDone(`Added account ${account.label}`)} />
      ) : null}
      {dialog.kind === "rename" ? (
        <RenameAccountDialog account={dialog.account} onClose={() => setDialog({ kind: "none" })} onRenamed={(label) => dialogDone(`Renamed account ${dialog.account.label} to ${label}`)} />
      ) : null}
      {dialog.kind === "remove" ? (
        <RemoveAccountDialog account={dialog.account} onClose={() => setDialog({ kind: "none" })} onRemoved={() => dialogDone(`Removed account ${dialog.account.label}`)} />
      ) : null}
    </div>
  );
}

function ScriptSecrets({ secrets, onChanged, onCopied }: {
  secrets: ProxySecretDto[];
  onChanged(): void;
  onCopied(label: string): void;
}) {
  const client = useCoreClient();
  if (secrets.length === 0) return <p className="proxy-note">No saved script lists a secret of its own.</p>;
  return (
    <ul className="secret-list">
      {secrets.map((secret) => (
        <SecretRow
          key={secret.name}
          label={secret.name}
          code
          set={secret.set}
          hint={secret.usedBy.length > 0 ? `Read by ${secret.usedBy.join(", ")}.` : "No saved script reads it."}
          actions={proxySecretActions(client, secret.name)}
          onChanged={onChanged}
          onCopied={onCopied}
        />
      ))}
    </ul>
  );
}

function Loading({ state, what }: { state: AsyncState<unknown>; what: string }) {
  if (state.status === "loading") return <p className="proxy-note">{`Loading ${what}`}</p>;
  return state.status === "error" ? <Banner tone="danger">{state.error.message}</Banner> : null;
}

// The listed names that no provider account owns.
function scriptSecrets(secrets: ProxySecretDto[], accounts: ProxyAccountDto[]): ProxySecretDto[] {
  const owned = new Set(accounts.flatMap((account) => account.secrets.map((secret) => secret.name)));
  return secrets.filter((secret) => !owned.has(secret.name));
}
