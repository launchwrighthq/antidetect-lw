# Profile warm-up: a robot that browses before first use

Date: 2026-11-22
Status: approved

A new profile has an empty history, no cookies and an empty cache. A site that reads those
signals sees a browser that was born a minute ago. Users of Multilogin, GoLogin, AdsPower, Dolphin
Anty and Octo Browser commonly "warm up" a profile first: they browse ordinary sites in it for a
few days. Today the app has no such routine, so a user does it by hand or with an own script.
This spec delivers:

1. **Warm-up plans.** A user picks one or many profiles, a site list and a schedule, for example
   20 minutes a day for 5 days. The core runs one browsing session per profile per day, on the
   hidden display by default.
2. **Human browsing through the existing input path.** The robot opens sites, reads with human
   dwell times, scrolls, follows internal links, answers cookie banners, searches on a search
   engine and can watch a video. Every gesture goes through the in-engine planner, the path the
   agent tools use.
3. **Matching geography.** The site list, the profile locale and the proxy exit are in one country,
   or the session does not start.
4. **Stop rules, progress and a log.** A captcha, a login wall or a proxy failure stops or redirects
   the robot. The tile, a progress panel and a per-profile log show what happened.

## 1. Scope and current behavior

### 1.1 What the user asked

The agent offered a ranked list of common antidetect features that the app lacks. The owner
approved features 1 to 8, 10 and 11, declined 9 and deferred 12. Each approved feature gets its
own spec.

The approved row of the feature table:

| # | Feature | What it is |
|---|---|---|
| 6 | Profile warm-up | A robot that browses chosen sites to build history and cookies before first use |

The session brief of 2026-11-22 adds the scope: built-in site lists by country and theme plus user
lists, scroll, read, internal links, cookie banners, search, optional video, one or many profiles,
the hidden display by default, a schedule, progress, a log, and stop rules for a captcha, a login
wall and a proxy failure. It asks where the robot runs, how scheduled work runs once with more
than one core, how the robot picks links with no page-visible script, and what it never does.

Item 9 of the same list, a no-code automation builder, is refused. This spec adds no general
automation editor: a plan has fixed fields only.

### 1.2 Acting accounts

The actor is the user of the app on a Linux host, through the UI or the HTTP API. The robot runs in
the core daemon (`app/core`) and drives profiles that the user owns. It signs in to no account. A
live case on real sites (L2) needs the user's go and a proxy of the user's choice. No live case
uses a real account.

### 1.3 Current implementation (before this spec)

| Area | Implemented | Gap |
|---|---|---|
| Tool path | `POST /api/profiles/:id/tools/:name` (`app/core/src/toolRoute.ts`) runs one tool through the `ToolDispatcher` that the MCP server shares. `CoreApi.runTool` refuses a profile with no session (409 `not_launched`). | Nothing in the core calls tools by itself. |
| Human input | `automationController.ts` routes `click`, `hover`, `type`, `press`, `scroll` and the pointer tools to `AutomationClient`. The planners of `app/engine-host/src/input/` plan the path and the timing, and `EngineInputInjector` sends each gesture to the engine (agent-control spec 2.5). | No caller decides what to click or how long to read. |
| Reads | `snapshot` returns `url`, `title`, the accessibility tree and `elements` (`ref`, `role`, `name`, `box`). `evaluate` runs in an isolated world by default. `list_frames` and the locator tools work in child frames. | No link list with targets. A snapshot element has no `href`. |
| Navigation | The engine `navigate` method commits with `PAGE_TRANSITION_TYPED \| PAGE_TRANSITION_FROM_ADDRESS_BAR` (`engine/overrides/chrome/browser/antidetect/automation/navigate_method.cc`). | None. A direct visit reads as a typed URL. |
| Hidden display | `POST /api/profiles/:id/launch {"display":"hidden"}` runs the engine on a private `kwin_wayland --virtual`. A host without the tools refuses with 422 `display_unavailable`. | None. |
| Stop | `SessionManager.stop` calls the engine `close` method first, so the cookies of the last seconds stay (hidden-display D12). | None. |
| Proxy | A launch starts the provider or script lease (`proxyLeases.ts`) and its exit gate (`proxyGate.ts`). A static proxy gets a check, and a failed check does not block the launch (`sessionManager.ts`). `checkProfileProxy` returns the exit country. | Nothing compares the exit country with the sites a robot visits. |
| Locale | `contracts/src/locales.ts` lists 37 locales, each with a `country`. The tile compares the locale country with `exitCountry` (`app/ui/src/app/localeMatch.ts`). | None. |
| Profile status | `profiles.status` is `new`, `warming`, `active`, `flagged` or `retired` (`contracts/db/app-schema.sql`). The UI filters by it. | Nothing sets `warming` by itself. |
| Self-test | `POST /api/profiles/:id/self-test` runs the local config-consistency check (`selfTestStore.ts`). | None. |
| Schedules | The core has no scheduled work. `ipIntelCache.ts` and `scriptStore.ts` claim rows in one statement so two replicas do not collide. | No plan, session or event table. |
| UI | The tile overflow menu holds Edit, Clone, Check proxy, Self-test and Delete (`app/ui/src/screens/ProfileTile.tsx`). Settings holds Engine, Device database, Automation and Background service. | No warm-up entry, dialog, progress or site list screen. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| `docs/specs/2026-11-20-agent-control-real-engine.md` section 2.5 (input in the engine) | No change. The robot is one more caller of the same planners and gestures. |
| `docs/specs/2026-11-20-python-client.md` section 2.3 (tool route) | No change. The robot calls the dispatcher in process, as the tool route does. |
| `docs/specs/2026-11-21-hidden-display.md` D5, D10, D12 | No change. A plan picks the display per session, refuses an unsupported host and stops through the engine `close`. |
| `docs/specs/2026-11-19-antidetect-app.md` D41 (locale and region) | No change. The robot reads the effective locale and its country. |
| `docs/specs/2026-11-20-proxy-exit-gate.md` section 2.3 | No change. A lease that finds no working exit fails the launch, and the robot records `proxy_failed`. |

Sibling specs of 2026-11-22 own pieces that this spec uses:

| Sibling | What this spec takes from it |
|---|---|
| `docs/specs/2026-11-22-bulk-actions.md` | Multi-select and the selection bar of its section 2.8. This spec adds a "Warm up" button to that bar. It opens the dialog of 2.11 with the selected profile ids in the shown order. That spec excludes a bulk warm-up of its own. |
| `docs/specs/2026-11-22-team-sharing.md` | The run lock that keeps one profile in one place across machines. A warm-up session takes it like any launch (its section 1.4). Until it lands, see risk "Two cores, one data folder". |
| `docs/specs/2026-11-22-profile-organisation.md` | Statuses as rows with the seeded ids `new`, `warming` and `active` (its D3), tags and trash. D11 sets the status by those ids. A profile moved to the trash stops its warm-up (D13). |
| `docs/specs/2026-11-22-cookie-import-export.md` | A user who has cookies already imports them. Warm-up builds new ones. |

### 1.5 Exclusions

- The robot never signs in, signs up, posts, comments, buys, adds to a cart, or solves or clicks a
  captcha (2.7).
- No LLM agent and no MCP client. The robot is fixed code in the core.
- No general automation editor and no user script step in a plan (item 9 is refused).
- No multi-select UI. `bulk-actions` owns it. This spec adds only the "Warm up" button of its
  selection bar.
- No cross-machine run lock. `team-sharing` owns it.
- No warm-up methods in the Python client in this spec (Q5). A script calls the HTTP routes.
- No site list download from a server. Built-in lists ship with the app.
- No warm-up of extensions, wallets or Google sign-in.
- No warm-up data in the profile archive of `profile-backup-transfer`. The history, cookies and
  cache that warm-up builds live in the profile folder, which the archive already carries.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | The robot runs inside the core as a warm-up service. It calls the in-process `ToolDispatcher`, the path of the tool route (2.2). | The core owns the engine processes and the database, keeps running with the window closed, and the UI reads progress from it. | An external script on the Python client: it needs its own long-running process and schedule store on each host, and the UI cannot show its progress. An MCP agent: cost, a different result per run, and it needs `allowAgents`. |
| D2 | Plans, sessions and events live in the app database. Every core runs a 30 s tick, and a session runs on the core that claims its row in one statement (2.3). | The engine is a child process of the core that launches it, so the session row is the unit of work. A claim with a heartbeat recovers from a dead core. | A leader lock: one core would run every session and the claim per row gives the same "once" guarantee. A bare timer per core: it runs each session N times. |
| D3 | The robot picks links from one fixed read in the isolated world and clicks at a point inside the link box with `click_at` (2.5). | The page sees a trusted click on a human path and no script of its own world. The link box comes with the target URL, which a snapshot element lacks. | A main-world script: the page can observe it. `navigate` to each link: every page would read as a typed URL with no referrer. Per-site CSS selectors: they rot with each site redesign. |
| D4 | Built-in site lists ship as JSON files, one per locale country plus one global list. User lists live in a table (2.4). | Each of the 37 locales gets sites of its country and language with no network fetch. | One world list: a German profile would read US news. Lists fetched from a server: an outside dependency, and the server learns which countries a user warms. |
| D5 | Before each session the core checks that the list country, the locale country and the exit country of a fresh proxy check are equal. A mismatch starts no engine (2.8). | A warm-up in the wrong country builds the history that a fraud check flags. | A warning only: the robot would then build the wrong history on purpose. |
| D6 | The robot browses by a fixed action mix and timing table, from a random generator seeded per plan, profile and day (2.6). | The run is reproducible in a test and differs between profiles and days. | Recorded human traces replayed: the same trace on many profiles links them. |
| D7 | The robot works from an allowlist of tools and actions. It never types outside a search box and never submits a form other than a search (2.7). | The scope of the robot is reviewable in one place, and a test asserts it. | A blocklist of bad actions: a new site can offer an action that no list names. |
| D8 | Stop rules: a captcha ends the session and pauses the profile in the plan, a login wall makes the robot leave the site, and a proxy failure ends the session (2.9). | A captcha needs a person and a second try burns the exit. A login wall is normal on many sites. | Retry on a captcha: it raises the score of the exit with the captcha provider. |
| D9 | A session runs hidden by default. A plan can ask for visible. A host without hidden support refuses a hidden plan with `display_unavailable` (2.10). | The robot must not cover the user's screen. The refusal rule is that of hidden-display D10. | A silent fallback to a visible window. |
| D10 | One session per profile per day, at a random time inside a daily window of the profile's time zone, with a budget of minutes per day. A core runs at most `warmupConcurrency` sessions at once (2.3). | A browser that wakes at 03:00 local time each day is a signal. Each hidden session costs about one compositor and one engine of memory. | A session at plan creation time each day: all profiles of a batch would start in the same minute. |
| D11 | A plan moves a profile from `new` to `warming` at its first session, and from `warming` to `active` when the profile's last session ends (2.12). | The status column and its filter already exist. A status the user set stays. | A second status field for warm-up: two fields would disagree. |
| D12 | Before its first session, each profile passes the self-test config check. A failed check refuses the profile with `self_test_failed` (2.8). | A profile with a broken config builds history that a later fix throws away. | No check: the robot would warm a profile that cannot pass. |
| D13 | A profile in a warm-up session is a running hidden profile. Stop and Show on it end the session first with `stopped_by_user`. A profile that is running for the user defers its due session (2.12). | The user always wins, and the hidden-display routes keep their meaning. | A take-over that hands the robot's session to the user: the robot would then act in a window that the user drives. |
| D14 | Warm-up adds no signal that a page can read: no DevTools port, no extension, no main-world script, trusted input only (2.13). | The product rule of every spec. | None. |
| D15 | The UI adds a "Warm up" item to the tile menu, a warm-up dialog, a tile chip, a progress panel with the log, and a "Warm-up sites" section in Settings (2.11). | The user starts, follows and stops a plan where the profile lives. | A new top-level screen: one more tab for a feature that acts on profiles. |
| D16 | The log is one event row per action. It keeps 30 days, and a PNG screenshot only for a stop event (2.9). | The user sees why a session stopped. A screenshot of every page would grow the database by megabytes per session. | A log file on disk: another replica cannot read it. |

### 2.2 Where the robot runs (D1)

A new module folder `app/core/src/warmup/` holds the warm-up service. It has one concern per
file: the plan store, the session store, the event store, the scheduler tick, the browsing loop,
the page readers and the site list loader. `buildCore.ts` builds the service with the
`SessionManager`, the `ToolDispatcher`, `ProxyLeaseService`, the proxy check and `SelfTestStore`.

A session runs these steps:

1. Check the gates of 2.8. A failed gate ends the session with its code and starts no engine.
2. Launch the profile through `SessionManager.launch` with the plan's display.
3. Call `set_dialog_policy {"action":"dismiss"}`, so an `alert` or a `beforeunload` cannot block
   the tab.
4. Run the browsing loop of 2.6 until the budget is spent or a stop rule fires.
5. Read the cookie count with `get_cookies`, write the session counters, and stop the profile
   through `SessionManager.stop`. The stop calls the engine `close` first, so the cookies stay.

Each tool call goes through `ToolDispatcher.run` with the profile id, exactly as
`CoreApi.runTool` does. The robot does not need `automation.allowAgents`, because it opens no
outside endpoint. A user who wants an outside script to warm a profile uses the tool route as
today.

### 2.3 Schedule and claims (D2, D10)

A plan holds its fields (2.11), and the core writes one session row per profile per day when the
plan is created.

| Field | Range | Default |
|---|---|---|
| `minutesPerDay` | 5 to 120 | 20 |
| `days` | 1 to 30 | 5 |
| `window` | `start` and `end` as `HH:MM`, at least `minutesPerDay` plus 10 minutes apart | `09:00` to `22:00` |
| `startNow` | true or false | true |
| `display` | `hidden` or `visible` | `hidden` |

The window uses the time zone that a launch of the profile uses (spec D41 order). For day 1 with
`startNow`, the session is due at once. For each other day, the due time is a random minute
between `window.start` and `window.end` minus the budget, in that time zone, stored in UTC. Two
sessions of one plan never fall due less than 5 minutes apart. The budget of a session is
`minutesPerDay` times a random factor from 0.85 to 1.15.

Every core runs a tick every 30 s. The tick runs on every replica, and the claim makes each
session run once. A tick does these steps:

1. Renew the claim of each session that this core runs: `claim_expires_at` becomes now plus 90 s.
2. Mark a session `interrupted` when its state is `running` and its claim expired. Its engine
   died with its core. When 5 minutes or more of its window remain, it becomes `due` again with
   the rest of its budget. Otherwise it becomes `missed`.
3. Mark a `due` session `missed` when its window ended (Q1).
   Then one statement moves each `active` plan whose sessions are all final to `done`. A second
   core changes zero rows, and a `claimed` or `running` session keeps its plan `active`.
4. Claim due sessions up to the free slots of `warmupConcurrency`. The claim is one statement:
   `UPDATE warmup_sessions SET state = 'claimed', owner = ?, claim_expires_at = ? WHERE id = ? AND state = 'due'`.
   A core that gets zero changed rows lost the claim and moves on.
5. Delete events older than 30 days. The delete is idempotent, so every replica may run it.

A core that stops ends its running sessions the same way. Each goes back to `due` with the rest of
its budget, or becomes `missed` by the 5-minute rule.

`owner` is a random id that a core makes at start (`app/core/src/ids.ts`). `warmupConcurrency`
is a new setting from 1 to 4, default 2. It is per core, because each core spends its own memory.

A due session whose profile has a running session, started by the user or an agent, waits. The
tick tries again at each run until the window ends.

### 2.4 Site lists (D4)

A built-in list is a JSON file in `app/core/warmup-sites/`, one per locale country
(`DE.json`, `FR.json`) and `global.json`. Its id is `builtin:<country>` or `builtin:global`.

| Field | Meaning |
|---|---|
| `country` | ISO 3166-1 alpha-2, or `global` |
| `language` | The main language tag, for the consent phrases and the search terms |
| `searchEngine` | The home URL of the search engine of the country, for example `https://www.google.de/` |
| `searchTerms` | At least 10 everyday queries in the language |
| `sites` | At least 20 entries of `{url, theme, video?, videoPath?}` over at least 4 themes |
| `checkedAt` | The date of the last reachability check of every entry |

The themes are `news`, `reference`, `shopping`, `weather`, `sport`, `entertainment`, `video`,
`tech`, `travel` and `food`. A site of a list is a public page that needs no account to read.
`tools/warmup-sites-check.mjs` loads each entry once and writes `checkedAt`. A person runs it at
curation time. It is not part of the gate, because it needs the network.

`app/core/warmup-sites/consent-phrases.json` holds the accept and the reject phrases of cookie
banners for each language of `LOCALES`, for example "Alle akzeptieren" and "Alle ablehnen".

A user list has a name, a country (a locale country or `global`), sites with a theme each, and
optional search terms. The UI takes the sites as pasted URLs, one per line. A list for a country
is used only with profiles of that country (2.8).

A plan uses the built-in list of the profile's locale country by default. The user can add user
lists of the same country, and can turn themes off. The global list adds at most 30% of the
direct visits, when the plan keeps it on.

### 2.5 How the robot reads a page and picks a link (D3)

The robot calls only `snapshot`, `list_frames`, `load_state`, `wait_for_load_state`, the locator
tools without a script argument, and `evaluate` with one of its own fixed scripts. It never sets
`world` to `main`, never calls `wait_for_function` or `locator_evaluate`, and never runs text that
comes from a site list or a page.

The link read is one fixed `evaluate` script in the isolated world. It returns each anchor that is
visible in the viewport: `href`, the visible text, `target` and the box in viewport CSS pixels. The
robot keeps a link when every rule holds:

| Rule | Detail |
|---|---|
| Internal | The host equals the site host, or ends with `.` plus the site host without a leading `www.`. |
| Same tab | `target` is empty or `_self`. |
| Plain page | The scheme is `http` or `https`. The URL is not only a `#` fragment. The path ends in no file extension of a download (`.pdf`, `.zip`, `.exe`, `.dmg`, `.apk`, `.msi`). |
| No account or money | Neither the path nor the text matches the deny phrases: sign-in, log-in, log-out, register, account, cart, basket, checkout, subscribe, donate, and their forms in the profile language. |
| Big enough | The box is at least 8 by 8 CSS pixels and lies inside the viewport. |

The robot picks one kept link at random, weighted to the upper half of the viewport. It clicks
with `click_at` at a random point inside the box, at least 2 px from each edge. On a touch
profile the planner turns the click into a tap. When a click opens a new tab anyway,
`list_tabs` shows it, and the robot closes it with `close_tab`.

### 2.6 The browsing loop (D6)

The loop picks the next action from this mix. A share of an action that the plan turns off goes
to direct visits.

| Action | Share | What it does |
|---|---|---|
| Direct visit | 50% | `navigate` to a list site that this session has not opened. |
| Search | 25% | 2.6.1. Only with `search` on. |
| Return visit | 15% | `navigate` to a site that an earlier session of this profile opened, so its cookies come back. |
| Video | 10% | 2.6.2. Only with `video` on. |

On each page the robot reads. These values are design values, not measurements:

| Parameter | Value |
|---|---|
| Dwell per page | Log-normal, median 25 s, from 6 s to 120 s |
| Scroll step | `scroll` of 250 to 900 px, then a pause of 1.5 to 9 s |
| Scroll up | 15% of the steps, 150 to 400 px |
| Rest | On a desktop profile, 20% of the pauses add a `mouse_move` to a random text block |
| Follow a link after the dwell | 60% |
| Pages per site | 1 plus a geometric count (p 0.45), 5 at most |
| Pause between sites | 3 to 20 s |
| Cookie banner | 2.6.3, once per site per session |
| End | After the page in progress, when the budget is spent |

The random generator is seeded with the plan id, the profile id and the day number. A test with
the fake engine and fixture snapshots replays the same calls.

#### 2.6.1 Search

1. `navigate` to the list's `searchEngine`. Answer its cookie banner (2.6.3).
2. Find the editable snapshot element with role `combobox`, `searchbox` or `textbox` nearest the
   top of the viewport. With none, end the action.
3. `type` a search term of the list with the planner's key timing, then `press_key` `Enter`.
4. Check the stop rules (2.9).
5. Read the links (2.5) with one change: keep only a result whose host is a site of the plan's
   lists, so the robot never clicks an ad or an unknown site. Scroll and dwell as on a page. With
   no kept result, go on to a direct visit.

#### 2.6.2 Video

The robot opens a list site with `video: true` and clicks a link whose path matches `videoPath`.
The video sites come from every list of the session, the global list included when the plan keeps
it on. A user list takes no `video` field, so a profile whose lists hold no video site watches no
video. The dialog then names that profile below the "Watch a video" switch.
It waits 30 to 180 s on the page and scrolls once below the player. When the page shows a button
whose name is a play phrase of the profile language, the robot clicks it once. It clicks no ad, no
"skip ad" button and no subscribe button.

#### 2.6.3 Cookie banners

The plan's `cookieBanners` is `accept`, `reject` or `mixed`. `mixed` accepts on 70% of the sites
by the seeded generator. After a page loads, the robot looks up to 5 s for a button whose
accessible name equals or starts with a phrase of `consent-phrases.json` for the profile language
or English:

1. In the main frame, through the snapshot elements with role `button` or `link`, clicked with
   `click` and the ref.
2. In each visible child frame from `list_frames`, through `locator_click` with
   `role=button[name="<phrase>"]` and the `frameId`.

With no match, the robot logs `no_banner` and reads the page. It never opens a settings layer of a
banner and never sets a single purpose.

### 2.7 What the robot never does (D7)

| Never | How the code keeps it |
|---|---|
| Sign in, sign up or reset a password | It types only into the search element of 2.6.1. A login wall makes it leave (2.9). |
| Submit a form other than a search | The only key it presses is `Enter`, right after a search term. |
| Buy, add to a cart, donate or subscribe | The link rules of 2.5 drop such links. The only buttons it clicks are banner, play and video-link buttons. |
| Post, comment, like, rate or send a message | Same rules. No text goes anywhere but the search element. |
| Solve, click or wait out a captcha | A captcha ends the session (2.9). |
| Grant a permission prompt | It answers no permission bubble. The bubble closes with the tab. |
| Download a file | The link rules drop download extensions. |
| Click an ad or a link to another site | Only internal links, and on a search page only results that are list sites. |
| Run page-world script | 2.5. |

A unit test drives the loop over fixture pages that offer each of these actions, and asserts that
the tool calls hold none of them.

### 2.8 Gates before a session (D5, D12)

The core checks these gates at plan creation and again before each session. At plan creation a
failed gate refuses the profile. Before a session it ends the session with the code and starts no
engine. A provider or script proxy has its exit only after the lease starts, so for such a profile
the geography gate runs after the launch and before the first navigation.

| Gate | Passes when | Code |
|---|---|---|
| Proxy | The profile has a proxy, and its `tor` option is off. | `no_proxy`, `tor_unsupported` |
| Exit | A static proxy: `checkProfileProxy` reaches the exit before the launch. A provider or script proxy: the lease launch and its exit gate pass, and the robot reads the lease country before its first navigation. | `proxy_failed` |
| Geography | The exit country, the effective locale country and the list country are equal. The global list is exempt. | `geo_mismatch` |
| List | A built-in or user list exists for the locale country. | `no_site_list` |
| Display | A hidden plan runs on a host that supports the hidden display (hidden-display 2.7). | `display_unavailable` |
| Self-test | The latest config-consistency check passes. The core runs one when none exists. Plan creation only. | `self_test_failed` |
| One plan | The profile is in no other active plan. Plan creation only. | `already_warming` |

A profile without a proxy is refused, because a warm-up on the user's own IP binds the cookies to
the wrong address. A TOR exit changes country, so the geography gate cannot hold.

`POST /api/warmup/check` runs every gate for a set of profiles and returns one verdict each, with
the locale country and the exit country. For a provider or script proxy, `/check` compares the
country of the stored lease (`proxy_leases.country`). With no stored lease the exit is `null`, the
verdict passes, and the session gate decides. Plan creation is all or nothing: when one profile fails,
the reply is 422 `profiles_refused` with the same verdicts, and no plan is saved.

### 2.9 Stop rules and the log (D8, D16)

| Rule | Seen when | The robot does | Session end state |
|---|---|---|---|
| Captcha | A visible frame from a captcha origin (`challenges.cloudflare.com`, `www.google.com/recaptcha`, `www.recaptcha.net`, `hcaptcha.com`, `geo.captcha-delivery.com`, `client-api.arkoselabs.com`), a Google `/sorry/` URL, or a title "Just a moment..." that stays for 15 s | Saves a screenshot, ends the session and pauses this profile in the plan. A person resumes it. | `stopped`, `captcha` |
| Login wall | A visible `input[type=password]` in the isolated read, or a redirect to a path of the deny phrases of 2.5 | Leaves the site and logs `login_wall`. The third login wall of one session ends the session. | `done`, or `stopped`, `login_wall` |
| Proxy failure | `navigation_failed` with an `ERR_PROXY_*`, `ERR_TUNNEL_*` or `ERR_SOCKS_*` name, or `ERR_TIMED_OUT` on two hosts in a row, or a launch that gets no working lease | Ends the session. The next day's session stays scheduled. | `failed`, `proxy_failed` |
| Exit moved | A lease renewal during the session reports another exit country | Ends the session. | `stopped`, `geo_mismatch` |
| Navigation errors | Three failed navigations in a row for another reason | Ends the session. | `failed`, `navigation_failed` |
| User | Stop, Show or a delete of the profile, or Stop on the plan | Ends the session at once. | `stopped`, `stopped_by_user` |

A non-interactive Cloudflare check often clears by itself. The robot waits up to 15 s for it and
counts it as a captcha only when it stays.

Each action writes one event row: `session_start`, `navigate`, `search`, `click`, `scroll` (one per
page, with the step count and the distance), `cookie_banner` (`accepted`, `rejected` or
`no_banner`), `video`, `login_wall`, `stop` and `session_end`. A row holds the time, the host, the
path without its query, and a short detail. A search row holds the term. A `stop` row holds a PNG
screenshot of the viewport. No row holds a cookie value or a form value.

### 2.10 Display (D9)

A session launches with `display` from the plan. On a host where a hidden launch refuses with
`display_unavailable`, a hidden plan is refused at creation (2.8). The user may then create a
visible plan. A visible session opens a window on the desktop and the tile shows it as running.

Each hidden session costs one private compositor, about 230 MB resident (bulk-actions 1.3), plus
its engine.

### 2.11 The UI (D15)

| Today | Target |
|---|---|
| ![The tile overflow menu today: Edit, Clone, Check proxy, Self-test, Delete](assets/2026-11-22-profile-warmup/today-tile-menu.png) | ![The board: the menu with Warm up, and a tile in a warm-up session](assets/2026-11-22-profile-warmup/tile-menu.svg) |

The tile menu gains "Warm up" after Self-test. It opens the warm-up dialog for that profile.
While a plan is active for the profile, the tile shows a chip "Warm-up 2/5" (sessions done of
sessions total). The chip is `warn` toned while the profile is paused. A click on the chip opens
the progress panel. During a session the tile shows the hidden-display chips "running" and
"Hidden", and Stop ends the session (D13).

![The warm-up dialog: profiles with their geography check, site list, schedule, actions and display](assets/2026-11-22-profile-warmup/dialog-warmup.svg)

The dialog lists the profiles with the locale flag and the exit flag of the check, and a refusal
line for each profile that fails a gate. The Start button stays off while one profile fails. The
summary line says the sessions, the minutes and the window in the profile's time zone.

![The progress panel: per-profile progress, the log of one profile, and a profile paused by a captcha](assets/2026-11-22-profile-warmup/panel-progress.svg)

Settings today ends with Engine, Device database, Automation and Background service. The board:

![The board: Settings with the Warm-up sites section and the list editor](assets/2026-11-22-profile-warmup/settings-sites.svg)

The Today pictures are headless captures of the shipped UI on 2026-11-22: the core with the fake
engine on port 4960, a throwaway data folder with three profiles, and vite on port 4965.

The Built pictures are headless captures of the built UI on 2026-11-23. The core ran the fake
engine on port 5070 with a throwaway data folder. Three local proxies had stub exits in DE, FR and
US. The DE and FR profiles passed every gate and ran their first session. The US profile has the
`en-GB` locale, so the geography gate refused it. The dialog opened from the "Warm up" button of
the selection bar with all three profiles selected.

| Board | Built |
|---|---|
| Warm-up dialog | ![Built: the dialog with three profiles, one refused by the geography gate, and Start off](assets/2026-11-22-profile-warmup/built-dialog-warmup.png) |
| Progress panel | ![Built: the panel with one running and one paused profile, Resume, and the log of the running profile](assets/2026-11-22-profile-warmup/built-panel-progress.png) |
| Warm-up sites | ![Built: the Settings section with Sessions at once and the built-in lists](assets/2026-11-22-profile-warmup/built-settings-sites.png) |

| Element | Component | Note |
|---|---|---|
| "Warm up" menu item | `MenuItem` of `ProfileTile.tsx` | After Self-test. |
| "Warm up" in the selection bar | `Button` of `app/ui/src/ui/Button.tsx`, `secondary`, in the bar of the bulk-actions spec 2.8 | Opens the dialog with the selected ids. |
| "Warm-up 2/5" chip | `Chip` of `app/ui/src/ui/layout.tsx`, tone `neutral`, or `warn` when paused | A button that opens the panel. |
| Warm-up dialog | `Dialog` of `app/ui/src/ui/Dialog.tsx` with `wide` | New screen `app/ui/src/screens/WarmupDialog.tsx`. |
| Profile rows | `ProfileAvatar`, `Flag` and `Chip` | The exit flag comes from the check verdict. A refused row adds the message in `danger`. |
| Number fields, time fields, selects | `Field` of `app/ui/src/ui/controls.tsx` with native inputs | No new control. |
| Theme toggles | `Segmented` items in a wrapping row, or toggle buttons in the kit button style | One per theme. |
| Search, video, global sites | `Switch` of `controls.tsx` | |
| Cookie banner choice, display choice | `Segmented` of `controls.tsx` | Accept, Reject, Mixed. Hidden, Visible. |
| Progress panel | `Dialog` with `wide` | New screen `app/ui/src/screens/WarmupPanel.tsx`. |
| Progress bar | New `Progress` in `app/ui/src/ui/` | The kit has no progress bar. A 6 px track in `sunken` with the `accent` fill. |
| Warm-up sites section | `Section` and `SettingRow` of `layout.tsx` in `Settings.tsx` | Lists built-in lists read-only and user lists with Edit and Delete. |
| List editor | `Dialog` with a `textarea` | One URL per line, a theme select per paste, a country select. |

### 2.12 Profile state and the user (D11, D13)

| Situation | Behavior |
|---|---|
| First session of a profile starts | `status` `new` becomes `warming`. Another status stays. |
| Last session of a profile ends with `done` | `status` `warming` becomes `active` (Q2). Another status stays. |
| `profile-organisation` has moved statuses to `profiles.status_id` | The same rule holds on the seeded ids `new`, `warming` and `active`. A status that the user renamed keeps its id, so the rule still holds. |
| The user launches a profile that has a plan and no session running | The launch works as today. A session that falls due meanwhile waits (2.3). |
| The user launches a profile during its session | 409 `already_running`, as today. |
| The user presses Stop or Show during a session | The session ends with `stopped_by_user`, then the route acts as today. |
| The profile goes to the trash or is deleted | Its sessions stop and its plan rows for it end with `stopped_by_user`. |

`GET /api/profiles` adds `warmup` to each summary: `null`, or `{planId, state, done, total,
nextAt}` with `state` one of `scheduled`, `running`, `paused` and `done`.

### 2.13 No new page signal (D14)

The robot drives the engine that a visible launch drives, with the same switches. It opens no
DevTools port and loads no extension. Every read of the page runs in the isolated world, which
the page cannot see (agent-control spec 2.4). Every click, scroll and key is a trusted event from
the in-engine planner, with the gesture hold of agent-control 2.5. A direct visit commits as a
typed URL, and a followed link sends its normal referrer. `navigator.webdriver` stays false.

### 2.14 The API

| Route | Body | Result |
|---|---|---|
| `GET /api/warmup/site-lists` | none | Every list: `id`, `name`, `country`, `builtIn`, `themes`, `videoThemes` (the themes of the entries with `video: true`), `siteCount`, `checkedAt`, and `loginWalls` (`[{url, sessions}]`, the entries of 3.5 at three sessions or more). |
| `GET /api/warmup/site-lists/:id` | none | The list with its sites and search terms. 404 for an unknown id. |
| `POST /api/warmup/site-lists` | `{name, country, sites: [{url, theme}], searchTerms?}` | 201 with the list. 422 `invalid_site_list` that names the bad field. |
| `PUT /api/warmup/site-lists/:id` | Same | 200. 409 `read_only` for a built-in list. |
| `DELETE /api/warmup/site-lists/:id` | none | 204. 409 `read_only` for a built-in list, 409 `in_use` for a list of an active plan. |
| `POST /api/warmup/check` | The plan body | 200 `{profiles: [{profileId, ok, code?, message?, localeCountry, exitCountry}]}` |
| `POST /api/warmup/plans` | `{profileIds, siteListIds?, global?, minutesPerDay?, days?, window?, startNow?, display?, cookieBanners?, search?, video?, themes?}` | 201 with the plan. 422 `profiles_refused` or `invalid_plan`. |
| `GET /api/warmup/plans` | none | Each plan with its state and per-profile progress. |
| `GET /api/warmup/plans/:id` | none | The plan, its sessions and per-profile counters: sessions done, minutes, distinct hosts, cookie count, last stop reason. |
| `POST /api/warmup/plans/:id/pause`, `/resume`, `/stop` | `{profileId?}` | 200 with the plan. With `profileId`, the action covers that profile only. |
| `GET /api/warmup/plans/:id/events` | query `profileId`, `after`, `limit` (default 100) | The events in time order and a `cursor`. |
| `GET /api/warmup/events/:id/screenshot` | none | `image/png` of a stop event. 404 when the event has none. |

Defaults of the plan body: `minutesPerDay` 20, `days` 5, `window` `09:00` to `22:00`, `startNow`
true, `display` `hidden`, `cookieBanners` `mixed`, `search` true, `video` false, `global` true,
`themes` every theme of 2.4. `themes` lists the themes that the plan keeps on.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. `contracts/db/app-schema.sql` gains four tables with `CREATE TABLE IF NOT EXISTS`:
   `warmup_site_lists`, `warmup_plans`, `warmup_sessions` (state, owner, `claim_expires_at`, due
   and window times, budget, counters, stop reason) and `warmup_events` (with a nullable
   screenshot `BLOB`). Each session and event row has a foreign key to its profile with
   `ON DELETE CASCADE`. The migration adds tables only and changes no existing row.
2. `AppSettings` gains `warmupConcurrency`, default 2.
3. `contracts/src/warmup.ts` holds the plan, session, event, verdict and site list types, and the
   codes of 2.8 and 2.9. `ProfileSummary` gains `warmup`.
4. `app/core/warmup-sites/` ships with the core build: 37 country files, `global.json` and
   `consent-phrases.json`.
5. No new environment key.

### 3.2 Documentation

- `docs/architecture.md`: the warm-up service, the tick and the claim, the tool allowlist, the
  gates and the stop rules.
- The help panel (`app/ui/src/app/HelpPanel.tsx`): one entry for warm-up, which says what the robot
  never does.
- `app/core/warmup-sites/README.md`: the list format and the curation check.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Plan validation | Each field outside its range gives 422 `invalid_plan` that names the field. Defaults apply when a field is absent. |
| Gates | A profile with no proxy, with TOR, with an exit country unlike its locale, with a user list of another country, on a host without hidden support, with a failed self-test, or in another plan gets its code from `/check`. Create refuses the whole plan. |
| Schedule | A 5-day plan writes 5 sessions per profile, each inside the window of the profile's time zone and 5 minutes or more apart. |
| Claim | Two service instances on one database file and one fake clock: each due session runs on exactly one of them. |
| Crash recovery | A running session whose owner stops renewing becomes `interrupted`, then `due` or `missed` by the rule of 2.3. |
| Concurrency | With `warmupConcurrency` 2 and 4 due sessions, at most 2 run at once on one core. |
| Busy profile | A due session of a profile that runs for the user stays due and starts after the user stops it. |
| Browsing replay | The same seed over the same fixture snapshots gives the same tool calls. Another day gives other calls. |
| Tool allowlist | Over fixture pages with forms, carts, logins, ads, downloads and new-tab links, the robot calls no tool outside 2.5, never sets `world` to `main`, and types only into the search element. |
| Link rules | Each rule of 2.5 keeps or drops its fixture link. |
| Cookie banners | A banner in the main frame and one in a child frame get the click of the plan choice. A page with no match logs `no_banner`. |
| Stop rules | Each fixture of 2.9 gives its end state and stop reason. A captcha pauses the profile and saves a screenshot. |
| Status | `new` becomes `warming` at the first session and `active` at the last `done`. `flagged` stays `flagged`. |
| User wins | Stop and Show during a session end it with `stopped_by_user`, then act as today. |
| Built-in lists | Every country of `LOCALES` has a list with 20 or more sites, 4 or more themes, 10 or more search terms and a `checkedAt` date. `consent-phrases.json` covers every language of `LOCALES`. |
| Log | A session writes the event kinds of 2.9. No event holds a query string or a form value. Events older than 30 days go. |
| UI | The tile menu shows "Warm up". The dialog keeps Start off while a profile fails a gate. The chip shows done and total. The panel shows the log and Resume for a paused profile. |

The gate is `bash tools/verify.sh`. The page renders with `ah spec render`.

### 3.4 Live qualification

- **L1. Fixture sites on the real engine.** A Linux host core with the real engine runs a 3-minute
  plan on a throwaway profile, hidden. The sites are local fixture pages: a page with a cookie
  banner in a child frame, a page with internal links, a login wall and a "Just a moment..."
  page. A local HTTP proxy carries the traffic. `ANTIDETECT_EXIT_IP_URL` and `ANTIDETECT_GEO_URL`
  point at a local stub that answers the locale country. The core's `WAYLAND_DISPLAY` is a decoy
  compositor, as in hidden-display L1. Evidence: the event log, the cookie count after the
  session, the history rows of the profile folder, the screenshot of the captcha stop, and an
  unchanged connection count on the decoy.
- **L2. Real sites, one profile.** With the user's go, a throwaway profile with the `de-DE`
  locale and a German proxy of the user's choice runs one 20-minute hidden session on the
  built-in `DE` list. Evidence: the event log, the distinct hosts, the cookie count, the stop
  reason if any, and a review of the log for any action outside 2.7.

A live case is not permission to use a real account or a paid proxy. No live case signs in.

### 3.5 Risks

- **Captchas on the search engine.** A datacenter or shared exit often gets a Google captcha. The
  rule stops the session at once and pauses the profile, so one exit is not burned twice. A user
  can turn search off.
- **Banner phrases change.** A consent manager renames its buttons. The robot then logs
  `no_banner` and reads the page under the banner. The phrase file is data and changes with no
  code change.
- **Site lists rot.** A site moves behind a login or closes. `checkedAt` and the curation check
  show the age. A list entry that gives a login wall on three sessions in a row shows a warning in
  the Settings section.
- **Behavior patterns.** One timing table on many profiles can link them. The seed per plan,
  profile and day varies the order, the sites and the times. The table values are design values
  and need a review against a detection site in L2.
- **Two cores, one data folder.** The claim keeps a session on one core. A user can still launch
  the same profile in a second core, because the session map is per process. `team-sharing`
  owns the run lock that closes this.
- **Memory.** Each hidden session costs a compositor of about 230 MB plus an engine. The default
  of 2 sessions per core limits it.
- **Missed days.** The host sleeps or the core stops. A session whose window ends becomes
  `missed`, and the panel shows it (Q1). A plan whose last session is missed becomes `done` on
  that tick. The profile keeps `warming`, because only a last session that ends `done` sets `active`.
- **Site terms.** Some sites forbid automated access in their terms. The robot reads at a human
  rate, at most one page every 6 s, and touches no account. The user chooses the lists (Q4).

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Should a missed session be made up with an extra day at the end of the plan? | No. A missed session stays missed and the panel shows it. |
| Q2 | Should a finished plan set the profile status to `active`? | Yes, when the status is still `warming`. |
| Q3 | Should a login wall end the whole session instead of one site? | No. The robot leaves the site, and the third login wall of a session ends it. |
| Q4 | Should the robot obey `robots.txt` of a list site? | No. It reads as one person does, at a human rate, and the curation check drops a site that refuses it. |
| Q5 | Does the Python client need warm-up methods? | No. A script calls the HTTP routes of 2.14. |
| Q6 | Should the first release ship lists for all 37 locale countries? | Yes, so no locale is refused with `no_site_list`. |


### Real-engine readings, 2026-11-23

Engine: a component build of Chromium 141.0.7390.54 from main plus the engine-lane fixes, a local `out/linux-x64/chrome` build. Every run used a private Xvfb, a private `kwin_wayland --virtual` or new headless.

| Row | Check | Result |
|---|---|---|
| R8 | `verify_warmup.py <chrome> --port-base 5150`, with `--preset oneplus-13r-android15` and with a random Mac device | Both exit 0 with every R8 check true: banner click in the child frame, followed link, login wall, proxy traffic, cookies kept after the stop, the captcha session's cookie kept after the captcha stop, history rows, captcha stop with a PNG, 0 decoy connections. |
| D14 | Same runs: the engine command line from `/proc`, and `/probe/webdriver/false` from the links page | No `--remote-debugging-port`, `--load-extension` or `--enable-automation`; `navigator.webdriver` false |

The check runs a 10-minute plan with an early stop and a 9-minute cap, because one link follow per
three visits needs more than the 3 minutes of 3.3. The phone run found a lost banner click: a touch
tap fires its click late and the next scroll cancels it, so the robot now waits 1 s after a banner
click. The live German run R9 has its own reading below.

#### Live reading R9, 2026-11-23

The user approved the run with amendment A2. It ran on a private core with a temporary data
folder, hidden. The core and the engine had no `DISPLAY`, `WAYLAND_DISPLAY` or
`DBUS_SESSION_BUS_ADDRESS`, so no window could reach the user's desktop.

| Field | Reading |
|---|---|
| Time | The session started 26 s after the plan was created and ran 6 minutes 25 s. |
| Engine | Component build of Chromium 141.0.7390.54, `out/linux-x64/chrome`, a relink with unmerged canvas noise and consistency hooks. |
| Device | Catalog preset `custom-desktop-7800x3d-rtx4070s-win11` (Windows 11 desktop), locale `de-DE`. |
| Proxy | A residential provider source, country `DE`, lifetime 60 minutes, policy `reuse`. The core's proxy check gave exit country DE, time zone `Europe/Berlin`. `/api/warmup/check` gave locale DE and exit DE. |
| Plan | `builtin:DE`, `global` false, 20 minutes, 1 day, hidden, `cookieBanners` mixed, search on, video off. The session budget was 1 249 997 ms (20.8 minutes). |
| Duration | 6 minutes 25 s of the budget. |
| End | `stopped`, `captcha`. The second search ("bundesliga tabelle") landed on a Google `/sorry/index` page. The stop event holds a PNG of the German "unusual traffic" page. The plan has no later session, so no due row stayed to pause, and the plan became `done`. |
| Hosts | `www.google.com` (`www.google.de` redirects there), `www.arte.tv`, `www.lecker.de`, `www.chefkoch.de`, `www.otto.de`, `www.geo.de`. |
| Events | 28: `session_start` 1, `navigate` 7, `cookie_banner` 6 (2 accepted, 1 rejected, 3 `no_banner`), `search` 2, `scroll` 8, `click` 2, `stop` 1, `session_end` 1. |
| Walls | One Google captcha. No login wall. |
| Profile folder | `get_cookies` counted 78 cookies before the stop. History held 12 URLs on the 6 hosts. The `downloads` table held 0 rows. The run script read `Default/Network/Cookies` 14 s after the stop and reported 0 cookie hosts. That path does not exist on Linux, see the cookie finding below. |

The check against 2.7 passes. Both search terms come from `searchTerms` of `DE.json`, and they are
the only typed text. The only key is `Enter` after a term. Both clicks are internal links: the
home link of `www.lecker.de` and a product page of `www.otto.de`, with no cart step. Every
`navigate` goes to a list site or to the search engine. No event shows a sign-in, a form other
than the search, a purchase, a download, an ad, a link to another site or a captcha answer.
The first result page gave no kept result, and the second search ended on the captcha, so the
robot clicked no search result.

Cookie finding (2026-11-23). The 0 is a fault of the run script's reader. The warm-up lost no
cookies. The Linux engine keeps the cookie jar in `Default/Cookies`. Chromium moves it to
`Default/Network/` only on Windows: `kTriggerNetworkDataMigration` in
`chrome/browser/browser_features.cc` is on by default for `IS_WIN` alone. The reader opened only
`Default/Network/Cookies`. Its table helper returns `None` for a missing file, and `or []` turned
that into 0. The History read used the right path, so it found 12 URLs.

A local run on the same binary proves each stop path. Each case used a fresh
hidden profile on the fixture pages. The reader opened the cookie file when the session row turned
terminal, and again 30 s later:

| Stop path | Robot count | Rows at once | Rows after 30 s | Engine running at the read |
|---|---|---|---|---|
| Captcha page as the first visit | 1 | 1 | 1 | no |
| Captcha page after a banner page and 2 link follows, 88 s | 5 | 5 | 5 | no |
| User stop after 31 s | 1 | 1 | 1 | no |
| Budget end, 294 s | 4 | 4 | 4 | no |

Each case had `Default/Cookies` with an empty `Cookies-journal`, and no `Default/Network/Cookies`.
A reader that also copied the journal and the WAL file found the same rows. The live engine logged
its shutdown 0.12 s after the stop event (core log), so the engine `close` ran
there too. The
deleted data folder hides the live row count. Session cookies never reach the file, so it is at
most 78.

`verify_warmup.py` now waits for the engine exit before it reads the profile folder. The row
turns terminal before `SessionManager.stop` closes the engine. Its new check
`captcha_cookie_kept_after_stop` needs the cookie of the captcha session on disk. The rerun at
port base 5385 exited 0 with 15 checks true and the 6 counted cookies on disk.

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: every open question of section 3 takes its default as the answer, and the build starts. |
| A2 | The owner decided: L2 is one live hidden 20-minute session on the German site list through a residential proxy with country DE. This is the go of L2 and R9. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | A plan's sessions run inside the core and drive the profile through the shared tool dispatcher, with no outside process and no `allowAgents`. | Core warm-up service test with the fake engine. | merged |
| D2 | With two core instances on one database, each due session runs on exactly one, and a session of a dead core becomes `interrupted`, then `due` or `missed`. | Claim and recovery tests with a fake clock. | merged |
| D3 | The robot clicks links only at a point inside a box from its isolated-world read, never runs main-world script, and keeps only links that pass every rule of 2.5. | Tool allowlist and link rule tests. | merged |
| D4 | Every locale country has a built-in list with 20 or more sites over 4 or more themes and 10 or more search terms, and user lists can be created, edited and deleted while built-in lists refuse a change with `read_only`. | List loader test and site list route tests. | merged |
| D5 | A session whose exit country, locale country and list country differ starts no engine and ends with `geo_mismatch`. | Gate test with a stubbed proxy check. | merged |
| D6 | One seed over the same fixture pages gives the same tool calls, and another day gives other calls. | Browsing replay test. | merged |
| D7 | Over fixture pages that offer forms, carts, logins, ads, downloads and new tabs, the robot types only into a search element, presses only `Enter` after a search term, and clicks none of the denied targets. | Tool allowlist test. | merged |
| D8 | A captcha ends the session and pauses the profile with a screenshot, a login wall makes the robot leave the site, and a proxy failure ends the session as `proxy_failed` with the next session still scheduled. | Stop rule tests over the fixtures of 2.9. | merged |
| D9 | A plan runs hidden by default, and a hidden plan on a host without hidden support is refused with `display_unavailable`. | Plan route test with a stubbed host. | merged |
| D10 | A plan writes one session per profile per day inside the window of the profile's time zone, at least 5 minutes apart, and one core runs at most `warmupConcurrency` sessions at once. | Schedule and concurrency tests. | merged |
| D11 | The first session moves `new` to `warming`, the last `done` session moves `warming` to `active`, and any other status stays. | Status test. | merged |
| D12 | A profile that fails the self-test config check is refused with `self_test_failed`. | Gate test. | merged |
| D13 | Stop and Show during a session end it with `stopped_by_user` first, and a due session of a profile that runs for the user waits. | Core route and scheduler tests. | merged |
| D14 | A warm-up session opens no DevTools port, loads no extension and leaves `navigator.webdriver` false. | Engine command test of a warm-up launch, and the L1 self-test. | merged |
| D15 | The tile menu has "Warm up", the dialog blocks Start while a profile fails a gate, the tile shows the "Warm-up n/m" chip, and the panel shows progress, the log and Resume. | UI component tests and the built captures beside the boards. | merged |
| D16 | Each action writes one event without a query string or a form value, a stop event keeps a screenshot, and events older than 30 days go. | Event store test. | merged |
| R1 | The routes of 2.14 answer with the bodies and codes of the table. | Core route tests. | merged |
| R2 | `/api/warmup/check` returns one verdict per profile with the locale and exit countries, and plan creation is all or nothing with 422 `profiles_refused`. | Core route test. | merged |
| R3 | A cookie banner in the main frame or in a child frame gets the click of the plan's choice, and a page with no match logs `no_banner`. | Cookie banner test. | merged |
| R4 | A search types a list term into the search element and clicks only a result whose host is a list site. | Search test with a fixture result page. | merged |
| R5 | `GET /api/profiles` carries `warmup` with state, done, total and the next due time. | Core route test. | merged |
| R6 | A profile moved to the trash or deleted stops its session and ends its plan rows. | Core test. | merged |
| R7 | `docs/architecture.md`, the help panel and the site list README describe the service, the claim, the gates, the stop rules and what the robot never does. | Doc review. | merged |
| R8 | On the real engine, hidden, a fixture plan answers a child-frame banner, follows internal links, leaves a login wall, stops on the captcha page with a screenshot, keeps cookies after the stop, and adds no window to the desktop. | L1 evidence. | merged |
| R10 | With a bulk selection, the selection bar shows "Warm up", and it opens the dialog with the selected profiles in the shown order. | UI component test, after the bulk-actions selection bar lands. | merged |
| M1 | A list entry that gives a login wall on three sessions in a row shows a warning with the site and the count in the "Warm-up sites" section of Settings. A later session that reaches the site with no wall clears it. | `loginWallStore.test.ts`, the M1 cases of `stopRules.test.ts`, `sessionRunner.test.ts`, `siteListStore.test.ts` and `warmupRoutes.test.ts` in `app/core/tests`, and the M1 case of `app/ui/tests/WarmupSites.test.tsx`. | merged |
| R11 | With `video` on, the robot takes its video sites from every list of the session: a `US` profile with `global` on reaches the video action through the global list. The dialog names each profile whose lists hold no video site of a kept theme. | `app/core/tests/warmup/video.test.ts`, `warmupRoutes.test.ts`, and the video case of `app/ui/tests/WarmupDialog.test.tsx`. | merged |
| R9 | One real 20-minute session on the `DE` list through a German proxy finishes or stops by a rule, and its log shows no action outside 2.7. | L2 evidence, with the user's go. | proven |
