// The locale flag with the proxy match mark (spec D41): a green padlock when
// the proxy exit country is the locale country, an amber warning on a
// mismatch, and no mark with no proxy or no check. The tooltip and the
// accessible name say which.

import type { Locale } from "../api/types.ts";
import { matchText, type LocaleMatch } from "../app/localeMatch.ts";
import { Flag } from "../ui/Flag.tsx";
import { Icon } from "../ui/icons.tsx";

export function LocaleBadge({ locale, match }: { locale: Locale; match: LocaleMatch }) {
  const text = matchText(match);
  return (
    <span
      className="locale-badge"
      data-state={match.state}
      role="img"
      aria-label={`${locale.label}. ${text}`}
      title={`${locale.label}. ${text}`}
    >
      <Flag country={locale.country} />
      {match.state === "match" ? <Icon name="lock" size={13} /> : null}
      {match.state === "mismatch" ? <Icon name="warn" size={13} /> : null}
    </span>
  );
}
