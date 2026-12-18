// Adds or edits one domain proxy (tab-and-domain-proxy spec 2.10, board screens.svg). It changes the
// editor draft only. The edit of a saved rule starts from the saved proxy and keeps it with its
// login, until the person asks for another one. An exit in another time zone warns and never
// blocks (D11).

import { useState } from "react";
import type { ProxyCheckResult, ProxyRuleDto } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { countryName } from "../../app/countries.ts";
import { parseDomains, type DomainRuleEdit, type DomainRuleRow } from "../../app/domainRules.ts";
import { choiceFromRule, choiceProblem, emptyChoice, unreadSettings, type ProxyChoice } from "../../app/proxyRuleDraft.ts";
import { timeZoneWarning } from "../../app/proxyRuleText.ts";
import { RuleNotice, ruleState } from "../../components/ProxyRuleRow.tsx";
import { ProxySourceForm } from "../../components/ProxySourceForm.tsx";
import { Button } from "../../ui/Button.tsx";
import { Dialog } from "../../ui/Dialog.tsx";
import { Field, FieldGroup } from "../../ui/controls.tsx";
import { Banner, Chip } from "../../ui/layout.tsx";

const MAX_LINES = 8;

export interface DomainProxyDialogProps {
  ruleId: string;
  // null adds a rule.
  row: DomainRuleRow | null;
  // The domains of the other rules of the profile.
  taken: ReadonlySet<string>;
  profileId: string | null;
  timezone: string | null;
  onSave(edit: DomainRuleEdit): void;
  onClose(): void;
}

export function DomainProxyDialog({ ruleId, row, taken, profileId, timezone, onSave, onClose }: DomainProxyDialogProps) {
  const saved = row?.saved ?? null;
  const gone = row !== null && saved === null && row.edit?.isNew !== true;
  const [text, setText] = useState((row?.domains ?? []).join("\n"));
  const [picked, setPicked] = useState<ProxyChoice | null>(row?.edit?.choice ?? null);
  // null keeps the saved proxy. A new rule has none, and so has a rule that an agent removed meanwhile.
  const choice = picked ?? (saved === null ? emptyChoice() : null);
  const [check, setCheck] = useState<ProxyCheckResult | null>(row?.edit?.check ?? null);
  // A new dialog shows no error before the first Save.
  const [tried, setTried] = useState(false);

  const parsed = parseDomains(text, taken);
  const domainError = !parsed.ok && (tried || text.trim().length > 0) ? parsed.error : null;
  const proxyError = choice === null ? null : choiceProblem(choice);
  const mismatch = check?.reachable && check.timezone && timezone && check.timezone !== timezone;

  function patch(part: Partial<ProxyChoice>) {
    setCheck(null);
    setPicked((current) => ({ ...(current ?? emptyChoice()), ...part }));
  }

  function keepSaved() {
    setPicked(null);
    setCheck(null);
  }

  function save() {
    setTried(true);
    if (!parsed.ok || proxyError !== null) return;
    onSave({ id: ruleId, isNew: saved === null, domains: parsed.domains, choice, check });
  }

  return (
    <Dialog
      wide
      title={row === null ? "Add domain proxy" : "Edit domain proxy"}
      onClose={onClose}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save}>
            Save
          </Button>
        </>
      }
    >
      {gone ? (
        <Banner tone="warn">Another window or an agent removed this rule. Save adds it again as a new rule, with the proxy below.</Banner>
      ) : null}
      <Field label="Domains" hint="One per line. A domain also covers its subdomains." error={domainError}>
        <textarea
          aria-label="Domains"
          className="mono rule-domains"
          rows={Math.min(Math.max(text.split("\n").length, 1), MAX_LINES)}
          value={text}
          placeholder="shop.example.com"
          spellCheck={false}
          aria-invalid={domainError !== null}
          onChange={(event) => setText(event.target.value)}
        />
      </Field>
      {choice === null && saved !== null && profileId !== null ? (
        <SavedProxy rule={saved} profileId={profileId} onChange={() => setPicked(choiceFromRule(saved.proxy))} />
      ) : null}
      {choice !== null ? (
        <>
          {saved !== null ? <ChangeNote rule={saved} onKeep={keepSaved} /> : null}
          <ProxySourceForm value={choice} onChange={patch} form={{ initialCheck: check, onCheckResult: setCheck }} />
        </>
      ) : null}
      {tried && proxyError !== null ? <Banner tone="danger">{proxyError}</Banner> : null}
      {mismatch ? <RuleNotice notice={timeZoneWarning("sites", check.country, timezone)} /> : null}
      <p className="field-hint">The core stores the rule when you save the profile.</p>
    </Dialog>
  );
}

function ChangeNote({ rule, onKeep }: { rule: ProxyRuleDto; onKeep(): void }) {
  return (
    <div className="rule-form-foot">
      <span className="field-hint">{unreadSettings(rule.proxy) ?? "The new proxy replaces the saved one."}</span>
      <Button size="sm" variant="quiet" onClick={onKeep}>
        Keep the saved proxy
      </Button>
    </div>
  );
}

// The saved proxy as it is, with a check of the stored login. A lease renews instead.
function SavedProxy({ rule, profileId, onChange }: { rule: ProxyRuleDto; profileId: string; onChange(): void }) {
  const client = useCoreClient();
  const [shown, setShown] = useState(rule);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lease = rule.proxy !== null && rule.proxy.source !== "static";

  async function check() {
    setError(null);
    setBusy(true);
    try {
      setShown(await (lease ? client.renewProxyRule(profileId, rule.id) : client.checkProxyRule(profileId, rule.id)));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  }

  const state = ruleState(shown);
  const exit = [shown.exitIp, shown.exitCountry ? countryName(shown.exitCountry) : null].filter(Boolean).join(", ");
  return (
    <FieldGroup label="Proxy">
      <div className="rule-saved">
        <div className="rule-text">
          <span className={lease ? undefined : "mono"}>{rule.proxy?.label ?? "No proxy"}</span>
          {rule.proxy?.hasLogin ? <span className="field-hint">Login saved</span> : null}
        </div>
        <Button size="sm" variant="quiet" onClick={onChange}>
          Change proxy
        </Button>
      </div>
      <div className="proxy-check-bar">
        <Button disabled={busy} onClick={check}>
          {busy ? (lease ? "Renewing" : "Checking") : lease ? "Renew lease" : "Check proxy"}
        </Button>
        <Chip tone={state.tone}>{state.label}</Chip>
        {exit ? <span className="field-hint">{`Exit ${exit}`}</span> : null}
      </div>
      {shown.reason ? <p className="field-error">{shown.reason}</p> : null}
      {error ? <Banner tone="danger">{error}</Banner> : null}
    </FieldGroup>
  );
}
