// The phrases of app/core/warmup-sites/consent-phrases.json: cookie banner
// accept and reject (spec 2.6.3), video play (2.6.2) and link deny words (2.5),
// keyed by the primary language subtag. The robot uses a language set merged
// with English, because many sites of every country show English banners.

import { readFileSync } from "node:fs";
import type { WarmupPhrases, WarmupPhraseSet } from "@antidetect/contracts";
import { BUILTIN_SITE_LIST_DIR, CONSENT_PHRASES_FILE } from "./siteLists.ts";

export const CONSENT_PHRASES_URL = new URL(CONSENT_PHRASES_FILE, BUILTIN_SITE_LIST_DIR);
export const FALLBACK_LANGUAGE = "en";
const PHRASE_KINDS = ["accept", "reject", "play", "deny"] as const;

function phraseSet(value: unknown, language: string): WarmupPhraseSet {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${CONSENT_PHRASES_FILE}: ${language} must be an object`);
  const fields = value as Record<string, unknown>;
  const set = {} as WarmupPhraseSet;
  for (const kind of PHRASE_KINDS) {
    const list = fields[kind];
    if (!Array.isArray(list) || list.length === 0 || list.some((item) => typeof item !== "string" || item.trim() === "")) {
      throw new Error(`${CONSENT_PHRASES_FILE}: ${language}.${kind} must be a non-empty array of non-empty strings`);
    }
    set[kind] = [...(list as string[])];
  }
  return set;
}

export function parseWarmupPhrases(data: unknown): WarmupPhrases {
  if (typeof data !== "object" || data === null || Array.isArray(data)) throw new Error(`${CONSENT_PHRASES_FILE}: the file must hold one JSON object`);
  const phrases: WarmupPhrases = {};
  for (const [language, value] of Object.entries(data)) phrases[language] = phraseSet(value, language);
  if (!phrases[FALLBACK_LANGUAGE]) throw new Error(`${CONSENT_PHRASES_FILE}: the ${FALLBACK_LANGUAGE} set is missing`);
  return phrases;
}

export function loadWarmupPhrases(file: URL = CONSENT_PHRASES_URL): WarmupPhrases {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Error(`${CONSENT_PHRASES_FILE}: the file is not valid JSON`, { cause: error });
  }
  return parseWarmupPhrases(data);
}

// The primary subtag of a language tag: "de" for de-AT or de.
export function primaryLanguage(tag: string): string {
  return (tag.split(/[-_]/)[0] ?? "").toLowerCase();
}

// The set of language merged with English, the language phrases first and no
// phrase twice. A language with no set gets English alone.
export function phrasesFor(phrases: WarmupPhrases, language: string): WarmupPhraseSet {
  const english = phrases[FALLBACK_LANGUAGE];
  if (!english) throw new Error(`the phrase table has no ${FALLBACK_LANGUAGE} set`);
  const own = phrases[primaryLanguage(language)];
  const merged = {} as WarmupPhraseSet;
  for (const kind of PHRASE_KINDS) merged[kind] = [...new Set([...(own?.[kind] ?? []), ...english[kind]])];
  return merged;
}
