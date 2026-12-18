# Captcha solvers

Date: 2026-12-02
Status: approved

A profile that meets a captcha stops today. The warm-up robot ends its session and pauses the
profile, an agent sees the challenge frame, and a person must solve it by hand. Paid solving
services exist, and our engine already passes many Cloudflare Turnstile checks with one human
click. This spec makes captcha solving a standard feature of the app.

1. **A Solvers tab.** One place to turn solving on, set provider API keys, order the solvers and
   tune attempts, timing, captcha types and excluded sites.
2. **Automatic solving.** While solving is on, core watches each running profile, detects a
   captcha, and runs the solver chain on it with a few attempts.
3. **An ordered solver chain.** The operator puts several solvers in order, for example Built-in,
   CapSolver, Capzy. The chain tries them in that order until one succeeds.
4. **Four providers and our own solver.** CapSolver, Capzy, 2Captcha and Anti-Captcha through
   their API, and a built-in solver for Turnstile and the reCAPTCHA checkbox that needs no key.
5. **Room for more providers.** A new provider with the same API format is one registry entry.
   A provider with another format is one adapter file.

## 1. Scope and current behavior

### 1.1 What the user asked

The owner asked for captcha solving as a standard feature of the browser, in its own Solvers tab.
The requirements are these:

- Several provider APIs, CapSolver and Capzy first.
- Turnstile, reCAPTCHA and hCaptcha, and a list of the other common kinds.
- With solving on and a key set, the browser detects and solves a captcha by itself, with a few
  attempts.
- A new provider API is easy to add.
- Our own solver for Cloudflare Turnstile, with no API key.
- Several solvers at the same time, in an order the user sets, such as ours, CapSolver, Capzy.
- The attempts and the other values are settings.

The owner asked for an analysis and a spec first.

### 1.2 Acting accounts

The operator's own profiles, on pages the operator opens or an agent of the operator drives. A
paid provider needs the operator's own account and API key at that provider. The build and the
synthetic checks use test site keys and a fake provider, so they spend no money and touch no
real account. A live case spends real provider credit only after the user sets a key and says go.

### 1.3 Current implementation (before this spec)

| Area | Implemented | Gap |
|---|---|---|
| Captcha detection | `app/core/src/warmup/pageChecks.ts` holds `CAPTCHA_ORIGINS` and `detectCaptcha()`: a visible child frame from a captcha origin, a Google `/sorry/` URL, or the title "Just a moment..." for 15 s. `app/core/src/sync/challengeOrigins.ts` holds a second origin list for the window synchronizer. | Only a yes or no for the warm-up robot. No captcha kind, no site key, no watcher outside the warm-up. |
| Reaction to a captcha | The warm-up throws `RobotStop("captcha")` (`browsingLoop.ts`), saves a screenshot and pauses the profile in its plan (`planService.ts`). | Nothing tries to solve it. |
| Automation | `AutomationClient` (`app/engine-host/src/automationClient.ts`) gives `listFrames` with cross-origin frames, `evaluate` in the isolated or main world of any frame, `clickAt` with in-engine human input, `keyboardType`, `screenshot` of a frame or a box, `getCookies` and network capture. | The engine only answers requests: no push events, no request routing (block, change, fulfil), and no script that runs before a page's own scripts. |
| Background work per profile | The warm-up scheduler and the sync follower poll their own profiles. `SessionManager` has `onEngineExit` and `onSessionEnded` hooks. | No general watcher on a running profile, and no session-started hook. |
| Settings | Key/value table `settings` through `SettingsStore` (`app/core/src/settingsStore.ts`), `GET` and `PATCH /api/settings`. Per-profile options in `profile_options` (`profileOptionsStore.ts`). New columns come from `addMissingColumns`. | No solver settings. |
| Secrets | `openFileKeychain` keeps `<dataRoot>/secrets.json` at mode 0600. `ProxySecretStore` lists `{name, set}` and never returns a value. Routes `GET`, `PUT` and `DELETE /api/proxy-secrets/:name`. | No solver keys. |
| Outbound HTTP from core | `createJsonHttpClient` (undici, GET only, `app/proxy/src/httpClient.ts`), IP intel with a 4000 ms timeout per source. | No POST JSON client for a solver API. |
| UI | Main views in `app/ui/src/app/App.tsx` (`MainView`), sidebar `PLACES` in `Sidebar.tsx`, profile editor groups in `screens/editor/`, a reusable `SiteListEditor.tsx`. | No Solvers view. |

Measured on 2026-11-20 (agent-control spec, section 7): a non-interactive Cloudflare Turnstile
passed in our engine with no interaction at all.

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| `2026-11-17-antidetect-browser.md` section 1, non-goal "No CAPTCHA solving." | Replaced. Captcha solving is a feature, off by default (D1). |
| `2026-11-22-profile-warmup.md` D8 and the stop rule row "Captcha" (section 2.9) | With solving on for the profile, the warm-up asks the solver chain first. It stops and pauses only when the chain fails (D11). With solving off, D8 holds as written. |
| `2026-11-22-window-synchronizer.md`, challenge origins | Unchanged. A sync follower runs no solver while the synchronizer drives it (D9). |
| `2026-11-20-agent-control-real-engine.md` | Supplies the automation calls this spec uses. The solver adds two agent tools (2.11). |
| `2026-11-19-programmable-proxy.md` D10, the secret store | Reused for solver keys under the prefix `solver-key/` (D8). |

Other specs to read with this one: `2026-11-25-agent-input-gaps.md` (human input),
`2026-11-20-browser-client-api.md` and `2026-11-20-python-client.md` (client methods).

### 1.5 Exclusions

- No reverse engineering of a captcha script and no forged tokens. The built-in solver only
  clicks like a person (D4).
- No reCAPTCHA v3 solving. A v3 check has no widget to detect and needs the site's own action
  name, which only a script that runs before the page could read (D7).
- No hCaptcha solving in this version. CapSolver dropped hCaptcha around January 2025, and Capzy
  lists it as "currently disabled" (research on 2026-12-02). The kind is detected and logged, so
  a provider that supports it later plugs in (D7). The vision solvers of
  [2026-12-06-vision-captcha-solver.md](2026-12-06-vision-captcha-solver.md) now solve hCaptcha.
- No AWS WAF, GeeTest or DataDome solving in this version (D7).
- No solving through a browser extension (D2).
- No provider account creation, payment or top-up from the app.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | Solving is on by default (A5). One master switch on the Solvers tab turns it off app-wide, and each profile can follow that setting, or set On or Off (2.2, 2.10). A paid provider does nothing until it has a key. | The built-in solver costs nothing, and the user wants captchas handled with no setup. | Off by default: the first draft's choice, replaced by A5. |
| D2 | Core runs solving: one captcha watcher per running profile that has the automation endpoint (2.3). | Core already holds the automation client, the settings and the secret store. Keys never enter the browser. | A solver extension, such as CapSolver's: a detectable extension in every profile, against our hidden-extension design. An engine solver in C++: slow to change, and it would put API keys in the browser. |
| D3 | A solver chain: an ordered list of enabled solvers. Each captcha walks the chain and skips a solver that lacks the captcha kind, a key or quota (2.5). | It gives the "Ours, Capsolver, Capzy" order the user asked for, with no double spend. | Racing providers in parallel: it pays twice for one captcha. |
| D4 | A built-in solver for Cloudflare Turnstile, the Cloudflare challenge page and the reCAPTCHA v2 checkbox (A1). It waits for the widget, then clicks its checkbox with in-engine human input. It needs no key and costs nothing. An image grid after the reCAPTCHA click is a built-in failure, and the chain moves on (2.6). | Our engine passes many Turnstile checks with one click, or none (1.3). | Reverse engineering Cloudflare's challenge script or forging tokens: it breaks on each Cloudflare release and becomes an attack tool. |
| D5 | A provider solves through the profile's own proxy when the profile has one fixed upstream proxy and "Solve through the profile's proxy" is on (A2). The task then carries the proxy login and the profile's user agent. Otherwise the task is proxyless. A provider never receives cookies (2.7). | A token or a `cf_clearance` cookie from the profile's own exit IP passes strict sites. The Cloudflare challenge page needs it. | Proxyless only: the first draft's choice, replaced by A2. It blocks the Cloudflare challenge page at a provider. |
| D6 | A provider token reaches the page through a main-world `evaluate`: it fills the response field and calls the widget callback (2.8). | The engine has no request routing and no early script. | Request routing: the engine lacks it (engine-ipc.md, Network capture). |
| D7 | Version 1 solves Turnstile, the Cloudflare challenge page, reCAPTCHA v2 (checkbox, invisible, Enterprise), Arkose (A3) and image text captchas from site recipes. It detects and logs hCaptcha, reCAPTCHA v3, AWS WAF, GeeTest and DataDome as "no solver" (2.4). hCaptcha is solvable since [2026-12-06-vision-captcha-solver.md](2026-12-06-vision-captcha-solver.md) D1. | These are the kinds the four providers serve today, and the common kinds on public sites (2.4). | Promising hCaptcha: no chosen provider serves it today. |
| D8 | App-wide solver settings live in `settings` under the key `solvers`. API keys live in the secret store as `solver-key/<provider id>`. Each profile has `profile_options.solver_mode`: `inherit`, `on` or `off` (2.9). | It reuses the stores and the write-only key pattern that exist. | A new settings file: a second store with its own backup and transfer path. |
| D9 | The watcher acts through the tab's input lane, so it never interleaves with an agent's input. It does not act on a sync follower while the synchronizer drives it. An agent can run the chain on demand with `solve_captcha` (2.11). | An agent and the watcher share one window. A follower copies the leader's input. | A separate lane: two input streams in one window give impossible mouse paths. |
| D10 | Every attempt goes to the table `solver_events`. The tab shows recent attempts, today's paid solves and the estimated cost. An optional daily cap on paid solves stops spending. It has no value by default (A4) (2.12). | Spending must be visible, and the operator can bound it. | Logging to the console only: the operator cannot see what was spent. |
| D11 | With solving on for a profile, the warm-up captcha rule runs the chain first and stops only when the chain fails (2.13). | A solved captcha lets the warm-up continue. | Keeping the warm-up stop for every captcha: the feature would not help the warm-up. |
| D12 | One adapter serves every provider that speaks the createTask protocol. A provider is a registry entry: id, label, base URL, task type names per captcha kind, its proxy field format, and its prices (2.7). Version 1 ships CapSolver, Capzy, 2Captcha and Anti-Captcha (A3). | The four providers use the same protocol. | One hand-written client per provider: four copies of the same code. |
| D13 | The watcher waits a random 1.5 to 4 s before it acts. Clicks use in-engine human input, and image answers are typed with human key timing (2.6, 2.8). | An instant reaction is a bot signal. | Acting at once: faster, but it marks the profile. |
| D14 | After a captcha fails every attempt, the watcher leaves it to the person and does not try that page again for 10 minutes (2.5). | A captcha loop would burn credit and raise the risk score of the exit IP. | Retrying until it passes: unbounded cost. |

### 2.2 The solver settings (D1, D8)

| Setting | Default | Range | Meaning |
|---|---|---|---|
| Solve captchas automatically | On | On, Off | The master switch. Off stops every watcher. |
| Solver order | Built-in, CapSolver, Capzy, 2Captcha, Anti-Captcha | Any order | The chain order. Each solver has its own enabled switch. |
| Solve through the profile's proxy | On | On, Off | A provider task uses the profile's upstream proxy and user agent when the profile has one (D5). |
| Captcha types | All supported kinds on | Per kind | A kind that is off is detected and logged, never solved. |
| Attempts per solver | 2 | 1 to 5 | Tries of one solver on one captcha before the chain moves on. |
| Attempts per captcha | 4 | 1 to 10 | Tries of the whole chain on one captcha. |
| Answer timeout | 120 s | 30 to 300 s | Wait for a provider answer. The built-in solver uses its own 30 s. |
| Delay before solving | 1.5 to 4 s | 0 to 30 s | A random wait from captcha detected to first action. |
| Wait between attempts | 3 s | 0 to 60 s | The pause after a failed attempt. |
| Paid solves per day | No limit | Empty, or 0 to 100000 | The optional cap across all paid providers. Empty means no limit. 0 turns paid solving off. The count resets at local midnight. |
| Retry a failed page after | 10 min | 1 to 120 min | The pause after a captcha fails every attempt (D14). |
| Submit image captchas | On | On, Off | After typing an image answer, click the form's submit button. |
| Never solve on these sites | Empty | Host list | Hosts the watcher only logs. A host matches its subdomains. |

Each profile's Automation group gets a section "Captchas" with one row, "Captcha solving": a
three-way switch of "Use app setting", "On" and "Off". "Use app setting" shows the current app
value in brackets. The section sits between "Connectors" and "Playwright and Puppeteer".

![The profile editor's Automation group with the Captcha solving row, and its other states](assets/2026-12-02-captcha-solvers/editor-captcha-row.svg)

### 2.3 The captcha watcher (D2, D9)

Core starts one watcher when a profile session starts with a live automation endpoint. The watcher
stops when the session ends. A session with `NO_AUTOMATION_ENDPOINT` gets no watcher, and the
Solvers tab says so for that profile.

1. Every 2 s the watcher reads `listFrames` of each tab of the profile. It is cheap, and the
   engine has no push events.
2. A candidate is a visible frame from a captcha origin, the title "Just a moment...", or a page
   that a site recipe names (2.4). The watcher reuses `CAPTCHA_ORIGINS`. Both the warm-up and
   the watcher read that one list.
3. On a candidate, the watcher runs the detector script in the isolated world of the top frame.
   The detector returns zero or more challenges: kind, site key, widget options and the frame id
   (2.4).
4. A challenge already open for that tab and frame is not opened again. A challenge on a host in
   the excluded list, of a kind that is off, or in its 10-minute pause is only logged.
5. Otherwise the watcher waits the delay before solving (D13), checks that the challenge is
   still there, and runs the chain (2.5).
6. The watcher runs at most one challenge per tab at a time, and one tab of a window at a time.

With the profile's mode Off, or the master switch off, no watcher runs. Turning the switch on
starts watchers for profiles that already run. Turning it off stops them, and an attempt in
progress ends after its current step.

### 2.4 Captcha kinds and detection (D7)

| Kind | Signal | Site key and options | Solvers |
|---|---|---|---|
| Turnstile widget | A frame from `challenges.cloudflare.com` with `/turnstile/` in its path, inside a page | `data-sitekey`, `data-action`, `data-cdata` of the `.cf-turnstile` element in the parent; the key in the frame URL as fallback | Built-in, all four providers |
| Cloudflare challenge page | Title "Just a moment..." and `window._cf_chl_opt` in the top frame | The page URL | Built-in; CapSolver and Capzy only with the profile's proxy (D5) |
| reCAPTCHA v2 | A frame `www.google.com/recaptcha/api2/anchor` or `.../enterprise/anchor` (also `www.recaptcha.net`) | `k` of the anchor URL; `size=invisible` marks invisible; `/enterprise/` marks Enterprise; `data-s` when present | Built-in (checkbox only, not invisible), all four providers |
| Arkose | A frame from `client-api.arkoselabs.com` or `*.arkoselabs.com` | The public key from the frame URL (the `/v2/<key>/` path part, or `pk=`), the API subdomain, and `data[blob]` when the page exposes it | 2Captcha, Anti-Captcha |
| Image text captcha | A site recipe matches (below) | The image box and the answer field from the recipe | All four providers |
| hCaptcha | A frame from `hcaptcha.com` | `sitekey` in the frame URL fragment | None today |
| reCAPTCHA v3 | `grecaptcha.execute` on a page with no visible widget | Not detectable without an early script | None (1.5) |
| AWS WAF, GeeTest, DataDome | Their frames or scripts (`geo.captcha-delivery.com` for DataDome) | | None today |

A widget frame counts when the engine reports it visible. A Turnstile frame also counts when its
box meets the viewport: Cloudflare puts that frame in a closed shadow root, and the engine then
reports it as not visible. On the `2captcha.com` Turnstile demo of 2026-12-02 a person saw the
checkbox while the frame read `visible: false`.

A site recipe names one page shape and how to solve it as an image text captcha:

| Recipe | Match | Image | Answer field | Submit |
|---|---|---|---|---|
| Facebook text captcha | An `img` whose source path starts `/captcha/tfbimage/` on `facebook.com` or `instagram.com` | That image | The text field below the image | The submit button of the form (the role `button` in the same form) |

A "Confirm you're human" page with a `www.facebook.com/captcha/tfbimage/` image has this
shape. A new recipe is one entry in the recipe table of the
code. A detector or recipe miss leaves the page as it is.

Answer to "what else?": the common kinds on large sites are reCAPTCHA, Turnstile and the
Cloudflare challenge (sites behind Cloudflare), the Facebook text captcha, hCaptcha, Arkose and
AWS WAF. Version 1 covers all of them except hCaptcha and AWS WAF, which wait for a provider and
a delivery path.

### 2.5 The chain, attempts and outcomes (D3, D14)

For one challenge:

1. Walk the solvers in order. Skip a solver that is off, lacks the kind, lacks a key, or is a paid
   solver past the daily cap.
2. Give the solver up to "Attempts per solver" tries, while the challenge total stays under
   "Attempts per captcha".
3. After each try, run the success check of the kind (2.8). On success, record it and stop.
4. On a failure, wait "Wait between attempts", check that the challenge is still there, and try
   again or move to the next solver.
5. When every solver is used up, record `failed`, start the page pause (D14) and leave the page.

A challenge that disappears during the wait counts as `gone`, with no further attempt. A provider
error decides the next step:

| Provider error | Next step |
|---|---|
| `ERROR_KEY_DENIED_ACCESS`, `ERROR_ZERO_BALANCE` | Mark the solver unavailable until the key changes or the operator presses Test. Move to the next solver. |
| `ERROR_TASK_NOT_SUPPORTED`, `ERROR_WRONG_TASK_TYPE` | Move to the next solver for this kind until restart. |
| `ERROR_CAPTCHA_UNSOLVABLE`, `ERROR_TASK_TIMEOUT`, our answer timeout | A failed attempt. |
| `ERROR_RATE_LIMIT` | A failed attempt, and a 10 s pause for that solver. |
| A network error or HTTP 5xx | A failed attempt. |

### 2.6 The built-in solver (D4, D13)

For a Turnstile widget:

1. Wait up to 8 s for the widget to settle. A non-interactive Turnstile often fills its response
   field with no action. A filled field is a success with no click. The response field is
   `input[name="cf-turnstile-response"]`, or the input whose id is `cf-chl-widget-<id>_response`.
   A page can rename the field with `response-field-name`, as the Cloudflare sign-up page does
   (`cf_challenge_response`, 2026-12-17), but Turnstile keeps that id.
2. Otherwise read the widget frame's box from `listFrames`. The checkbox sits at a fixed place in
   the widget, so the click point comes from the box: 28 px from the left edge, at the vertical
   middle, with a random offset of up to 4 px.
3. Bring the widget into view (R8). The click point comes from the page node of the widget, in
   the page's CSS pixels, which `clickAt` takes. That node is the iframe, or the empty Turnstile
   shadow host, whose box matches the `listFrames` box at one scale. A phone profile needs this:
   `listFrames` gives its boxes at 0.938 of the page's pixels on a Pixel 10 (2026-12-17). When
   the box is not wholly inside the viewport, the wheel turns once with human input to put the
   box in the middle. The box is then read until two reads agree, since the scroll animates.
4. Clear the click point (R8). The top document lists the elements at the point. A layer above
   the widget, such as a cookie banner's dark filter, takes the click. A layer of a known consent
   banner is closed by a human click on its first dismiss button whose centre is in view, and
   the point is checked again for up to 3 s. The first known banner is OneTrust
   (`#onetrust-consent-sdk`, button `#onetrust-reject-all-handler`, else
   `.onetrust-close-btn-handler`). A phone shows only the close button. Any other layer fails
   the try with `widget_covered` and no click, so the chain moves on.
5. Click once with `clickAt` and in-engine human input, after a human mouse move.
6. Wait up to 20 s for the success check.

On the Cloudflare challenge page the same steps run on the widget of that page. Success there is
the page leaving the challenge (a new title or URL) or a new `cf_clearance` cookie for the host.

For a reCAPTCHA v2 checkbox (A1), not an invisible one:

1. Read the anchor frame's box. The checkbox sits 27 px from the left edge, at the vertical
   middle, with a random offset of up to 4 px.
2. Bring the anchor into view and clear the click point, as steps 3 and 4 of the Turnstile list
   say. Click once with human input, after a human mouse move.
3. Wait up to 10 s. The anchor checked state, or a filled `g-recaptcha-response`, is a success.
   A visible image grid frame (`/recaptcha/api2/bframe` or `.../enterprise/bframe`) is a
   failure, and the chain moves to the next solver. The provider token then also closes the grid.

### 2.7 Providers (D5, D12)

A provider entry holds its id, label, base URL, the task type for each captcha kind with and
without a proxy, its proxy field format, a price per 1000 solves for the cost estimate, and its
polling interval. The createTask adapter does:

1. `POST <base>/createTask` with `clientKey` and the task. A synchronous answer, such as an image
   task at CapSolver, is used at once.
2. Poll `POST <base>/getTaskResult` at the provider's interval until `status` is `ready`, the
   answer timeout passes, or an error comes.
3. `POST <base>/getBalance` for the Test button and the balance shown on the tab.

Task types, without a proxy and with one ("none" means the provider has no such task):

| Kind | CapSolver | Capzy | 2Captcha and Anti-Captcha | Answer field |
|---|---|---|---|---|
| Turnstile | `AntiTurnstileTaskProxyLess`; with proxy: none | `AntiTurnstileTaskProxyLess`; `AntiTurnstileTask` | `TurnstileTaskProxyless`; `TurnstileTask` | `token` |
| Cloudflare challenge page | none; `AntiCloudflareTask` | none; `AntiCloudflareTask` | none | `cookies.cf_clearance`, `userAgent` |
| reCAPTCHA v2 | `ReCaptchaV2TaskProxyLess`; `ReCaptchaV2Task` | `ReCaptchaV2TaskProxyLess`; `ReCaptchaV2Task` | `RecaptchaV2TaskProxyless`; `RecaptchaV2Task` | `gRecaptchaResponse` |
| reCAPTCHA v2 Enterprise | `ReCaptchaV2EnterpriseTaskProxyLess`; `ReCaptchaV2EnterpriseTask` | the same names | `RecaptchaV2EnterpriseTaskProxyless`; `RecaptchaV2EnterpriseTask` | `gRecaptchaResponse` |
| Arkose | none | disabled at Capzy on 2026-12-02 | `FunCaptchaTaskProxyless`; `FunCaptchaTask` (`websitePublicKey`, `funcaptchaApiJSSubdomain`, `data`) | `token` |
| Image text | `ImageToTextTask` (`body` in base64) | `ImageToTextTask` | `ImageToTextTask` | `text` |

The common task fields are `websiteURL`, `websiteKey`, and `isInvisible` for an invisible
reCAPTCHA. Turnstile options go as `metadata.action` and `metadata.cdata` at CapSolver, as
`action` and `cdata` at Capzy, and as `action` and `data` at 2Captcha and Anti-Captcha.

| Provider | Base URL | Proxy fields | Poll | Prices per 1000 (provider pages, 2026-12-02) |
|---|---|---|---|---|
| CapSolver | `https://api.capsolver.com` | `proxy` as `http:host:port:login:password` | 3 s | Turnstile $1.2, CF challenge $1.2, reCAPTCHA v2 $0.8, v2 Enterprise $1.0, image $0.4 |
| Capzy | `https://api.capzy.ai` | `proxyType`, `proxyAddress`, `proxyPort`, `proxyLogin`, `proxyPassword` | 2 s | reCAPTCHA v2 $1.00, CF challenge $1.20; Turnstile and image not confirmed |
| 2Captcha | `https://api.2captcha.com` | the same five fields | 5 s | Turnstile EUR 1.4, reCAPTCHA v2 EUR 0.99 to 2.8, Arkose EUR 1.4 to 50, image EUR 0.5 to 1 |
| Anti-Captcha | `https://api.anti-captcha.com` | the same five fields | 5 s | not confirmed |

Sources: `https://docs.capsolver.com/en/guide/api-support/`, `https://capzy.ai/docs`,
`https://capzy.ai/pricing`, `https://2captcha.com/api-docs`, `https://anti-captcha.com/apidoc`,
read on 2026-12-02. A price is only an estimate for the operator's view. The provider's balance
is the truth. A provider with another protocol adds one adapter file with the same three
operations: create, result and balance.

A task uses the proxy variant when "Solve through the profile's proxy" is on, the provider has
that variant, and the profile's launch has one fixed upstream proxy: a plain HTTP or SOCKS5 proxy
with host, port and login. A proxy script, or a launch with no proxy, gives proxyless tasks. A
proxy task also sends the profile's user agent as `userAgent`. The Cloudflare challenge page is
skipped at a provider when the launch has no fixed upstream proxy.

Requests go from core directly to the provider, not through the profile's proxy. They use a
POST JSON client with a 15 s timeout per HTTP request. The key and the proxy password are read
for each task and never logged.

### 2.8 Answer delivery and the success check (D6, D13)

| Kind | Delivery | Success check |
|---|---|---|
| Turnstile (provider token) | Set every Turnstile response field of the widget's form (the field of 2.6 step 1), then call the global function named in `data-callback` with the token | The field holds the token and the widget frame shows no error within 10 s |
| reCAPTCHA v2 | Set `textarea#g-recaptcha-response` (and each `g-recaptcha-response` textarea of the widget), then call the callback of that widget: `data-callback`, or the callback in the reCAPTCHA client registry `___grecaptcha_cfg.clients` | Within 10 s: the anchor frame shows the checked state, the page navigates, or the token stays in the response field for 2 s with no image grid. A delivered token never ticks the anchor (Google's demo page, 2026-12-02). |
| Cloudflare challenge page (provider) | Set the `cf_clearance` cookie of the answer on the host with `setCookies`, then reload the tab | The page leaves the challenge within 10 s of the reload |
| Arkose | Set each `input[name="fc-token"]`, `#FunCaptcha-Token` and `#verification-token` of the page, then call the global function named in `data-callback` with the token | The Arkose frame closes, or the page navigates, within 10 s |
| Image text | Click the answer field, select its text, type the answer with human timing, then click the submit button when "Submit image captchas" is on | The page navigates, or the image changes (a wrong answer gives a new image), within 10 s. A new image is a failure. |

Delivery runs in the main world, since callbacks are page functions. A widget whose callback was
passed to `turnstile.render` in code, with no `data-callback`, cannot take a provider token
through this path. The built-in solver still covers it with a click. An Arkose flow that takes
its token only through the Arkose enforcement script, as some sign-in pages do, fails the success
check, and the chain moves on.

A wrong image answer is reported to the provider when its API has a report call (Capzy
`/reportIncorrectCaptcha`). That report is a courtesy and never blocks the chain.

### 2.9 Storage (D8, D10)

| Store | Content |
|---|---|
| `settings` key `solvers` | JSON: master switch, chain order with each solver's enabled flag, kind switches, the attempt and timing values of 2.2, excluded hosts. |
| Secret store `solver-key/capsolver`, `solver-key/capzy`, `solver-key/2captcha`, `solver-key/anticaptcha` | The API keys. Listed only as `{name, set}`. |
| `profile_options.solver_mode` | `inherit`, `on` or `off`. Default `inherit` for every profile, old ones included. |
| Table `solver_events` | One row per attempt: id, profile id, tab id, time, host, kind, solver id, attempt number, outcome (`solved`, `failed`, `gone`, `skipped`, `no-solver`), error code, duration in ms, estimated cost in cents. Rows older than 30 days are deleted at startup. |

Profile export and transfer carry `solver_mode`. They never carry keys or `solver_events`.

### 2.10 The Solvers tab (D1)

A sidebar item "Solvers" with the `check` icon sits between "Extensions" and "Sync". The icon set
has no shield. The page cards use the full content width, since the solver rows and the recent
solves table do not fit the 760 px of the Settings cards. The page has these sections, top to
bottom:

1. **Header.** Title "Captcha solvers" and the master switch "Solve captchas automatically".
   Under it, one line: "Today: 7 solved, 1 failed, 5 paid, about $0.01." With a cap set, the
   paid count reads "5 paid of 100"
2. **Solver order.** One row per solver, in chain order. A row shows a drag handle, the solver
   name, the kinds it covers as chips, the key state ("Key set" or "No key"), the balance, a
   "Set key" button, a "Test" button and the enabled switch. Built-in has no key and no balance.
   Up and down buttons also move a row, for the keyboard.
3. **Captcha types.** One switch per kind of 2.4, with "No solver yet" on the unsupported kinds.
4. **Attempts and timing.** The numeric settings of 2.2, each with its range.
5. **Sites.** "Never solve on these sites", the existing site list editor.
6. **Recent solves.** The last 50 rows of `solver_events`: time, profile, host, kind, solver,
   outcome and duration.

"Set key" opens a dialog with one password field. It saves through the secret route and never
shows the old key. "Test" calls `getBalance` and shows the balance or the provider's error code.
A row has no drag handle in the kit today, so the board draws a new six-dot grip.

Today the sidebar has no Solvers place. The target:

![Target: the Solvers tab with every section](assets/2026-12-02-captcha-solvers/desktop-solvers.svg)

![The Set key dialog over the Solvers tab](assets/2026-12-02-captcha-solvers/dialog-set-key.svg)

The boards come from `docs/specs/assets/2026-12-02-captcha-solvers-boards.py`.

### 2.11 Agents and clients (D9)

| Surface | Addition |
|---|---|
| MCP tool `captcha_state` | The challenges the detector sees on the tab now: kind, frame, site key, and whether a solver covers it. |
| MCP tool `solve_captcha` | Runs the chain once on the tab, with the app's attempt settings, also when automatic solving is off. Returns the outcome, the solver and the attempts. Needs at least one usable solver. |
| Python client | `page.captcha_state()` and `page.solve_captcha(timeout_ms=...)`, on the same tools. |

While an agent tool runs on a tab, the watcher waits for the tab's input lane. It acts only
between agent calls.

### 2.12 HTTP API (D8, D10)

| Route | Use |
|---|---|
| `GET /api/solvers` | The settings, each solver with its kinds, enabled flag, key state and last balance. |
| `PATCH /api/solvers` | Changes settings. Values outside 2.2's ranges get 400 with the field name. |
| `PUT /api/solver-keys/:provider` `{value}` and `DELETE /api/solver-keys/:provider` | Set or remove a key. No route returns a key. |
| `POST /api/solvers/:provider/test` | Calls `getBalance`. Returns the balance or the provider's error code. |
| `GET /api/solvers/events?limit=&profileId=` | The newest rows of `solver_events`, plus today's counts and cost. |

### 2.13 Warm-up (D11)

With solving on for the profile (its own mode, or "Use app setting" with the switch on), the
warm-up's captcha rule hands the challenge to the chain. On `solved` the session goes on. On
`failed`, `no-solver` or a skipped kind, the rule acts as D8 of the warm-up spec says: a
screenshot, the session ends, and the profile pauses in its plan. With solving off for the
profile, the warm-up behaves exactly as today.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. `contracts/db/app-schema.sql` gains `CREATE TABLE IF NOT EXISTS solver_events` and the column
   `solver_mode TEXT NOT NULL DEFAULT 'inherit'` on `profile_options`, added by
   `addMissingColumns`.
2. A missing `solvers` key reads as the defaults of 2.2. The first save writes the whole object.
3. A missing `solvers` key reads as on (A5), so an existing install starts solving with the
   built-in solver after the update. The migration never writes a key.
4. No environment variable. The provider base URLs live in the registry, and a test points them
   at the fake provider through the core's dependency injection.

### 3.2 Documentation

- `docs/architecture.md`: the captcha watcher, the chain and the provider registry, beside the
  warm-up section.
- `contracts/src/engine-ipc.md`: no change. The watcher uses existing calls.
- `packages/antidetect-client/README.md`: `captcha_state` and `solve_captcha`.
- The help panel: one entry for the Solvers tab, stating that a provider receives the page URL,
  the site key and captcha images.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Chain order | A fake provider pair, with the first answering `ERROR_ZERO_BALANCE`: the second solves, and `solver_events` holds both rows in order. |
| Attempts | A fake provider that always answers `ERROR_CAPTCHA_UNSOLVABLE`: exactly "Attempts per solver" calls to it, at most "Attempts per captcha" in total, then `failed` and a 10-minute page pause. |
| Daily cap | No cap: paid attempts go on. Cap 2: the third paid attempt of the day is `skipped`, with no provider call. |
| Proxy tasks | A profile with a plain proxy and the setting on: the fake provider receives the proxy variant with the proxy fields and the profile's user agent. A proxy script, or the setting off: the proxyless variant, with no proxy field. No request carries a cookie. |
| Built-in on reCAPTCHA | A fixture anchor frame: one click inside the checkbox. A fixture that then shows a `bframe`: a built-in failure, and the next solver runs. |
| Cloudflare challenge at a provider | A fake answer with `cf_clearance`: the cookie is set on the host and the tab reloads. |
| Arkose delivery | A fixture with `fc-token` and `data-callback`: the field holds the token and the callback ran once. |
| Key privacy | `GET /api/solvers` and every log line hold no key value and no proxy password. A key set through the route is in `secrets.json` under `solver-key/`. |
| Detector | Fixture pages with Cloudflare's always-pass test key `1x00000000000000000000AA`, Google's test key `6LeIxAcTAAAAAJcZVRqyHh71UMIEGNQ_MXjiZKhI` (normal and invisible), an hCaptcha frame and a Facebook-shape image page: each gives the right kind and key. |
| Built-in on Turnstile | The fake engine's `/challenge` page: the built-in solver clicks inside the widget box once and the success check passes. |
| Token delivery | A fixture with `data-callback`: after a fake token, the field holds it and the callback ran once with it. |
| Image recipe | A fixture with a text image: the fake provider's answer is typed into the field, and submit is clicked only when the setting is on. |
| Exclusions | A captcha on an excluded host, or of a kind turned off, is logged and never solved. |
| Profile mode | Mode Off with the switch on: no watcher. Mode On with the switch off: a watcher. |
| Agent lane | An agent click and a watcher click on one tab never interleave: the input log shows one gesture finish before the next begins. |
| Warm-up | A solved captcha keeps the warm-up session going. A failed one stops it as before. |
| No endpoint | A session with `NO_AUTOMATION_ENDPOINT` gets no watcher, and the tab names that profile. |

The gate is `bash tools/verify.sh` (`harness.gateCommand`). This document renders with
`ah spec render docs/specs/2026-12-02-captcha-solvers.md`.

### 3.4 Live qualification

- **L1. Built-in on public Turnstile pages.** A hidden profile opens a Turnstile demo page and a
  Cloudflare challenge page. Record the outcome, the click count and the time. No key is needed.
- **L2. CapSolver on a reCAPTCHA demo.** With the user's key and go, one solve on Google's
  reCAPTCHA demo page `https://www.google.com/recaptcha/api2/demo`. Record the time and the
  balance change.
- **L3. Capzy on the same page.** The same as L2 with a Capzy key.
- **L4. Chain on a second machine.** One running profile with Built-in, CapSolver and Capzy in that order,
  on the L1 and L2 pages. Record which solver won each captcha.

A live case is not permission to use a real account, and paid cases spend the user's credit.

Results of a local core on main (A6), with a fresh hidden profile and no proxy. The Test button
read the balance of each provider.

| Case | Page | Solver order | Result |
|---|---|---|---|
| L1 | `demo.turnstile.workers.dev` (non-interactive Turnstile) | Built-in | Solved, field already filled, no click |
| L1 | `2captcha.com/demo/cloudflare-turnstile` (interactive, test key `3x00000000000000000000FF`) | Built-in | Solved by one click in 9.4 s, after the closed shadow root fix |
| L1 | `nowsecure.nl` (interactive Turnstile on a normal page) | Built-in | Solved in 9.4 s |
| L1 | `www.scrapingcourse.com/cloudflare-challenge` ("Just a moment..." page) | Built-in | Detected as `cloudflare-challenge`. Cloudflare cleared the engine before the delay ended, so the rows read `gone` with no click. The page then read "You bypassed the Cloudflare challenge!" and held `cf_clearance`. |
| L2 | `www.google.com/recaptcha/api2/demo` | CapSolver | Solved in 7.6 s, estimated cost 0.08 cents. Google's submit then answered "Verification Success... Hooray!" |
| L3 | The same page | Capzy | Failed twice. Capzy answered `checkbox_not_found` ("reCAPTCHA v2 not solved"). A direct Capzy call with the same task failed the same way, and on `recaptcha-demo.appspot.com` Capzy timed out. |
| L3b | `demo.turnstile.workers.dev` | Capzy | Solved in 6.9 s through the app. |

Two faults found by L1 and L2 are fixed in the build of this spec: a Turnstile frame in a closed shadow root
read as not visible (2.4), and a delivered reCAPTCHA token failed the anchor check (2.8). L4 is
not run: the owner chose a local run only (A6).

### 3.5 Risks

- **Main-world script is visible to the page.** Delivery calls page functions from the main world.
  It is limited to the moment of delivery, and detection reads stay in the isolated world.
- **Proxyless tokens can fail on strict sites.** The provider solves from its own IP. The chain
  then moves on, and the attempt count bounds the cost.
- **Cost runaway.** A captcha loop could spend credit. The daily cap, the attempt limits and the
  10-minute page pause bound it.
- **Provider privacy.** A provider sees which pages a profile visits, captcha images, and with
  proxy tasks the proxy login and the user agent (A2). The help entry says so. The proxy setting
  turns proxy tasks off, and the excluded-site list keeps a host away from every provider.
- **Arkose delivery.** Some Arkose flows accept a token only through the enforcement script. Those
  fail the success check, and the attempt limits bound the cost.
- **Turnstile layout changes.** The built-in click point comes from the widget box. A Cloudflare
  layout change makes the click miss. The success check then fails, and the chain moves on.
- **Site terms.** Some sites forbid automated solving. The operator chooses where to turn it on.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Should the built-in solver also click the reCAPTCHA v2 checkbox? | Answered: yes (A1). |
| Q2 | May a provider receive the profile's proxy login, to solve Cloudflare challenge pages and proxy-bound tasks? | Answered: yes (A2). |
| Q3 | Add 2Captcha or Anti-Captcha now? Both still list Arkose. | Answered: yes (A3). |
| Q4 | Is 100 paid solves per day the right default cap? | Answered: no limit by default (A4). |
| Q5 | Should a new install start with the built-in solver on, since it costs nothing? | Answered: yes, solving is on by default (A5). |

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: the built-in solver also clicks the reCAPTCHA v2 checkbox (Q1). |
| A2 | The owner decided: a provider may receive the profile's proxy login (Q2). |
| A3 | The owner decided: add 2Captcha and Anti-Captcha now, which brings Arkose (Q3). |
| A4 | The owner decided: paid solves per day have no limit by default, and the user can set a cap (Q4). |
| A5 | The owner decided: solving is on by default (Q5). |
| A6 | The owner decided: the live run of R6 is local only. L4 on a second machine is not run. |
| A7 | The owner decided: the live runs use the owner's own provider keys. |

The owner approved the spec with these answers.

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | Solving is on after install and after the migration. The master switch and the per-profile mode decide whether a profile's watcher runs. | The profile mode check of 3.3, and a fresh database reads the switch as on. | merged |
| D2 | A running profile with solving on gets one captcha watcher in core, and a profile without the automation endpoint gets none. | The "No endpoint" and "Profile mode" checks of 3.3. | merged |
| D3 | The chain tries solvers in the operator's order and skips a solver without the kind, a key or quota. | The chain order check of 3.3. | merged |
| D4 | The built-in solver passes a Turnstile widget with no key, by waiting or by one human click, and clicks the reCAPTCHA v2 checkbox once. An image grid after that click is a built-in failure. | The built-in checks of 3.3. | merged |
| D5 | A profile with one fixed upstream proxy and the proxy setting on sends proxy tasks with that proxy and the profile's user agent. Every other case sends proxyless tasks. No provider request carries cookies. | A test captures the fake provider's requests for both cases. | merged |
| D6 | A provider token reaches the page's response field and its callback. | The token delivery check of 3.3. | merged |
| D7 | The detector names Turnstile, the Cloudflare challenge page, reCAPTCHA v2 and Enterprise, Arkose, the Facebook image captcha and hCaptcha. The unsupported kinds log `no-solver`. | The detector check of 3.3. | merged |
| D8 | Settings persist across restarts, keys are write-only, and a profile's mode persists. | The key privacy check of 3.3, and a restart test reads back each setting. | merged |
| D9 | Watcher input and agent input on one tab never interleave, and `solve_captcha` runs the chain on demand. | The agent lane check of 3.3, and a tool test of `solve_captcha` on the fake engine. | merged |
| D10 | Every attempt is logged with its outcome and estimated cost. Paid solving has no limit by default, and a cap the operator sets stops paid attempts. | The daily cap check of 3.3, and the events route returns the rows. | merged |
| D11 | With solving on, a solved captcha keeps the warm-up session going. A failed one stops it as the warm-up spec says. | The warm-up check of 3.3. | merged |
| D12 | CapSolver, Capzy, 2Captcha and Anti-Captcha all run through the one createTask adapter, each with its own type names and proxy format. A test provider added as a registry entry alone solves a fixture. | A test per provider entry against the fake provider, and a test that adds one more entry. | merged |
| D13 | The first action comes 1.5 to 4 s after detection, by default. Clicks and typing use in-engine human input. | A test with a fake clock reads the delay, and the engine input log shows `humanInput` gestures. | merged |
| D14 | A captcha that fails every attempt is not tried again on that page for the pause time. | The attempts check of 3.3. | merged |
| R1 | The Solvers tab shows the master switch, the ordered solver list with key state, balance, Test and Set key, the captcha types, attempts and timing, excluded sites and recent solves. | A UI test per section, and a screenshot beside the board. | merged |
| R2 | The profile editor sets "Captcha solving" to "Use app setting", "On" or "Off". | A UI test saves each value and reads it back. | merged |
| R3 | The settings route refuses a value outside the ranges of 2.2 and names the field. | A route test per numeric field. | merged |
| R4 | The Python client has `captcha_state` and `solve_captcha`. | Contract tests of the client against the tools. | merged |
| R5 | The architecture document, the client README and the help panel describe the solvers, including what a provider receives. | A reviewer reads the three texts. | merged |
| R6 | The built-in solver passes a public Turnstile page and a Cloudflare challenge page in our engine. | L1 on a local core (A6), with the results recorded in 3.4. | deployed |
| R7 | CapSolver and Capzy each solve Google's reCAPTCHA demo through the app. | L2 and L3 with the user's keys, results recorded in 3.4. | deployed |
| R8 | The built-in solver scrolls a widget below the fold into view, closes a OneTrust banner whose layer covers the checkbox, and fails with `widget_covered` and no click under any other layer. It reads a renamed Turnstile response field by its `cf-chl-widget-<id>_response` id. | The built-in checks of 3.3, and the built-in solver passes the Cloudflare sign-up page (`dash.cloudflare.com/sign-up`) on a local core. | deployed |
