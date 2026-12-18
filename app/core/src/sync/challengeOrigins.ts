// The origins of the challenge frames that stop a follower (window-synchronizer
// spec 2.8, D9). A "*." host matches every subdomain. A path matches its
// prefix, as the reCAPTCHA frames load under www.google.com/recaptcha.

export const CHALLENGE_ORIGINS: readonly string[] = [
  "https://challenges.cloudflare.com",
  "https://*.hcaptcha.com",
  "https://www.google.com/recaptcha",
  "https://www.recaptcha.net",
  "https://*.arkoselabs.com",
  "https://geo.captcha-delivery.com",
];

interface OriginRule {
  protocol: string;
  host: string;
  wildcard: boolean;
  pathPrefix: string;
}

function ruleOf(entry: string): OriginRule {
  const match = /^(https?:)\/\/(\*\.)?([^/]+)(\/.*)?$/.exec(entry);
  if (!match) throw new Error(`challenge origin ${entry} is not scheme://host[/path]`);
  const [, protocol = "", star, host = "", path] = match;
  return { protocol, host, wildcard: star !== undefined, pathPrefix: path ?? "" };
}

const RULES: readonly OriginRule[] = CHALLENGE_ORIGINS.map(ruleOf);

function matches(rule: OriginRule, url: URL): boolean {
  if (url.protocol !== rule.protocol) return false;
  const hostOk = rule.wildcard ? url.hostname.endsWith(`.${rule.host}`) : url.hostname === rule.host;
  return hostOk && url.pathname.startsWith(rule.pathPrefix);
}

export function isChallengeUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    // about:blank, a data: URL and an empty frame URL name no challenge origin.
    return false;
  }
  return RULES.some((rule) => matches(rule, parsed));
}
