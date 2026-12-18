// One row of a proxy rule list, for the Domain proxies section and the Tab proxies dialog
// (tab-and-domain-proxy spec 2.10), and the notice under it. The caller gives the buttons.

import type { ReactNode } from "react";
import type { ProxyRuleDto } from "../api/types.ts";
import type { NoticeText } from "../app/proxyRuleText.ts";
import { countryName } from "../app/countries.ts";
import { Icon } from "../ui/icons.tsx";
import { Chip, type Tone } from "../ui/layout.tsx";
import "./proxyRules.css";

export interface ProxyRuleRowProps {
  title: string;
  // "HTTP host:port", a provider with its country, or "Profile proxy".
  proxy: string;
  exitIp?: string | null;
  exitCountry?: string | null;
  // The text before the chip when no country is known.
  exitNote?: string;
  state: { label: string; tone: Tone };
  buttons: ReactNode;
  // The notices and the form under the row.
  children?: ReactNode;
}

export function ProxyRuleRow({ title, proxy, exitIp, exitCountry, exitNote, state, buttons, children }: ProxyRuleRowProps) {
  const exit = [exitIp, exitCountry ? countryName(exitCountry) : null].filter(Boolean).join(", ");
  return (
    <li className="rule" aria-label={title}>
      <div className="rule-row">
        <div className="rule-text">
          <span className="rule-title" title={title}>
            {title}
          </span>
          <span className={proxy.includes(":") ? "rule-proxy mono" : "rule-proxy"}>{proxy}</span>
        </div>
        <span className="rule-exit" title={exit === "" ? undefined : `Exit ${exit}`}>
          {exitCountry ?? exitNote ?? ""}
        </span>
        <span className="rule-state">
          <Chip tone={state.tone}>{state.label}</Chip>
        </span>
        <span className="rule-buttons">{buttons}</span>
      </div>
      {children}
    </li>
  );
}

export function ruleState(rule: ProxyRuleDto): { label: string; tone: Tone } {
  return { label: rule.state, tone: rule.state === "ok" ? "ok" : "neutral" };
}

export function ruleExitNote(rule: ProxyRuleDto): string {
  return rule.state === "failed" || rule.state === "missing" ? "no exit" : "";
}

export function RuleNotice({ notice, action }: { notice: NoticeText; action?: ReactNode }) {
  return (
    <div className="rule-notice" role="status">
      <Icon name="warn" />
      <div className="rule-notice-text">
        <span className="rule-notice-head">{notice.head}</span>
        <span>{notice.text}</span>
      </div>
      {action}
    </div>
  );
}
