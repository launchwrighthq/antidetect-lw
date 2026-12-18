// The editor of a warm-up site list (warm-up spec 2.4, 2.11). The user pastes
// URLs, one per line, and each paste takes the theme that the theme select
// shows at that moment. A URL typed by hand takes that theme at save. A
// built-in list opens read-only. The core refuses a bad list with 422
// invalid_site_list, and its message shows in the dialog.

import { useState, type ClipboardEvent } from "react";
import { LOCALES, WARMUP_THEMES, type WarmupSiteList, type WarmupSiteListInput, type WarmupTheme } from "@antidetect/contracts";
import { countryName } from "../app/countries.ts";
import { toError } from "../app/useAsync.ts";
import { Button } from "../ui/Button.tsx";
import { Field } from "../ui/controls.tsx";
import { Dialog } from "../ui/Dialog.tsx";
import { Banner } from "../ui/layout.tsx";

export const GLOBAL_COUNTRY = "global";

// The locale countries by English name, then the global choice.
export const SITE_LIST_COUNTRIES: readonly string[] = [
  ...[...new Set(LOCALES.map((locale) => locale.country))].sort((a, b) => countryName(a).localeCompare(countryName(b))),
  GLOBAL_COUNTRY,
];

export function siteListCountryName(country: string): string {
  return country === GLOBAL_COUNTRY ? "Global" : countryName(country);
}

export interface SiteListEditorProps {
  // null opens an empty editor for a new list.
  list: WarmupSiteList | null;
  onSave(input: WarmupSiteListInput): Promise<unknown>;
  onClose(): void;
}

function lines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export function SiteListEditor({ list, onSave, onClose }: SiteListEditorProps) {
  const readOnly = list?.builtIn === true;
  const [name, setName] = useState(list?.name ?? "");
  const [country, setCountry] = useState(list?.country ?? SITE_LIST_COUNTRIES[0]!);
  const [theme, setTheme] = useState<WarmupTheme>(list?.sites[0]?.theme ?? WARMUP_THEMES[0]);
  const [urls, setUrls] = useState((list?.sites ?? []).map((site) => site.url).join("\n"));
  const [themeOf, setThemeOf] = useState(() => new Map((list?.sites ?? []).map((site) => [site.url, site.theme])));
  const [terms, setTerms] = useState((list?.searchTerms ?? []).join("\n"));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (readOnly) return;
    const pasted = event.clipboardData.getData("text");
    event.preventDefault();
    const area = event.currentTarget;
    const start = area.selectionStart ?? urls.length;
    const end = area.selectionEnd ?? urls.length;
    setUrls(urls.slice(0, start) + pasted + urls.slice(end));
    const next = new Map(themeOf);
    for (const url of lines(pasted)) next.set(url, theme);
    setThemeOf(next);
  }

  async function save() {
    setError(null);
    setSaving(true);
    const sites = lines(urls).map((url) => ({ url, theme: themeOf.get(url) ?? theme }));
    const searchTerms = lines(terms);
    try {
      await onSave({ name: name.trim(), country, sites, ...(searchTerms.length > 0 ? { searchTerms } : {}) });
    } catch (caught) {
      setError(toError(caught).message);
      setSaving(false);
    }
  }

  const title = readOnly ? (list?.name ?? "Site list") : list === null ? "New site list" : "Edit site list";
  return (
    <Dialog
      title={title}
      onClose={onClose}
      footer={
        readOnly ? (
          <Button onClick={onClose}>Close</Button>
        ) : (
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary" disabled={saving} onClick={save}>
              {saving ? "Saving" : "Save list"}
            </Button>
          </>
        )
      }
    >
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {readOnly ? <p className="muted">A built-in list cannot change.</p> : null}
      <Field label="Name">
        <input value={name} readOnly={readOnly} onChange={(event) => setName(event.target.value)} />
      </Field>
      <Field label="Country" hint="A list is used only with profiles of its country, or everywhere when global.">
        <select value={country} disabled={readOnly} onChange={(event) => setCountry(event.target.value)}>
          {SITE_LIST_COUNTRIES.map((code) => (
            <option key={code} value={code}>
              {siteListCountryName(code)}
            </option>
          ))}
        </select>
      </Field>
      {readOnly ? null : (
        <Field label="Theme of pasted sites" hint="Each paste takes this theme.">
          <select value={theme} onChange={(event) => setTheme(event.target.value as WarmupTheme)}>
            {WARMUP_THEMES.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field label="Sites, one URL per line">
        <textarea rows={8} value={urls} readOnly={readOnly} onPaste={onPaste} onChange={(event) => setUrls(event.target.value)} />
      </Field>
      <Field label="Search terms, optional" hint="One query per line.">
        <textarea rows={3} value={terms} readOnly={readOnly} onChange={(event) => setTerms(event.target.value)} />
      </Field>
    </Dialog>
  );
}
