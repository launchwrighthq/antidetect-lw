// The notice lines of the bar, at the right of the tabs: the core notices of one-window spec 2.5
// and A5, each with a dismiss cross, and the last failure of the page itself.

import type { ProfileBarNotice } from "@antidetect/contracts";
import { Icon } from "../ui/icons.tsx";

export const NOTICE_TEXT: Record<ProfileBarNotice, string> = {
  placement_unsupported: "This desktop does not let the app place windows.",
  activation_failed: "This desktop did not bring the profile to the front.",
};

export interface BarNoticesProps {
  notices: readonly ProfileBarNotice[];
  failure: string | null;
  onDismiss(code: ProfileBarNotice): void;
  onDismissFailure(): void;
}

export function BarNotices({ notices, failure, onDismiss, onDismissFailure }: BarNoticesProps) {
  if (notices.length === 0 && failure === null) return null;
  return (
    <div className="pbar-notices">
      {notices.map((code) => (
        <NoticeLine key={code} text={NOTICE_TEXT[code]} onDismiss={() => onDismiss(code)} />
      ))}
      {failure !== null ? <NoticeLine text={failure} alert onDismiss={onDismissFailure} /> : null}
    </div>
  );
}

function NoticeLine({ text, alert, onDismiss }: { text: string; alert?: boolean; onDismiss(): void }) {
  return (
    <p className="pbar-notice" role={alert ? "alert" : "status"} data-tone={alert ? "danger" : "warn"}>
      <Icon name="warn" size={14} />
      <span className="pbar-notice-text" title={text}>
        {text}
      </span>
      <button type="button" className="pbar-notice-close" aria-label="Dismiss" onClick={onDismiss}>
        <Icon name="close" size={12} />
      </button>
    </p>
  );
}
