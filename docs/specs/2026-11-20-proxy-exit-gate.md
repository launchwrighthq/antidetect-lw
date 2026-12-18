# Proxy exit gate: reputation checks that rotate a bad exit

Date: 2026-11-20
Status: implemented - 13 rows done, audited

A sticky IPRoyal exit can be unusable while the current lease check passes it. Some exits block
Google and Microsoft login with a proxy `504`. Some draw a Google "unusual traffic" captcha on the
first search. The check reads only the exit IP and its
country. This spec adds a gate of reputation probes that every lease must pass.

1. **Exit gate.** Each new, renewed or reused lease runs four probes through the exit: IPv4
   only, IP intel flags, a Google search, and Microsoft login. A failed probe renews the lease.
2. **Default tools.** The probes ship with the app. A script turns them on in its `meta` and can
   add its own rule over their report.
3. **Built-in scripts.** The app ships read-only scripts: "IPRoyal sticky, gated" and
   "DataImpulse sticky, gated". A user can duplicate one into a custom script.
4. **Gate on any rotating source.** A profile turns the gate on for a script or a built-in
   Provider source in its proxy setting. A script's `meta.gate` is the default (A1).
5. **Silent exit change.** A reused lease whose exit IP changed says so in the event log.

## 1. Scope and current behavior

### 1.1 What the owner asked

The owner asked for an upgrade of the proxy script:

1. The script looks for an exit with a high reputation. It loads Google and Microsoft, and
   rotates on a captcha or a block.
2. An IPv6 exit rotates. Only IPv4 is allowed.
3. An exit that sites such as whatismyipaddress report as a VPN or a data center rotates.

The owner asked for the reputation checks as default tools that ship with the app. A custom script
that connects to IPRoyal uses those tools to check and rotate. The owner asked for an analysis and
a plan first.

### 1.2 Acting accounts

The live cases use an IPRoyal account through the named secrets `iproyal.username` and
`iproyal.password`. Each gate run sends one Google search
and one Microsoft login page load from the exit. No live case signs in to any account.

### 1.3 Current implementation (local `main`)

| Area | Implemented | Gap |
|---|---|---|
| Lease check | `app/core/src/proxyLeases.ts` builds `check`: it reads the exit IP (`https://ipinfo.io/json`), the geo and the merged IP intel, and returns `exitIp`, `country`, `timezoneMismatch`. | Intel flags are stored, never acted on. No site probe. |
| Lease manager | `app/proxy/src/lease/leaseManager.ts` renews on a country mismatch, up to `maxAttempts` (3). | No other reason rejects an exit. |
| Reuse | `reuseStored` runs the check on a stored lease at launch. | A changed exit IP logs as `reused`, with `fromExit` null. |
| IP intel | `app/proxy/src/intel/` merges ip-api.com, ipwho.is and ipinfo.io into `vpn`, `proxy`, `tor`, `hosting`, `connection`. | Shown in the editor only. |
| Script sandbox | QuickJS with no network, file system or timers (programmable-proxy D8). | A script cannot probe a site, by design. |
| Script store | `proxy_scripts` holds user scripts only. | No shipped script. |
| Relay faults | `leaseFaultOf` renews on 407, 503 and a failed proxy connection only. | A per-site `504` from the proxy never renews (programmable-proxy 2.3). |

### 1.4 Related specs

This spec continues `docs/specs/2026-11-19-programmable-proxy.md`.

| Earlier row | Change in this spec |
|---|---|
| Programmable-proxy D3 | A lease also renews when it fails the gate (D2). |
| Programmable-proxy D7 | A script gains the optional `meta.gate` object and the optional `accept` hook (D4). |
| Programmable-proxy D8 | Unchanged. The probes run in the app, never in the sandbox (D1). |
| Programmable-proxy 2.3 relay rule | Unchanged. A per-site `504` while browsing still does not renew. |

### 1.5 Exclusions

- No detection of a captcha inside a page the user opens. The relay sees only encrypted tunnels.
- No Spur lookup. Spur has no free API (Q2).
- No scraping of whatismyipaddress.com. The gate reads the three intel sources the app has.
- No change to the sandbox limits or to what a script may call.
- No new provider. The built-in script uses the IPRoyal gateway that programmable-proxy D5 uses.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | The probes run in the app, inside the lease check, through the candidate lease (2.2). The script gets their report. | The sandbox has no network (programmable-proxy D8). | A `fetch` for scripts: it lets a script send a secret anywhere. |
| D2 | Every lease the manager installs passes the gate: acquire, renew and reuse at launch. A failed gate renews with the new fault `reputation` (2.3). | A reused lease can come back on a new, bad exit. | A gate at acquire only. |
| D3 | Four default probes: `ipv4`, `intel`, `google`, `microsoft` (2.4). Each returns pass, fail or unknown, with a reason. | They cover the four faults the owner named. | One combined score: it hides which probe failed. |
| D4 | A script turns the gate on with `meta.gate`, and may add `accept(ctx, report)` to reject with its own reason (2.5). | The owner asked for tools that a custom script reuses. | A gate set only in the profile editor. |
| D5 | Built-in scripts ship with the app, read-only, with a version (2.6). The first is "IPRoyal sticky, gated". | The owner asked for a shipped default. | A sample to copy from the docs. |
| D6 | A reused lease whose exit IP differs from the stored one records `exit_changed` and runs the gate (2.7). | A provider can move a sticky session to a new device with no event. | Trusting the session key. |
| D7 | A gated lease gets `maxAttempts` 6 unless the profile sets one (2.3). | A large share of exits can fail the gate, so 3 tries often fail closed. | No change: 3 tries fail closed too often. |
| D8 | The profile's proxy setting holds an optional `gate` for any provider or script source. It overrides the script's `meta.gate` (2.8, A1). | The built-in IPRoyal and Webshare Provider sources have no `meta`. | A gate for scripts only. |
| D9 | A second built-in script, "DataImpulse sticky, gated", ships with the first (2.6, A2). | The owner named DataImpulse. | A Provider source in TypeScript: a script is enough and stays editable. |

### 2.2 Where the gate runs (D1)

The core builds `check` per profile (`proxyLeases.ts`). With a gate, `check` runs the existing exit
read and intel lookup, then the enabled probes in parallel through the same lease. It returns the
report with the check result. The lease manager reads one new field, `rejected`, a reason string.
A rejected lease is handled like a country mismatch.

```ts
interface GateReport {
  at: string;            // ISO time
  exitIp: string | null;
  probes: { name: "ipv4" | "intel" | "google" | "microsoft"; result: "pass" | "fail" | "unknown"; reason: string }[];
  rejected: string | null;   // null means the lease passed
}
```

The report is stored with the lease row as `gate_json`, and the lease API returns it.

### 2.3 Rejection and renewal (D2, D7)

| Case | Behavior |
|---|---|
| Every probe passes | The lease installs. The event is `acquired`, `reused` or the renew fault, as today. |
| A probe fails | The manager renews with fault `reputation`. The event message names each failed probe, such as `google: 302 to /sorry/`. |
| A probe is unknown | The probe's `onUnknown` decides: `pass` or `fail` (2.4). |
| Every attempt fails | The relay fails closed, as today. The event is `acquire_failed` with the last reasons. |
| The `accept` hook rejects | Same as a failed probe. The reason is the hook's string. |

`reputation` joins `LeaseFault`. The backoff stays 1, 2 and 4 seconds. A gated lease has
`maxAttempts` 6 by default, so the worst case waits 1 + 2 + 4 + 8 + 16 seconds plus six gate runs.
The stored policy cannot tell a default 3 from a 3 that a user set, so a gated lease reads a
stored 3 as "not set" and uses 6. The UI never sends `maxAttempts`.

### 2.4 Default probes (D3)

Each probe has a deadline of 10 seconds. The four probes run in parallel.

| Probe | Request through the exit | Fail when | Unknown when | `onUnknown` default |
|---|---|---|---|---|
| `ipv4` | The exit IP of the check, and `GET https://api64.ipify.org` (answers over IPv4 or IPv6). | Either answer is an IPv6 address. | The second request fails. | `pass` |
| `intel` | None. It reads the merged intel of the check. | `vpn`, `proxy`, `tor` or `hosting` is true, or `connection` is `datacenter`. Each flag can be turned off. | No intel source answered. | `pass` |
| `google` | `GET https://www.google.com/search?q=<word>&hl=en`, no redirect, with the profile's User-Agent and Accept-Language. It reads the status and headers and at most 64 KB of body. | Status 429, a redirect to a `/sorry/` path, a body that holds `unusual traffic`, or a refused tunnel. | A timeout. | `fail` |
| `microsoft` | `GET https://login.live.com/`, no redirect. | A refused tunnel or a 5xx status. | A timeout. | `fail` |

`<word>` comes from a fixed list of 50 common English words, chosen at random per run. A timeout
counts as a fail for `google` and `microsoft`, because a bad exit can answer `504` after a
delay.

### 2.5 Script interface (D4)

A script turns the gate on in `meta`. An absent `gate` keeps today's behavior.

```js
var meta = {
  name: "My IPRoyal",
  upstreamHosts: ["geo.iproyal.com"],
  secrets: ["iproyal.username", "iproyal.password"],
  params: { country: "us" },
  gate: {
    probes: ["ipv4", "intel", "google", "microsoft"],
    intel: { reject: ["vpn", "proxy", "tor", "hosting", "datacenter"] },
    onUnknown: { google: "fail", microsoft: "fail" }
  }
};

// Optional. Runs in the sandbox with the report. Return true to accept, or a reason string.
function accept(ctx, report) {
  var intel = report.intel;
  if (intel && intel.connection !== "mobile") return "not a mobile carrier";
  return true;
}
```

- `meta.gate.probes` lists probe names from 2.4. An unknown name refuses the script at save.
- `accept` gets the report and the intel. It runs under the lifecycle deadline of 2000 ms.
- An exception in `accept` rejects the lease with the error message.
- The script test (`POST /api/proxy-scripts/:id/test` with `check: true`) also runs the gate and
  returns the report.

### 2.6 Built-in scripts (D5)

- The app ships built-in scripts as files in `app/proxy/src/script/builtin/`. Each has an id that
  starts `builtin:`, a version and a source.
- On start the core inserts a missing built-in, and updates one with an older version. It never
  touches a user script. The write is an upsert keyed on id and version, so two replicas starting
  together write one row.
- The API refuses a change or a delete of a built-in with 409 and the message "built-in scripts
  are read-only; duplicate it to change it".
- `POST /api/proxy-scripts/:id/duplicate` copies any script into a new user script named
  "<name> (copy)".
- The first built-in is "IPRoyal sticky, gated". It holds a sticky IPRoyal session (24-hour
  session, any fault rotates, nothing DIRECT) with all four probes. The country comes
  from the profile, default US.
- The second built-in is "DataImpulse sticky, gated" (A2). Gateway `gw.dataimpulse.com`, port
  823 (HTTP). The username is `<dataimpulse.username>__cr.<cc>;sessid.<8 random>`, and the
  password is the secret `dataimpulse.password`. A `sessid` holds one IP for about 30 minutes,
  so the lease expires after 30 minutes and renews 60 seconds before. Any fault rotates, and
  nothing is DIRECT. All four probes are on. Source: DataImpulse docs, "Session Id"
  (docs.dataimpulse.com/proxies/parameters/session-id), read 2026-11-20.

### 2.7 Silent exit change (D6)

On reuse, the check compares the exit IP with the stored one. A different IP records the event
`exit_changed`, with `fromExit` and `toExit`, before the gate runs. A stored lease that fails
its gate is not reused: the launch acquires a new lease, which then passes the gate as in 2.3.
The event message says "the stored lease failed its gate" with the reason.

### 2.8 Gate on any rotating source (D8, A1)

The profile's proxy setting gains an optional `gate` object with the shape of `meta.gate`. It
applies to a `provider` source (IPRoyal, Webshare) and to a `script` source.

| Source | Gate in effect |
|---|---|
| `static` | None. A static proxy cannot rotate, so the profile setting refuses `gate` with 400. |
| `provider` | The profile's `gate`, or no gate when it has none. |
| `script` | The profile's `gate`, else the script's `meta.gate`, else no gate. |

A profile `gate` of `{ "probes": [] }` turns the gate off, also over a script's `meta.gate`. A
profile `gate` of null means "use the script's gate". The editor switch saves the empty list when
the user turns off a gate that the script turns on.

The intel `reject` list lets a user accept datacenter exits. A Webshare datacenter plan needs
`hosting` and `datacenter` off, or every exit fails the gate.

### 2.9 Screens

- **Lease panel** (profile editor, Proxy). A "Gate" line under the exit shows "passed" with the
  time, or the failed probes. The events list shows `reputation` and `exit_changed` with their
  reasons.
- **Proxy scripts screen.** A built-in shows a "Built-in" label and opens read-only, with a
  "Duplicate" button. A user script also gets "Duplicate".
- **Profile editor, Proxy section.** For a Provider or Script source, a "Reputation gate" group
  has an on switch, one check box per probe, and the intel flags to reject. For a script, it
  starts from the script's `meta.gate`.

![The lease panel with the Gate line, the Proxy scripts screen with built-ins, and the Reputation gate group (exit-gate-board.svg, drawn by 2026-11-20-proxy-exit-gate-boards.py)](assets/2026-11-20-proxy-exit-gate/exit-gate-board.svg)

## 3. Delivery and validation

### 3.1 Migration and configuration

1. `proxy_scripts` gains `builtin INTEGER NOT NULL DEFAULT 0` and `version INTEGER`. Every
   existing row reads as a user script.
2. `proxy_leases` gains `gate_json TEXT`. A missing value reads as "no report".
3. The migration never changes a user script or a profile's source setting. An existing profile
   keeps its current script until the user switches it (Q4).
4. No new environment variable. The probe URLs are constants in the probe module.

### 3.2 Documentation

- `docs/proxy-scripts.md` gains a "Gate" section: `meta.gate`, the probe table, `accept`, the
  report shape, and the built-in scripts.
- The Help panel picks the section up with the page it already bundles.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| IPv6 exit | A fake echo answers an IPv6 address. The lease renews with `reputation` and the reason names `ipv4`. |
| Intel flag | Fake intel with `hosting: true` renews. With `hosting` removed from `reject`, the lease installs. |
| Google captcha | A fake upstream answers 302 to `/sorry/index`. The lease renews, and the reason names `google`. |
| Google 429 | A fake upstream answers 429. The lease renews. |
| Microsoft 504 | The fake proxy refuses CONNECT to `login.live.com` with 504. The lease renews. |
| Timeout | A probe that never answers fails after 10 s on a fake clock. |
| All attempts fail | Six rejected leases end in `acquire_failed`, and the relay answers 502. |
| `accept` hook | A hook that returns a string rejects with that reason. A hook that throws rejects too. |
| Reuse change | A stored lease whose check reads a new IP records `exit_changed`, then the gate runs. |
| No gate | A script with no `meta.gate` keeps today's check, and no probe request leaves. |
| Built-in seed | A start inserts the built-in. A second start with the same version changes no row. A user script stays unchanged. |
| Read-only | PUT and DELETE on a built-in answer 409. Duplicate gives a new user script. |

Gate: `bash tools/verify.sh`. Render: `python3 .claude/agent-harness/bin/ah spec render docs/specs/2026-11-20-proxy-exit-gate.md`.

### 3.4 Live qualification

- **L1. Gate on a test profile.** A test profile on the built-in script, country US. Run 10
  acquisitions through the script test. Record each exit, each probe result, the rejections by
  probe, the time per gate run, and the proxy traffic per gate run (A3).
- **L2. Reuse change.** Relaunch a gated profile after its session has moved. Record
  `exit_changed` and the gate result.

Measured through an IPRoyal source.

A test profile on "IPRoyal sticky, gated", country US, launched on an exit that passed all four
probes. The launch took 7.3 s, and the log holds one `acquired` event.

L1 ran 10 acquisitions through the script test with `check: true`. The gate rejected exits on the
`microsoft`, `google` and `intel` probes, each with its reason, and installed exits that passed all
four probes. A rejected `microsoft` probe read `the proxy refused the tunnel with 504`, and a
rejected `google` probe read `302 to /sorry/index`. Each gate run took 2.7 to 7.6 s, measured as
the whole script test.

Traffic per gate run, estimated from the response sizes fetched directly with no proxy: the Google results page is 94 KB plus 2 KB of headers, the Microsoft login page 33 KB
plus 3 KB, and the echo and intel answers stay under 1 KB each. The probes stop reading early,
so one gate run costs at most about 150 KB with TLS, or about 0.15 GB per 1,000 exits checked.
The owner accepted this estimate as the L1 traffic record (A3), so no dashboard reading is
taken. L2 has no run yet.

### 3.5 Risks

- **Probe traffic.** Each gate run loads a Google results page and a Microsoft login page through
  paid proxy traffic. L1 measures the size.
- **The probe itself draws attention.** One scripted Google search per new exit can add to the
  exit's score. The probe sends the profile's own headers and one query.
- **False rejects.** A slow but good exit can time out. Six attempts and the per-probe `onUnknown`
  limit the cost.
- **Longer launches.** A gated launch waits for the gate, and can wait for several renewals.
- **Google changes its block page.** The `google` probe reads the status, the redirect path and
  one phrase. A change in Google's page can pass a flagged exit. L1 records the real answers.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Should a running profile re-run the gate on a timer, and rotate on a fail while you browse? | No timer. The gate runs on acquire, renew and reuse. "Renew now" stays manual. |
| Q2 | Do you want to pay for a Spur API key, so the gate also rejects exits that Spur lists? | No Spur probe. |
| Q3 | Should the built-in script also reject exits that are not mobile carriers? | No. Mobile-only stays an `accept` rule in a custom script (2.5). |
| Q4 | After the build, should the existing profiles move to the built-in gated script? | Answered: they keep their current script. A new profile uses the gated built-in. |
| Q5 | Do you have a DataImpulse account for a live run of the DataImpulse built-in? | No live DataImpulse run. Its row stays at `merged`. |

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: the gate also works for the built-in Provider sources. Gate settings live in the profile's proxy setting, with a script's settings as the default. |
| A2 | The owner decided: a built-in DataImpulse script ships next to the IPRoyal one. |
| A3 | The owner decided: the L1 traffic per gate run is the estimate from the measured response sizes, about 150 KB, with no provider dashboard reading. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | The probes run in the app through the candidate lease, and a script still has no network. | Probe tests with a fake upstream. Sandbox tests still pass. | merged |
| D2 | A lease that fails the gate on acquire, renew or reuse is renewed with the fault `reputation`. | Lease manager tests for each path. | merged |
| D3 | The four probes reject an IPv6 exit, a flagged intel exit, a Google block answer and a refused Microsoft login, each with its reason. | One test per probe and per fail case of 2.4. | merged |
| D4 | A script with `meta.gate` gets the gate, an `accept` hook can reject with its reason, and a script without `meta.gate` behaves as before. | Script engine and lease tests. | merged |
| D5 | The app ships the read-only built-in "IPRoyal sticky, gated", which a user can duplicate. Edits and deletes of a built-in answer 409. | Seed, API and UI tests. | merged |
| D6 | A reused lease with a new exit IP records `exit_changed` before the gate runs. | Lease manager test. | merged |
| D7 | A gated lease tries 6 times by default before it fails closed. | Lease manager test. | merged |
| R1 | An existing database migrates with every script read as a user script and every lease with no gate report. | Migration test on a pre-change database. | merged |
| R2 | The lease panel shows the gate result and the new event reasons, and the scripts screen shows built-ins as read-only with Duplicate. | UI tests and the mockup board. | merged |
| R3 | `docs/proxy-scripts.md` documents the gate, the probes, `accept` and the built-in scripts. | The section exists and the Help panel shows it. | merged |
| A1 | A profile with a Provider or Script source can turn the gate on in its proxy setting, and the profile setting overrides `meta.gate`. A static proxy refuses a gate. | API and lease tests per row of 2.8. Editor UI test. | merged |
| A2 | The app ships the read-only built-in "DataImpulse sticky, gated", which builds the documented `__cr.<cc>;sessid.<id>` login and rotates on any fault. | Script test with fake secrets checks the lease shape and the renew. | merged |
| R4 | On a test profile, the built-in gated script rejects bad US exits and installs one that passes all four probes. | L1 record with probe results and traffic. | proven |
