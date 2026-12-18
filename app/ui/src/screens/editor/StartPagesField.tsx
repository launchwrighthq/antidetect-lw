// The start pages of the "On launch" section (organisation spec 2.9, 2.12, D9): one URL
// input per page with a remove icon, and "Add start page". The core checks each entry on
// save and refuses a scheme other than http and https.

import { useId } from "react";
import { Button } from "../../ui/Button.tsx";
import { Icon } from "../../ui/icons.tsx";

export const MAX_START_PAGES = 10;
const MAX_URL = 2048;

export interface StartPagesFieldProps {
  value: string[];
  onChange(next: string[]): void;
}

export function StartPagesField({ value, onChange }: StartPagesFieldProps) {
  const labelId = useId();
  const full = value.length >= MAX_START_PAGES;
  return (
    <div className="field start-pages" role="group" aria-labelledby={labelId}>
      <span id={labelId} className="field-label">
        Start pages
      </span>
      <span className="field-hint">
        These pages open in new tabs each time the profile starts. A page that is already open is not opened again.
      </span>
      {value.map((url, index) => (
        <div className="start-page-row" key={index}>
          <input
            type="url"
            inputMode="url"
            aria-label={`Start page ${index + 1}`}
            placeholder="https://example.com/"
            maxLength={MAX_URL}
            value={url}
            onChange={(event) => onChange(value.map((entry, at) => (at === index ? event.target.value : entry)))}
          />
          <Button
            variant="quiet"
            size="sm"
            icon
            aria-label={`Remove start page ${index + 1}`}
            onClick={() => onChange(value.filter((_, at) => at !== index))}
          >
            <Icon name="close" />
          </Button>
        </div>
      ))}
      <div>
        <Button size="sm" disabled={full} onClick={() => onChange([...value, ""])}>
          <Icon name="plus" />
          Add start page
        </Button>
      </div>
      <span className="field-hint">Up to 10 pages. Only http and https addresses.</span>
    </div>
  );
}

// The entries the save sends: blank inputs drop out.
export function startPagesForSave(value: string[]): string[] {
  return value.map((entry) => entry.trim()).filter((entry) => entry.length > 0);
}
