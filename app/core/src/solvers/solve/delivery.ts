// Puts a provider answer on the page (2.8, D6). A token goes to the response
// fields and the widget callback through one main-world script. A Cloudflare
// clearance goes in as a cookie, then the tab reloads. An image answer is
// typed into the answer field with human key timing (D13).

import type { CookieInput } from "@antidetect/contracts";
import type { AnswerDelivery, Challenge, ProviderAnswer, SolverContext } from "../types.ts";
import { TOKEN_TARGETS, tokenDeliveryScript, type TokenDeliveryReport, type TokenTarget } from "./deliveryScripts.ts";
import { SOLVE_ERRORS, SolveStepError } from "./errors.ts";
import { boxCenter, humanClick, selectAllModifier } from "./humanSteps.ts";
import { hostFrameId, listFrames, readLoadState } from "./pageReads.ts";
import { checkSuccess, readImageForm, rememberImageSource, rememberPageMark } from "./success.ts";

// The pause between the typed answer and the submit click, in ms.
const SUBMIT_PAUSE_MIN_MS = 300;
const SUBMIT_PAUSE_SPREAD_MS = 500;

function required(value: string | undefined, field: string, challenge: Challenge): string {
  if (value === undefined || value === "") {
    throw new SolveStepError(SOLVE_ERRORS.answerMissing, `the provider answer for the ${challenge.kind} challenge on ${challenge.host} has no ${field}`);
  }
  return value;
}

function isReport(value: unknown): value is TokenDeliveryReport {
  return typeof value === "object" && value !== null && typeof (value as { fields?: unknown }).fields === "number";
}

async function deliverWidgetToken(challenge: Challenge, target: TokenTarget, token: string, ctx: SolverContext): Promise<void> {
  // Arkose nests its frames, so its page-wide fields are read in the top frame.
  const frameId = target.pageWide ? undefined : hostFrameId(await listFrames(ctx), challenge.frameId);
  const script = tokenDeliveryScript(target, token, challenge.siteKey);
  const result = await ctx.automation.evaluate(script, "main", frameId === undefined ? { tab: ctx.tabId } : { tab: ctx.tabId, frameId });
  if (!result.ok || !isReport(result.json)) {
    throw new Error(`the ${challenge.kind} delivery script on tab ${ctx.tabId} failed: ${result.ok ? "no report" : (result.error ?? "unknown error")}`);
  }
  const report = result.json;
  if (report.fields === 0 && (report.callback === "none" || report.callback === "missing")) {
    throw new SolveStepError(SOLVE_ERRORS.noAnswerField, `the ${challenge.kind} widget on ${challenge.host} has no response field and no callback`);
  }
  // The callback error text can echo the token, so the log names only the fact.
  const threw = report.threw === null ? "" : ", and the callback threw";
  ctx.log.info(`delivered a ${challenge.kind} token on ${challenge.host}: ${report.fields} fields, callback ${report.callback}${threw}`);
}

// Each answer cookie goes on the host and its subdomains; the tab then reloads.
async function deliverClearance(challenge: Challenge, answer: ProviderAnswer, ctx: SolverContext): Promise<void> {
  const cookies = answer.cookies ?? {};
  required(cookies.cf_clearance, "cookies.cf_clearance", challenge);
  const secure = new URL(challenge.pageUrl).protocol === "https:";
  const inputs: CookieInput[] = Object.entries(cookies).map(([name, value]) => ({
    name,
    value,
    domain: `.${challenge.host}`,
    path: "/",
    secure,
    httpOnly: true,
    sameSite: secure ? "None" : "Lax",
  }));
  const { results } = await ctx.automation.direct("setCookies", { cookies: inputs });
  const refused = results.filter((result) => !result.ok);
  if (refused.length > 0) {
    const reasons = refused.map((result) => `${result.name}: ${result.reason ?? "refused"}`).join(", ");
    throw new SolveStepError(SOLVE_ERRORS.cookieRefused, `setCookies refused the clearance for ${challenge.host} (${reasons})`);
  }
  if (answer.userAgent !== undefined && answer.userAgent !== ctx.userAgent) {
    ctx.log.warn(`the provider solved the challenge on ${challenge.host} with another user agent; the clearance may not pass`);
  }
  await ctx.automation.direct("goHistory", { action: "reload", tab: ctx.tabId });
}

async function deliverImageText(challenge: Challenge, text: string, ctx: SolverContext): Promise<void> {
  const form = await readImageForm(challenge, ctx);
  if (form === null || form.field === null) {
    throw new SolveStepError(SOLVE_ERRORS.noAnswerField, `the image challenge on ${challenge.host} has ${form === null ? "no image" : "no answer field"} at its box`);
  }
  rememberImageSource(challenge, form.src);
  await humanClick(ctx, boxCenter(form.field));
  await ctx.automation.keyboardPress("a", { tab: ctx.tabId, modifiers: [selectAllModifier(ctx.userAgent)] });
  await ctx.automation.keyboardType(text, { tab: ctx.tabId });
  if (!ctx.settings.submitImageCaptchas) return;
  if (form.submit === null) {
    ctx.log.warn(`the image challenge on ${challenge.host} has no submit button; the answer stays typed`);
    return;
  }
  await ctx.clock.sleep(SUBMIT_PAUSE_MIN_MS + ctx.random() * SUBMIT_PAUSE_SPREAD_MS, ctx.signal);
  await humanClick(ctx, boxCenter(form.submit));
}

export async function deliverToken(challenge: Challenge, answer: ProviderAnswer, ctx: SolverContext): Promise<void> {
  ctx.signal.throwIfAborted();
  const { navigationCount, url } = await readLoadState(ctx);
  rememberPageMark(challenge, { navigationCount, url });
  switch (challenge.kind) {
    case "turnstile":
      return deliverWidgetToken(challenge, TOKEN_TARGETS.turnstile, required(answer.token, "token", challenge), ctx);
    case "recaptcha-v2":
      return deliverWidgetToken(challenge, TOKEN_TARGETS["recaptcha-v2"], required(answer.gRecaptchaResponse ?? answer.token, "gRecaptchaResponse", challenge), ctx);
    case "arkose":
      return deliverWidgetToken(challenge, TOKEN_TARGETS.arkose, required(answer.token, "token", challenge), ctx);
    case "cloudflare-challenge":
      return deliverClearance(challenge, answer, ctx);
    case "image-text":
      return deliverImageText(challenge, required(answer.text, "text", challenge), ctx);
    default:
      throw new SolveStepError(SOLVE_ERRORS.kindNotDeliverable, `no delivery path for the ${challenge.kind} kind`);
  }
}

export const answerDelivery: AnswerDelivery = {
  deliverToken,
  checkSuccess: (challenge, ctx) => checkSuccess(challenge, ctx),
};
