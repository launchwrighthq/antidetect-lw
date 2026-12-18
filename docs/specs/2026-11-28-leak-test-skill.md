# Leak test skill

Date: 2026-11-28
Status: draft

The engine changes many fingerprint surfaces. Today no single command shows how a real profile
looks to the public check sites. The proof is spread over engine checks on a local probe page
(`verify-hardware.sh`, `verify-webrtc-policy.sh`, `verify-geolocation.sh`) and a few saved
browserleaks runs from 2026-11-20. The IP, DNS, TLS, features and content filter pages were never
recorded through a proxied profile. The profile self-test of the app checks only the config shape.

This spec delivers:

1. **A leak test runner.** One command launches profiles hidden through the core, visits the
   public check sites and a local probe page, and compares each reading with what the profile
   claims and with the proxy exit. It prints one row per signal with a verdict.
2. **A check catalogue.** The ten browserleaks pages the user named, plus the surfaces they miss:
   DNS, IPv6, client hints, HTTP/2, rects, WebGPU, audio, voices, media devices, workers,
   automation signs and the scoring sites (CreepJS, Pixelscan, BrowserScan, Sannysoft).
3. **A rerun with a diff.** Each run saves a report folder. A rerun names each row whose verdict
   changed since the last run.
4. **A project skill.** `/leak-test` runs the runner, reads the report and states the leaks in
   plain words. A new check is one entry in the catalogue.

## 1. Scope and current behavior

### 1.1 What the user asked

The owner asked whether the browser covers every page of the browserleaks menu: IP Address,
JavaScript, WebRTC Leak Test, Canvas Fingerprint, WebGL Report, Font Fingerprinting, Geolocation
API, Features Detection, TLS Client Test and Content Filters. The owner then asked for a test skill
that checks all of them and the surfaces they miss, and that can run again. A spec comes first,
then the build.

### 1.2 Acting accounts

| Account or host | Use | Authorization |
|---|---|---|
| A local core on `127.0.0.1:4765` | Clones a source profile, launches the clones hidden, deletes them. | The owner's request. The runner never launches a profile visible. |
| The proxy of the source profile | Carries every page visit of the clones. | The clone uses the proxy that the source profile already has. |
| Public check sites | Read-only page visits: no login, no form post, no account. | None needed. |

### 1.3 Current implementation (before this spec)

| Area | Implemented | Gap |
|---|---|---|
| Local probe | `engine/build/hardware-probe/` reads every hardware surface in a page, two iframes and three workers. `compare.py` gives one row per surface against the device config. | It launches the engine over CDP with no proxy, not a core profile. A proxied profile cannot reach its server on `127.0.0.1`. |
| Engine checks | `verify-webrtc-policy.sh`, `verify-geolocation.sh`, `verify-spoof.sh` on a compiled engine. | No proxy, no public site. |
| Saved site runs | Browserleaks canvas, webgl, webgpu, javascript, fonts and CreepJS, 2026-11-20, raw text only. | No verdict per signal. No IP, DNS, TLS, features or content filter page. |
| App self-test | `GET /api/profiles/:id/self-test` runs `validateDeviceConfig` and stores one row with site `local:config-consistency`. | The live site run of the browser spec (R13, L1) is not built. |
| Python client | `antidetect-client` 0.5.0 drives a profile over the core HTTP API: navigate, evaluate, content, screenshot, locators. | `Client.open` launches visible. A hidden launch needs `POST /api/profiles/:id/launch {"display":"hidden"}` first. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| `2026-11-17-antidetect-browser.md` 2.8 self-test, R13 | This runner is the live site run. It writes report files. It does not write the app's self-test table (Q1). |
| `2026-11-20-hardware-leaks.md` D14 | The local probe page and `compare.py` run again inside a proxied profile as check group L. |
| `2026-11-21-hidden-display.md` | Every launch of the runner uses the hidden display. |

### 1.5 Exclusions

- No fix of a leak that the runner finds. A failed row is a finding for a later spec.
- No login, no captcha solve, no form post on any site.
- No visible window on any host.
- No change of the user's own profiles. The runner tests clones and deletes them.
- No CI job. The sites and the proxy are live, so the run is a manual skill.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | The runner is a Python tool in `tools/leak-test/`, a uv project that uses `antidetect-client` from `packages/antidetect-client` by path. It drives profiles only through the core HTTP API. See 2.2. | The client already drives a profile with no CDP, as a real session does. A CDP attach is itself a detection signal. | A CDP script on a bare engine (no proxy, no core launch flags). A Node runner (the client is Python). |
| D2 | By default the runner clones a source profile named by `--from`, so each clone gets the source proxy. It tests a desktop clone, launches it twice, tests a second desktop clone of the same device, and tests a phone clone. It deletes every clone at the end, also after a failure. See 2.3. | A clone carries the proxy with no credential in the runner. Two launches prove a stable hash, and a second clone proves a unique one. | Testing the user's profile itself (writes history and cookies into it). A proxy URL argument (a credential in argv). |
| D3 | Every launch uses `{"display":"hidden"}`. A host that answers `display_unavailable` stops the run with that message. | A test run must not open a window on a desktop. | A visible launch, or a fallback to visible. |
| D4 | A check is one catalogue entry: an id, a group, a URL, an in-page collector and a judge. The judge compares the raw reading with a run context and returns rows. See 2.4. | One shape makes a new check one entry, which the owner asked for. | One script per site with its own report format. |
| D5 | A verdict is `pass`, `fail`, `warn`, `broken`, `skip` or `info`. A collector that finds no value gives `broken`, never `pass`. See 2.5. | A site changes its page without notice. A silent empty reading must not read as clean. | Pass and fail only. |
| D6 | Each run writes a folder under `~/.antidetect-lw/leak-tests/<UTC time>/`: `report.md`, `report.json`, and the page text and a screenshot per visit. A rerun diffs against the newest earlier folder. See 2.6. | The user reruns the skill and wants to see what changed. | Report on stdout only. A folder in the repository (the reports hold the proxy exit IP). |
| D7 | The skill `/leak-test` lives in `.claude/skills/leak-test/SKILL.md`. It runs the runner, then reports the fails and the warns in plain words and names the report folder. See 2.7. | The user asked for a skill to rerun. | A slash command with no instructions for reading the rows. |

### 2.2 The runner (D1)

```text
uv run --project tools/leak-test leak-test --from <profile id>
    [--core http://127.0.0.1:4765] [--checks id,id | --groups net,fp,score,local]
    [--desktop-device <device id>] [--phone-device <device id>] [--no-phone]
    [--out <folder>] [--keep-profiles]
```

- `--from` is required. The runner refuses a source profile that has no proxy.
- `--desktop-device` defaults to the source device. `--phone-device` defaults to the first Android
  device of `GET /api/devices` that the engine can present.
- The exit code is 0 with no `fail` and no `broken` row, 1 with a `fail` row, 2 with only
  `broken` rows, and 3 when the run could not start (core down, no proxy, no hidden display).

### 2.3 The run context and the profile plan (D2, D3)

Before the first visit, the runner reads the context that each judge uses:

| Context field | Source |
|---|---|
| `config` | The device config that the core passed to the engine of the clone (2.4). |
| `exit` | The proxy exit of the clone: IP, country, city, timezone, latitude, longitude. From `POST /api/profiles/:id/proxy/check`. When the check gives no country, the country of the browserleaks IP page reading fills it. |
| `host` | The public IPv4 and IPv6 of the host with no proxy, from one direct HTTPS request, and the local interface addresses from `ip -j addr`. |
| `extensions` | The extensions of the clone, from the core. |

The plan runs in this order: desktop clone A (launch 1), A again (launch 2), desktop clone B, phone
clone P. Each launch visits every selected check. A launch stops before the next starts. The
runner deletes A, B and P with a permanent delete in a `finally` block, unless `--keep-profiles`.

### 2.4 The check catalogue (D4)

The catalogue is data in `tools/leak-test/src/leak_test/checks/`. The URL of each site page is a
field, so a moved page is a one-line fix. The groups are `net` (network), `fp` (fingerprint),
`score` (scoring sites) and `local` (the probe page).

| ID | Group | Page | Rows the judge gives |
|---|---|---|---|
| C1 | net | browserleaks IP | The IP equals the proxy exit. No host IPv4 or IPv6 shows. The `User-Agent` and `Accept-Language` headers equal the config. |
| C2 | net | browserleaks DNS | No resolver is the host's resolver or in the host's network. A resolver country other than the exit country is `warn`. |
| C3 | net | browserleaks WebRTC | No local address and no host public address in any candidate. A public candidate, when present, is the proxy exit. |
| C4 | net | browserleaks TLS, and the JSON of tls.peet.ws | The JA4 and the Akamai HTTP/2 fingerprint equal the Chrome reference of the claimed major (2.5). The UA on the TLS page equals the config. |
| C5 | net | browserleaks client hints | `Sec-CH-UA`, `-Mobile`, `-Platform` and the high-entropy hints equal `navigator.userAgentData` of the config. |
| C6 | net | browserleaks content filters | No blocker shows when the clone has no blocking extension. A blocker that shows is `warn` with its name. |
| C7 | fp | browserleaks JavaScript | Navigator, screen and Intl values equal the config. The timezone equals the exit timezone, else `warn`. |
| C8 | fp | browserleaks canvas | The hash is equal across A launch 1 and launch 2, and differs between A and B. |
| C9 | fp | browserleaks WebGL | Unmasked vendor and renderer equal the config. The WebGL hash is stable for A and unique between A and B. |
| C10 | fp | browserleaks WebGPU | The adapter vendor and architecture equal the config, or the API is absent when the config has no `webgpu` block. |
| C11 | fp | browserleaks fonts | Every detected font is in the config font list. A host-only font is `fail` with its name. |
| C12 | fp | browserleaks geolocation | Q2: the page permission state, and the config position against the exit location (more than 100 km away is `warn`). |
| C13 | fp | browserleaks features | Each API of the Chrome 141 platform table of the claimed OS (`hardware-probe/platform_checks.py`) reads as the table says. Other features are `info`. |
| C14 | fp | browserleaks rects | The values are stable across A launch 1 and launch 2. |
| C15 | score | CreepJS | The lies list is empty, the headless and stealth percent are 0, and the worker values equal the page values. The trust score is `info`. |
| C16 | score | Pixelscan | Its consistency verdict and its masking verdict are clean. |
| C17 | score | BrowserScan | Its authenticity percent and its bot detection verdict. Below 90 percent is `warn`. |
| C18 | score | Sannysoft bot page | Every row of its table is in the passed state. |
| C19 | local | The hardware probe scripts, injected into `https://example.com/` | The rows of `compare.py` for the config: audio, voices, media devices, battery, network information, workers and iframes. A section that needs the probe server (cross-site iframe, service worker, header echo) is `skip`. |

The engine sends loopback traffic through the proxy too (`--proxy-bypass-list=<-loopback>`), so a
page on `127.0.0.1` never reaches the clone: the upstream proxy refuses it with HTTP 403
(measured 2026-11-28). C19 therefore injects the probe scripts into a public page, and its workers
start from a Blob URL.

The judges compare with the config that the core passed to the engine, read from the
`--antidetect-device-config` argument of the clone's browser process. The catalog config differs
from it: the core sets the engine's Chrome version, the profile locale and the region.

A check that only one profile kind needs, such as touch on a phone, reads `config` in its judge. A
collector runs in the page main world with `page.evaluate` after the load and a settle wait that
the entry names.

### 2.5 Verdicts and references (D5)

| Verdict | Meaning | Exit code |
|---|---|---|
| `pass` | The reading equals the expected value. | 0 |
| `fail` | The reading differs, and the difference is a leak or a mismatch. | 1 |
| `warn` | The reading differs in a way that is legal but worth a look, such as a resolver country. | 0 |
| `broken` | The page did not load, or the collector found no value. The row names what it looked for. | 2 |
| `skip` | The check does not apply, or Q2 holds. The row names why. | 0 |
| `info` | A reading with no rule, such as a trust score. | 0 |

The TLS and HTTP/2 references live in `tools/leak-test/references/tls.json`. Each entry names the
Chrome major, the value, the source (a stock Chrome run or a published value) and the date. A
missing entry for the claimed major gives `warn`, not `pass`.

### 2.6 The report and the rerun diff (D6)

`report.md` opens with the counts per verdict, then one table per launch:
`check | signal | expected | observed | verdict`. A cell holds at most 120 characters. The full
values sit in `report.json`. The proxy exit IP shows only in the report folder, never on stdout
in full: stdout masks it to its first two octets.

A rerun loads the newest earlier `report.json` and adds a section "Changed since <time>" with each
row whose verdict changed, keyed by check, launch kind and signal.

### 2.7 The skill (D7)

`SKILL.md` says:

1. Ask nothing when the user named a source profile. Else take the first profile of the core with
   a proxy that is not running, and name it in the reply.
2. Run the runner in the background. It takes several minutes.
3. Report with the operator report form: the counts, then each `fail` and `warn` in one plain
   sentence, then the `broken` rows as "the check page changed", then the report folder.
4. Never fix a leak in the same turn. Offer a spec for it.
5. How to add a check: one catalogue entry, one judge test, and a row in section 2.4 of this spec.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. No database migration. No env key.
2. `tools/verify.sh` runs `ruff` and `pytest` of `tools/leak-test`.

### 3.2 Documentation

- `tools/leak-test/README.md`: the command, the options, the verdicts and the exit codes.
- `.claude/skills/leak-test/SKILL.md`.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Judges | Each judge has a pytest case with a recorded or synthetic raw reading for `pass`, for `fail` and for an empty reading that gives `broken`. |
| Stability | The canvas, WebGL and rects judges give `fail` for two different hashes of A, and `fail` for an equal hash of A and B. |
| IP leak | The C1 and C3 judges give `fail` when a host address appears in the reading. |
| Cleanup | A fake client that fails in launch 2 still sees the delete of every clone. |
| Exit codes | The runner exits 0, 1, 2 and 3 for the four cases of 2.2. |
| Diff | Two saved reports with one changed verdict give exactly one changed row. |
| Gate | `bash tools/verify.sh` exits 0. |

### 3.4 Live qualification

- **L1. Full run on a local core.** `/leak-test` with a source profile that has a proxy, on a
  local core with a hidden display. The report folder holds a row for each check C1 to C19 for each launch.
  No window opens on the desktop. The core lists no clone afterwards.
- **L2. Rerun.** A second run prints the "Changed since" section.

### 3.5 Risks

- **The sites change their pages.** The collector then gives `broken`. The URL and the selectors
  are catalogue fields, so a fix is one entry.
- **A site blocks the proxy or shows a captcha.** The row is `broken` with the page title. The
  runner never solves a captcha.
- **The proxy exit costs traffic.** One run loads about 20 pages for 4 launches.
- **A clone remains after a crash of the runner.** Clone names start with `leak-test-`, and the
  next run deletes leftover clones with that prefix before it starts.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Should a run also write its rows into the app's self-test table, so the profile tile shows the score? | No. The run writes report files only. |
| Q2 | Should the engine get a permission grant for geolocation, so C12 reads a live fix? | No engine change. C12 reads the permission state and judges the config position against the exit. A live fix is `skip`. |
| Q3 | Should the run also work on a host with no hidden display? | No. Such a host answers `display_unavailable`, and the runner stops with exit 3. |

## 4. Amendments

| ID | Amendment |
|---|---|

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | One command runs the leak test through the core HTTP API with the Python client, with no CDP. | `uv run --project tools/leak-test leak-test --help` prints the options of 2.2. No CDP client is in `tools/leak-test`. | merged |
| D2 | The run tests two desktop clones and a phone clone of a source profile, launches the first clone twice, and deletes every clone, also after a failure. | The cleanup synthetic check, and L1: the core lists no clone after the run. | merged |
| D3 | Every launch is hidden. A host with no hidden display stops the run with exit 3. | A test of the launch call body, and the exit code case. | merged |
| D4 | Every check C1 to C19 is a catalogue entry with a collector and a judge. | Each ID has an entry and a judge test. | merged |
| D5 | An empty or failed collection gives `broken`, never `pass`. The exit codes follow 2.2. | The judge and exit code synthetic checks. | merged |
| D6 | Each run writes `report.md`, `report.json`, page text and screenshots, and a rerun lists the changed verdicts. | The diff synthetic check, and L2. | merged |
| D7 | `/leak-test` runs the runner and reports fails, warns and broken rows in plain words, with the report folder. | The skill file holds the steps of 2.7. | merged |
| R1 | The stability and uniqueness rows of canvas, WebGL and rects compare launch 1 with launch 2 of A, and A with B. | The stability synthetic check. | merged |
| R2 | The IP, DNS and WebRTC rows fail on any host address in the reading. | The IP leak synthetic check. | merged |
| R3 | The live run on a local core gives a row for each check for each launch, and opens no window on the desktop. | L1 report folder. | merged |
| R4 | The gate runs the runner's lint and tests. | `bash tools/verify.sh` output names `tools/leak-test`. | merged |
