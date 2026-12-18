# Captcha puzzle mode: reCAPTCHA grids and hCaptcha rounds answered in the browser

Date: 2026-12-14
Status: approved

Today a paid service solves reCAPTCHA v2 on its own machine and returns a token. The token never
ticks the checkbox, and Capzy's reCAPTCHA token fails on Capzy's side. The vision solvers answer
only hCaptcha. This spec adds a second way to use a solver: puzzle mode. In puzzle mode the
profile's own browser opens the picture grid and clicks the tiles. An AI model or a paid service
only says which tiles to click.

1. **Puzzle mode for the reCAPTCHA v2 grid.** One in-browser driver reads the grid, asks an
   answer source which tiles match, clicks them with human input and presses Verify.
2. **Token or puzzle per chain entry.** A service can sit in the chain twice, once per mode, so
   the operator can order "CapSolver puzzle" before "CapSolver token".
3. **Five answer sources for the grid.** Claude vision, OpenAI vision, CapSolver
   classification, 2Captcha grid and Anti-Captcha coordinates.
4. **Coordinate answers for hCaptcha.** 2Captcha and Anti-Captcha answer hCaptcha click rounds
   with click points.
5. **Puzzle before token.** The default chain tries every puzzle entry before the first token
   entry.

## 1. Scope and current behavior

### 1.1 What the user asked

> ## Recaptcha solver
> - We have different solvers , one of them is hcpatcha via LLM driver
> - I want you to extend recaptcha via LLM driver too
> - So it can be external solver + LLM driver too
> - ALso wire Capsolver and other captchas so they can work in mode when it handles the puzzles, not the token only (configurable)

(user, 2026-12-14)

The analysis that followed asked three questions. The user answered on 2026-12-14:

> 1. Your recommendation
> 2. Yes
> 3. Yes

| Question | Answer |
|---|---|
| Settings shape: one chain entry per service and mode, or one entry with a mode switch | One entry per service and mode (the recommendation). |
| Version 1 sources: AI models, CapSolver, 2Captcha, plus Anti-Captcha points and hCaptcha coordinate answers | Yes, all of them. |
| Default chain puts puzzle mode before token mode | Yes. |

### 1.2 Acting accounts

- The operator's API keys for CapSolver, Claude (Anthropic) and OpenAI. The project env file
  holds them as `CAPTCHA_CAPSOLVER_API_KEY`, `CAPTCHA_ANTHROPIC_API_KEY` and
  `CAPTCHA_OPENAI_API_KEY`.
- The env file holds no 2Captcha or Anti-Captcha key on 2026-12-14. Their live cases (L3, L4)
  wait for a key (Q1).
- Live cases use Google's public demo page `https://www.google.com/recaptcha/api2/demo` and
  hCaptcha's demo page `https://accounts.hcaptcha.com/demo`. They use no site account.

### 1.3 Current implementation

| Area | Implemented | Gap |
|---|---|---|
| Chain | `app/core/src/solvers/chain.ts` walks `settings.chain`, a list of `{ id, enabled }`. The validator in `contracts/src/solvers.ts` demands each `SOLVER_IDS` entry once. | A service cannot sit twice. No entry has a mode. |
| Built-in | `solve/builtin.ts` clicks the reCAPTCHA checkbox once. A visible `bframe` grid after the click is the failure `image_grid`. | Nothing solves the grid in the page. |
| Token providers | `providers/providerSolver.ts`, `createTaskAdapter.ts` and `taskBuilder.ts` send token tasks of CapSolver, Capzy, 2Captcha and Anti-Captcha. `solve/delivery.ts` writes the token into the page. | No classification or coordinate task. |
| Vision | `vision/roundDriver.ts` drives hCaptcha rounds. The model returns pixel points and a submit point. `vision/visionSolvers.ts` gives `claude-vision` and `openai-vision` the kind `hcaptcha` only. | No reCAPTCHA. The round loop and the model answer are one unit, so no service can answer an hCaptcha round. |
| Detection | `detect/frameSignals.ts` reads the `anchor` and `bframe` frames. An invisible reCAPTCHA counts while its grid shows. | Nothing to add. |
| Events | `solver_events` has `solver_id` and no mode. | The log cannot tell "CapSolver puzzle" from "CapSolver token". |
| Screen | `app/ui/src/screens/solvers/SolverOrder.tsx` shows one row per solver id. | No mode on a row. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| `2026-12-02-captcha-solvers.md` D3 and 2.2 "Solver order" | The chain is a list of entries, each a solver id and a mode. A service sits once per mode it supports (D1, D2). |
| `2026-12-02-captcha-solvers.md` D4 | Holds. An image grid after the built-in click still fails the built-in try. The next puzzle entry takes the open grid (2.4). |
| `2026-12-02-captcha-solvers.md` D7 | reCAPTCHA v2 gets the puzzle entries beside the token entries. |
| `2026-12-06-vision-captcha-solver.md` 1.5, first bullet "no reCAPTCHA grid" | Replaced. The vision solvers take `recaptcha-v2` grids (D6). |
| `2026-12-06-vision-captcha-solver.md` D1 | `claude-vision` and `openai-vision` cover `hcaptcha` and `recaptcha-v2`. |
| `2026-12-06-vision-captcha-solver.md` D3 | Holds for hCaptcha. The round loop moves behind the widget seam of 2.3 with no change of behavior. |

### 1.5 Exclusions

- No puzzle entry for Capzy. Its API lists `CoordinatesTask`, but this spec did not check its
  fields, and Capzy says its token task solves grids by itself.
- No puzzle mode for Turnstile or the Cloudflare challenge page. They have no puzzle, and the
  built-in click already solves them in the page.
- No Arkose game, no GeeTest, no reCAPTCHA v3, no AWS WAF, no DataDome.
- No reCAPTCHA audio challenge.
- No page script reads, fetches or draws the grid picture (D5).
- No change of the profile language to get an English prompt.
- No new key name per mode. A service keeps one key.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | A chain entry is `{ id, mode, enabled }`, with mode `token` or `puzzle`. A service sits once per mode it supports. Built-in and the vision solvers are `puzzle` only (2.2). | The operator can order "CapSolver puzzle" first and "CapSolver token" last. | One entry per service with a mode switch: it cannot try both modes of one service in one chain. |
| D2 | The default chain lists the puzzle entries before the token entries. A stored chain gets each new puzzle entry right before its service's token entry (2.2). | The user asked for puzzle first (1.1). The insert keeps the operator's order between services. | Appending new entries at the end: a token entry would run first, and its token often passes the settle check without a ticked box. |
| D3 | A puzzle entry is one widget driver plus one answer source. Two widget drivers exist: reCAPTCHA grid and hCaptcha. Five answer sources exist (2.3). | Clicks, waits and verdicts live once per widget. A new service adds only an answer source. | One solver per service with its own loop: five copies of the click and verdict code. |
| D4 | The reCAPTCHA driver reads the grid frame: tiles, their boxes, the Verify button, the error lines and the block page. It clicks tile centers. It finds a replaced tile from the page, in any language (2.4). | Tile boxes are exact. A model guess of pixel points is not needed. | Pixel points from the answer source, as on hCaptcha: less exact, and a service would need a second format. |
| D5 | The round picture is an engine screenshot clipped to the tile table, scaled in the core to the picture's natural size. No page script touches the picture (2.4). | The page sees no extra request and no canvas read. Our canvas noise does not change the picture. | Fetching the original picture in the grid frame: a request the page can see. Drawing it to a canvas: a read through our noised canvas. |
| D6 | reCAPTCHA answer sources: Claude vision and OpenAI vision with a tile schema, CapSolver `ReCaptchaV2Classification`, 2Captcha `GridTask` and Anti-Captcha `ImageToCoordinatesTask` (2.5). | The user asked for every service with a picture task (1.1). | Capzy: see 1.5. 2Captcha with `imgType: "recaptcha"`: its docs demand the original picture, which D5 rules out. |
| D7 | hCaptcha coordinate answers: 2Captcha `CoordinatesTask` and Anti-Captcha `ImageToCoordinatesTask` answer a click round. The driver reads the submit button from the frame. A drag round fails (2.6). | The user asked for it (1.1, answer 2). | A service answer for drag rounds: no coordinate task returns a drag. |
| D8 | Events, the chain result and `captcha_state` carry the mode. A puzzle try costs the sum of its asks. The daily cap counts a puzzle try once (2.7). | The log and the cap must tell the two modes apart. | Counting each ask against the cap: one captcha would eat several units of the cap. |
| D9 | A key, its Test, its balance and its unavailable mark belong to the service. Both entries of a service share them (2.8). | A bad key is bad in both modes. | One key per entry: the operator would set the same key twice. |
| D10 | The Solvers screen shows one row per entry with a Token or Puzzle chip. Set key and Test on either row act on the service key (2.9). | The row order is the chain order, as today. | A mode column in a second table: the order would live in two places. |

### 2.2 Chain entries, defaults and the stored chain (D1, D2)

`SolverChainEntry` becomes `{ id: SolverId; mode: SolverEntryMode; enabled: boolean }` with
`SolverEntryMode = "token" | "puzzle"`. The contract lists the valid pairs:

| Solver | Modes |
|---|---|
| `builtin` | puzzle |
| `claude-vision`, `openai-vision` | puzzle |
| `capsolver`, `2captcha`, `anticaptcha` | puzzle, token |
| `capzy` | token |

The settings check refuses a chain that misses a valid pair, lists a pair twice, or lists a pair
the table does not hold. The refusal names the pair, such as `capzy:puzzle`. A PATCH lists every
pair, as a PATCH lists every id today.

The default chain of a new install, all entries on:

1. `builtin` puzzle
2. `claude-vision` puzzle
3. `openai-vision` puzzle
4. `capsolver` puzzle
5. `2captcha` puzzle
6. `anticaptcha` puzzle
7. `capsolver` token
8. `capzy` token
9. `2captcha` token
10. `anticaptcha` token

A stored chain from an earlier version reads this way:

1. An entry with no mode gets `puzzle` for `builtin` and the vision solvers, else `token`.
2. Each missing puzzle entry of a service goes right before that service's token entry, on.
3. Any other missing pair goes at the end, on.

The read never writes the row. The first save writes the new shape.

### 2.3 Widget drivers and answer sources (D3)

A puzzle entry runs one widget driver and one answer source:

| Entry | reCAPTCHA grid source | hCaptcha source |
|---|---|---|
| `claude-vision` | tile schema, one picture | the current two-shot schema |
| `openai-vision` | tile schema, one picture | the current two-shot schema |
| `capsolver` puzzle | `ReCaptchaV2Classification` | none |
| `2captcha` puzzle | `GridTask` | `CoordinatesTask` |
| `anticaptcha` puzzle | `ImageToCoordinatesTask` | `ImageToCoordinatesTask` |

An entry's kinds are the widgets it has a source for. The chain skips an entry without the kind,
as it does today. The hCaptcha driver keeps the behavior of `2026-12-06-vision-captcha-solver.md`
2.4 for the vision sources.

A grid ask carries the round picture, its size, the rows and columns, the prompt text, the page
URL, the site key and the candidate tiles. It answers the matching tiles among the candidates, or
"unsupported" when the source cannot read the prompt. A coordinate ask carries the frame picture
and the instruction. It answers click points in picture pixels.

### 2.4 The reCAPTCHA grid driver (D4, D5)

The driver runs on a `recaptcha-v2` challenge, the checkbox kind, the invisible kind and
Enterprise alike. One try:

1. If the response field is filled or the anchor is checked, the try is solved.
2. If no grid frame shows and the anchor shows, click the checkbox once (the built-in click).
   Wait up to 8 s for a grid, a checked anchor or a filled field.
3. Run rounds until solved, failed, 6 rounds, or the answer timeout of the settings.

One round:

1. Wait 1 s. Read the grid frame with a script in the isolated world of that frame.
2. If the frame shows Google's block text ("Try again later", the `rc-doscaptcha` block), fail
   with `google_blocked`.
3. Take the round picture: an engine screenshot clipped to the tile table's box. The table must
   sit inside the viewport, else fail with `out_of_viewport`. The core scales the shot to the
   natural size of the grid picture, which the grid read gives (300 x 300 for a 3x3 grid). A
   tile picture of a follow-up ask scales to that tile's natural size.
4. Ask the answer source with every tile as a candidate.
5. On "unsupported", click the reload button and start the round again. After 3 reloads in one
   try, fail with `unsupported_prompt`.
6. Click each answered tile at its center, moved by up to 4 px, with 250 to 700 ms between
   clicks.
7. Wait up to 8 s, polling every 500 ms, until each clicked tile shows a loaded picture.
8. A clicked tile whose picture changed is a replaced tile. When replaced tiles exist, take a new
   picture and ask again with only those tiles as candidates. Go back to step 6. At most 6 asks
   per round.
9. Click Verify (the button also reads "Skip" or "Next"). Remember the page mark first.
10. Poll every 500 ms for up to 6 s:

| Seen | Result |
|---|---|
| The page navigated, the anchor is checked, or the response field is filled | solved |
| The grid shows an error line or a new picture | next round |
| The grid frame closed and the field is empty | wait 8 s more, as the hCaptcha driver does, then `check_failed` |
| None of these | next round |

The grid read returns the rows and columns from the table class (`rc-imageselect-table-33`,
`-44`, `-42`). It returns each tile's box, its picture source and its selected state. It also
returns the prompt text, the Verify box and label, the visible error lines and the block flag.
Boxes are CSS pixels of the frame. The driver adds the grid frame's box from `listFrames` to get
page points.

The class names above come from the grid page as it was before 2026-12-14. L1 read the live page
on 2026-12-14 and found the prompt, the tiles and the Verify button with them.

The scale step comes from a probe on Google's demo page on 2026-12-14. CapSolver answered an
empty type for the 390 x 390 table screenshot. It answered tiles for Google's 300 x 300 picture,
and for the same screenshot scaled to 300 x 300. The core scales with `pngjs`, a pure
JavaScript PNG package, because the engine screenshot has no scale option.

### 2.5 Grid answer sources (D6)

| Source | Request | Answer to tiles |
|---|---|---|
| Claude vision, OpenAI vision | The round picture, an instruction that numbers tiles 1 to rows x columns, left to right, top to bottom, the prompt text and the candidate numbers. Structured output `{ prompt, tiles, unsupported }`. | `tiles`, kept only where it is a candidate. |
| CapSolver | `ReCaptchaV2Classification`: `image`, `question`, `websiteURL`, `websiteKey`. A first ask sends the round picture. A replaced tile is sent alone, cropped from the round picture. | `objects` of a `multi` answer, or `hasObject` of a `single` answer. The build reads the index base (0 or 1) from the docs and one live call. |
| 2Captcha | `GridTask`: `body`, `rows`, `columns`, `comment` (the prompt text), `canNoAnswer: 1`. No `imgType` (D5). | `click`, counted from 1, kept only where it is a candidate. |
| Anti-Captcha | `ImageToCoordinatesTask`: `body`, `comment` (the prompt text), `mode: "points"`. | Each point maps to the tile that holds it. |

CapSolver takes one of 17 object codes, such as `/m/015qff` for traffic lights. A table maps
English prompt words to the codes, singular and plural. A prompt with no table match is
"unsupported". A CapSolver reply `{ type: "", size: 0 }` means it cannot read the picture, and
it is "unsupported" too. The `objects` of a `multi` answer count from 0, and the live solve of
L2 on 2026-12-14 passed with that base. A non-English prompt is "unsupported" for CapSolver until the table has its
language (Q2).

The CapSolver answer arrives in the `createTask` reply. The current adapter reads a ready answer
there already. 2Captcha and Anti-Captcha poll `getTaskResult` as their token tasks do.

### 2.6 hCaptcha coordinate answers (D7)

For `2captcha` puzzle and `anticaptcha` puzzle the hCaptcha driver does this per round:

1. Take one screenshot of the challenge frame.
2. Send it with the comment "Follow the instruction at the top of the image. Click each object
   it asks for." 2Captcha gets `CoordinatesTask`, Anti-Captcha gets `ImageToCoordinatesTask`
   with `mode: "points"`.
3. Map each point to the page as the vision driver does (`vision/hcaptchaFrames.ts`).
4. Click each point, then the submit button. A script reads the button's box in the challenge
   frame. No button found fails with `no_submit_button`.
5. Read the verdict as the vision driver does.

An answer with no point fails the round with `bad_answer`. A drag round gets wrong points and
fails its check (3.5).

### 2.7 Events, results and cost (D8)

| Surface | Change |
|---|---|
| `solver_events` | New column `solver_mode TEXT`, null on old rows and on rows with no solver. |
| `SolverEvent` | `mode: SolverEntryMode \| null`. |
| `SolveCaptchaResult` (`solve_captcha`) | `mode: SolverEntryMode \| null`. |
| `CaptchaStateEntry` (`captcha_state`) | `coveredBy` keeps the ids, each once, in chain order. New `covering: { id, mode }[]` lists the usable entries. |
| `SolverView` (`GET /api/solvers`) | One view per entry, with `mode`. |
| Node and Python clients | The result and event types gain `mode`. |

The cost of a puzzle try is the sum of its asks. A model ask costs its tokens, as in
`2026-12-06-vision-captcha-solver.md` D8. A service ask costs its price per 1000 tasks / 1000.
The registry holds a puzzle price per service and task type. The build reads each price from the
service's price page and writes the page and the date beside it. The daily cap counts paid rows,
so one puzzle try counts once.

New error codes: `google_blocked`, `unsupported_prompt`, `no_submit_button`. The chain treats
`google_blocked`, `unsupported_prompt` and the Built-in `image_grid` as "next solver" (A2). Every other code keeps its 2.5 step
of `2026-12-02-captcha-solvers.md`.

### 2.8 Keys and service state (D9)

Both entries of a service read the one key `solver-key/<id>`. A key error or a rate-limit pause in
one entry marks the service, and the other entry sees the mark. Test clears the mark of the
service. A refused task type marks only the entry that sent it.

### 2.9 The Solvers screen (D10)

![Solver order rows with mode chips](assets/2026-12-14-captcha-puzzle-mode/solver-order-modes.svg)

The board comes from `assets/2026-12-14-captcha-puzzle-mode-boards.py`. The mode chip reuses the
kit `Chip` of the row. The screen gets no new component.

- Each row shows the service name and a chip: "Puzzle" or "Token". Built-in and the vision rows
  show "Puzzle".
- Drag and the up and down buttons move an entry. The two entries of a service move apart
  freely.
- Set key, Test, the key state and the balance show on both rows of a service and act on the one
  key.
- The kinds line of a row lists the kinds of that entry, such as "reCAPTCHA v2, hCaptcha".

## 3. Delivery and validation

### 3.1 Migration and configuration

1. `contracts/db/app-schema.sql` adds `solver_mode TEXT` to `solver_events`. The column check at
   start adds it to an existing database. The migration never drops or rewrites a row.
2. The settings read fills the stored chain as 2.2 says. It never writes the row.
3. `.env.example` gets `CAPTCHA_2CAPTCHA_API_KEY` and `CAPTCHA_ANTICAPTCHA_API_KEY` in the
   "Captcha solvers" block.
4. Profile export and import carry `solver_mode` with each event row where they carry events.

### 3.2 Documentation

- `docs/architecture.md`: the solver part names puzzle entries, the two widget drivers and the
  answer sources.
- `app/mcp` tool descriptions of `solve_captcha` and `captcha_state` name the new fields.
- The client READMEs that list the captcha result fields add `mode`.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Settings pairs | The check refuses `capzy:puzzle`, a missing pair and a pair listed twice, each with the pair in the message. |
| Stored chain | A stored old chain `builtin, capsolver, capzy, 2captcha, anticaptcha, claude-vision, openai-vision` reads as the old order with `capsolver` puzzle before `capsolver` token, and likewise for 2Captcha and Anti-Captcha. |
| Default chain | A fresh database lists the ten entries of 2.2 in order. |
| Static grid | A fixture grid frame of 3x3: the driver clicks exactly the answered tile centers, then Verify, and the fixture's checked anchor ends the try solved. |
| Replaced tiles | A fixture that swaps clicked tiles: the second ask lists only the swapped tiles, and Verify comes after an empty answer. |
| 4x4 grid | A fixture 4x4 table: tile 16's center maps to the lower right tile box in page points. |
| Error line | A fixture that shows "Please select all matching images" after Verify: the next round runs. |
| Block page | A fixture block page: the try fails with `google_blocked` and the chain moves to the next entry. |
| Unsupported prompt | CapSolver with a prompt outside the table: three reload clicks, then `unsupported_prompt`, with no CapSolver request. |
| Screenshot only | Across the fixture runs, no evaluate script in the grid frame calls `fetch`, `XMLHttpRequest`, `toDataURL` or `getImageData`. |
| Source requests | Against the fake provider: CapSolver gets `ReCaptchaV2Classification` with `question`, 2Captcha gets `GridTask` with `rows`, `columns`, `comment` and no `imgType`, Anti-Captcha gets `ImageToCoordinatesTask` with `mode: "points"`. |
| Point to tile | An Anti-Captcha point inside tile 5 of a 3x3 picture selects tile 5. |
| hCaptcha coordinates | A fake hCaptcha frame: 2Captcha `CoordinatesTask` points become page clicks, then a click on the submit button box. No button gives `no_submit_button`. |
| Shared key state | A key error in `capsolver` puzzle makes `capsolver` token "unavailable" too. |
| Events and results | A solved puzzle try writes `solver_mode = 'puzzle'`. `solve_captcha` returns `mode`. `captcha_state` returns `covering`. |
| Cost and cap | Two asks of a puzzle try write one row with the summed cost. With cap 1 the second captcha skips paid entries. |
| Screen | The UI test shows ten rows with chips, and moving `capsolver` puzzle sends a chain with both CapSolver pairs. |

The gate is `bash tools/verify.sh`. The spec renders with
`python3 .claude/agent-harness/bin/ah spec render docs/specs/2026-12-14-captcha-puzzle-mode.md`.

### 3.4 Live qualification

Each live case runs a scratch core from the worktree, with its own data folder and port, and a
hidden profile. It never restarts or changes the user's running app. It records the rounds, the
asks, the outcome and the cost in cents.

- **L1. Claude vision on Google's demo page.** Up to 3 grids. The read of 2.4 finds the prompt,
  the tiles and the Verify button on the live page, and at least one grid ends solved.
  Result on 2026-12-14: solved at the first grid, a 4x4 "traffic lights" grid, in one round,
  8.2 s and 1 cent. The checkbox showed its tick. After the scale step, a second run solved a
  3x3 "motorcycles" grid in 10.2 s for 1 cent.
- **L2. CapSolver puzzle on Google's demo page.** Up to 3 grids, with the vision entries off. At
  least one grid ends solved, or the record shows each prompt that was "unsupported".
  Result on 2026-12-14: before the scale step, 3 of 3 tries failed: 8 grids, every reply
  unreadable. After it, the first grid solved: a 4x4 "tractors" grid in 11.6 s for 1 cent.
- **Bench on 2026-12-14.** Each try loaded the demo page fresh, solved with one entry, then
  clicked the demo's Submit button. A try counts when the demo shows the verdict of the
  service's server, "Verification Success". The hard set ran through one Webshare address that
  ip-api lists as hosting (M247, France).

| Page | Entry | Home address | Hosting address |
|---|---|---|---|
| reCAPTCHA | Claude vision puzzle | 5 of 5, 8.1 to 11.9 s | 5 of 5, 8.9 to 10.0 s |
| reCAPTCHA | OpenAI vision puzzle | 5 of 5, 9.2 to 13.4 s | 3 of 5, then 5 of 5 |
| reCAPTCHA | CapSolver puzzle | 5 of 5, 6.9 to 13.3 s | 5 of 5, 7.0 to 8.8 s |
| reCAPTCHA | CapSolver token | 5 of 5, 7.7 to 39.2 s | 4 of 5, 14.3 to 42.1 s |
| hCaptcha | Claude vision | 5 of 5, 7.4 to 11.4 s | 4 of 5 |
| hCaptcha | OpenAI vision | 5 of 5, 9.4 to 10.8 s | 5 of 5 |

  Each puzzle solve cost 1 or 2 cents, and a token solve 0.08 cents. The failures were two
  OpenAI connection errors that the client reports as `answer_timeout`, one network error to
  CapSolver, and one hCaptcha challenge that did not open within the 8 s checkbox wait. No grid
  in about 70 asks replaced its clicked tiles, so that path has the fixture test only.
- **L3. 2Captcha puzzle.** Runs when a 2Captcha key is set (Q1).
- **L4. Anti-Captcha puzzle and hCaptcha coordinates.** Runs when an Anti-Captcha key is set
  (Q1).

### 3.5 Risks

- **Grid page changes.** Google can rename a class of the grid page. The read fails with
  `check_failed` and the chain moves to the token entries. L1 fixes the names on 2026-12-14 only.
- **Prompt language.** A profile in another language gets a prompt CapSolver cannot map. The
  vision entries and 2Captcha still read it.
- **Low-trust profiles.** Google can show new rounds without end. The 6-round limit ends the try.
- **Drag rounds on hCaptcha.** A coordinate service answers a drag round with clicks, and the
  round fails. The vision entries sit earlier in the default chain.
- **Human workers are slow.** A 2Captcha grid can take 20 s or more per ask. The answer timeout
  of the settings bounds the try.
- **Pictures leave the machine.** The tile table picture goes to the chosen service, as the
  hCaptcha frame picture already does.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Will you set 2Captcha and Anti-Captcha keys for L3 and L4? | L3 and L4 wait. The synthetic checks cover both services. |
| Q2 | Should the CapSolver label table cover languages other than English? | English only. Another language is "unsupported" for CapSolver. |

## 4. Amendments

| ID | Amendment (user, 2026-12-14) |
|---|---|
| A1 | The user chose one chain entry per service and mode, all five answer sources with hCaptcha coordinate answers, and puzzle entries before token entries. The user asked to build it at once. |
| A2 | A grid after the Built-in click (`image_grid`) moves the chain to the next entry with no second Built-in try, so a grid keeps tries for the puzzle sources. The user asked for it after the default order review. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | A chain entry has a mode. The settings check accepts exactly the pairs of 2.2 and names a wrong pair. | The settings pairs check of 3.3. | merged |
| D2 | A new install lists the ten entries of 2.2 in order. A stored old chain gets each puzzle entry right before its service's token entry. | The default chain and stored chain checks of 3.3. | merged |
| D3 | Every puzzle entry runs one widget driver with one answer source. The vision hCaptcha behavior is unchanged. | The vision round driver tests still pass, and the source request checks of 3.3 pass. | merged |
| D4 | The reCAPTCHA driver solves static, replaced-tile and 4x4 grids, runs a new round after an error line, and fails on the block page. | The static, replaced tiles, 4x4, error line and block page checks of 3.3. | merged |
| D5 | The round picture comes from an engine screenshot, and no grid frame script reads the picture. | The screenshot only check of 3.3. | merged |
| D6 | Claude vision, OpenAI vision, CapSolver, 2Captcha and Anti-Captcha each answer a grid in the request format of 2.5, and a CapSolver prompt outside the table ends as `unsupported_prompt` after three reloads. | The source requests, point to tile and unsupported prompt checks of 3.3. | merged |
| D7 | 2Captcha and Anti-Captcha answer hCaptcha click rounds, and the driver clicks the read submit button. | The hCaptcha coordinates check of 3.3. | merged |
| D8 | Events, `solve_captcha` and `captcha_state` carry the mode. A puzzle try writes one row with its summed cost, and the cap counts it once. | The events and results, and the cost and cap checks of 3.3. | merged |
| D9 | Both entries of a service share its key, its Test and its unavailable mark. | The shared key state check of 3.3. | merged |
| D10 | The Solvers screen shows one row per entry with its mode chip, and moving a row saves the full pair list. | The screen check of 3.3. | merged |
| R1 | An existing database gains `solver_mode` with no row lost, and `.env.example` names the 2Captcha and Anti-Captcha keys. | A test opens a database of the old schema and reads its rows, and `ah env check` passes. | merged |
| R2 | Each puzzle price in the registry names its price page and the date it was read. | Reading the registry. | merged |
| R3 | Claude vision solves a live reCAPTCHA grid on Google's demo page with the puzzle driver (L1). | The L1 record. | merged |
| R4 | CapSolver puzzle runs live on Google's demo page (L2). | The L2 record. | merged |
| R5 | The gate is green with the change. | `bash tools/verify.sh` exits 0. | merged |
| A2 | After `image_grid` from Built-in, the chain moves to the next entry with no second Built-in try. | The next solver chain test with `image_grid`. | merged |
