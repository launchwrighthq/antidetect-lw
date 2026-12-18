// The dialogs of a provider account (proxy screen spec 2.3): Add with the provider, the label and
// the slug, which follows the label until the operator edits it; Rename of the label; Remove, which
// names the profiles that use the account and then removes nothing.

import { useState } from "react";
import { CoreApiError } from "../../api/client.ts";
import type { LeaseProvider, ProxyAccountDto } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import {
  ACCOUNT_PROVIDER_LABELS,
  ACCOUNT_PROVIDERS,
  accountsOf,
  labelError,
  slugError,
  slugFromLabel,
} from "../../app/proxyAccounts.ts";
import { Button } from "../../ui/Button.tsx";
import { Field } from "../../ui/controls.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { Banner } from "../../ui/layout.tsx";

export function AddAccountDialog({ accounts, onClose, onAdded }: {
  accounts: ProxyAccountDto[];
  onClose(): void;
  onAdded(account: ProxyAccountDto): void;
}) {
  const client = useCoreClient();
  const [provider, setProvider] = useState<LeaseProvider>("webshare");
  const [label, setLabel] = useState("");
  const [slugText, setSlugText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const slug = slugText ?? slugFromLabel(label);
  const taken = accountsOf(accounts, provider).map((account) => account.slug);
  const labelProblem = label.length > 0 ? labelError(label) : null;
  const slugProblem = slug.length > 0 ? slugError(slug, taken) : null;
  const ready = labelError(label) === null && slugError(slug, taken) === null && !busy;

  async function add() {
    setBusy(true);
    setError(null);
    try {
      onAdded(await client.createProxyAccount({ provider, label: label.trim(), slug }));
    } catch (caught) {
      setError(caught instanceof CoreApiError && caught.code === "slug_taken" ? `An account of this provider already has the slug ${slug}.` : messageOf(caught));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Add account"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!ready} onClick={add}>
            {busy ? "Adding" : "Add account"}
          </Button>
        </>
      }
    >
      <Field label="Provider">
        <select aria-label="Provider" value={provider} onChange={(event) => setProvider(event.target.value as LeaseProvider)}>
          {ACCOUNT_PROVIDERS.map((entry) => (
            <option key={entry} value={entry}>
              {ACCOUNT_PROVIDER_LABELS[entry]}
            </option>
          ))}
        </select>
      </Field>
      <Field label="Label" hint="The name of the account in this app." error={labelProblem}>
        <input aria-label="Label" value={label} maxLength={64} onChange={(event) => setLabel(event.target.value)} />
      </Field>
      <Field label="Slug" hint={`Part of the secret names, such as ${provider}.${slug || "team-b"}.${provider === "webshare" ? "apiKey" : "username"}. Fixed after create.`} error={slugProblem}>
        <input aria-label="Slug" className="mono" value={slug} maxLength={32} onChange={(event) => setSlugText(event.target.value)} />
      </Field>
      {error ? <Banner tone="danger">{error}</Banner> : null}
    </Dialog>
  );
}

export function RenameAccountDialog({ account, onClose, onRenamed }: {
  account: ProxyAccountDto;
  onClose(): void;
  onRenamed(label: string): void;
}) {
  const client = useCoreClient();
  const [label, setLabel] = useState(account.label);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problem = labelError(label);

  async function rename() {
    setBusy(true);
    setError(null);
    try {
      await client.renameProxyAccount(account.id, label.trim());
      onRenamed(label.trim());
    } catch (caught) {
      setError(messageOf(caught));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={`Rename ${account.label}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={problem !== null || busy || label.trim() === account.label} onClick={rename}>
            {busy ? "Saving" : "Save"}
          </Button>
        </>
      }
    >
      <Field label="Label" error={problem}>
        <input aria-label="Label" value={label} maxLength={64} onChange={(event) => setLabel(event.target.value)} />
      </Field>
      {error ? <Banner tone="danger">{error}</Banner> : null}
    </Dialog>
  );
}

export function RemoveAccountDialog({ account, onClose, onRemoved }: {
  account: ProxyAccountDto;
  onClose(): void;
  onRemoved(): void;
}) {
  const client = useCoreClient();
  const [inUse, setInUse] = useState(account.profileCount);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await client.deleteProxyAccount(account.id);
      onRemoved();
    } catch (caught) {
      const profiles = caught instanceof CoreApiError && caught.code === "account_in_use" ? caught.fields.profiles : undefined;
      if (typeof profiles === "number") setInUse(profiles);
      else setError(messageOf(caught));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={`Remove ${account.label}`}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="danger" disabled={busy || inUse > 0} onClick={remove}>
            {busy ? "Removing" : "Remove"}
          </Button>
        </>
      }
    >
      {inUse > 0 ? (
        <Banner tone="warn">
          {`${inUse} ${inUse === 1 ? "profile uses" : "profiles use"} this account. Move ${inUse === 1 ? "it" : "them"} to another account first.`}
        </Banner>
      ) : (
        <p>{`Removes the account and the stored values of ${account.secrets.map((secret) => secret.name).join(", ")}.`}</p>
      )}
      {error ? <Banner tone="danger">{error}</Banner> : null}
    </Dialog>
  );
}

function messageOf(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}
