// The trash view of the home (organisation spec 2.7, D6, D7). Each trashed profile shows
// its name, group, tags, the deletion date and the days left before the purge, with
// Restore and Delete forever. Delete forever and Empty trash ask for an inline confirm,
// as the tile delete did.

import { useCallback, useState } from "react";
import type { TrashEntry } from "../api/types.ts";
import { useCoreClient } from "../app/CoreClientContext.tsx";
import { useAsync } from "../app/useAsync.ts";
import { Button } from "../ui/Button.tsx";
import { Icon } from "../ui/icons.tsx";
import { Banner, Empty } from "../ui/layout.tsx";
import { ProfileAvatar } from "../ui/ProfileAvatar.tsx";

const DAY_MS = 24 * 60 * 60 * 1000;

export interface TrashViewProps {
  // Raised after a write, so the home re-reads its list and counts.
  onChanged(notice: string): void;
  onError(message: string): void;
}

interface TrashData {
  entries: TrashEntry[];
  retentionDays: number;
}

export function TrashView({ onChanged, onError }: TrashViewProps) {
  const client = useCoreClient();
  const { state, reload } = useAsync<TrashData>(async () => {
    const [entries, settings] = await Promise.all([client.listTrash(), client.getSettings()]);
    return { entries, retentionDays: settings.trashRetentionDays };
  }, [client]);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const write = useCallback(
    async (run: () => Promise<string>) => {
      setBusy(true);
      try {
        onChanged(await run());
        setConfirm(null);
        reload();
      } catch (error) {
        onError(error instanceof Error ? error.message : String(error));
      } finally {
        setBusy(false);
      }
    },
    [onChanged, onError, reload],
  );

  if (state.status === "loading") return <div className="screen-status">Loading the trash</div>;
  if (state.status === "error") return <Banner tone="danger">{state.error.message}</Banner>;
  const { entries, retentionDays } = state.data;

  async function emptyTrash(): Promise<string> {
    const result = await client.emptyTrash();
    if (result.failed.length > 0) {
      onError(`${result.failed.length} could not be removed: ${result.failed.map((entry) => entry.message).join("; ")}`);
    }
    return `Removed ${countLabel(result.purged)} from the trash`;
  }

  return (
    <div className="trash">
      <header className="list-head">
        <h1>Trash</h1>
        <span className="list-count">{countLabel(entries.length)}</span>
        {entries.length > 0 ? (
          <div className="trash-head-actions">
            {confirm === "all" ? (
              <InlineConfirm
                text="Delete every profile in the trash?"
                action="Empty trash"
                busy={busy}
                onCancel={() => setConfirm(null)}
                onConfirm={() => write(emptyTrash)}
              />
            ) : (
              <Button variant="danger" size="sm" onClick={() => setConfirm("all")}>
                <Icon name="trash" />
                Empty trash
              </Button>
            )}
          </div>
        ) : null}
      </header>
      <p className="trash-note">{retentionNote(retentionDays)}</p>
      {entries.length === 0 ? (
        <Empty title="The trash is empty." text="A deleted profile stays here until the app removes it." />
      ) : (
        <ul className="trash-list">
          {entries.map((entry) => (
            <li key={entry.id} className="trash-row" aria-label={entry.name}>
              <ProfileAvatar id={entry.id} name={entry.name} color={entry.color} />
              <div className="trash-name">
                <span className="tile-name">{entry.name}</span>
                <span className="trash-meta">{originLine(entry)}</span>
              </div>
              <div className="trash-dates">
                <span>{`Deleted ${formatDate(entry.deletedAt)}`}</span>
                {entry.purgeAt ? <span className="trash-meta">{purgeLabel(entry.purgeAt, Date.now())}</span> : null}
              </div>
              <div className="trash-actions">
                {confirm === entry.id ? (
                  <InlineConfirm
                    text="Delete this profile and its data?"
                    action="Delete forever"
                    busy={busy}
                    onCancel={() => setConfirm(null)}
                    onConfirm={() =>
                      write(async () => {
                        await client.deleteProfile(entry.id, { permanent: true });
                        return `Deleted ${entry.name}`;
                      })
                    }
                  />
                ) : (
                  <>
                    <Button
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        write(async () => {
                          await client.restoreProfile(entry.id);
                          return `Restored ${entry.name}`;
                        })
                      }
                    >
                      <Icon name="restore" />
                      Restore
                    </Button>
                    <Button size="sm" variant="danger" disabled={busy} onClick={() => setConfirm(entry.id)}>
                      <Icon name="trash" />
                      Delete forever
                    </Button>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface InlineConfirmProps {
  text: string;
  action: string;
  busy: boolean;
  onCancel(): void;
  onConfirm(): void;
}

function InlineConfirm({ text, action, busy, onCancel, onConfirm }: InlineConfirmProps) {
  return (
    <div className="inline-confirm" role="group" aria-label={text}>
      <span>{text}</span>
      <Button size="sm" onClick={onCancel}>
        Cancel
      </Button>
      <Button size="sm" variant="danger" disabled={busy} onClick={onConfirm}>
        {action}
      </Button>
    </div>
  );
}

function countLabel(count: number): string {
  return `${count} ${count === 1 ? "profile" : "profiles"}`;
}

function retentionNote(days: number): string {
  if (days === 0) return "Deleted profiles keep their cookies and history until you empty the trash.";
  return `Deleted profiles keep their cookies and history for ${days} ${days === 1 ? "day" : "days"}, then the app removes them.`;
}

function originLine(entry: TrashEntry): string {
  const tags = entry.tags.length > 0 ? entry.tags.map((tag) => tag.name).join(", ") : "no tags";
  return `${entry.groupName ?? "No group"}, ${tags}`;
}

// "22 Nov 2026, 14:05" in the viewer's time zone.
export function formatDate(iso: string): string {
  const date = new Date(iso);
  const day = date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const time = date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
  return `${day}, ${time}`;
}

export function purgeLabel(purgeAt: string, now: number): string {
  const days = Math.max(0, Math.ceil((Date.parse(purgeAt) - now) / DAY_MS));
  if (days === 0) return "Purges today";
  return `Purges in ${days} ${days === 1 ? "day" : "days"}`;
}
