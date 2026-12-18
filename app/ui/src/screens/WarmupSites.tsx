// The body of the Warm-up section of Settings (warm-up spec 2.4, 2.11). It holds the
// sessions-at-once setting, which the settings page saves, and the site lists, folded into
// a table under one summary row: built-in lists read-only, user lists with Edit and Delete.
// The core answers 409 in_use for a list of an active plan.

import { useState } from "react";
import type { WarmupLoginWallSite, WarmupSiteList, WarmupSiteListInput, WarmupSiteListSummary } from "@antidetect/contracts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { toError, useAsync } from "../app/useAsync.ts";
import { Button } from "../ui/Button.tsx";
import { Banner, SettingList, SettingRow } from "../ui/layout.tsx";
import { useToasts } from "../ui/ToastProvider.tsx";
import { FoldRow } from "./settings/FoldRow.tsx";
import { SiteListTable } from "./settings/SiteListTable.tsx";
import { SiteListEditor } from "./SiteListEditor.tsx";

export const WARMUP_CONCURRENCY_CHOICES = [1, 2, 3, 4] as const;

export interface WarmupSitesProps {
  concurrency: number;
  onConcurrencyChange(next: number): void;
}

type EditorState = { list: WarmupSiteList | null } | null;

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

export function siteListSummary(lists: WarmupSiteListSummary[]): string {
  const own = lists.filter((list) => !list.builtIn).length;
  const builtIn = lists.length - own;
  return `${plural(builtIn, "built-in list")} and ${own === 0 ? "none" : own} of yours. Built-in lists cannot change.`;
}

// The core lists an entry here after a login wall on 3 sessions in a row (spec 3.5).
function loginWallWarning(site: WarmupLoginWallSite): string {
  return `${new URL(site.url).hostname} gave a login wall in ${site.sessions} warm-up sessions in a row. The robot leaves it each time.`;
}

export function WarmupSites({ concurrency, onConcurrencyChange }: WarmupSitesProps) {
  const client = useCoreClient();
  const { state, reload } = useAsync<WarmupSiteListSummary[]>(() => client.listWarmupSiteLists(), [client]);
  const [editor, setEditor] = useState<EditorState>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const toasts = useToasts();

  async function open(id: string) {
    try {
      setEditor({ list: await client.getWarmupSiteList(id) });
    } catch (caught) {
      toasts.show({ tone: "danger", text: toError(caught).message });
    }
  }

  async function save(input: WarmupSiteListInput) {
    const id = editor?.list?.id;
    if (id === undefined) await client.createWarmupSiteList(input);
    else await client.updateWarmupSiteList(id, input);
    toasts.show({ tone: "ok", text: `${id === undefined ? "Created" : "Saved"} site list ${input.name}` });
    setEditor(null);
    reload();
  }

  async function remove(list: WarmupSiteListSummary) {
    setConfirmId(null);
    try {
      await client.deleteWarmupSiteList(list.id);
      toasts.show({ tone: "ok", text: `Deleted site list ${list.name}` });
      reload();
    } catch (caught) {
      toasts.show({ tone: "danger", text: `Could not delete ${list.name}: ${toError(caught).message}` });
    }
  }

  const lists = state.status === "ready" ? state.data : [];
  const summary =
    state.status === "loading" ? "Loading site lists" : state.status === "error" ? "Could not read the site lists." : siteListSummary(lists);
  return (
    <>
      {state.status === "error" ? (
        <Banner tone="danger">
          Could not read the site lists: {state.error.message}{" "}
          <Button size="sm" onClick={reload}>
            Retry
          </Button>
        </Banner>
      ) : null}
      {lists.flatMap((list) =>
        list.loginWalls.map((site) => (
          <Banner key={`${list.id} ${site.url}`} tone="warn">
            {loginWallWarning(site)}
          </Banner>
        )),
      )}
      <SettingList>
        <SettingRow label="Sessions at once" description="Warm-up sessions this app runs at the same time.">
          <select
            aria-label="Warm-up sessions at once"
            value={concurrency}
            onChange={(event) => onConcurrencyChange(Number(event.target.value))}
          >
            {WARMUP_CONCURRENCY_CHOICES.map((count) => (
              <option key={count} value={count}>
                {count}
              </option>
            ))}
          </select>
        </SettingRow>
        <FoldRow
          label="Site lists"
          what="site lists"
          summary={summary}
          actions={<Button onClick={() => setEditor({ list: null })}>New list</Button>}
        >
          <SiteListTable
            lists={lists}
            confirmId={confirmId}
            onOpen={open}
            onAskDelete={setConfirmId}
            onKeep={() => setConfirmId(null)}
            onDelete={remove}
          />
        </FoldRow>
      </SettingList>
      {editor ? <SiteListEditor list={editor.list} onSave={save} onClose={() => setEditor(null)} /> : null}
    </>
  );
}
