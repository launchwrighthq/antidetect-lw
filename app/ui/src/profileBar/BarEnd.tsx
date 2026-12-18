// The end of the strip (one-window spec 2.7, 2.8): the hidden chip, the count on screen and the
// button of the bar menu.

import type { ProfileBarState } from "@antidetect/contracts";
import { Icon } from "../ui/icons.tsx";

export interface BarEndProps {
  bar: ProfileBarState | null;
  // Opens the bar menu bubble at the pressed element.
  onMore(anchor: HTMLElement): void;
}

export function BarEnd({ bar, onMore }: BarEndProps) {
  const hidden = bar?.hiddenIds.length ?? 0;
  return (
    <div className="pbar-end">
      {hidden > 0 ? (
        <button type="button" className="pbar-hidden-chip" aria-haspopup="menu" onClick={(event) => onMore(event.currentTarget)}>
          <Icon name="eye" />
          {`${hidden} hidden`}
        </button>
      ) : null}
      <span className="pbar-count">{`${bar?.tabs.length ?? 0} on screen`}</span>
      <button
        type="button"
        className="pbar-icon-button"
        aria-label="Bar menu"
        aria-haspopup="menu"
        onClick={(event) => onMore(event.currentTarget)}
      >
        <Icon name="more" />
      </button>
    </div>
  );
}
