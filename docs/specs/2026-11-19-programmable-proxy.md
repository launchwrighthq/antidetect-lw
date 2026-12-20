# Programmable proxy: self-renewing leases, control API and a PAC-based script engine

Date: 2026-11-19
Status: approved

Status note: the owner decided to build all three parts in one go. The mockup board for the changed
screens (R14) is drawn at the start of the UI work, not before review.

Status note: [Lease recovery and unique addresses](2026-12-20-lease-recovery-unique-address.md)
changes renewal. A failed renewal enters recovery, and the faults `network` and `recovered` are
new. A pinned address tries the same address first after a fault, and a Webshare account with
unique assignment picks only an address below its holder cap.

A profile proxy is a fixed `host:port:user:pass` today. A mobile sticky session dies when its
lifetime ends, and the profile loses its exit with no warning. This spec delivers:

1. **Self-renewing leases.** A profile proxy can come from a source. The source acquires a lease
   and renews it on expiry or failure, while the browser keeps running.
2. **A control API.** The core HTTP API sets a profile's source, reads the current lease, forces a
   renewal, lists lease events, manages scripts and stores named secrets.
3. **A custom engine.** A proxy script is a PAC file. It may add `acquire` and `renew` hooks. It
   runs in a sandbox inside the local relay.

## 1. Scope and current behavior

### 1.1 What the owner asked

The owner asked whether the browser should accept a programmed proxy: a proxy with its own logic,
such as a mobile proxy that renews itself, with custom code as one option. The owner then decided
to build all three parts: self-renewing leases, an API and a custom engine. The custom engine may
reuse an existing programmable proxy format.

### 1.2 Acting accounts

Synthetic checks use fake upstream proxies on 127.0.0.1. The live cases use an IPRoyal
mobile source and a Webshare source. A live case needs the operator's go-ahead.

### 1.3 Current implementation (local `main`)

| Area | Implemented | Gap |
|---|---|---|
| Proxy row | `proxies` table: type, host, port, username, `credential_ref`, provider. The password sits in the keychain (`app/core/src/proxyStore.ts`). | A row holds one fixed endpoint. No source, no lease, no expiry. |
| Relay | `startProxyRelay(upstream)` serves Chrome on 127.0.0.1 and adds the upstream credentials. It starts only for a proxy with a username (`app/proxy/src/relay.ts`, `app/engine-host/src/engineHost.ts`). | The upstream is fixed for the life of the relay. A failure returns 502 and stays failed. |
| Providers | `listEndpoints` imports a list from IPRoyal, Webshare or DataImpulse (`app/proxy/src/providers/`). The IPRoyal client calls `resi-api.iproyal.com`, marked unconfirmed in its own comment. | An import copies endpoints once. Nothing acquires or renews. IPRoyal mobile is a gateway, not a list. |
| Proxy check | Exit IP, country, timezone match, DNS through proxy, WebRTC exit only (`app/proxy/src/check.ts`, `relayedChecker.ts`). A launch runs it first (`app/core/src/sessionManager.ts`). | Runs at launch and on demand only. |
| API | `PATCH /api/profiles/:id` with `proxy`, `POST /api/profiles/:id/proxy/check`, `POST /api/proxy/providers/:provider/key` and `/import` (`app/core/src/httpApi.ts`). | No lease read, no renew, no scripts, no named secrets. |
| MCP | Page automation tools only: `navigate`, `click`, `type` and others (`app/mcp/src`). | Not a control API. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| Founding spec [2026-11-17-antidetect-browser.md](2026-11-17-antidetect-browser.md) D6 | Kept. Every lease routes DNS and WebRTC through the proxy. D4 below keeps the no-leak rule. |
| Founding spec 2.5 rule 5 ("A proxy that fails mid-session pauses the profile") | A profile with a source renews first. It fails closed only when renewal fails (D3, D4). A fixed proxy keeps rule 5. |
| Founding spec D17 (types and provider imports) | Extended. A proxy is `static` (D17 as it is), `provider` or `script` (D1). |
| App spec [2026-11-19-antidetect-app.md](2026-11-19-antidetect-app.md) D25 (proxy group) | The proxy group gains a Source selector and a lease panel (R14). |

### 1.5 Exclusions

- Network access from a script. A script cannot call any host itself (Q1).
- MCP tools for proxy control (Q5).
- DataImpulse as a built-in source. A script can express it.
- Per-request rotation. A lease is sticky until expiry, failure or a manual renew.
- Changes to the IPRoyal and DataImpulse list imports of founding D17.
- Running PAC inside Chromium (`--proxy-pac-url`).

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | A proxy has a source: `static`, `provider` or `script`. Every non-static source implements one interface: `acquire`, `renew` and an optional `route` (2.2). | One renewal path serves built-ins and scripts. | A separate mechanism for each of the three parts. |
| D2 | A profile with a non-static source always launches through the relay. The relay swaps its upstream when the lease changes. Chrome never relaunches (2.3). | Chrome takes `--proxy-server` once at launch. The relay is the only place an upstream can change. | Relaunching the browser to change proxy: it drops tabs and session state. |
| D3 | A lease renews on expiry (60 s before `expiresAt`), on upstream failure, on a failed post-acquire check, and on request. A launch reuses an unexpired lease (2.4). | Exit IP continuity matters for account trust. A sticky session that expires is dead anyway. | Rotation per request or per launch: IP churn is a bot signal. |
| D4 | Fail closed. With no working lease the relay answers 502. `DIRECT` is allowed only for `localhost` and loopback or private IP literals (2.5). | One request from the real IP unmasks the profile (founding D6). | A fallback to the local network. |
| D5 | Built-in IPRoyal mobile source: gateway `geo.iproyal.com:12321`, session parameters in the password, renew picks a new session key in the same country (2.6). | A gateway needs no list. | The unconfirmed `resi-api` list import. |
| D6 | Built-in Webshare source: the account list, filtered by country. Acquire picks a valid address. Renew picks a different one. No expiry (2.6). | Webshare sells fixed addresses, so only failure triggers renewal. | Treating Webshare as a gateway. |
| D7 | A script is a PAC file plus optional `acquire` and `renew` functions and a `meta` object (2.7). | PAC is the standard programmable proxy format: Chromium, Firefox and Windows read it. Existing PAC files work unchanged. PAC has no auth and no lifecycle, so two hooks add them. | Lua or Starlark (a new language), YAML rules (cannot build a session key), WASM modules (hard to write). |
| D8 | Scripts run in QuickJS compiled to WebAssembly (`quickjs-emscripten`). Limits: 32 MB memory, 50 ms per `FindProxyForURL` call, 2 s per `acquire` or `renew`. No network, file system or timers (2.8). | A real isolation boundary with no native build step on any shell platform. | Node `vm` (not a security boundary). `isolated-vm` (a native module per platform). |
| D9 | A script declares `upstreamHosts` and `secrets` in `meta`. The relay refuses an upstream host outside the list and an endpoint whose host carries a secret value. Logs redact secret values (2.8). | An imported script could send the stored credentials to its own host. | Trusting every script. |
| D10 | Named secrets live in the keychain under `proxy-secret/<name>`. The API writes them and never returns a value. Sources read them by name (2.9). | One store serves IPRoyal, Webshare and scripts. | One credential endpoint per provider. |
| D11 | Lease state lives in the database. The lease password lives in the keychain. The renewal timer lives in the relay of the running browser (2.10). | A restart rebuilds from the database. The relay is local to its browser process, so its timer is per process by nature. | Holding leases in process memory only. |

### 2.2 The source interface (D1)

| Member | Input | Output |
|---|---|---|
| `acquire(request)` | `{ profileId, country?, params }` | A lease: `{ type, host, port, username?, password?, country?, expiresAt? }` |
| `renew(lease, fault)` | The current lease and the fault that caused renewal | A new lease, or `null` to give up |
| `route(url, host)` (optional) | The request target | A PAC result string |

A `fault` is one of `expired`, `auth_rejected` (407), `unavailable` (503), `connect_failed`,
`timeout`, `country_mismatch`, `manual`. A source with no `route` sends every request to the lease.

### 2.3 Relay with a live upstream (D2)

The relay takes either a fixed `ProxyConfig` (today) or a lease manager. With a lease manager:

1. Each new CONNECT or plain HTTP request asks `route(url, host)`, then dials the current lease or
   a PAC-named proxy.
2. An upstream error is a fault. The lease manager renews and the relay retries the request once
   on the new lease. Only a 407, a 503 or a failed connection to the proxy is a fault. A 502 or
   another status is about the site, so it reaches Chrome and keeps the sticky lease.
3. A renewal swaps the lease for new connections. Open tunnels finish on the old upstream.
4. The relay never answers 407 to Chrome, as today.

### 2.4 Renewal policy (D3)

| Trigger | Behavior |
|---|---|
| Launch | Reuse the stored lease when it has not expired and passes the check. Else acquire. |
| Expiry | Renew `leadSeconds` (default 60) before `expiresAt`. |
| Upstream failure | Renew. At most 3 attempts in a row, 1 s, 2 s and 4 s apart. |
| Post-acquire check | Run the relayed proxy check. A country other than the requested one is `country_mismatch` and renews. |
| Manual | `POST /api/profiles/:id/proxy/renew` or the Renew button. |

After the third failed attempt the relay fails closed (D4) and the profile shows proxy state
`fail`. Each renewal writes a lease event: time, fault, old exit, new exit. A launch whose
acquire fails writes the event `acquire_failed`.

Every lease check records the exit country, the latency and the IP intel (app spec D42) on the
proxy row, as a static check does. A launch hands the exit time zone and the intel location of the
installed lease check to the locale and region order of app spec D41. A renewal changes neither
value of the running browser.

### 2.5 Fail closed and DIRECT (D4)

| PAC result | Relay action |
|---|---|
| `PROXY UPSTREAM` or no `route` | Current lease. |
| `PROXY h:p`, `HTTPS h:p`, `SOCKS5 h:p` | That proxy, unauthenticated, only when `h` is in `upstreamHosts`. A plain PAC file with no `upstreamHosts` may name any proxy: it holds no lease and no secret. |
| `DIRECT` | Only for `localhost` or a loopback or private IP literal. Any other host gets 502. |
| A list (`a; b`) | Tried in order with the same rules. |
| No working lease | 502 with a text reason. Never a direct connection. |

### 2.6 Built-in sources (D5, D6)

**IPRoyal mobile.** Settings: `country` (ISO code), `lifetimeMinutes` (default 120), `host`
(default `geo.iproyal.com`), `port` (default 12321). Secrets: `iproyal.username`,
`iproyal.password`. The username carries no parameters. The password is
`<base>_country-<cc>_session-<8 alphanumerics>_lifetime-<n>m`. `expiresAt` is acquire time plus
the lifetime. A 407 is `auth_rejected`, a 503 is `unavailable`. An earlier measurement found
that `_country-us` exits in US, `_lifetime-120m` and `_lifetime-24h` are accepted, and
SOCKS5 works on the same port. Stickiness over a full lifetime was not measured.

**Webshare.** Settings: `country`. Secret: `webshare.apiKey`. Acquire lists
`/api/v2/proxy/list/?mode=direct`, keeps `valid` addresses in the country, and picks one the
profile has not used in its last 5 events. Renew picks a different address. No `expiresAt`.

### 2.7 Script format (D7)

A script is JavaScript evaluated as a classic script, like a PAC file. It may define:

| Name | Required | Role |
|---|---|---|
| `meta` | yes, unless the file is plain PAC | `{ name, upstreamHosts: [], secrets: [], params: {} }` |
| `FindProxyForURL(url, host)` | no | Standard PAC routing. `UPSTREAM` names the current lease. |
| `acquire(ctx, request)` | no | Returns a lease. A script with no `acquire` is plain PAC and cannot use `UPSTREAM`. |
| `renew(ctx, lease, fault)` | no | Returns a lease or `null`. Absent, renewal calls `acquire`. |

The PAC helpers are present: `isPlainHostName`, `dnsDomainIs`, `localHostOrDomainIs`,
`shExpMatch`, `weekdayRange`, `dateRange`, `timeRange`, `convert_addr`. `dnsResolve` returns
`null`, and `isResolvable`, `isInNet` and `myIpAddress` answer as unresolved, so a script cannot
cause a local DNS lookup.

An IPRoyal mobile session as a script:

```js
var meta = {
  name: "IPRoyal mobile",
  upstreamHosts: ["geo.iproyal.com"],
  secrets: ["iproyal.username", "iproyal.password"],
  params: { country: "us", lifetimeMinutes: 120 }
};

function acquire(ctx, request) {
  var country = (request.country || ctx.params.country).toLowerCase();
  var minutes = ctx.params.lifetimeMinutes;
  return {
    type: "HTTP",
    host: "geo.iproyal.com",
    port: 12321,
    username: ctx.secret("iproyal.username"),
    password: ctx.secret("iproyal.password") + "_country-" + country +
      "_session-" + ctx.randomString(8) + "_lifetime-" + minutes + "m",
    country: country.toUpperCase(),
    expiresAt: ctx.now() + minutes * 60 * 1000
  };
}

function FindProxyForURL(url, host) {
  if (host === "localhost") return "DIRECT";
  return "PROXY UPSTREAM";
}
```

### 2.8 Sandbox and guard (D8, D9)

| `ctx` member | Behavior |
|---|---|
| `ctx.secret(name)` | The keychain value of a name listed in `meta.secrets`. Another name throws. |
| `ctx.randomString(n, alphabet?)` | Cryptographic random string. Default alphabet: letters and digits. |
| `ctx.now()` | Milliseconds since the epoch. |
| `ctx.params` | `meta.params` merged with the profile's script params. |
| `ctx.log(message)` | A line in the test output and the lease event. Secret values become `[secret]`. |

A call over its deadline or memory limit is a `timeout` fault. A thrown error is a fault with its
message, redacted. A returned lease whose host is not in `upstreamHosts`, or whose host or port
holds a secret value, is refused.

### 2.9 Control API (D10)

| Method and path | Behavior |
|---|---|
| `PATCH /api/profiles/:id` | `proxy` takes `{ source: "static", ... }` (today's shape, and the default), `{ source: "provider", provider: "iproyal" \| "webshare", country, lifetimeMinutes?, policy? }` or `{ source: "script", scriptId, params?, policy? }`. |
| `GET /api/profiles/:id/proxy/lease` | `{ source, type, host, port, country, exitIp, acquiredAt, expiresAt, renewals, lastFault }`. Never a username or password. |
| `POST /api/profiles/:id/proxy/renew` | Renews now. A running profile switches its relay. A stopped profile stores the new lease. Returns the lease. |
| `GET /api/profiles/:id/proxy/events` | The last 100 lease events, newest first. |
| `GET`, `POST /api/proxy-scripts`, `GET`, `PUT`, `DELETE /api/proxy-scripts/:id` | Script records: `name`, `source`, parsed `meta`. Save parses the script and refuses a syntax error or a bad `meta`. |
| `POST /api/proxy-scripts/:id/test` | Runs `acquire` and one `FindProxyForURL("https://example.com/", "example.com")`. With `check: true` it also runs the proxy check through the lease. Returns the lease without secrets, the logs and the check. |
| `GET /api/proxy-secrets`, `PUT`, `DELETE /api/proxy-secrets/:name` | Names with set or empty. `PUT` writes a value. No route returns a value. |
| `GET /api/proxy/countries?provider=iproyal\|webshare` or `?script=<id>` | `{ countries, note }`: the upper-case ISO codes the source can lease, sorted (A2). `countries` is null with a `note` when the source cannot list them. A provider fault is 502. |

`policy` is `{ onLaunch: "reuse" | "fresh", leadSeconds, maxAttempts }` with defaults `reuse`,
60, 3.

### 2.10 Persistence (D11)

| Table or key | Content |
|---|---|
| `proxies.source`, `proxies.source_json` (new columns) | `static` by default. `source_json` holds provider or script settings and the policy. |
| `proxy_scripts` | `id`, `name`, `source`, `meta_json`, `created_at`, `updated_at`. |
| `proxy_leases` | One row per profile: source, type, host, port, username, country, exit IP, `acquired_at`, `expires_at`, `renewals`, `last_fault`. |
| `proxy_lease_events` | `id`, `profile_id`, `at`, `fault`, `from_exit`, `to_exit`, `message`. |
| Keychain `proxy-lease/<profileId>/password` | The lease password. Never in a table. |
| Keychain `proxy-secret/<name>` | Named secrets (D10). |

### 2.11 Screens

The proxy group of the profile editor gains a Source selector and a lease panel. A new Proxy
scripts screen lists scripts and edits one.

![The proxy source, the lease panel and the Proxy scripts screen (proxy-board.svg, drawn by 2026-11-19-programmable-proxy-boards.py)](assets/2026-11-19-programmable-proxy/proxy-board.svg)

```
Proxy   Source: ( ) Manual  (o) Provider  ( ) Script
        Provider [IPRoyal mobile v]  Country [US v]  Lifetime [120] min
        Lease   exit 198.51.100.9  US  expires in 1 h 52 min   [ Renew now ]
                last event 14:02  expired -> renewed  198.51.100.1 -> 198.51.100.9

Proxy scripts   [ + New ]
  IPRoyal mobile    hosts geo.iproyal.com    secrets 2    [ Edit ] [ Test ]
  +-------------------------------------------------------------+
  | var meta = { ... }                                          |
  | function acquire(ctx, request) { ... }                      |
  +-------------------------------------------------------------+
  Hosts: geo.iproyal.com   Secrets: iproyal.username, iproyal.password
  [ Test ]  -> exit 198.51.100.9  US  DNS ok  WebRTC ok  log: 2 lines
```

## 3. Delivery and validation

### 3.1 Migration and configuration

1. `ADDED_COLUMNS` adds `proxies.source` (`TEXT NOT NULL DEFAULT 'static'`) and
   `proxies.source_json` (`TEXT`).
2. `contracts/db/app-schema.sql` adds `proxy_scripts`, `proxy_leases` and `proxy_lease_events`
   with `CREATE TABLE IF NOT EXISTS`.
3. An existing proxy row reads as `static` and launches exactly as before. The migration never
   rewrites or drops a proxy row.
4. `app/proxy` adds `quickjs-emscripten`, pinned to a release at least two weeks old. It needs no
   native build approval.

### 3.2 Documentation

- `docs/proxy-scripts.md`: the script format, `ctx`, the PAC helpers, the guard and the IPRoyal
  example.
- The Help panel links that page.
- Founding spec 2.5 and app spec Option 3 each gain one line that points here.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| IPRoyal password | The built-in source returns a username with no parameters and a password of the 2.6 form. |
| Expiry renewal | With a fake clock, the relay switches to a new fake upstream 60 s before expiry. A new CONNECT lands on the new upstream. An open tunnel keeps flowing. |
| Failure renewal | A fake upstream answering 407 triggers renewal and the request succeeds on the next lease. Three failures give 502 and a `fail` state. |
| Fail closed | No lease and a `DIRECT` result for a public host both give 502. No socket opens to the target. |
| Launch reuse | An unexpired lease survives a relaunch with the same exit. `onLaunch: fresh` acquires a new one. |
| Plain PAC | An unchanged PAC file routes by host to unauthenticated fake proxies. |
| Sandbox | An endless loop ends as `timeout` within the deadline. `require`, `fetch` and `XMLHttpRequest` are undefined. An undeclared secret throws. |
| Guard | A lease with a host outside `upstreamHosts` is refused. A secret value in the host is refused. A log line with a secret shows `[secret]`. |
| API | Each 2.9 route answers. No response body holds a secret value. |
| Static unchanged | The existing relay, proxy and session tests pass unchanged. |

The gate is `bash tools/verify.sh`. This document renders with `ah spec render`.

### 3.4 Live qualification

- **L1. IPRoyal mobile on a test profile.** Set the IPRoyal source, country US, on a test
  profile. Record the exit IP, its ISP and the lease. whatismyipaddress shows a mobile carrier, not "VPN Server".
- **L2. Renewal.** Force a renew on the running profile. The exit changes, the browser keeps its
  tabs, and the event log shows `manual`.
- **L3. Webshare.** Set the Webshare source on a test profile. Record the exit and one forced renew.

Measured on a test profile with a script for a sticky US IPRoyal mobile session and a kill switch
(A1).

| Case | Result |
|---|---|
| Script test | Exit `203.0.113.54`, US, a business ISP, classed residential, proxy false, hosting false. DNS through the proxy, WebRTC exit only. |
| L1 launch | Exit `203.0.113.80`, US. whatismyipaddress inside the profile: a business ISP, and no "VPN Server" services line. |
| L2 renew | A manual renew moved the exit to `203.0.113.43` with three tabs open and no relaunch. The event log shows `manual`. |
| Reuse | A relaunch reused `203.0.113.43` with the event `reused`. |
| Kill switch | The profile's 8 Chrome processes held no socket to a non-loopback peer. With the app processes frozen, a page load returned nothing and no such socket opened. After resume the page loaded on `203.0.113.43`. |
| Carrier | The first exits were not classed cellular (Q6). A later launch got `203.0.113.115`, US, a cellular network, connection mobile, proxy false, hosting false, by ip-api.com, ipwho.is and ipinfo.io. |
| Acceptance | The owner accepted the `203.0.113.115` exit as the mobile-carrier proof for R5. |

### 3.5 Risks

- **Exit change mid-session.** A renewal gives a new IP while pages are open. A site can notice.
  The event log records each change, and `onLaunch: reuse` keeps the IP across launches.
- **Timezone drift.** A renewal in the same country can land in another timezone. The timezone is
  set at launch. The post-acquire check records `timezoneMismatch` in the event (Q2).
- **Unmeasured stickiness.** IPRoyal stickiness over a full lifetime has no measurement. L1 records
  it.
- **Script cost per connection.** `FindProxyForURL` runs once per new connection, capped at 50 ms.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Should a script reach the network, for example to list a provider's pool? | No. Built-in sources cover list providers. |
| Q2 | Should IPRoyal pin a region or state, to keep the launch timezone after renewal? | Country only. A timezone mismatch is recorded and shown. |
| Q3 | On a mid-session expiry, renew or pause the profile? | Renew, and record the event. |
| Q4 | How do the IPRoyal credentials arrive? | The operator writes `iproyal.username` and `iproyal.password` through the secrets API or the UI. |
| Q5 | Should MCP expose proxy control? | No. The HTTP API is the control API. |
| Q6 | Does the IPRoyal mobile source exit on a cellular network? Its first exits were a business ISP, classed residential, not cellular. | Answered: a later exit read as mobile on a cellular network, and the owner accepted it (3.4). |

## 4. Amendments

| ID | Amendment |
|---|---|
| A2 | The owner decided: the proxy country control is a dropdown with the full country name, such as "United States", an icon flag (not an emoji), and a search that also matches the two-letter code. It offers only the countries that the source can lease. Webshare lists the countries of the valid addresses of the account. IPRoyal lists `GET resi-api.iproyal.com/v1/access/countries` with the new built-in secret `iproyal.apiToken`; without it every country shows with a note. A script with `geo.iproyal.com` in `meta.upstreamHosts` reads the IPRoyal list. |
| A1 | The owner decided: the first use case is a program for a sticky IPRoyal mobile proxy in the US. It rotates to the next US address, and its kill switch holds when the app is not available. It runs on a test profile (R5). |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | A profile proxy has a `static`, `provider` or `script` source, and a static proxy launches as before. | Unit tests per source. Existing relay and session tests pass. | merged |
| D2 | A profile with a non-static source changes its upstream with no browser relaunch. | Relay test: a renewal moves new connections to the new upstream while an open tunnel stays up. | merged |
| D3 | A lease renews on expiry, on upstream failure, on a failed country check and on request, and a launch reuses an unexpired lease. | Fake-clock and fake-upstream tests for each trigger. | merged |
| D4 | With no working lease, or a `DIRECT` result for a public host, the browser gets 502 and no socket opens to the target. | Relay test counts the sockets to the target. | merged |
| D5 | The IPRoyal source builds a parameter-free username and a `_country-_session-_lifetime-` password, and maps 407 and 503 to faults. | Unit test. L1. | merged |
| D6 | The Webshare source picks a valid address in the country and renews to a different address. | Unit test with a recorded list fixture. | merged |
| D7 | A plain PAC file routes unchanged, and a script with `acquire` and `renew` drives the lease. | Script engine tests. | merged |
| D8 | A script cannot use the network, the file system or timers, and a call over its deadline or memory limit ends as a fault. | Sandbox tests. | merged |
| D9 | A lease with a host outside `upstreamHosts`, or a host holding a secret value, is refused, and logs never show a secret value. | Guard tests. | merged |
| D10 | Named secrets are written by the API, read by sources by name, and never returned. | API tests scan every response for the test secret. | merged |
| D11 | Lease state survives a daemon restart, and the lease password is only in the keychain. | Restart test. A database scan finds no password. | merged |
| R1 | The API offers every route of 2.9. | API tests. | merged |
| R2 | An existing database migrates with every proxy row read as `static`. | Migration test on a copy of a pre-change database. | merged |
| R3 | The profile editor sets the source and shows the lease with a Renew button, and the Proxy scripts screen edits and tests a script. | UI tests and the mockup board in `docs/specs/assets/`. | merged |
| R4 | `docs/proxy-scripts.md` documents the format, and the Help panel links it. | The page exists and the link opens it. | merged |
| R5 | A test profile on the IPRoyal source exits on a mobile carrier and renews on request with its tabs open (A1). | L1 and L2 records. | proven |
| R6 | `GET /api/proxy/countries` answers the countries of a provider or a script source, null with a note that names the missing secret, and 502 on a provider fault (A2). | `app/core/tests/proxyCountriesApi.test.ts`. | merged |
| R7 | Every proxy country control is a searchable dropdown with the English name and an SVG flag. A two-letter code ranks its country first. | `app/ui/tests/CountryPicker.test.tsx`, `ProxySource.test.tsx`, `ProxyForm.test.tsx`. | merged |
| R8 | The lease and script-test country fields offer only the countries of the source, say why when they offer every country, and flag a saved country the source no longer offers (A2). | `app/ui/tests/CountryPicker.test.tsx`. On a test profile, the lease country field. | deployed |
