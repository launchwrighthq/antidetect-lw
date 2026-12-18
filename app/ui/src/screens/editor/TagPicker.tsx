// The tag field of the editor (organisation spec 2.12, D2): the tag chips of the profile,
// each with a remove icon, and an "Add tag" combobox. Enter picks the highlighted match, or
// creates a tag from a new name. A profile holds 100 tags at most.

import { useId, useState, type KeyboardEvent } from "react";
import type { TagRef } from "../../api/types.ts";
import { Icon } from "../../ui/icons.tsx";
import { Chip, Dot } from "../../ui/layout.tsx";

export const MAX_TAGS = 100;
const MAX_NAME = 32;

export interface TagPickerProps {
  value: TagRef[];
  tags: TagRef[];
  onChange(next: TagRef[]): void;
  // Creates a tag in the core and returns it; it throws with a message the field shows.
  onCreate(name: string): Promise<TagRef>;
}

type Option = { kind: "create"; name: string } | { kind: "tag"; tag: TagRef };

export function TagPicker({ value, tags, onChange, onCreate }: TagPickerProps) {
  const listId = useId();
  const [text, setText] = useState("");
  const [highlight, setHighlight] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const full = value.length >= MAX_TAGS;
  const options = matchOptions(text, tags, value);
  const open = text.trim().length > 0 && options.length > 0;

  function add(tag: TagRef) {
    if (!value.some((entry) => entry.id === tag.id)) onChange([...value, tag]);
    setText("");
    setHighlight(0);
  }

  async function choose(option: Option) {
    setError(null);
    if (option.kind === "tag") return add(option.tag);
    setCreating(true);
    try {
      add(await onCreate(option.name));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setCreating(false);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setHighlight((current) => (current + step + options.length) % Math.max(options.length, 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const option = options[highlight];
      if (option && !creating) void choose(option);
    } else if (event.key === "Escape") {
      setText("");
    } else if (event.key === "Backspace" && text.length === 0 && value.length > 0) {
      onChange(value.slice(0, -1));
    }
  }

  return (
    <div className="tag-picker-wrap">
      <div className="tag-picker" data-full={full ? "" : undefined}>
        {value.map((tag) => (
          <Chip
            key={tag.id}
            dot={tag.color}
            onRemove={() => onChange(value.filter((entry) => entry.id !== tag.id))}
            removeLabel={`Remove tag ${tag.name}`}
          >
            {tag.name}
          </Chip>
        ))}
        <input
          role="combobox"
          aria-label="Add tag"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          className="tag-picker-input"
          placeholder={full ? `${MAX_TAGS} tags at most` : value.length === 0 ? "Add tag" : ""}
          disabled={full}
          maxLength={MAX_NAME}
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setHighlight(0);
            setError(null);
          }}
          onKeyDown={onKeyDown}
        />
      </div>
      {open ? (
        <ul className="tag-picker-list" id={listId} role="listbox" aria-label="Tag matches">
          {options.map((option, index) => (
            <li
              key={option.kind === "tag" ? option.tag.id : "create"}
              role="option"
              aria-selected={index === highlight}
              className="tag-picker-option"
              onMouseDown={(event) => {
                event.preventDefault();
                void choose(option);
              }}
            >
              {option.kind === "create" ? (
                <>
                  <Icon name="plus" />
                  {`Create tag "${option.name}"`}
                </>
              ) : (
                <>
                  <Dot color={option.tag.color} />
                  {option.tag.name}
                </>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <span className="field-error">{error}</span> : null}
    </div>
  );
}

// The create option comes first unless a tag already has the name, without regard to case.
function matchOptions(text: string, tags: TagRef[], chosen: TagRef[]): Option[] {
  const name = text.trim();
  if (name.length === 0) return [];
  const needle = name.toLowerCase();
  const chosenIds = new Set(chosen.map((tag) => tag.id));
  const matches = tags.filter((tag) => !chosenIds.has(tag.id) && tag.name.toLowerCase().includes(needle));
  const exact = tags.some((tag) => tag.name.toLowerCase() === needle);
  const options: Option[] = matches.map((tag) => ({ kind: "tag", tag }));
  if (!exact) options.unshift({ kind: "create", name });
  else options.sort((a, b) => Number(isExact(b, needle)) - Number(isExact(a, needle)));
  return options;
}

function isExact(option: Option, needle: string): boolean {
  return option.kind === "tag" && option.tag.name.toLowerCase() === needle;
}
