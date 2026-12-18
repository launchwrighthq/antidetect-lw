// The Advanced time zone and location of the profile (spec D41). One source
// control picks the locale (the default), the proxy exit, or manual values. A
// switch to Manual fills the fields with the values in effect, so the user
// edits only what must change. Manual sends an IANA name and a latitude and
// longitude, which win over the locale and the proxy.

import { useId, useMemo, useState } from "react";
import type { Locale } from "../../api/types.ts";
import { canonicalTimeZone, timeZoneSuggestions } from "../../app/timeZones.ts";
import { Button } from "../../ui/Button.tsx";
import { Field, FieldGroup, Segmented } from "../../ui/controls.tsx";
import {
  effectiveRegion,
  latitudeError,
  longitudeError,
  type ProxyExit,
} from "./region.ts";
import type { GroupProps, RegionMode } from "./types.ts";

export interface RegionSectionProps extends GroupProps {
  locale: Locale | null;
  exit: ProxyExit;
}

const SOURCES: { value: RegionMode; label: string }[] = [
  { value: "locale", label: "From locale" },
  { value: "proxy", label: "From proxy exit" },
  { value: "manual", label: "Manual" },
];

export function RegionSection({ draft, patch, locale, exit }: RegionSectionProps) {
  const listId = useId();
  const suggestions = useMemo(() => timeZoneSuggestions(), []);
  const [startOpen] = useState(draft.regionMode !== "locale");
  const effective = effectiveRegion(draft, locale, exit);
  const manual = draft.regionMode === "manual";
  const zoneError =
    manual && canonicalTimeZone(draft.timezoneOverride) === null
      ? "Unknown time zone. Use an IANA name, such as Europe/Berlin."
      : null;

  function changeMode(next: RegionMode) {
    if (next !== "manual") {
      patch({ regionMode: next, regionPicked: true, options: { ...draft.options, regionSource: next } });
      return;
    }
    const zone = draft.timezoneOverride.trim().length > 0 ? draft.timezoneOverride : effective.timezone.value;
    const empty = draft.geoLat.trim().length === 0 && draft.geoLon.trim().length === 0;
    patch({
      regionMode: "manual",
      regionPicked: true,
      timezoneOverride: canonicalTimeZone(zone) ?? "",
      ...(empty && locale ? { geoLat: String(locale.geo.lat), geoLon: String(locale.geo.lon) } : {}),
    });
  }

  return (
    <details className="eg-advanced" open={startOpen}>
      <summary>Advanced: time zone and location</summary>
      <p className="eg-note">
        The locale sets the time zone and the location. You can take them from the proxy exit or set them
        yourself.
      </p>
      <FieldGroup label="Source">
        <Segmented
          ariaLabel="Time zone and location source"
          value={draft.regionMode}
          onChange={(mode) => changeMode(mode as RegionMode)}
          options={SOURCES}
        />
      </FieldGroup>
      {manual ? (
        <>
          <Field label="Time zone" error={zoneError} hint="The browser uses this time zone, whatever the proxy.">
            <input
              aria-label="Time zone"
              className="mono tz-input"
              list={suggestions.length > 0 ? listId : undefined}
              value={draft.timezoneOverride}
              placeholder="Europe/Berlin"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={zoneError !== null}
              onChange={(event) => patch({ timezoneOverride: event.target.value })}
            />
            {suggestions.length > 0 ? (
              <datalist id={listId}>
                {suggestions.map((zone) => (
                  <option key={zone} value={zone} />
                ))}
              </datalist>
            ) : null}
          </Field>
          <div className="eg-geo">
            <Field label="Latitude" error={latitudeError(draft.geoLat)}>
              <input
                aria-label="Latitude"
                className="mono"
                inputMode="decimal"
                value={draft.geoLat}
                placeholder="51.5072"
                aria-invalid={latitudeError(draft.geoLat) !== null}
                onChange={(event) => patch({ geoLat: event.target.value })}
              />
            </Field>
            <Field label="Longitude" error={longitudeError(draft.geoLon)}>
              <input
                aria-label="Longitude"
                className="mono"
                inputMode="decimal"
                value={draft.geoLon}
                placeholder="-0.1276"
                aria-invalid={longitudeError(draft.geoLon) !== null}
                onChange={(event) => patch({ geoLon: event.target.value })}
              />
            </Field>
            {locale ? (
              <Button
                size="sm"
                variant="quiet"
                onClick={() => patch({ geoLat: String(locale.geo.lat), geoLon: String(locale.geo.lon) })}
              >
                Use the locale location
              </Button>
            ) : null}
          </div>
        </>
      ) : null}
      <dl className="eg-effective" aria-label="Values the browser gets">
        <div>
          <dt>Time zone</dt>
          <dd>
            <span className="mono">{effective.timezone.value}</span>
            <span className="eg-effective-source">{effective.timezone.source}</span>
          </dd>
        </div>
        <div>
          <dt>Location</dt>
          <dd>
            <span className="mono">{effective.location.value}</span>
            <span className="eg-effective-source">{effective.location.source}</span>
          </dd>
        </div>
      </dl>
    </details>
  );
}
