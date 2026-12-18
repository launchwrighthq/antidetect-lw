// The HTTP shapes of the cookie routes, shared by the core and the UI
// (cookie-import-export spec 2.8, 2.9). No shape holds a cookie value.

import type { CookieFileFormat } from "./cookieFileTypes.ts";
import type { CookieImportMode, CookieImportReport } from "./cookieImportPlan.ts";

export interface PendingCookieImport {
  id: string;
  createdAt: string;
  format: CookieFileFormat;
  mode: CookieImportMode;
  ready: number;
  skipped: number;
}

// count and domains (the top 10 sites) are present for a running profile only.
export interface CookieState {
  running: boolean;
  count?: number;
  domains?: { domain: string; count: number }[];
  pending: PendingCookieImport | null;
  lastImport: CookieImportReport | null;
}

export interface CookieExportRequest {
  format: CookieFileFormat;
  domains?: string[];
}

// The cookies a Netscape export leaves out, and the count whose SameSite it
// cannot keep. The header X-Cookie-Export-Left-Out carries it as JSON.
export interface CookieExportLeftOut {
  partitioned: number;
  unrepresentable: number;
  sameSiteLost: number;
}
