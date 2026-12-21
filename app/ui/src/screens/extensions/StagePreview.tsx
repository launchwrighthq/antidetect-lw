// The verified package of the add dialog and the install dialog (extensions spec 2.6, 2.8, 2.12;
// marketplace spec 2.6): a refusal first, then the package icon, the name, the manifest version,
// what sites can see, the permissions and the warnings. A warning never blocks the commit (R8).
// A risk blocks it until the person ticks its checkbox.

import type { ReactNode } from "react";
import type { StagedExtension } from "../../api/types.ts";
import { useCoreClient } from "../../app/CoreClientContext.tsx";
import { Icon, type IconName } from "../../ui/icons.tsx";
import { Banner, Chip } from "../../ui/layout.tsx";
import { ExtensionIcon } from "./ExtensionIcon.tsx";
import type { RiskAcceptance } from "./useRiskAcceptance.ts";

export interface StagePreviewProps {
  staged: StagedExtension;
  engineVersion: string | null;
  acceptance: RiskAcceptance;
  // Actions that belong to the refusal, such as Replace.
  children?: ReactNode;
}

export function StagePreview({ staged, engineVersion, acceptance, children }: StagePreviewProps) {
  const client = useCoreClient();
  return (
    <>
      {staged.refusal ? (
        <Banner tone="danger">
          <p>{staged.refusal.message}</p>
          {children}
        </Banner>
      ) : null}
      {staged.refusal === null && staged.risks.length > 0 ? (
        <Banner tone="danger">
          {staged.risks.map((risk) => (
            <p key={risk.code}>{risk.message}</p>
          ))}
          <label className="ext-check-row">
            <input
              type="checkbox"
              checked={acceptance.accepted}
              onChange={(event) => acceptance.setAccepted(event.target.checked)}
            />
            <span className="ext-check-label">I accept this risk</span>
          </label>
        </Banner>
      ) : null}
      {staged.name !== null && staged.id !== null ? (
        <div className="ext-preview" aria-label="Package preview">
          <div className="ext-preview-head">
            <ExtensionIcon name={staged.name} src={client.stagedExtensionIconUrl(staged.stageId)} />
            <span className="ext-name-text">
              <span className="ext-name">
                {staged.name} {staged.version}
              </span>
              <span className="ext-id mono">{staged.id}</span>
            </span>
          </div>
          {staged.manifestVersion !== null ? (
            <Chip tone={staged.manifestVersion === 3 ? "ok" : "danger"}>Manifest V{staged.manifestVersion}</Chip>
          ) : null}
          <ul className="ext-facts">
            {reachLines(staged, engineVersion).map((line) => (
              <li key={line.text}>
                <Icon name={line.icon} />
                <span>{line.text}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {staged.warnings.map((warning) => (
        <Banner key={warning.code} tone="warn">
          {warning.message}
        </Banner>
      ))}
    </>
  );
}

function reachLines(staged: StagedExtension, engineVersion: string | null): { icon: IconName; text: string }[] {
  const lines: { icon: IconName; text: string }[] = [];
  const reach = staged.reach;
  if (reach?.allSites) {
    lines.push({ icon: "eye", text: "Runs on every site. Sites can see what it adds to pages." });
  } else if (reach && reach.contentScriptMatches.length > 0) {
    lines.push({ icon: "eye", text: `Adds scripts to pages on ${listText(reach.contentScriptMatches)}.` });
  } else {
    lines.push({ icon: "eye", text: "Adds no script to pages." });
  }
  if (reach?.webAccessibleResources) {
    lines.push({ icon: "eye", text: "Pages can load its files while Hide extensions is off." });
  }
  if (staged.hostPermissions.length > 0) {
    lines.push({ icon: "info", text: `Can read and change data on ${listText(staged.hostPermissions)}.` });
  }
  lines.push({
    icon: "info",
    text: staged.permissions.length > 0 ? `Permissions: ${listText(staged.permissions)}.` : "Asks for no API permission.",
  });
  lines.push({ icon: "lock", text: "Stores data in each profile that turns it on." });
  if (staged.minimumChromeVersion !== null) {
    const engine = engineVersion ? ` This engine is Chrome ${engineVersion.split(".")[0]}.` : "";
    lines.push({ icon: "info", text: `Needs Chrome ${staged.minimumChromeVersion} or later.${engine}` });
  }
  return lines;
}

const LIST_LIMIT = 6;

function listText(items: string[]): string {
  if (items.length <= LIST_LIMIT) return items.join(", ");
  return `${items.slice(0, LIST_LIMIT).join(", ")} and ${items.length - LIST_LIMIT} more`;
}
