// The profile Color field: a color input, the shared palette as quick swatches,
// and Clear. An empty value means the automatic color, and the save sends null.

import { PROFILE_PALETTE } from "@antidetect/contracts";
import { Button } from "../../ui/Button.tsx";
import { FieldGroup } from "../../ui/controls.tsx";

export interface ProfileColorFieldProps {
  // The chosen #RRGGBB, or "" for the automatic color.
  color: string;
  // The color the profile shows while none is chosen.
  autoColor: string;
  onChange(next: string): void;
}

export function ProfileColorField({ color, autoColor, onChange }: ProfileColorFieldProps) {
  const chosen = color.toUpperCase();
  return (
    <FieldGroup label="Color" hint="The browser window uses this color and the initials too.">
      <div className="eg-color">
        <input
          aria-label="Profile color"
          type="color"
          value={(color.length > 0 ? color : autoColor).toLowerCase()}
          onChange={(event) => onChange(event.target.value)}
        />
        <div className="eg-swatches">
          {PROFILE_PALETTE.map((hex) => (
            <button
              key={hex}
              type="button"
              className="eg-swatch"
              style={{ background: hex }}
              aria-label={`Color ${hex}`}
              aria-pressed={chosen === hex}
              onClick={() => onChange(hex)}
            />
          ))}
        </div>
        {color.length > 0 ? (
          <Button size="sm" variant="quiet" onClick={() => onChange("")}>
            Clear
          </Button>
        ) : (
          <span className="eg-color-auto">Automatic</span>
        )}
      </div>
    </FieldGroup>
  );
}
