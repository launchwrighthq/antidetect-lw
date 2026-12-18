// Cookie file texts for the core cookie tests. Every value starts with
// TEST_VALUE, so a scan for it finds any copy of a value.

export const TEST_VALUE = "cookie-test-value-9b4f2e";

const DAY = 86_400;

export interface FileCookie {
  name: string;
  domain: string;
  value?: string;
  path?: string;
  secure?: boolean;
  httpOnly?: boolean;
  hostOnly?: boolean;
  sameSite?: string;
  // Days from now; negative is expired. Absent is a session cookie.
  days?: number;
  partitionKey?: { topLevelSite: string; hasCrossSiteAncestor: boolean };
}

export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

// The JSON array of the common extension shape.
export function jsonFile(cookies: FileCookie[]): string {
  return JSON.stringify(
    cookies.map((cookie) => ({
      name: cookie.name,
      value: cookie.value ?? `${TEST_VALUE}-${cookie.name}`,
      domain: cookie.domain,
      hostOnly: cookie.hostOnly ?? !cookie.domain.startsWith("."),
      path: cookie.path ?? "/",
      secure: cookie.secure ?? false,
      httpOnly: cookie.httpOnly ?? false,
      sameSite: cookie.sameSite ?? "lax",
      ...(cookie.days === undefined ? { session: true } : { session: false, expirationDate: nowSeconds() + cookie.days * DAY }),
      ...(cookie.partitionKey ? { partitionKey: cookie.partitionKey } : {}),
    })),
  );
}

export function manyCookies(count: number, domain: string): FileCookie[] {
  return Array.from({ length: count }, (_, index) => ({ name: `c${index}`, domain, days: 30 }));
}
