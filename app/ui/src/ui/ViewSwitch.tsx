// The Grid and Table buttons at the end of the home toolbar (home-layout spec 2.3, V1).

import { Icon, type IconName } from "./icons.tsx";
import "./viewSwitch.css";

export type HomeView = "grid" | "table";

const VIEWS: readonly { view: HomeView; label: string; icon: IconName }[] = [
  { view: "grid", label: "Grid view", icon: "grid" },
  { view: "table", label: "Table view", icon: "rows" },
];

export function ViewSwitch({ view, onChange }: { view: HomeView; onChange(view: HomeView): void }) {
  return (
    <div className="view-switch" role="group" aria-label="View">
      {VIEWS.map((entry) => (
        <button
          key={entry.view}
          type="button"
          className="view-switch-button"
          aria-label={entry.label}
          title={entry.label}
          aria-pressed={entry.view === view}
          onClick={() => onChange(entry.view)}
        >
          <Icon name={entry.icon} />
        </button>
      ))}
    </div>
  );
}
