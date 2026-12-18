// Parses the domain of a domain proxy rule (tab-and-domain-proxy spec 2.2). The URL parser does
// the case, the punycode and the IP address forms, so a saved domain has the form of a request host.

export type RuleDomainResult = { ok: true; domain: string } | { ok: false; error: string };

const HOST_LABEL = /^[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?$/;
const DOMAIN_MAX_LENGTH = 253;

export function isIpLiteral(host: string): boolean {
  return host.includes(":") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
}

// The error never repeats the input: a person can paste a proxy line with its login here.
function refuse(reason: string): RuleDomainResult {
  return { ok: false, error: `This is not a domain: ${reason}. Use a name such as example.com.` };
}

// A URL gives its host. A leading "*." goes, because a domain covers its subdomains anyway.
export function normalizeRuleDomain(text: string): RuleDomainResult {
  const input = text.trim();
  if (input.length === 0) return refuse("it is empty");
  const isUrl = /^[a-z][a-z0-9+.-]*:\/\//i.test(input);
  if (/\s|@/.test(input)) return refuse("it holds a space or an @");
  if (!isUrl && /[/?#\\]/.test(input)) return refuse("it holds a path with no scheme");
  const rest = isUrl ? input.slice(input.indexOf("://") + 3) : input;
  const authority = rest.split(/[/?#]/, 1)[0]!.replace(/^\*\./, "");
  const bareIpv6 = !authority.startsWith("[") && authority.split(":").length > 2;
  if (!bareIpv6 && /:\d*$/.test(authority.replace(/^\[.*\]/, ""))) return refuse("it names a port");
  let host: string;
  try {
    host = new URL(`http://${bareIpv6 ? `[${authority}]` : authority}/`).hostname;
  } catch {
    return refuse("the host does not parse");
  }
  const domain = host.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (isIpLiteral(domain)) return { ok: true, domain };
  if (domain.length === 0 || domain.length > DOMAIN_MAX_LENGTH || !domain.split(".").every((label) => HOST_LABEL.test(label))) {
    return refuse("the host does not parse");
  }
  return { ok: true, domain };
}
