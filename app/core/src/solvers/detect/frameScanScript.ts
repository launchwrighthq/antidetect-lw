// The detector script of spec 2.3 step 3. It runs in the isolated world of one
// frame, so the page sees no call and no page global is readable. It reads the
// widget attributes of 2.4 and the recipe matches from the DOM. Boxes are in
// the viewport of that frame. Each string from the page is cut to 2048 chars.
//
// The Cloudflare challenge page sets window._cf_chl_opt in an inline script.
// The isolated world cannot read that global, so the script looks for the name
// in the inline script text, or for the challenge orchestrate script.

import type { SiteRecipe } from "./recipes.ts";

const SOURCE = `(input) => {
  const text = (value) => (typeof value === "string" && value !== "" ? value.slice(0, 2048) : undefined);
  const boxOf = (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  };
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return false;
    return typeof el.checkVisibility === "function" ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : true;
  };
  const widgets = (selector, names) => [...document.querySelectorAll(selector)].map((el) => {
    const out = {};
    for (const [key, name] of Object.entries(names)) {
      const value = text(el.getAttribute(name));
      if (value !== undefined) out[key] = value;
    }
    return out;
  });
  const onHost = (host, hosts) => hosts.some((domain) => host === domain || host.endsWith("." + domain));
  const labelOf = (el) => (el.getAttribute("aria-label") || el.value || el.textContent || "").trim().toLowerCase();
  const below = (els, top) => els.find((el) => boxOf(el).y >= top - 1) || els[0];
  const scripts = [...document.scripts];
  const recipeHits = [];
  for (const img of [...document.images]) {
    if (!URL.canParse(img.src) || !shown(img)) continue;
    const url = new URL(img.src);
    const recipe = input.recipes.find((r) => onHost(url.hostname, r.hosts) && url.pathname.startsWith(r.imagePathPrefix));
    if (!recipe) continue;
    const scope = img.closest("form") || document;
    const image = boxOf(img);
    const fields = [...scope.querySelectorAll("input:not([type]), input[type=text], input[type=search], textarea")].filter(shown);
    const buttons = [...scope.querySelectorAll("button, [role=button], input[type=submit]")].filter(shown);
    const labels = recipe.submitLabels.map((label) => label.toLowerCase());
    const submit = buttons.find((el) => labels.includes(labelOf(el))) || buttons.find((el) => el.matches("button[type=submit], input[type=submit]"));
    const field = below(fields, image.y + image.height);
    const hit = { recipe: recipe.id, image };
    if (field) hit.field = boxOf(field);
    if (submit) hit.submit = boxOf(submit);
    recipeHits.push(hit);
  }
  const v3Keys = [];
  for (const script of scripts) {
    const match = /\\/recaptcha\\/(?:api|enterprise)\\.js\\?(?:[^#]*&)?render=([^&#]+)/.exec(script.src);
    if (match && match[1] !== "explicit") v3Keys.push(match[1].slice(0, 2048));
  }
  return {
    url: location.href,
    turnstile: widgets(".cf-turnstile", { sitekey: "data-sitekey", action: "data-action", cdata: "data-cdata" }),
    recaptcha: widgets(".g-recaptcha", { sitekey: "data-sitekey", s: "data-s", size: "data-size" }),
    hcaptcha: widgets(".h-captcha", { sitekey: "data-sitekey" }),
    cfChallenge: scripts.some((s) => (!s.src && s.textContent.includes("_cf_chl_opt")) || /\\/cdn-cgi\\/challenge-platform\\/.*\\/orchestrate\\/chl_/.test(s.src)),
    recaptchaV3Keys: v3Keys,
    awsWaf: document.querySelector("awswaf-captcha") !== null,
    geetest: [...document.querySelectorAll(".geetest_holder, .geetest_panel, .geetest_box, .geetest_captcha")].some(shown),
    images: recipeHits,
  };
}`;

export function frameScanScript(recipes: readonly SiteRecipe[]): string {
  const input = { recipes: recipes.map(({ id, hosts, imagePathPrefix, submitLabels }) => ({ id, hosts, imagePathPrefix, submitLabels })) };
  return `(${SOURCE})(${JSON.stringify(input)})`;
}
