// The Domain proxies section of the Proxy group (tab-and-domain-proxy spec 2.10). Its rules sit on
// top of No proxy, Proxy and TOR. An add, a change or a removal goes to the editor draft, and Save
// sends it after the profile. A saved rule shows its live state.

import { useState } from "react";
import { PROXY_RULES_MAX } from "@antidetect/contracts";
import {
  domainRuleRows,
  newRuleId,
  putEdit,
  removeRule,
  type DomainRuleRow,
  type DomainRulesDraft,
} from "../../app/domainRules.ts";
import { choiceLabel } from "../../app/proxyRuleDraft.ts";
import { blocksTraffic } from "../../app/proxyRuleText.ts";
import type { ProxyRulesState } from "../../app/useProxyRules.ts";
import { BlockedNotice } from "../../components/BlockedNotice.tsx";
import { ProxyRuleRow, ruleExitNote, ruleState } from "../../components/ProxyRuleRow.tsx";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/icons.tsx";
import { Banner } from "../../ui/layout.tsx";
import { DomainProxyDialog } from "./DomainProxyDialog.tsx";

export interface DomainProxiesProps {
  // null until the profile is saved.
  profileId: string | null;
  // The time zone of the profile, or null when the editor does not know it.
  timezone: string | null;
  saved: ProxyRulesState;
  draft: DomainRulesDraft;
  onChange(next: DomainRulesDraft): void;
}

export function DomainProxies({ profileId, timezone, saved, draft, onChange }: DomainProxiesProps) {
  // "add", or the row that the dialog opened with. Another window or an agent can remove its rule
  // while the dialog is open, and the dialog then keeps what the person typed.
  const [open, setOpen] = useState<"add" | DomainRuleRow | null>(null);
  const loading = profileId !== null && saved.rules === null && saved.error === null;
  const rows = domainRuleRows(saved.rules?.domainRules ?? [], draft);
  const opened = open === "add" ? null : open;
  const editing = opened && (rows.find((row) => row.id === opened.id) ?? { ...opened, saved: null });
  const full = rows.length >= PROXY_RULES_MAX;
  const taken = new Set(rows.filter((row) => row.id !== editing?.id).flatMap((row) => row.domains));
  const hint = full
    ? `A profile holds at most ${PROXY_RULES_MAX} domain proxies.`
    : "These domains and their subdomains use their own proxy, in every tab.";

  return (
    <section className="rule-section" aria-label="Domain proxies">
      <div className="rule-head">
        <div>
          <h3>Domain proxies</h3>
          <p className="field-hint">{hint}</p>
        </div>
        <Button size="sm" aria-label="Add domain proxy" disabled={loading || full} onClick={() => setOpen("add")}>
          <Icon name="plus" />
          Add
        </Button>
      </div>
      {saved.error ? <Banner tone="danger">{`Cannot read the domain proxies: ${saved.error}`}</Banner> : null}
      {loading ? <p className="proxy-note">Loading domain proxies</p> : null}
      {!loading && rows.length === 0 && !saved.error ? <p className="proxy-note">No domain has its own proxy.</p> : null}
      {rows.length > 0 ? (
        <ul className="rule-list">
          {rows.map((row) => (
            <DomainRow
              key={row.id}
              row={row}
              profileId={profileId}
              onEdit={() => setOpen(row)}
              onRemove={() => onChange(removeRule(draft, row))}
              onChecked={saved.reload}
            />
          ))}
        </ul>
      ) : null}
      {open !== null ? (
        <DomainProxyDialog
          ruleId={editing?.id ?? newRuleId(draft)}
          row={editing}
          taken={taken}
          profileId={profileId}
          timezone={timezone}
          onSave={(edit) => {
            onChange(putEdit(draft, edit, editing?.saved ?? null));
            setOpen(null);
          }}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </section>
  );
}

interface DomainRowProps {
  row: DomainRuleRow;
  profileId: string | null;
  onEdit(): void;
  onRemove(): void;
  onChecked(): void;
}

function DomainRow({ row, profileId, onEdit, onRemove, onChecked }: DomainRowProps) {
  const title = row.domains.join(", ");
  const { saved, edit } = row;
  // A changed proxy has no state yet, so the state of the old one would mislead.
  const live = edit?.choice ? null : saved;
  return (
    <ProxyRuleRow
      title={title}
      proxy={edit?.choice ? choiceLabel(edit.choice) : (saved?.proxy?.label ?? "No proxy")}
      exitIp={live?.exitIp ?? edit?.check?.exitIp}
      exitCountry={live?.exitCountry ?? edit?.check?.country}
      exitNote={live ? ruleExitNote(live) : undefined}
      state={edit === null && saved !== null ? ruleState(saved) : { label: "not saved", tone: "neutral" }}
      buttons={
        <>
          <Button size="sm" icon aria-label={`Edit ${title}`} onClick={onEdit}>
            <Icon name="pencil" />
          </Button>
          <Button size="sm" icon aria-label={`Remove ${title}`} onClick={onRemove}>
            <Icon name="trash" />
          </Button>
        </>
      }
    >
      {live !== null && profileId !== null && blocksTraffic(live) ? (
        <BlockedNotice what={live.domains.join(", ")} rule={live} profileId={profileId} onChecked={onChecked} />
      ) : null}
    </ProxyRuleRow>
  );
}
