// The Proxy screen (proxy screen spec 2.2, D1): the tabs Config and Scripts under one header. The
// app shell keeps the picked tab, so it stays picked while the app runs and a restart opens Config.

import { ConfigTab } from "./proxy/ConfigTab.tsx";
import { ScriptsTab } from "./proxy/ScriptsTab.tsx";
import { Tabs, type TabItem } from "../ui/Tabs.tsx";

export type ProxyTab = "config" | "scripts";

const TABS: TabItem<ProxyTab>[] = [
  { id: "config", label: "Config" },
  { id: "scripts", label: "Scripts" },
];

export function ProxyScreen({ tab, onTabChange }: { tab: ProxyTab; onTabChange(next: ProxyTab): void }) {
  const tabs = <Tabs label="Proxy" tabs={TABS} value={tab} onChange={onTabChange} />;
  return tab === "config" ? <ConfigTab tabs={tabs} /> : <ScriptsTab tabs={tabs} />;
}
