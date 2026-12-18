// The warm-up site lists as one table (warm-up spec 2.11): the user lists first with Edit
// and Delete, then the built-in lists read-only with View. Delete asks in the row.

import type { WarmupSiteListSummary } from "@antidetect/contracts";
import { Button } from "../../ui/Button.tsx";
import { Flag } from "../../ui/Flag.tsx";
import { Chip } from "../../ui/layout.tsx";
import { GLOBAL_COUNTRY, siteListCountryName } from "../SiteListEditor.tsx";

export interface SiteListTableProps {
  lists: WarmupSiteListSummary[];
  confirmId: string | null;
  onOpen(id: string): void;
  onAskDelete(id: string): void;
  onKeep(): void;
  onDelete(list: WarmupSiteListSummary): void;
}

export function checkedLabel(checkedAt: string | null): string {
  if (checkedAt === null) return "not checked";
  return new Date(checkedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function SiteListTable({ lists, confirmId, onOpen, onAskDelete, onKeep, onDelete }: SiteListTableProps) {
  const ordered = [...lists.filter((list) => !list.builtIn), ...lists.filter((list) => list.builtIn)];
  return (
    <div className="table-wrap site-list-table">
      <table className="table" aria-label="Site lists">
        <thead>
          <tr>
            <th scope="col">List</th>
            <th scope="col" className="num">
              Sites
            </th>
            <th scope="col" className="num">
              Themes
            </th>
            <th scope="col">Checked</th>
            <th scope="col">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {ordered.map((list) => (
            <tr key={list.id}>
              <td>
                <span className="site-list-name">
                  <Flag country={list.country === GLOBAL_COUNTRY ? null : list.country} />
                  <span className="site-list-label">{list.name}</span>
                  {list.builtIn ? <Chip>built-in</Chip> : null}
                  {siteListCountryName(list.country) !== list.name ? (
                    <span className="muted">{siteListCountryName(list.country)}</span>
                  ) : null}
                </span>
              </td>
              <td className="num">{list.siteCount}</td>
              <td className="num">{list.themes.length}</td>
              <td className="muted">{checkedLabel(list.checkedAt)}</td>
              <td className="row-actions">
                <ListActions list={list} confirming={confirmId === list.id} onOpen={onOpen} onAskDelete={onAskDelete} onKeep={onKeep} onDelete={onDelete} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

interface ListActionsProps extends Omit<SiteListTableProps, "lists" | "confirmId"> {
  list: WarmupSiteListSummary;
  confirming: boolean;
}

function ListActions({ list, confirming, onOpen, onAskDelete, onKeep, onDelete }: ListActionsProps) {
  if (list.builtIn) {
    return (
      <Button size="sm" variant="quiet" aria-label={`View ${list.name}`} onClick={() => onOpen(list.id)}>
        View
      </Button>
    );
  }
  if (confirming) {
    return (
      <>
        <span className="site-list-confirm">Delete {list.name}?</span>
        <Button size="sm" variant="danger" onClick={() => onDelete(list)}>
          Confirm delete
        </Button>
        <Button size="sm" onClick={onKeep}>
          Keep
        </Button>
      </>
    );
  }
  return (
    <>
      <Button size="sm" aria-label={`Edit ${list.name}`} onClick={() => onOpen(list.id)}>
        Edit
      </Button>
      <Button size="sm" variant="quiet" aria-label={`Delete ${list.name}`} onClick={() => onAskDelete(list.id)}>
        Delete
      </Button>
    </>
  );
}
