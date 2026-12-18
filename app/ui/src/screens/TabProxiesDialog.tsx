// The Tab proxies dialog of a running profile (tab-and-domain-proxy spec 2.10, board screens.svg):
// one row per tab with the proxy it uses. The pencil opens the proxy form under the row, and
// Apply and reload sets it at once. The X gives the tab back to the profile proxy. The menu of
// the profile opens the dialog, and so does "Proxy for this tab" in the browser, at that tab.

import { useCallback, useEffect, useRef, useState } from "react";
import { CoreApiError } from "../api/client.ts";
import type { ProfileDetail, ProxyRuleDto, ProxyRulesDto, SetTabProxyToolResult, TabInfo } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { choiceForSave, choiceFromRule, choiceProblem, unreadSettings, type ProxyChoice } from "../app/proxyRuleDraft.ts";
import { blocksTraffic, warningText } from "../app/proxyRuleText.ts";
import { useAsync } from "../app/useAsync.ts";
import { usePoll } from "../app/usePoll.ts";
import { BlockedNotice } from "../components/BlockedNotice.tsx";
import { ProxyRuleRow, RuleNotice, ruleExitNote, ruleState } from "../components/ProxyRuleRow.tsx";
import { ProxySourceForm } from "../components/ProxySourceForm.tsx";
import { Button } from "../ui/Button.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { Icon } from "../ui/icons.tsx";
import { Banner } from "../ui/layout.tsx";

export const TABS_POLL_MS = 2000;

// A click in the browser. seq makes a second click on the same tab a new request.
export interface TabFocus {
  tab: string;
  seq: number;
}

export interface TabProxiesDialogProps {
  profileId: string;
  // Opens the form of this tab.
  focus?: TabFocus | null;
  onClose(): void;
}

interface TabProxyData {
  // null: the profile does not run.
  tabs: TabInfo[] | null;
  rules: ProxyRulesDto;
}

export function TabProxiesDialog({ profileId, focus = null, onClose }: TabProxiesDialogProps) {
  const client = useCoreClient();
  const { state: profile } = useAsync<ProfileDetail>(() => client.getProfile(profileId), [client, profileId]);
  const [data, setData] = useState<TabProxyData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [run, setRun] = useState(0);
  const [open, setOpen] = useState<string | null>(focus?.tab ?? null);
  // run is a dependency on purpose: a new function restarts the poll.
  const read = useCallback(async (): Promise<TabProxyData> => {
    const [tabs, rules] = await Promise.all([readTabs(client.listTabs(profileId)), client.listProxyRules(profileId)]);
    return { tabs, rules };
  }, [client, profileId, run]);
  usePoll(read, TABS_POLL_MS, setData, setError);
  const reload = useCallback(() => setRun((value) => value + 1), []);

  useEffect(() => {
    if (focus !== null) setOpen(focus.tab);
  }, [focus]);

  const tabs = data?.tabs ?? null;
  const focusGone = focus !== null && tabs !== null && !tabs.some((tab) => tab.id === focus.tab);
  return (
    <Dialog wide title={profile.status === "ready" ? `Tab proxies: ${profile.data.name}` : "Tab proxies"} onClose={onClose}>
      <p className="field-hint">Tabs share cookies and the device. For a separate identity, use a separate profile.</p>
      {error ? <Banner tone="danger">{`Cannot read the tabs: ${error}`}</Banner> : null}
      {data === null && !error ? <p className="proxy-note">Loading tabs</p> : null}
      {data !== null && tabs === null ? (
        <p className="proxy-note">The profile does not run. A tab exists only while the profile runs, so launch it first.</p>
      ) : null}
      {focusGone ? <p className="proxy-note">The tab of the browser menu is closed.</p> : null}
      {tabs?.length === 0 ? <p className="proxy-note">No tab is open.</p> : null}
      {data !== null && tabs !== null && tabs.length > 0 ? (
        <ul className="rule-list">
          {tabs.map((tab) => (
            <TabRow
              key={tab.id}
              tab={tab}
              rule={ruleOf(tab, data.rules)}
              profileRoute={data.rules.profile}
              profileId={profileId}
              focused={focus?.tab === tab.id}
              open={open === tab.id}
              onOpen={(next) => setOpen(next ? tab.id : null)}
              onChanged={reload}
            />
          ))}
        </ul>
      ) : null}
    </Dialog>
  );
}

// The tabs of the tab strips. A toolbar popup, a side panel and an extension window take no tab
// proxy (spec 2.3). An engine before extension automation sends no kind.
async function readTabs(answer: Promise<TabInfo[]>): Promise<TabInfo[] | null> {
  try {
    return (await answer).filter((tab) => tab.kind === undefined || tab.kind === "tab" || tab.kind === "extension_page");
  } catch (caught) {
    if (caught instanceof CoreApiError && caught.code === "not_launched") return null;
    throw caught;
  }
}

function ruleOf(tab: TabInfo, rules: ProxyRulesDto): ProxyRuleDto | null {
  if (tab.proxyRule === undefined) return null;
  const rule = rules.tabRules.find((entry) => entry.id === tab.proxyRule);
  // The two reads are not one moment, so a tab can name a rule that the list does not hold.
  return rule ?? { id: tab.proxyRule, kind: "tab", domains: [], tabs: [tab.id], proxy: null, state: "missing", reason: null, exitIp: null, exitCountry: null };
}

interface TabRowProps {
  tab: TabInfo;
  rule: ProxyRuleDto | null;
  profileRoute: ProxyRulesDto["profile"];
  profileId: string;
  focused: boolean;
  open: boolean;
  onOpen(next: boolean): void;
  // The tab has a new route or a new state.
  onChanged(): void;
}

function TabRow({ tab, rule, profileRoute, profileId, focused, open, onOpen, onChanged }: TabRowProps) {
  const client = useCoreClient();
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answer, setAnswer] = useState<SetTabProxyToolResult | null>(null);
  const title = tab.title.trim() || tab.url || "New tab";
  const route = rule ?? profileRoute;

  async function clear() {
    setError(null);
    setAnswer(null);
    setClearing(true);
    try {
      await client.clearTabProxy(profileId, tab.id);
      onOpen(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setClearing(false);
      onChanged();
    }
  }

  return (
    <ProxyRuleRow
      title={title}
      proxy={rule !== null ? (rule.proxy?.label ?? "Proxy rule not found") : profileRoute !== null ? "Profile proxy" : "No proxy"}
      exitIp={route?.exitIp}
      exitCountry={route?.exitCountry}
      exitNote={rule !== null ? ruleExitNote(rule) : undefined}
      state={rule !== null ? ruleState(rule) : { label: profileRoute !== null ? "profile" : "direct", tone: "neutral" }}
      buttons={
        <>
          <Button size="sm" icon aria-label={`Set the proxy of ${title}`} aria-expanded={open} onClick={() => onOpen(!open)}>
            <Icon name="pencil" />
          </Button>
          {rule !== null ? (
            <Button size="sm" icon aria-label={`Clear the proxy of ${title}`} disabled={clearing} onClick={clear}>
              <Icon name="close" />
            </Button>
          ) : null}
        </>
      }
    >
      {rule !== null && blocksTraffic(rule) ? <BlockedNotice what={title} rule={rule} profileId={profileId} onChecked={onChanged} /> : null}
      {rule !== null && answer?.rule.id === rule.id
        ? answer.warnings.map((warning) => <RuleNotice key={warning} notice={warningText(warning, "tab", answer.exitCountry, null)} />)
        : null}
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {open ? (
        <TabProxyForm
          tab={tab}
          title={title}
          rule={rule}
          profileId={profileId}
          focused={focused}
          onSet={(result) => {
            setError(null);
            setAnswer(result);
            onOpen(false);
            onChanged();
          }}
        />
      ) : null}
    </ProxyRuleRow>
  );
}

interface TabProxyFormProps {
  tab: TabInfo;
  title: string;
  rule: ProxyRuleDto | null;
  profileId: string;
  focused: boolean;
  onSet(result: SetTabProxyToolResult): void;
}

function TabProxyForm({ tab, title, rule, profileId, focused, onSet }: TabProxyFormProps) {
  const client = useCoreClient();
  const [choice, setChoice] = useState<ProxyChoice>(() => choiceFromRule(rule?.proxy ?? null));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const unread = unreadSettings(rule?.proxy ?? null);

  // A click in the browser names one tab, which can be far down the list.
  useEffect(() => {
    if (focused) box.current?.scrollIntoView?.({ block: "nearest" });
  }, [focused]);

  async function apply() {
    const problem = choiceProblem(choice);
    setError(problem);
    if (problem !== null) return;
    setBusy(true);
    try {
      onSet(await client.setTabProxy(profileId, tab.id, choiceForSave(choice)));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setBusy(false);
    }
  }

  return (
    <div className="rule-form" role="group" aria-label={`Proxy for ${title}`} ref={box}>
      <h3>{`Proxy for ${title}`}</h3>
      {unread ? <p className="field-hint">{unread}</p> : null}
      <ProxySourceForm value={choice} onChange={(part) => setChoice((current) => ({ ...current, ...part }))} />
      {error ? <Banner tone="danger">{error}</Banner> : null}
      <div className="rule-form-foot">
        <span className="field-hint">The tab reloads, so no open connection stays on the old proxy.</span>
        <Button variant="primary" disabled={busy} onClick={apply}>
          {busy ? "Applying" : "Apply and reload"}
        </Button>
      </div>
    </div>
  );
}
