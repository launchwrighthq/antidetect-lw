// The profile locale (spec D41): the main language and region setting of a
// profile. One entry fixes navigator.languages, the Accept-Language header, the
// Intl locale, the first day of the week, and the default time zone and
// location (the capital). The Advanced section can override the time zone and
// the location separately.

export interface Locale {
  // BCP 47 tag, the Intl locale.
  id: string;
  label: string;
  // ISO 3166-1 alpha-2, compared with the proxy exit country.
  country: string;
  // navigator.languages and the Accept-Language list, most preferred first.
  languages: string[];
  timezone: string;
  geo: { lat: number; lon: number };
  // 0 = Sunday, 1 = Monday, 6 = Saturday (the Intl week info of the locale).
  firstDayOfWeek: number;
}

export const DEFAULT_LOCALE_ID = "en-GB";

export const LOCALES: readonly Locale[] = [
  { id: "en-GB", label: "English (United Kingdom)", country: "GB", languages: ["en-GB", "en"], timezone: "Europe/London", geo: { lat: 51.5072, lon: -0.1276 }, firstDayOfWeek: 1 },
  { id: "en-US", label: "English (United States)", country: "US", languages: ["en-US", "en"], timezone: "America/New_York", geo: { lat: 40.7128, lon: -74.006 }, firstDayOfWeek: 0 },
  { id: "en-CA", label: "English (Canada)", country: "CA", languages: ["en-CA", "en", "fr-CA"], timezone: "America/Toronto", geo: { lat: 43.6532, lon: -79.3832 }, firstDayOfWeek: 0 },
  { id: "en-AU", label: "English (Australia)", country: "AU", languages: ["en-AU", "en"], timezone: "Australia/Sydney", geo: { lat: -33.8688, lon: 151.2093 }, firstDayOfWeek: 1 },
  { id: "en-IE", label: "English (Ireland)", country: "IE", languages: ["en-IE", "en"], timezone: "Europe/Dublin", geo: { lat: 53.3498, lon: -6.2603 }, firstDayOfWeek: 1 },
  { id: "en-IN", label: "English (India)", country: "IN", languages: ["en-IN", "en", "hi"], timezone: "Asia/Kolkata", geo: { lat: 28.6139, lon: 77.209 }, firstDayOfWeek: 0 },
  { id: "de-DE", label: "German (Germany)", country: "DE", languages: ["de-DE", "de", "en-US", "en"], timezone: "Europe/Berlin", geo: { lat: 52.52, lon: 13.405 }, firstDayOfWeek: 1 },
  { id: "de-AT", label: "German (Austria)", country: "AT", languages: ["de-AT", "de", "en-US", "en"], timezone: "Europe/Vienna", geo: { lat: 48.2082, lon: 16.3738 }, firstDayOfWeek: 1 },
  { id: "de-CH", label: "German (Switzerland)", country: "CH", languages: ["de-CH", "de", "en-US", "en"], timezone: "Europe/Zurich", geo: { lat: 47.3769, lon: 8.5417 }, firstDayOfWeek: 1 },
  { id: "fr-FR", label: "French (France)", country: "FR", languages: ["fr-FR", "fr", "en-US", "en"], timezone: "Europe/Paris", geo: { lat: 48.8566, lon: 2.3522 }, firstDayOfWeek: 1 },
  { id: "fr-BE", label: "French (Belgium)", country: "BE", languages: ["fr-BE", "fr", "nl", "en"], timezone: "Europe/Brussels", geo: { lat: 50.8503, lon: 4.3517 }, firstDayOfWeek: 1 },
  { id: "nl-NL", label: "Dutch (Netherlands)", country: "NL", languages: ["nl-NL", "nl", "en-US", "en"], timezone: "Europe/Amsterdam", geo: { lat: 52.3676, lon: 4.9041 }, firstDayOfWeek: 1 },
  { id: "es-ES", label: "Spanish (Spain)", country: "ES", languages: ["es-ES", "es", "en-US", "en"], timezone: "Europe/Madrid", geo: { lat: 40.4168, lon: -3.7038 }, firstDayOfWeek: 1 },
  { id: "es-MX", label: "Spanish (Mexico)", country: "MX", languages: ["es-MX", "es", "en-US", "en"], timezone: "America/Mexico_City", geo: { lat: 19.4326, lon: -99.1332 }, firstDayOfWeek: 0 },
  { id: "es-AR", label: "Spanish (Argentina)", country: "AR", languages: ["es-AR", "es", "en-US", "en"], timezone: "America/Argentina/Buenos_Aires", geo: { lat: -34.6037, lon: -58.3816 }, firstDayOfWeek: 1 },
  { id: "pt-BR", label: "Portuguese (Brazil)", country: "BR", languages: ["pt-BR", "pt", "en-US", "en"], timezone: "America/Sao_Paulo", geo: { lat: -23.5505, lon: -46.6333 }, firstDayOfWeek: 0 },
  { id: "pt-PT", label: "Portuguese (Portugal)", country: "PT", languages: ["pt-PT", "pt", "en-US", "en"], timezone: "Europe/Lisbon", geo: { lat: 38.7223, lon: -9.1393 }, firstDayOfWeek: 1 },
  { id: "it-IT", label: "Italian (Italy)", country: "IT", languages: ["it-IT", "it", "en-US", "en"], timezone: "Europe/Rome", geo: { lat: 41.9028, lon: 12.4964 }, firstDayOfWeek: 1 },
  { id: "pl-PL", label: "Polish (Poland)", country: "PL", languages: ["pl-PL", "pl", "en-US", "en"], timezone: "Europe/Warsaw", geo: { lat: 52.2297, lon: 21.0122 }, firstDayOfWeek: 1 },
  { id: "uk-UA", label: "Ukrainian (Ukraine)", country: "UA", languages: ["uk-UA", "uk", "en-US", "en"], timezone: "Europe/Kyiv", geo: { lat: 50.4501, lon: 30.5234 }, firstDayOfWeek: 1 },
  { id: "cs-CZ", label: "Czech (Czechia)", country: "CZ", languages: ["cs-CZ", "cs", "en-US", "en"], timezone: "Europe/Prague", geo: { lat: 50.0755, lon: 14.4378 }, firstDayOfWeek: 1 },
  { id: "ro-RO", label: "Romanian (Romania)", country: "RO", languages: ["ro-RO", "ro", "en-US", "en"], timezone: "Europe/Bucharest", geo: { lat: 44.4268, lon: 26.1025 }, firstDayOfWeek: 1 },
  { id: "sv-SE", label: "Swedish (Sweden)", country: "SE", languages: ["sv-SE", "sv", "en-US", "en"], timezone: "Europe/Stockholm", geo: { lat: 59.3293, lon: 18.0686 }, firstDayOfWeek: 1 },
  { id: "da-DK", label: "Danish (Denmark)", country: "DK", languages: ["da-DK", "da", "en-US", "en"], timezone: "Europe/Copenhagen", geo: { lat: 55.6761, lon: 12.5683 }, firstDayOfWeek: 1 },
  { id: "nb-NO", label: "Norwegian (Norway)", country: "NO", languages: ["nb-NO", "nb", "no", "en-US", "en"], timezone: "Europe/Oslo", geo: { lat: 59.9139, lon: 10.7522 }, firstDayOfWeek: 1 },
  { id: "fi-FI", label: "Finnish (Finland)", country: "FI", languages: ["fi-FI", "fi", "en-US", "en"], timezone: "Europe/Helsinki", geo: { lat: 60.1699, lon: 24.9384 }, firstDayOfWeek: 1 },
  { id: "el-GR", label: "Greek (Greece)", country: "GR", languages: ["el-GR", "el", "en-US", "en"], timezone: "Europe/Athens", geo: { lat: 37.9838, lon: 23.7275 }, firstDayOfWeek: 1 },
  { id: "tr-TR", label: "Turkish (Turkey)", country: "TR", languages: ["tr-TR", "tr", "en-US", "en"], timezone: "Europe/Istanbul", geo: { lat: 41.0082, lon: 28.9784 }, firstDayOfWeek: 1 },
  { id: "ja-JP", label: "Japanese (Japan)", country: "JP", languages: ["ja-JP", "ja", "en-US", "en"], timezone: "Asia/Tokyo", geo: { lat: 35.6762, lon: 139.6503 }, firstDayOfWeek: 0 },
  { id: "ko-KR", label: "Korean (South Korea)", country: "KR", languages: ["ko-KR", "ko", "en-US", "en"], timezone: "Asia/Seoul", geo: { lat: 37.5665, lon: 126.978 }, firstDayOfWeek: 0 },
  { id: "zh-TW", label: "Chinese (Taiwan)", country: "TW", languages: ["zh-TW", "zh", "en-US", "en"], timezone: "Asia/Taipei", geo: { lat: 25.033, lon: 121.5654 }, firstDayOfWeek: 0 },
  { id: "id-ID", label: "Indonesian (Indonesia)", country: "ID", languages: ["id-ID", "id", "en-US", "en"], timezone: "Asia/Jakarta", geo: { lat: -6.2088, lon: 106.8456 }, firstDayOfWeek: 0 },
  { id: "vi-VN", label: "Vietnamese (Vietnam)", country: "VN", languages: ["vi-VN", "vi", "en-US", "en"], timezone: "Asia/Ho_Chi_Minh", geo: { lat: 10.8231, lon: 106.6297 }, firstDayOfWeek: 1 },
  { id: "th-TH", label: "Thai (Thailand)", country: "TH", languages: ["th-TH", "th", "en-US", "en"], timezone: "Asia/Bangkok", geo: { lat: 13.7563, lon: 100.5018 }, firstDayOfWeek: 0 },
  { id: "ar-AE", label: "Arabic (United Arab Emirates)", country: "AE", languages: ["ar-AE", "ar", "en-US", "en"], timezone: "Asia/Dubai", geo: { lat: 25.2048, lon: 55.2708 }, firstDayOfWeek: 1 },
  { id: "he-IL", label: "Hebrew (Israel)", country: "IL", languages: ["he-IL", "he", "en-US", "en"], timezone: "Asia/Jerusalem", geo: { lat: 32.0853, lon: 34.7818 }, firstDayOfWeek: 0 },
  { id: "en-ZA", label: "English (South Africa)", country: "ZA", languages: ["en-ZA", "en", "af"], timezone: "Africa/Johannesburg", geo: { lat: -26.2041, lon: 28.0473 }, firstDayOfWeek: 0 },
];

export function localeById(id: string): Locale | null {
  return LOCALES.find((locale) => locale.id === id) ?? null;
}

// The connection type and the risk flags of an exit IP, merged from several
// free public lookups (spec D42). A null flag means no source answered it.
export interface IpIntel {
  ip: string;
  country: string | null;
  region: string | null;
  city: string | null;
  isp: string | null;
  org: string | null;
  asn: string | null;
  connection: "residential" | "mobile" | "datacenter" | "unknown";
  vpn: boolean | null;
  proxy: boolean | null;
  tor: boolean | null;
  hosting: boolean | null;
  // The exit coordinates from the first source that gives them. Absent when no
  // source answered with a location.
  geo?: { lat: number; lon: number };
  sources: { name: string; ok: boolean; note?: string }[];
  checkedAt: string;
}
