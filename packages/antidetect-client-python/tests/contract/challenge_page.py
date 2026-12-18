"""The fake engine page with a Turnstile-like widget (engine/fake-engine/src/pageModel.ts).

A click on the widget fills its hidden response input with CHALLENGE_TOKEN. The widget title holds
a single quote, so QUOTED_SELECTOR holds both quote kinds.
"""

CHALLENGE_URL = "https://example.com/challenge"
CHALLENGE_TOKEN = "fake-challenge-token"
TOKEN_INPUT = "input[name=cf-turnstile-response]"
QUOTED_SELECTOR = "div[title=\"Cloudflare's challenge\"]"
# The centre of the widget box { x: 16, y: 216, width: 300, height: 65 }.
WIDGET_CENTER = (166.0, 248.5)
