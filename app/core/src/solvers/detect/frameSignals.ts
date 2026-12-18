// The child-frame signals of spec 2.4: the captcha kind, the site key and the
// options that a widget frame URL carries. A rule reads the URL only, so the
// detector needs no script in a cross-origin captcha frame.

import type { SolverKind } from "@antidetect/contracts";
import type { ChallengeOptions } from "../types.ts";

// "widget" is the frame a person answers; "grid" is a follow-up frame, such as
// the reCAPTCHA image grid, that only qualifies a widget.
export type FrameRole = "widget" | "grid";

export interface FrameSignal {
  kind: SolverKind;
  role: FrameRole;
  siteKey?: string;
  options: ChallengeOptions;
}

interface SignalRule {
  kind: SolverKind;
  matches(url: URL): boolean;
  read(url: URL): Omit<FrameSignal, "kind">;
}

// A Turnstile site key: 0x4AAAAAAA... for a real one, 1x, 2x or 3x for the test keys.
const TURNSTILE_KEY = /^[0-3]x[0-9A-Za-z_-]{20,}$/;
const RECAPTCHA_HOSTS = ["www.google.com", "www.recaptcha.net", "recaptcha.net"];
const RECAPTCHA_FRAME = /^\/recaptcha\/(api2|enterprise)\/(anchor|bframe)$/;
const UUID_SEGMENT = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i;

function onHost(url: URL, domain: string): boolean {
  return url.hostname === domain || url.hostname.endsWith(`.${domain}`);
}

// A URL fragment in query form, as hCaptcha and Arkose write it.
function fragmentParams(url: URL): URLSearchParams {
  return new URLSearchParams(url.hash.replace(/^#/, ""));
}

function param(url: URL, name: string): string | undefined {
  const value = url.searchParams.get(name) ?? fragmentParams(url).get(name);
  return value === null || value === "" ? undefined : value;
}

function withKey(siteKey: string | undefined, role: FrameRole, options: ChallengeOptions = {}): Omit<FrameSignal, "kind"> {
  return siteKey === undefined ? { role, options } : { role, siteKey, options };
}

function arkoseKey(url: URL): string | undefined {
  const segments = url.pathname.split("/").filter(Boolean);
  const v2 = segments.indexOf("v2");
  if (v2 !== -1 && segments[v2 + 1] !== undefined) return segments[v2 + 1];
  return param(url, "pk") ?? segments.find((segment) => UUID_SEGMENT.test(segment));
}

export const FRAME_SIGNALS: readonly SignalRule[] = [
  {
    kind: "turnstile",
    matches: (url) => url.hostname === "challenges.cloudflare.com" && url.pathname.includes("/turnstile/"),
    read: (url) => withKey(url.pathname.split("/").find((segment) => TURNSTILE_KEY.test(segment)), "widget"),
  },
  {
    kind: "recaptcha-v2",
    matches: (url) => RECAPTCHA_HOSTS.includes(url.hostname) && RECAPTCHA_FRAME.test(url.pathname),
    read: (url) => {
      const [, flavour, frame] = RECAPTCHA_FRAME.exec(url.pathname) ?? [];
      const options = { invisible: url.searchParams.get("size") === "invisible", enterprise: flavour === "enterprise" };
      return withKey(param(url, "k"), frame === "bframe" ? "grid" : "widget", options);
    },
  },
  {
    kind: "hcaptcha",
    matches: (url) => onHost(url, "hcaptcha.com"),
    read: (url) => {
      const frame = param(url, "frame");
      if (frame === "checkbox-invisible") return withKey(param(url, "sitekey"), "widget", { invisible: true });
      return withKey(param(url, "sitekey"), frame === undefined || frame === "checkbox" ? "widget" : "grid");
    },
  },
  {
    kind: "arkose",
    matches: (url) => onHost(url, "arkoselabs.com"),
    read: (url) => {
      const blob = param(url, "data[blob]");
      return withKey(arkoseKey(url), "widget", blob === undefined ? { arkoseSubdomain: url.hostname } : { arkoseSubdomain: url.hostname, arkoseBlob: blob });
    },
  },
  {
    kind: "datadome",
    matches: (url) => url.hostname === "geo.captcha-delivery.com",
    read: () => ({ role: "widget", options: {} }),
  },
];

// The signal of a frame URL, or undefined for a frame that is no captcha.
export function frameSignal(rawUrl: string): FrameSignal | undefined {
  if (!URL.canParse(rawUrl)) return undefined;
  const url = new URL(rawUrl);
  const rule = FRAME_SIGNALS.find((candidate) => candidate.matches(url));
  return rule === undefined ? undefined : { kind: rule.kind, ...rule.read(url) };
}
