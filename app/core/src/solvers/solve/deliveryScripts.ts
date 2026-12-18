// The token delivery script of 2.8. It runs in the main world, since a widget
// callback is a page function. It fills the response fields, then calls the
// callback once with the token: the global named in data-callback of the
// widget, or for reCAPTCHA the callback in ___grecaptcha_cfg.clients.

import { scriptWithArgs, TURNSTILE_FIELD_SELECTOR } from "./readScripts.ts";

export interface TokenTarget {
  // The widget element, such as .cf-turnstile.
  widgetSelector: string;
  // The attribute of the widget that holds the site key.
  keyAttribute: string;
  fieldSelector: string;
  // true fills the fields of the whole page, false those of the widget's form.
  pageWide: boolean;
  recaptchaRegistry: boolean;
}

export const TOKEN_TARGETS = {
  turnstile: {
    widgetSelector: ".cf-turnstile, [data-sitekey]",
    keyAttribute: "data-sitekey",
    fieldSelector: TURNSTILE_FIELD_SELECTOR,
    pageWide: false,
    recaptchaRegistry: false,
  },
  "recaptcha-v2": {
    widgetSelector: ".g-recaptcha, [data-sitekey]",
    keyAttribute: "data-sitekey",
    fieldSelector: 'textarea#g-recaptcha-response, textarea[name="g-recaptcha-response"]',
    pageWide: false,
    recaptchaRegistry: true,
  },
  arkose: {
    widgetSelector: "[data-pkey], #FunCaptcha, #arkose",
    keyAttribute: "data-pkey",
    fieldSelector: 'input[name="fc-token"], #FunCaptcha-Token, #verification-token',
    pageWide: true,
    recaptchaRegistry: false,
  },
} satisfies Record<string, TokenTarget>;

// What the script did: the fields it filled, where the callback came from
// ("missing" when data-callback names no function), and the callback's error.
export interface TokenDeliveryReport {
  fields: number;
  callback: "data-callback" | "registry" | "missing" | "none";
  threw: string | null;
}

export function tokenDeliveryScript(target: TokenTarget, token: string, siteKey: string | undefined): string {
  return scriptWithArgs(
    { ...target, token, siteKey: siteKey ?? null },
    `const lookup = (name) => name.split(".").reduce((node, key) => (node == null ? undefined : node[key]), window);
const widgets = Array.from(document.querySelectorAll(args.widgetSelector));
const widget = widgets.find((node) => args.siteKey !== null && node.getAttribute(args.keyAttribute) === args.siteKey) || widgets[0] || null;
const form = widget === null ? null : widget.closest("form");
let fields = Array.from((args.pageWide || form === null ? document : form).querySelectorAll(args.fieldSelector));
if (fields.length === 0) fields = Array.from(document.querySelectorAll(args.fieldSelector));
for (const field of fields) {
  field.value = args.token;
  field.dispatchEvent(new Event("input", { bubbles: true }));
  field.dispatchEvent(new Event("change", { bubbles: true }));
}
const fromRegistry = () => {
  const config = window.___grecaptcha_cfg;
  if (!config || !config.clients) return null;
  const seen = new Set();
  const search = (node, depth) => {
    if (node === null || typeof node !== "object" || depth > 5 || seen.has(node) || node instanceof Node) return null;
    seen.add(node);
    if ("callback" in node && (node.sitekey === undefined || args.siteKey === null || node.sitekey === args.siteKey)) {
      const found = typeof node.callback === "string" ? lookup(node.callback) : node.callback;
      if (typeof found === "function") return found;
    }
    for (const key of Object.keys(node)) {
      const found = search(node[key], depth + 1);
      if (found !== null) return found;
    }
    return null;
  };
  for (const id of Object.keys(config.clients)) {
    const found = search(config.clients[id], 0);
    if (found !== null) return found;
  }
  return null;
};
let callback = null;
let source = "none";
const named = widget === null ? null : widget.getAttribute("data-callback");
if (named) {
  const found = lookup(named);
  if (typeof found === "function") { callback = found; source = "data-callback"; } else source = "missing";
}
if (callback === null && args.recaptchaRegistry) {
  const found = fromRegistry();
  if (found !== null) { callback = found; source = "registry"; }
}
let threw = null;
if (callback !== null) {
  try { callback(args.token); } catch (error) { threw = String(error && error.message ? error.message : error); }
}
return { fields: fields.length, callback: source, threw };`,
  );
}
