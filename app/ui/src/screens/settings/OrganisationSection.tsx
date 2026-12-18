// The statuses, tags and trash rows of the Profiles section of Settings (organisation spec
// 2.12, R4). The status list and the tag list fold under their rows and save each edit at
// once through their routes. The trash retention is a settings field, so it saves with the
// Save settings button of the screen. Each list write shows its result as a toast.

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { PROFILE_PALETTE } from "@antidetect/contracts";
import type { StatusRecord, TagRecord } from "../../api/types.ts";
import type { CoreClient } from "../../api/client.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/icons.tsx";
import { Banner, SettingRow } from "../../ui/layout.tsx";
import { useToasts } from "../../ui/ToastProvider.tsx";
import { FoldRow } from "./FoldRow.tsx";

export const MAX_RETENTION_DAYS = 365;

export interface OrganisationRowsProps {
  retentionDays: number;
  onRetentionDays(days: number): void;
}

interface Lists {
  statuses: StatusRecord[];
  tags: TagRecord[];
}

async function readLists(client: CoreClient): Promise<Lists> {
  const [statuses, tags] = await Promise.all([client.listStatuses(), client.listTags()]);
  return { statuses: [...statuses].sort((a, b) => a.position - b.position), tags };
}

// "a, b, c and 2 more": the first names of a list for a row summary.
function nameList(names: string[], shown = 5): string {
  if (names.length <= shown) return names.join(", ");
  return `${names.slice(0, shown).join(", ")} and ${names.length - shown} more`;
}

export function OrganisationRows({ retentionDays, onRetentionDays }: OrganisationRowsProps) {
  const client = useCoreClient();
  const [lists, setLists] = useState<Lists | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const toasts = useToasts();

  useEffect(() => {
    let active = true;
    readLists(client)
      .then((next) => active && setLists(next))
      .catch((caught: unknown) => active && setError(caught instanceof Error ? caught.message : String(caught)));
    return () => {
      active = false;
    };
  }, [client, nonce]);

  // Runs one write, then re-reads both lists, so counts and order come from the core.
  const run = useCallback(
    async (write: () => Promise<unknown>, done: string): Promise<boolean> => {
      try {
        await write();
        // The text is the key, so a run of color changes updates one toast.
        toasts.show({ key: done, tone: "ok", text: done });
        return true;
      } catch (caught) {
        toasts.show({ tone: "danger", text: caught instanceof Error ? caught.message : String(caught) });
        return false;
      } finally {
        setNonce((value) => value + 1);
      }
    },
    [toasts],
  );

  const retentionError =
    Number.isInteger(retentionDays) && retentionDays >= 0 && retentionDays <= MAX_RETENTION_DAYS
      ? null
      : "Enter a whole number of days from 0 to 365.";

  return (
    <>
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {lists === null ? (
        <SettingRow label="Statuses and tags" description="Loading statuses and tags">
          {null}
        </SettingRow>
      ) : (
        <>
          <FoldRow
            label="Statuses"
            what="statuses"
            summary={`${nameList(lists.statuses.map((status) => status.name))}. The first status is the status of a new profile.`}
          >
            <StatusList statuses={lists.statuses} run={run} />
          </FoldRow>
          {lists.tags.length === 0 ? (
            <SettingRow label="Tags" description="No tags yet. Add a tag to a profile in the profile editor.">
              {null}
            </SettingRow>
          ) : (
            <FoldRow label="Tags" what="tags" summary={nameList(lists.tags.map((tag) => tag.name))}>
              <TagList tags={lists.tags} run={run} />
            </FoldRow>
          )}
        </>
      )}
      <SettingRow
        label="Keep deleted profiles"
        description={
          retentionError ??
          "The app removes a profile from the trash after this many days. 0 keeps them until you empty the trash."
        }
      >
        <span className="with-unit">
          <input
            className="input-num"
            aria-label="Keep deleted profiles days"
            aria-invalid={retentionError !== null}
            type="number"
            min={0}
            max={MAX_RETENTION_DAYS}
            step={1}
            value={Number.isNaN(retentionDays) ? "" : retentionDays}
            onChange={(event) => onRetentionDays(event.target.value === "" ? Number.NaN : Number(event.target.value))}
          />
          <span className="unit" aria-hidden="true">
            days
          </span>
        </span>
      </SettingRow>
    </>
  );
}

type Run = (write: () => Promise<unknown>, done: string) => Promise<boolean>;

function StatusList({ statuses, run }: { statuses: StatusRecord[]; run: Run }) {
  const client = useCoreClient();
  const [deleting, setDeleting] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const ids = statuses.map((status) => status.id);

  function move(index: number, step: -1 | 1) {
    const next = [...ids];
    [next[index], next[index + step]] = [next[index + step]!, next[index]!];
    void run(() => client.reorderStatuses(next), "Saved the status order");
  }

  return (
    <div className="org-block">
      <ul className="org-list" aria-label="Statuses">
        {statuses.map((status, index) => (
          <li key={status.id} className="org-item">
            <div className="org-row">
              <ColorInput
                label={`Color of ${status.name}`}
                value={status.color}
                onCommit={(color) => run(() => client.updateStatus(status.id, { color }), `Changed the color of ${status.name}`)}
              />
              <NameInput
                label={`Name of status ${status.name}`}
                value={status.name}
                maxLength={24}
                onCommit={(name) => run(() => client.updateStatus(status.id, { name }), `Renamed status ${status.name} to ${name}`)}
              />
              <span className="org-count">{profileCount(status.count)}</span>
              <span className="org-actions">
                <Button variant="quiet" size="sm" aria-label={`Move ${status.name} up`} disabled={index === 0} onClick={() => move(index, -1)}>
                  Up
                </Button>
                <Button
                  variant="quiet"
                  size="sm"
                  aria-label={`Move ${status.name} down`}
                  disabled={index === statuses.length - 1}
                  onClick={() => move(index, 1)}
                >
                  Down
                </Button>
                <Button
                  variant="quiet"
                  size="sm"
                  icon
                  aria-label={`Delete status ${status.name}`}
                  title={statuses.length === 1 ? "The list needs at least one status." : undefined}
                  disabled={statuses.length === 1}
                  onClick={() => setDeleting(status.id)}
                >
                  <Icon name="trash" />
                </Button>
              </span>
            </div>
            {deleting === status.id ? (
              <DeleteStatus
                status={status}
                others={statuses.filter((entry) => entry.id !== status.id)}
                onCancel={() => setDeleting(null)}
                onDelete={(replaceWith) => run(() => client.deleteStatus(status.id, replaceWith), `Deleted status ${status.name}`).then((ok) => ok && setDeleting(null))}
              />
            ) : null}
          </li>
        ))}
      </ul>
      {adding ? (
        <NewStatus
          color={PROFILE_PALETTE[statuses.length % PROFILE_PALETTE.length]!}
          onCancel={() => setAdding(false)}
          onAdd={async (name, color) => {
            if (await run(() => client.createStatus({ name, color }), `Created status ${name}`)) setAdding(false);
          }}
        />
      ) : (
        <div>
          <Button size="sm" disabled={statuses.length >= 30} onClick={() => setAdding(true)}>
            <Icon name="plus" />
            Add status
          </Button>
        </div>
      )}
    </div>
  );
}

interface DeleteStatusProps {
  status: StatusRecord;
  others: StatusRecord[];
  onCancel(): void;
  onDelete(replaceWith: string | undefined): void;
}

// A status in use asks where its profiles move, then deletes in one request.
function DeleteStatus({ status, others, onCancel, onDelete }: DeleteStatusProps) {
  const [target, setTarget] = useState(others[0]?.id ?? "");
  const inUse = status.count > 0;
  return (
    <div className="org-confirm" role="group" aria-label={`Delete ${status.name}`}>
      {inUse ? (
        <label className="org-confirm-text">
          {`${status.name} is set on ${profileCount(status.count)}. Move ${status.count === 1 ? "it" : "them"} to`}
          <select aria-label="Move its profiles to" value={target} onChange={(event) => setTarget(event.target.value)}>
            {others.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <span className="org-confirm-text">{`Delete ${status.name}? No profile has it.`}</span>
      )}
      <span className="org-actions">
        <Button size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="sm" variant="danger" onClick={() => onDelete(inUse ? target : undefined)}>
          Delete status
        </Button>
      </span>
    </div>
  );
}

function NewStatus(props: { color: string; onCancel(): void; onAdd(name: string, color: string): void }) {
  const [name, setName] = useState("");
  const [color, setColor] = useState(props.color);
  const valid = name.trim().length > 0;
  return (
    <div className="org-row org-new" role="group" aria-label="New status">
      <input type="color" className="org-color" aria-label="Color of the new status" value={color} onChange={(event) => setColor(event.target.value)} />
      <input
        className="org-name"
        aria-label="Name of the new status"
        maxLength={24}
        autoFocus
        value={name}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => event.key === "Enter" && valid && props.onAdd(name.trim(), color)}
      />
      <span className="org-actions">
        <Button size="sm" onClick={props.onCancel}>
          Cancel
        </Button>
        <Button size="sm" variant="primary" disabled={!valid} onClick={() => props.onAdd(name.trim(), color)}>
          Add
        </Button>
      </span>
    </div>
  );
}

function TagList({ tags, run }: { tags: TagRecord[]; run: Run }) {
  const client = useCoreClient();
  const [deleting, setDeleting] = useState<string | null>(null);
  return (
    <div className="org-block">
      <ul className="org-list" aria-label="Tags">
        {tags.map((tag) => (
          <li key={tag.id} className="org-item">
            <div className="org-row">
              <ColorInput
                label={`Color of ${tag.name}`}
                value={tag.color}
                onCommit={(color) => run(() => client.updateTag(tag.id, { color }), `Changed the color of ${tag.name}`)}
              />
              <NameInput
                label={`Name of tag ${tag.name}`}
                value={tag.name}
                maxLength={32}
                onCommit={(name) => run(() => client.updateTag(tag.id, { name }), `Renamed tag ${tag.name} to ${name}`)}
              />
              <span className="org-count">{profileCount(tag.count)}</span>
              <span className="org-actions">
                <Button variant="quiet" size="sm" icon aria-label={`Delete tag ${tag.name}`} onClick={() => setDeleting(tag.id)}>
                  <Icon name="trash" />
                </Button>
              </span>
            </div>
            {deleting === tag.id ? (
              <ConfirmRow
                label={`Delete ${tag.name}`}
                text={`Delete ${tag.name}? It leaves ${profileCount(tag.count)}. Nothing else changes.`}
                action="Delete tag"
                onCancel={() => setDeleting(null)}
                onConfirm={() => run(() => client.deleteTag(tag.id), `Deleted tag ${tag.name}`).then((ok) => ok && setDeleting(null))}
              />
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

function ConfirmRow(props: { label: string; text: ReactNode; action: string; onCancel(): void; onConfirm(): void }) {
  return (
    <div className="org-confirm" role="group" aria-label={props.label}>
      <span className="org-confirm-text">{props.text}</span>
      <span className="org-actions">
        <Button size="sm" onClick={props.onCancel}>
          Cancel
        </Button>
        <Button size="sm" variant="danger" onClick={props.onConfirm}>
          {props.action}
        </Button>
      </span>
    </div>
  );
}

// A rename saves when the field loses focus, and Enter leaves the field. An empty or
// refused name restores the old one. A new saved name replaces the text during render,
// not in an effect: a mount effect that flushes late overwrites a typed edit.
function NameInput(props: { label: string; value: string; maxLength: number; onCommit(name: string): Promise<boolean> }) {
  const [text, setText] = useState(props.value);
  const [saved, setSaved] = useState(props.value);
  if (saved !== props.value) {
    setSaved(props.value);
    setText(props.value);
  }
  function commit() {
    const name = text.trim();
    if (name.length === 0 || name === props.value) return setText(props.value);
    void props.onCommit(name).then((saved) => saved || setText(props.value));
  }
  return (
    <input
      className="org-name"
      aria-label={props.label}
      maxLength={props.maxLength}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
    />
  );
}

function ColorInput(props: { label: string; value: string; onCommit(color: string): void }) {
  return (
    <input
      type="color"
      className="org-color"
      aria-label={props.label}
      value={props.value.toLowerCase()}
      onChange={(event) => props.onCommit(event.target.value.toUpperCase())}
    />
  );
}

function profileCount(count: number): string {
  return `${count} ${count === 1 ? "profile" : "profiles"}`;
}
