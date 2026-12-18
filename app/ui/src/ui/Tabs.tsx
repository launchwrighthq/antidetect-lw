// The kit tab strip: a role="tablist" of buttons, the picked one with aria-selected. The owner
// keeps the picked id and renders the panel.

export interface TabItem<T extends string> {
  id: T;
  label: string;
}

export interface TabsProps<T extends string> {
  label: string;
  tabs: readonly TabItem<T>[];
  value: T;
  onChange(next: T): void;
}

export function Tabs<T extends string>({ label, tabs, value, onChange }: TabsProps<T>) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map((entry) => (
        <button
          key={entry.id}
          type="button"
          role="tab"
          className="tab"
          aria-selected={entry.id === value}
          onClick={() => onChange(entry.id)}
        >
          {entry.label}
        </button>
      ))}
    </div>
  );
}
