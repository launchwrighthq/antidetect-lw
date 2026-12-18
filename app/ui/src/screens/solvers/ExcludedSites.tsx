// The Sites section (captcha-solvers spec 2.10): the hosts where the watcher only logs a
// captcha. Edit list opens the host list editor, and Remove drops one host at once.

import { useState } from "react";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/icons.tsx";
import { Section, SettingList, SettingRow } from "../../ui/layout.tsx";
import { HostListDialog } from "./HostListDialog.tsx";

export interface ExcludedSitesProps {
  hosts: string[];
  // The dialog shows a refusal, so this save throws it.
  onSave(hosts: string[]): Promise<void>;
  onRemove(hosts: string[]): void;
}

export function ExcludedSites({ hosts, onSave, onRemove }: ExcludedSitesProps) {
  const [editing, setEditing] = useState(false);
  return (
    <Section title="Sites" note="The watcher only logs a captcha on these sites. A site matches its subdomains.">
      <SettingList>
        <SettingRow label="Never solve on these sites" description={hosts.length === 1 ? "1 site" : `${hosts.length} sites`}>
          <Button size="sm" onClick={() => setEditing(true)}>
            <Icon name="plus" />
            Edit list
          </Button>
        </SettingRow>
      </SettingList>
      {hosts.length > 0 ? (
        <div className="table-wrap">
          <table className="table" aria-label="Never solve on these sites">
            <thead>
              <tr>
                <th scope="col">Site</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {hosts.map((host) => (
                <tr key={host}>
                  <td className="mono">{host}</td>
                  <td className="row-actions">
                    <Button
                      size="sm"
                      variant="danger"
                      aria-label={`Remove ${host}`}
                      onClick={() => onRemove(hosts.filter((entry) => entry !== host))}
                    >
                      Remove
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {editing ? <HostListDialog hosts={hosts} onSave={onSave} onClose={() => setEditing(false)} /> : null}
    </Section>
  );
}
