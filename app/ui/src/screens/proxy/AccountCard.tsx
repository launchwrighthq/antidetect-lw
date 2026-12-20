// The card of one lease provider on the Config tab (proxy screen spec 2.3). Each account shows
// its label, slug, the number of profiles that use it and one secret row per field. The Default
// account is built in: no Rename and no Remove. A Webshare account also sets its lease assignment
// and shows its pool. An IPRoyal gateway has no address list, so its card has neither.

import type { LeaseProvider, ProxyAccountDto } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { ACCOUNT_PROVIDER_LABELS } from "../../app/proxyAccounts.ts";
import { Button } from "../../ui/Button.tsx";
import { Section } from "../../ui/layout.tsx";
import { proxySecretActions, SecretRow } from "../scripts/SecretsForm.tsx";
import { AccountLeaseSettings } from "./AccountLeaseSettings.tsx";

const PROVIDER_NOTES: Record<LeaseProvider, string> = {
  webshare: "A lease reads the API key of the account that the profile picks.",
  iproyal: "A lease reads the username and password. The API token lists the countries.",
};

export interface AccountCardProps {
  provider: LeaseProvider;
  accounts: ProxyAccountDto[];
  onRename(account: ProxyAccountDto): void;
  onRemove(account: ProxyAccountDto): void;
  onChanged(): void;
  onCopied(label: string): void;
  onLeaseSaved(account: ProxyAccountDto): void;
}

export function AccountCard({ provider, accounts, onRename, onRemove, onChanged, onCopied, onLeaseSaved }: AccountCardProps) {
  const client = useCoreClient();
  const providerLabel = ACCOUNT_PROVIDER_LABELS[provider];
  return (
    <Section title={providerLabel} note={PROVIDER_NOTES[provider]}>
      <div className="account-list">
        {accounts.map((account) => (
          <div key={account.id} className="account" role="group" aria-label={`${providerLabel} ${account.label}`}>
            <div className="account-head">
              <span className="account-label">{account.label}</span>
              <span className="account-slug mono">{account.slug}</span>
              <span className="account-use">{profilesText(account.profileCount)}</span>
              {account.builtin ? (
                <span className="field-hint">Built in. Cannot be removed.</span>
              ) : (
                <span className="actions">
                  <Button size="sm" aria-label={`Rename ${account.label}`} onClick={() => onRename(account)}>
                    Rename
                  </Button>
                  <Button size="sm" variant="danger" aria-label={`Remove ${account.label}`} onClick={() => onRemove(account)}>
                    Remove
                  </Button>
                </span>
              )}
            </div>
            <ul className="secret-list">
              {account.secrets.map((secret) => (
                <SecretRow
                  key={secret.name}
                  label={secret.name}
                  code
                  set={secret.set}
                  actions={proxySecretActions(client, secret.name)}
                  onChanged={onChanged}
                  onCopied={onCopied}
                />
              ))}
            </ul>
            {provider === "webshare" ? <AccountLeaseSettings account={account} onSaved={onLeaseSaved} /> : null}
          </div>
        ))}
      </div>
    </Section>
  );
}

function profilesText(count: number): string {
  if (count === 0) return "No profiles";
  return `${count} ${count === 1 ? "profile" : "profiles"}`;
}
