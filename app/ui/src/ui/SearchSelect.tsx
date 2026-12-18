// A searchable select: a trigger button opens a search box over a listbox. The
// caller filters and orders the items for a query. The arrow keys move the active
// option, Enter picks it, Escape and a click outside close the list.

import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Icon } from "./icons.tsx";

export interface SearchSelectProps<T> {
  search(query: string): readonly T[];
  itemKey(item: T): string;
  renderItem(item: T): ReactNode;
  onPick(item: T): void;
  selectedKey: string | null;
  // The content and the accessible name of the trigger button.
  trigger: ReactNode;
  triggerLabel: string;
  searchLabel: string;
  searchPlaceholder: string;
  listLabel: string;
  emptyText: string;
}

export function SearchSelect<T>(props: SearchSelectProps<T>) {
  const { search, itemKey, onPick, selectedKey } = props;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const matches = useMemo(() => (open ? search(query) : []), [open, search, query]);

  useEffect(() => {
    if (!open) return;
    function onDown(event: MouseEvent) {
      if (!rootRef.current?.contains(event.target as Node)) close();
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  function close() {
    setOpen(false);
    setQuery("");
    setActive(0);
  }

  function pick(item: T) {
    onPick(item);
    close();
  }

  function onKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((index) => Math.min(Math.max(index + step, 0), Math.max(matches.length - 1, 0)));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const chosen = matches[active];
      if (chosen !== undefined) pick(chosen);
    } else if (event.key === "Escape") {
      close();
    }
  }

  const activeItem = matches[active];
  return (
    <div className="search-select" ref={rootRef}>
      <button
        type="button"
        className="search-select-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={props.triggerLabel}
        onClick={() => (open ? close() : setOpen(true))}
      >
        {props.trigger}
        <Icon name="chevron" />
      </button>
      {open ? (
        <div className="search-select-pop">
          <input
            role="combobox"
            aria-label={props.searchLabel}
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={activeItem !== undefined ? `${listId}-${itemKey(activeItem)}` : undefined}
            placeholder={props.searchPlaceholder}
            autoFocus
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={onKey}
          />
          <ul className="search-select-list" role="listbox" id={listId} aria-label={props.listLabel}>
            {matches.map((item, index) => (
              <li
                key={itemKey(item)}
                id={`${listId}-${itemKey(item)}`}
                role="option"
                aria-selected={itemKey(item) === selectedKey}
                data-active={index === active}
                className="search-select-option"
                onMouseEnter={() => setActive(index)}
                onClick={() => pick(item)}
              >
                {props.renderItem(item)}
              </li>
            ))}
          </ul>
          {matches.length === 0 ? <p className="search-select-empty">{props.emptyText}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
