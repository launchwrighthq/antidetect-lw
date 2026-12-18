// The locale line of the editor header (spec D41): the badge, the match text
// and, on a mismatch, a one-click switch to a catalog locale of the exit
// country when one exists.

import type { Locale } from "../../api/types.ts";
import { countryName } from "../../app/countries.ts";
import { matchText, type LocaleMatch } from "../../app/localeMatch.ts";
import { LocaleBadge } from "../../components/LocaleBadge.tsx";
import { Button } from "../../ui/Button.tsx";

export interface LocaleStatusProps {
  locale: Locale;
  match: LocaleMatch;
  onUseLocale(id: string): void;
}

export function LocaleStatus({ locale, match, onUseLocale }: LocaleStatusProps) {
  const suggestion = match.state === "mismatch" ? match.suggestion : null;
  return (
    <span className="locale-status" data-state={match.state}>
      <LocaleBadge locale={locale} match={match} />
      <span className="locale-status-label">{locale.label}</span>
      <span className="locale-status-text">{matchText(match)}</span>
      {suggestion ? (
        <Button
          size="sm"
          title={`A locale of ${countryName(suggestion.country)}, the country of the proxy exit`}
          onClick={() => onUseLocale(suggestion.id)}
        >
          Use {suggestion.label}
        </Button>
      ) : null}
    </span>
  );
}
