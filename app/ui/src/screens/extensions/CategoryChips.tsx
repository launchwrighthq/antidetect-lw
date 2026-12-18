// The category toggles of the Popular grid (marketplace spec 2.2, R2). One is on at a time.

import type { StoreCategory } from "../../api/types.ts";

export type CategoryFilter = StoreCategory | "all";

const CHIPS: { id: CategoryFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "wallets", label: "Wallets" },
  { id: "passwords", label: "Passwords" },
  { id: "privacy", label: "Privacy" },
  { id: "tools", label: "Tools" },
];

export interface CategoryChipsProps {
  value: CategoryFilter;
  onChange(next: CategoryFilter): void;
}

export function CategoryChips({ value, onChange }: CategoryChipsProps) {
  return (
    <div className="ext-chips" role="group" aria-label="Category">
      {CHIPS.map((chip) => (
        <button
          key={chip.id}
          type="button"
          className="ext-chip-toggle"
          aria-pressed={value === chip.id}
          onClick={() => onChange(chip.id)}
        >
          {chip.label}
        </button>
      ))}
    </div>
  );
}
