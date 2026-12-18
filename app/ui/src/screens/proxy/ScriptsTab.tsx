// The Scripts tab of the Proxy screen (programmable proxy spec 2.11, proxy screen spec 2.8). A list
// of the saved scripts sits on the left and the editor of the picked one on the right. A built-in
// script carries a Built-in label (proxy exit gate spec 2.9). "Script format" opens the script
// documentation in a dialog.

import { useState, type ReactNode } from "react";
import type { ProxyScriptDto } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { ProxyScriptFormatDialog } from "../../app/DocLink.tsx";
import { useAsync } from "../../app/useAsync.ts";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/icons.tsx";
import { Banner, Chip, Empty, PageHeader } from "../../ui/layout.tsx";
import { ScriptEditor } from "../scripts/ScriptEditor.tsx";

const NEW = "new";

export function ScriptsTab({ tabs }: { tabs: ReactNode }) {
  const client = useCoreClient();
  const [reloadToken, setReloadToken] = useState(0);
  const { state } = useAsync<ProxyScriptDto[]>(() => client.listProxyScripts(), [client, reloadToken]);
  const [picked, setPicked] = useState<string | null>(null);
  const [formatOpen, setFormatOpen] = useState(false);

  const scripts = state.status === "ready" ? state.data : [];
  const selectedId = picked ?? scripts[0]?.id ?? null;
  const selected = scripts.find((script) => script.id === selectedId) ?? null;

  function refresh(next: string | null) {
    setPicked(next);
    setReloadToken((token) => token + 1);
  }

  return (
    <div className="page proxy-page">
      <PageHeader
        title="Proxy"
        help="PAC files with acquire and renew hooks. A profile picks one as its proxy source."
        actions={
          <>
            <Button onClick={() => setFormatOpen(true)}>
              <Icon name="book" />
              Script format
            </Button>
            <Button variant="primary" onClick={() => setPicked(NEW)}>
              <Icon name="plus" />
              New script
            </Button>
          </>
        }
      />
      {tabs}
      <div className="proxy-panel" role="tabpanel" aria-label="Scripts">
        {state.status === "error" ? <Banner tone="danger">{state.error.message}</Banner> : null}
        <div className="scripts-shell">
          <nav className="script-list" aria-label="Scripts">
            {state.status === "loading" ? <p className="proxy-note">Loading scripts</p> : null}
            {scripts.map((script) => (
              <button
                key={script.id}
                type="button"
                className="script-item"
                aria-current={script.id === selectedId}
                onClick={() => setPicked(script.id)}
              >
                <span className="script-item-name">{script.name}</span>
                <span className="script-item-meta">
                  <span className={script.plainPac ? undefined : "mono"}>
                    {script.plainPac || script.meta === null ? "Plain PAC" : script.meta.upstreamHosts.join(", ")}
                  </span>
                  {script.builtin ? (
                    <Chip>Built-in</Chip>
                  ) : script.meta && script.meta.secrets.length > 0 ? (
                    <span>{`${script.meta.secrets.length} secret${script.meta.secrets.length === 1 ? "" : "s"}`}</span>
                  ) : null}
                </span>
              </button>
            ))}
          </nav>
          <div className="scripts-body">
            {selectedId === NEW || selected ? (
              <ScriptEditor
                key={selectedId ?? NEW}
                script={selectedId === NEW ? null : selected}
                onSaved={(script) => refresh(script.id)}
                onDeleted={() => refresh(null)}
              />
            ) : state.status === "ready" ? (
              <Empty
                title="No scripts yet"
                text={
                  <>
                    A script is a PAC file with acquire and renew hooks.{" "}
                    <button type="button" className="link-button" onClick={() => setFormatOpen(true)}>
                      Read the script format.
                    </button>
                  </>
                }
                actions={
                  <Button variant="primary" onClick={() => setPicked(NEW)}>
                    New script
                  </Button>
                }
              />
            ) : null}
          </div>
        </div>
      </div>
      {formatOpen ? <ProxyScriptFormatDialog onClose={() => setFormatOpen(false)} /> : null}
    </div>
  );
}
