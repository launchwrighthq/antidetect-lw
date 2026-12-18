// The fake engine page with a Turnstile-like widget (engine/fake-engine/src/pageModel.ts). A click
// on the widget fills its hidden response input with CHALLENGE_TOKEN. The widget title holds a
// single quote, so QUOTED_SELECTOR holds both quote kinds.

export const CHALLENGE_URL = "https://example.com/challenge";
export const CHALLENGE_TOKEN = "fake-challenge-token";
export const TOKEN_INPUT = "input[name=cf-turnstile-response]";
export const QUOTED_SELECTOR = "div[title=\"Cloudflare's challenge\"]";
// The centre of the widget box { x: 16, y: 216, width: 300, height: 65 }.
export const WIDGET_CENTER: readonly [number, number] = [166.0, 248.5];
