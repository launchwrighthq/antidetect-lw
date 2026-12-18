import { describe, expect, it } from "vitest";
import { DEFAULT_LOCALE_ID, LOCALES, localeById } from "../src/locales.ts";

describe("the locale catalog", () => {
  it("has unique ids, a default, and real time zones and locales", () => {
    expect(new Set(LOCALES.map((locale) => locale.id)).size).toBe(LOCALES.length);
    expect(localeById(DEFAULT_LOCALE_ID)?.country).toBe("GB");
    for (const locale of LOCALES) {
      expect(() => new Intl.DateTimeFormat("en", { timeZone: locale.timezone })).not.toThrow();
      expect(Intl.getCanonicalLocales(locale.id)).toEqual([locale.id]);
      expect(locale.languages[0]).toBe(locale.id);
      expect(locale.country).toMatch(/^[A-Z]{2}$/);
    }
  });
});
