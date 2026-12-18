# Vision captcha solver

Date: 2026-12-06
Status: implemented - `app/core/src/solvers/vision/` holds the solvers, landed as `feat(solvers): solve hCaptcha with Claude and OpenAI vision models` with one later fix; audit 14 of 14 on 2026-12-07.

No createTask provider of the captcha solvers spec serves hCaptcha today, and some sign-in pages show
an invisible hCaptcha. A person solves each one by hand. This spec adds a solver that reads the
challenge with a vision model and answers it with the engine's human input. It delivers:

1. **Two vision solvers in the chain.** "Claude vision" and "OpenAI vision" rows on the Solvers
   tab, each with its own API key, Test button and enabled switch. They solve hCaptcha.
2. **Detection of the invisible hCaptcha.** The watcher sees an hCaptcha whose widget frame is
   hidden while its challenge frame shows, as on some sign-in pages.
3. **A round driver.** The solver screenshots the challenge frame, asks the model for clicks or
   drags, acts with human input, submits, and repeats until hCaptcha gives a token or fails.

## 1. Scope and current behavior

### 1.1 What the user asked

The owner asked for a solver that uses Anthropic and OpenAI API keys and drives the puzzle, with
a quick test first. The solver joins the Solvers tab, with entry of its API keys. Several model
vendors can serve at the same time: one key per vendor, both in the chain.

### 1.2 Acting accounts

- The Anthropic and OpenAI API keys belong to the operator. They live in the secret store under
  `solver-key/claude-vision` and `solver-key/openai-vision`. No key is set when this spec
  starts, so the live cases wait for the operator to set one.
- The live hCaptcha cases use the public demo page `https://accounts.hcaptcha.com/demo` in a
  throwaway profile.

### 1.3 Current implementation (before this spec)

| Area | Implemented | Gap |
|---|---|---|
| Detection | `detect/frameSignals.ts` reads hCaptcha frames; `detect/detector.ts` keeps visible widgets. | `frame=checkbox-invisible` read as a grid, and only a reCAPTCHA grid qualified an invisible widget. Fixed on a separate branch, not landed. |
| Solvers | Built-in (Turnstile, Cloudflare page, reCAPTCHA checkbox) and four createTask providers (`providers/registry.ts`). | None takes `hcaptcha`; `SOLVABLE_KINDS` leaves it out. |
| Keys | `SolverKeys` holds one key per `ProviderId`; `PUT /api/solver-keys/:provider`. | No vision provider ids. |
| Test | `testProvider` returns a balance from `getBalance`. | A model API has no balance call. |
| Input | `AutomationClient.clickAt`, `mouseMove`, `dragBetween`, `screenshot({frameId})`; `solve/humanSteps.ts`. | Nothing drives a multi-round image challenge. |
| UI | `app/ui/src/screens/Solvers.tsx` and `solvers/SolverOrder.tsx` list the chain rows. | No vision rows. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| `2026-12-02-captcha-solvers.md` 1.5, hCaptcha bullet | Replaced: version 2 solves hCaptcha with the vision solvers (D1). |
| `2026-12-02-captcha-solvers.md` D7 | hCaptcha moves from "detected and logged" to solvable. The other unsupported kinds stay. |
| `2026-12-02-captcha-solvers.md` 2.4, invisible widget rule | An invisible hCaptcha counts while its challenge frame shows, as an invisible reCAPTCHA does with its grid (D2). |
| `2026-12-02-captcha-solvers.md` 2.12, Test route | A vision solver answers Test with `balance: null` and no error (D7). |

### 1.5 Exclusions

- No other captcha kind for the vision solvers in this version: no reCAPTCHA grid, no Arkose game,
  no GeeTest. The driver is hCaptcha's.
- No token from a third party and no forged request. The answer goes through the page as clicks
  and drags of the engine's human input.
- No page screenshot leaves the machine. Only the challenge frame image goes to the model API.
- No more than one key per vendor.
- No local model in this version.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | Two new solver ids, `claude-vision` and `openai-vision`, each a `ProviderId` with one key, paid, kinds `["hcaptcha"]`, appended to the chain and enabled (2.2). | They reuse the key routes, the chain order, the daily cap and the Set key dialog. Two rows give a fallback when one vendor fails. | One "Vision" row with two key fields: needs a new dialog and a new chain rule. |
| D2 | `frame=checkbox-invisible` is a widget with `invisible: true`; an invisible widget counts while a visible grid frame of the same kind and site key shows (2.3). | A sign-in page with the invisible widget shows only the challenge frame. | Counting the hidden widget always: the solver would act on a page with no puzzle. |
| D3 | The driver works in rounds: settle, capture, ask the model, act, submit, then read the result (2.4). | hCaptcha shows two or more rounds per challenge, measured on 2026-12-06. | One model call for the whole challenge: the next round is not known yet. |
| D4 | The model gets two screenshots of the challenge frame taken 700 ms apart, and answers through structured output in frame pixels (2.5). | Objects fade in and out at fixed spots, measured on 2026-12-06; two frames show each object at least once. | One screenshot: a faded answer object was missed in the test of 2026-12-06. |
| D5 | Claude vision uses `claude-opus-5-5` through `@anthropic-ai/sdk`, adaptive thinking, effort `low`, with `fallbacks: "default"` (2.6). | The SDK is the documented client; `low` keeps a round within seconds. | A raw fetch client; a smaller model before L3 shows a need. |
| D6 | OpenAI vision uses the `openai` npm SDK and the current OpenAI flagship vision model, read from the OpenAI docs at build time and named with that date in 2.6. | The model list changes; a name from memory is a guess. | A fixed name from memory. |
| D7 | Test on a vision row lists the vendor's models with the key. Success answers `{ ok: true, balance: null }`; the row shows "Key works" (2.7). | A model API has no balance call; a models call costs nothing and proves the key. | A real image call on Test: it costs money. |
| D8 | The cost of a try is the sum of the model calls' token usage at the vendor's list price, rounded up to whole cents (2.6). | `solver_events.costCents` and the daily cap need a number. | 0: the cap would never count a vision solve. |

### 2.2 Solver ids, keys and settings (D1)

- `SOLVER_IDS` gains `claude-vision` and `openai-vision`; `PROVIDER_IDS` gains both. Labels:
  "Claude vision" and "OpenAI vision".
- `SOLVABLE_KINDS` gains `hcaptcha`. The Captcha types section drops "No solver yet" on hCaptcha.
- Stored settings whose chain lacks a new id get it appended, enabled, when the settings load. A
  PATCH that omits an id is still refused, as today.
- Keys go through the existing `PUT` and `DELETE /api/solver-keys/:provider`. The key test
  accepts up to 512 characters, as today (`SOLVER_KEY_MAX_LENGTH`). No route returns a key.
- A key error from the vendor (HTTP 401 or 403) marks the solver unavailable with the code
  `ERROR_KEY_DENIED_ACCESS`, as 2.5 of the earlier spec says. HTTP 429 maps to `ERROR_RATE_LIMIT`.
  HTTP 400 for an out-of-credit account maps to `ERROR_ZERO_BALANCE`.

### 2.3 Detection (D2)

| Frame URL fragment | Role | Options |
|---|---|---|
| `frame=checkbox` or none | widget | none |
| `frame=checkbox-invisible` | widget | `invisible: true` |
| `frame=challenge` | grid | none |

An invisible widget yields a challenge only while a visible grid frame of the same kind shows, and
the grid's site key, when it has one, equals the widget's. The challenge carries the widget frame
id and the site key. The checkbox widget of a visible hCaptcha still yields a challenge while it
shows.

A site key is a UUID, for example the public test key `10000000-ffff-ffff-ffff-000000000001`. Two
pages of one site can each carry their own key. Detection reads keys
from the frame; it has no list.

### 2.4 The round driver (D3)

One try of a vision solver on an `hcaptcha` challenge:

1. Find the challenge frame: the visible `frame=challenge` frame of the same `id` fragment as the
   widget, else the only visible hCaptcha challenge frame.
2. When no challenge frame shows and the widget is a visible checkbox, click the checkbox with
   `humanClick` and wait up to 8 s for a token or a challenge frame. A token ends the try as solved.
3. Each round: wait 1.2 s for the round to settle, take screenshot A of the challenge frame,
   wait 700 ms, take screenshot B. Ask the model (2.5).
4. Act on the answer in order: each click with `humanClick`, each drag with `dragBetween`, with a
   300 to 700 ms random pause between actions. Then click the submit point.
5. Poll every 500 ms for up to 6 s: a non-empty `h-captcha-response` (or `g-recaptcha-response`)
   field in the widget's owner frame is solved; a challenge frame that shows a new round starts
   the next round. A top-frame navigation after the first action is solved. A hidden challenge
   frame with an empty field waits 8 s more for a navigation, a token or a new round, and is
   then a failed try with `check_failed`. An OAuth Authorize page can clear the field and
   leave about 4 s after the frame closes.
6. Stop after 6 rounds with `too_many_rounds`, or at "Answer timeout" with `answer_timeout`.

A model answer of `{ "skip": true }` clicks the submit point with no action, which hCaptcha reads
as Skip, and counts as a round.

Points map from image pixels to page CSS pixels through the visible box: the frame box cut to
the viewport. The engine's frame screenshot holds only that box, measured on 2026-12-06 with a
frame box at y = -18. It holds the box at `pixels_per_css` bitmap pixels per CSS pixel
(`screenshot_method.cc`: page zoom times the device scale factor). The scale is image width over
visible box width, and image height over visible box height. Page x = visible box x + image x /
scale x; page y = visible box y + image y / scale y. The answer checks of 2.5 run in image
pixels. A frame with no part inside the viewport, or a mapped point outside it, fails the try
with `out_of_viewport`.

### 2.5 The model request (D4)

The request holds the two screenshots as PNG images (A then B) and one instruction. The
instruction says: the images are two moments of one hCaptcha challenge frame; objects fade in and
out at fixed spots; read the prompt text at the top; answer in the pixels of these images.

Structured output, the same JSON schema for both vendors:

```json
{
  "type": "object",
  "additionalProperties": false,
  "required": ["prompt", "actions", "submit", "skip"],
  "properties": {
    "prompt": { "type": "string" },
    "actions": {
      "type": "array",
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["type", "x", "y", "toX", "toY"],
        "properties": {
          "type": { "enum": ["click", "drag"] },
          "x": { "type": "number" }, "y": { "type": "number" },
          "toX": { "type": ["number", "null"] }, "toY": { "type": ["number", "null"] }
        }
      }
    },
    "submit": {
      "type": "object", "additionalProperties": false, "required": ["x", "y"],
      "properties": { "x": { "type": "number" }, "y": { "type": "number" } }
    },
    "skip": { "type": "boolean" }
  }
}
```

The driver refuses an answer with a point outside the image or a drag with no target, as a failed
round with `bad_answer`. The `prompt` field goes to the log line of the round, never the images.

### 2.6 The model clients (D5, D6, D8)

| Solver | Client | Model | Request |
|---|---|---|---|
| `claude-vision` | `@anthropic-ai/sdk` `messages.create` | `claude-opus-5-5` | Two base64 image blocks and a text block; `output_config.format` with the schema of 2.5; `output_config.effort: "low"`; beta `server-side-fallback-2026-07-01` with `fallbacks: "default"`; `max_tokens` 4096; 30 s timeout, `maxRetries` 0. |
| `openai-vision` | `openai` `responses.create` | `gpt-6.2-astra`, the flagship of the OpenAI models page read on 2026-12-06 (no dated snapshot listed); $8 per million input tokens, $40 per million output tokens | Two `input_image` parts with `detail: "original"` and the instruction; `text.format` `json_schema` with `strict: true` and the schema of 2.5; `reasoning.effort: "low"`; 30 s timeout, no retries. |

A Claude answer with `stop_reason: "refusal"` is a failed round with `model_refused`. The images
are at most 520 x 570 CSS px, 1040 x 1140 px at a scale of 2, under the limits of both vendors.
The model answers in image pixels, and the map of 2.4 scales them.
The cost per call is the usage tokens times the list price of the model: Claude Opus 5.5 is $4 per
million input tokens and $20 per million output tokens (skill price table cached 2026-11-03). The
OpenAI price comes from the OpenAI docs with its date.

### 2.7 The Solvers tab and Test (D1, D7)

The two rows show in the solver order like a provider row: name, kind chip "hCaptcha", key state,
"Set key", "Test" and the enabled switch. The balance cell shows "Key works" after a Test with
`balance: null`, and the vendor's error code after a failed Test. The Set key dialog is the
existing one. The help text of the tab names the two vendors and says that only the challenge
image goes to them.

`SolverTestResponse` becomes `{ ok: true; balance: SolverBalance | null } | { ok: false; ... }`.

### 2.8 Logging

Each round logs one line: the host, the round number, the model's `prompt` field, the action count
and the model time in ms. A line never holds a key or an image.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. No database migration: the chain fills from the defaults when settings load (2.2).
2. `app/core/package.json` gains `@anthropic-ai/sdk` and `openai` at exact versions.
3. An update of a running core stops every open profile, so the update waits until no profile
   runs.

### 3.2 Documentation

- The help text of the Solvers tab (2.7).
- `docs/specs/2026-12-02-captcha-solvers.md` 1.5 and D7 point to this spec.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Invisible hCaptcha detection | Fixture pages with `frame=checkbox-invisible`: no challenge while the challenge frame is hidden, one `hcaptcha` challenge with `invisible: true` while it shows. |
| Chain fill | Stored settings with the five old ids load with `claude-vision` and `openai-vision` appended and enabled. |
| Key routes | `PUT /api/solver-keys/claude-vision` stores a key; `GET /api/solvers` shows `keySet: true` and no value. |
| Test | A fake models endpoint answers 200: `{ ok: true, balance: null }`. It answers 401: `ERROR_KEY_DENIED_ACCESS`. |
| Round driver | A fake engine with a two-round challenge and a fake model: the clicks land at the visible box origin plus the image point over the scale, with x and y clipped at the viewport; a 2x screenshot maps to the same page points; the submit point is clicked; the filled response field ends the try as solved. |
| Drag | A fake model answer with a drag calls `dragBetween` with both mapped points. |
| Bad answer | A point outside the image fails the round with `bad_answer`. |
| Refusal and timeout | A refusal gives `model_refused`; a model call past 30 s gives `answer_timeout` or a failed round. |
| Cost | Fake usage of 2,000 input and 300 output tokens records `costCents` 2 for Claude ($0.014, rounded up). |
| UI | The Solvers tab test shows the two rows, "Key works" after a Test with `balance: null`. |

The gate is `ah config get harness.gateCommand`; this spec renders with `ah spec render`.

### 3.4 Live qualification

- **L1. Demo page with Claude vision.** A throwaway hidden profile on
  `https://accounts.hcaptcha.com/demo`, the checkbox clicked by the driver, solved by
  `claude-vision`. Evidence: a non-empty `h-captcha-response`, the round count and the time.
- **L2. Demo page with OpenAI vision.** The same with `claude-vision` off.
- **L3. Invisible hCaptcha.** A page with an invisible hCaptcha, with the watcher on. Evidence:
  the challenge clears with no hand solve, and the solve time stays under 60 s.

L1 and L2 need a key of each vendor.

### 3.5 Risks

- **Accuracy.** A model can misread a puzzle. The chain then moves to the next solver, and the
  operator still sees the challenge. hCaptcha may raise difficulty for a profile that fails often.
- **Latency.** A slow model round can let a sign-in step time out. Effort `low` and the 30 s call
  limit bound it; L3 measures it.
- **Cost.** Each round sends two images. The daily paid cap applies to both solvers.
- **Small viewport.** A challenge frame larger than the viewport loses its lower part, where the
  submit button sits. The image then has no submit button, and an answer point outside the image
  fails the round with `bad_answer`.
- **Data to a vendor.** Only the challenge frame image leaves the machine, never the page.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Should one vendor hold several keys that rotate? | One key per vendor (1.5). |
| Q2 | Should Claude vision use a smaller model to save cost? | `claude-opus-5-5` at effort `low` until L1 and L3 give accuracy and time. |

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: build a solver that uses Anthropic and OpenAI API keys and drives the puzzle, and add it to the Solvers tab with key entry. |
| A2 | The owner decided: agents build it end to end. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D2 | An invisible hCaptcha yields one challenge while its challenge frame shows, and none while it is hidden. | The detection fixture test of 3.3. | merged |
| D1 | `GET /api/solvers` lists "Claude vision" and "OpenAI vision" with kind `hcaptcha`, after the old chain, enabled, and a stored chain without them loads with them appended. | The chain fill and key route tests of 3.3. | merged |
| R1 | A key for each vision solver saves through the Set key dialog and the key route, and no route or log returns it. | The key route test and a grep of the log lines in the round driver test. | merged |
| D7 | Test on a vision row answers `{ ok: true, balance: null }` for a good key and `ERROR_KEY_DENIED_ACCESS` for a refused key, and the row shows "Key works". | The Test cases and the UI test of 3.3. | merged |
| D3 | A vision try runs rounds of capture, model, act and submit, and ends solved on a filled response field, solved when the page navigates after the actions, failed on a closed frame with an empty field and no navigation within 8 s, and at 6 rounds or the answer timeout. | The round driver test of 3.3. | merged |
| D4 | The model gets two challenge frame screenshots 700 ms apart and its points map to page points by the visible box and the screenshot scale, with x and y clipped at the viewport. | The round driver and drag tests of 3.3. | merged |
| D5 | Claude vision calls `claude-opus-5-5` through `@anthropic-ai/sdk` with the schema of 2.5, and a refusal is a failed round. | The refusal test of 3.3 and the request shape in its fake. | merged |
| D6 | OpenAI vision calls the dated model of 2.6 through the `openai` SDK with the same schema. | A test with a fake OpenAI endpoint. | merged |
| D8 | A vision try records its token cost in cents, and the daily paid cap counts it. | The cost test of 3.3. | merged |
| R2 | A core updated to this build lists the two vision solvers. | `GET /api/solvers` on the updated core lists the two rows. | deployed |
| R3 | Claude vision solves the hCaptcha demo page in a live profile. | L1 evidence. | proven |
| R4 | An invisible hCaptcha clears with no hand solve. | L3 evidence. | proven |
