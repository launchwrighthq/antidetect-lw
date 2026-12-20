# Proxy leases: unique, pinned addresses that recover after an outage

Date: 2026-12-20
Status: implemented - 16 rows done, audited at main 3d5cd6acd; recovery at launch landed as `feat(core): launch a pinned profile in recovery during an outage`.

Two problems hit an operator who runs many account profiles on one provider pool:

- **A failed lease never comes back.** The lease manager makes `maxAttempts` tries within
  seconds, then clears the lease. The relay then refuses every request, which is correct. But
  nothing tries again. A network outage of a few minutes leaves every running profile with an
  open browser that shows `ERR_TUNNEL_CONNECTION_FAILED` until a person relaunches it.
- **Profiles share and change addresses.** The Webshare source picks at random, so two profiles
  can hold one address, and every fault moves a profile to a new address. Sites link accounts on
  one IP, and flag an account whose IP keeps changing.

The core holds every lease, every provider list and every retry, so the core fixes both. An
integration asks for a profile on an account that gives unique, pinned addresses, and does
nothing else: no watchdog, no assignment table and no retry loop of its own.

This spec delivers:

1. **Unique addresses.** A proxy account setting gives each profile its own address from the pool.
2. **Pinned addresses.** A profile keeps its address across launches, faults and outages. It moves
   only when the provider drops the address, the country changes or the exit gate rejects it.
3. **Recovery.** A failed lease stays fail-closed, and the core keeps trying at a capped interval.
   Traffic returns on its own after an outage.
4. **Network faults are not proxy faults.** A local DNS or network failure uses up no try and
   moves nothing.
5. **Settings in the core.** These behaviors are settings of the core and of the proxy account,
   with a per-profile override. A caller sends no policy.
6. **Recovery at launch.** A launch during an outage opens the browser fail-closed on the saved
   address, and the same recovery brings the traffic back.

## 1. Scope and current behavior

### 1.1 What the user asked

An integration that runs profiles on this core proposed the change (2026-12-20). It asks the core
to hold the settings, to give each profile a unique address, and to recover a lease by itself.

In this repository:

> Analyze this spec , we need to build it (2026-12-20)

### 1.2 Acting accounts

- Any operator who runs profiles on a provider or script proxy.
- The live cases (3.4) need a Webshare account with at least 3 addresses in one country, and a
  workstation where the lease host can be blocked. A live case is not permission to use a real
  account: the user names the account and allows the run.

### 1.3 Current implementation (local `main` `2bb73a7`)

| Area | Implemented | Gap |
|---|---|---|
| Fast tries | `obtain` in `app/proxy/src/lease/leaseManager.ts` makes `policy.maxAttempts` tries, `1000 * 2^n` ms apart. The default is 3 (`DEFAULT_LEASE_POLICY`), 6 with an exit gate (`GATED_MAX_ATTEMPTS`). | 3 tries span about 3 s, plus the check time. |
| Try cap | `MAX_ATTEMPTS_CAP = 10` in `app/core/src/proxySourceConfig.ts`. | 10 tries span about 511 s. A longer outage still kills the lease. |
| After the last try | `fail()` sets the lease to null and the status to `fail`, and clears the expiry timer. `onEvent` in `app/core/src/proxyLeases.ts` then deletes the stored lease row. | No later try, and no stored lease to return to. |
| Relay | `throughLease` in `app/proxy/src/leaseRoute.ts` throws `has no working lease, so the relay fails closed` when the lease is null. | A request while failed never asks for another try. |
| Fault kinds | `leaseFaultOf` maps an `UpstreamProxyError` to `timeout` or `connect_failed`. The error carries the socket code, such as `EAI_AGAIN`. | A local DNS failure counts as a proxy fault. |
| Check errors | `check` in `app/proxy/src/check.ts` returns `reachable: false` with an `error` string only. | The lease manager cannot tell a network fault in a check from a proxy fault. |
| Webshare renew | `renew` in `app/proxy/src/lease/webshareSource.ts` excludes the current host and picks at random. | Every fault moves the profile to a new IP. |
| Webshare acquire | Picks at random among the addresses that the same profile did not use recently (`recentExits`). | Two profiles can hold one address. |
| Lease save | `onLease` saves the lease row after the candidate passed its check, which takes seconds. | Two launches at once can pick one address before either saves. |
| Provider accounts | `proxy_accounts` holds added accounts. The Default account of each provider has no row (`app/core/src/proxyAccounts.ts`). | No place for an account setting, and none for the Default account. |
| Profile policy | `readPolicy` stores every field, the defaults included. | A stored default cannot tell "unset" from "set to the default", so a wider level can never apply. |
| Proxy state | `LeaseStore.state` reads `ok`, `warn`, `fail` or `unchecked` from the database. | No `recovering` value. |
| Check route | `checkProfileProxy` in `app/core/src/coreApi.ts` checks the stored lease row. | After a failure the row is gone, so it answers `has no proxy to check; renew its lease first`. |

### 1.4 Failure today

A network outage on the workstation shows the gap:

| Phase | Observation |
|---|---|
| During the outage | Connects to Webshare addresses time out or close during the handshake. |
| During the outage | A DNS failure gives `getaddrinfo EAI_AGAIN` for the provider host, and the lease manager counts it as a proxy fault. |
| During the outage | Running profiles end with `gave no working lease after 3 attempts` and state `fail`. |
| After the outage | DNS works again. Every failed profile still answers `has no proxy to check; renew its lease first`. None recovers by itself. |

To reproduce:

1. Launch a profile on a Webshare provider proxy and load a page.
2. Block DNS, or outbound traffic to the lease host, for 60 seconds.
3. Load a page during the block. The lease fails after its tries.
4. Lift the block and load a page. It still fails with `ERR_TUNNEL_CONNECTION_FAILED`, and the
   proxy state stays `fail` until a relaunch or a manual renew.

### 1.5 Related specs

| Earlier row | Change in this spec |
|---|---|
| [Programmable proxy](2026-11-19-programmable-proxy.md) D3 | A failed renewal enters recovery (D4). A fault on a pinned address tries the same address first (D3). |
| [Programmable proxy](2026-11-19-programmable-proxy.md) D6 | With `assignment: "unique"`, Webshare acquire and renew pick only an address below the holder cap (D1). |
| [Proxy exit gate](2026-11-20-proxy-exit-gate.md) D6 | `exit_changed` also records a move for unique assignment, and names its reason (D7). |
| [Proxy screen accounts](2026-12-02-proxy-screen-accounts.md) D2 | An account, the Default account included, gains three settings (D6). |
| [Tab and domain proxy](2026-12-16-tab-and-domain-proxy.md) D10 | Each lease of a profile, rule leases included, holds its own address under unique assignment. |

### 1.6 Exclusions

- No shared mutable state for proxy scripts. Two profiles that launch at once would race on it,
  it needs storage that survives a restart, and a script still cannot read a provider's list.
  The core holds every lease, so the unique assignment belongs in the core (D1).
- No unbounded fast retry loop. Recovery (D4) retries at a capped interval instead.
- No change to the fail-closed rule. No request ever goes direct while a lease is missing.
- No change to static proxies.
- No unique assignment for IPRoyal or for a script source. Both build sessions on a gateway, so
  the core has no list of addresses to divide (Q4).
- No recovery for a first launch. A launch with no stored lease still fails with 502. A launch on
  a stored pinned lease recovers since A3 (2.9).

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | A Webshare account setting, `assignment: "unique"`, gives each lease an address that no other lease holds. The core claims the address in one database transaction when it picks it, before the check (2.2). | Sites link accounts on one IP. The core stores every lease, so only the core can enforce it without races. | An assignment table in each integration: every caller rebuilds it and races the core. A claim at lease save: the check between pick and save takes seconds. |
| D2 | `maxProfilesPerAddress` caps sharing when the pool is short. Default 1 (2.2). | An operator may need to run before a pool purchase. | No cap: a short pool fails every extra launch with no way out. |
| D3 | A lease on a unique account is pinned. It survives a fault, an outage and a stop. It moves only when the provider drops the address, the country changes, the exit gate rejects it, or a person asks (2.3). | Each move is a new IP to the site. A timeout says nothing about the address. | Moving after N failed tries: an outage fails every try at once. |
| D4 | A failed renewal of a running lease enters recovery: fail-closed, retried at a growing, capped interval (2.4). | An outage outlasts any fixed number of fast tries. | Raising `MAX_ATTEMPTS_CAP`: the gap doubles each try, so the profile waits ever longer after the outage ends. |
| D5 | A fault of the host's own network uses up no try and moves nothing (2.5). | The address is not at fault when the host has no network. | Treating it as `timeout`: that burns the tries in seconds and moves the address. |
| D6 | The settings live in core settings and on the proxy account. A profile may override each one. A caller sends no policy (2.6). | One place changes the behavior of every profile. Integrations stay thin. | Per-profile policy only, as today: every caller must repeat it. |
| D7 | The proxy state, the lease route, the account pool route, the check route and the lease events report assignment and recovery (2.7). | A caller and the UI must tell "failed, still trying" from "gave up", and see the pool use. | A log line only: a caller cannot act on a log line. |
| D8 | The Proxy screen edits the account settings and shows the pool use. Settings edits the recovery fields. The profile shows `recovering` (2.8). | An operator sets the behavior once, where the account lives. | Settings only through the API: the operator cannot see which mode an account has. |
| D9 | A launch whose stored lease is pinned, or meets a network fault, and fails only on faults that say nothing about the address, opens the browser fail-closed and enters recovery on that lease (2.9). | An outage at launch is the same outage as during a run, and the same recovery ends it. | Failing the launch, as before: the caller must relaunch after the outage, which is the watchdog this spec removes. A launch that blocks until the lease works: an HTTP call that waits minutes. |
| D10 | A launch in recovery takes the exit region of the last passed check of the stored lease, and the launch answer reports the recovery (2.9). | The fingerprint needs a time zone before the first page, and a caller must know at once that the page has no network yet. | A launch with no region: the fingerprint would not match the exit when traffic returns. |

### 2.2 Unique assignment (D1, D2)

Each Webshare account, the Default account included, gains two settings:

| Field | Values | Default |
|---|---|---|
| `assignment` | `"random"` (today) or `"unique"` | `"random"` |
| `maxProfilesPerAddress` | A whole number from 1 to 100 | 1 |

An IPRoyal account refuses `assignment: "unique"` with 422 and a message that names the reason.

A new table, `proxy_address_holds`, records which lease holds which address. It has one row per
lease slot: `profile_id`, `rule_id`, `host`, `port` and `claimed_at`. The holder count of an
address is the number of rows with its `host` and `port`, across every account. Sites link
accounts by IP, so a hold counts whatever account it came from.

| Event | Effect on the hold of the slot |
|---|---|
| A Webshare pick (acquire or renew) | Upserts the hold to the picked address. |
| A lease install | Upserts the hold to the installed address. |
| A renewal that fails with recovery off | Deletes the hold, with the lease row. |
| A recovery round that fails | Sets the hold back to the recovery base. |
| A profile stop | Keeps the hold, so a stopped profile keeps its address. |
| A profile purge, or a change of the profile to another proxy | Deletes the hold, through `ProxyLeaseService.forget`. |

With `"unique"`, a Webshare pick runs in one synchronous SQLite transaction (`BEGIN IMMEDIATE`).
The transaction reads the holder counts, drops each candidate at or over `maxProfilesPerAddress`,
picks one of the rest and writes the hold. The hold of the picking slot itself does not count
against it. Two launches at once therefore never take one address, in one process or in two.

With no free address, the pick fails with:
`webshare <account label>: no free address in <cc>; <n> leases hold <m> addresses at <k> per address`.
It never shares beyond the cap. With `"random"`, a pick still writes its hold, and ignores the
holds of others.

An existing duplicate resolves on launch. A unique launch that would reuse a stored address over
the cap compares the `claimed_at` of the holders. The `maxProfilesPerAddress` oldest holders keep
it. A newer holder acquires a free address, and the core records an `exit_changed` event with
reason `unique`. The migration seeds `claimed_at` from the `acquired_at` of each lease row.

### 2.3 Pinned addresses (D3)

Each account gains `onFault`: `"same"` or `"next"`. With `"unique"` it defaults to `"same"`,
with `"random"` to `"next"`. `"next"` keeps today's behavior, for a rotating use such as a
scraper.

With `"same"`, a renewal for `timeout`, `connect_failed`, `unavailable`, `expired` or `network`
first asks the source whether the address still exists. A source gains one optional method,
`stillValid(lease): Promise<boolean>`. A source without it treats every address as valid.

| Fault | `stillValid` | Each try of the round |
|---|---|---|
| `timeout`, `connect_failed`, `unavailable`, `expired`, `network` | true | Checks the same lease again. No `renew` call. |
| The same faults | false | Calls `source.renew` once, then checks the new lease. |
| `country_mismatch`, `reputation`, `auth_rejected` | not asked | Calls `source.renew`, as today. |
| `manual` | not asked | Calls `source.renew`. Under `"unique"` it gets a free address under the same cap. |

The Webshare `stillValid` reads the account list and answers whether the host and port are in it
with `valid` not false. Each pick and each `stillValid` call reads the live list, with no cache. An
address that Webshare adds or replaces therefore counts at the next pick. A replaced address fails
its connect, `stillValid` answers false, and the lease moves. The core never calls the Webshare
list refresh, because that replaces the addresses that profiles hold. `auth_rejected` moves the address: a rotated Webshare password needs the
new list row, and `renew` reads it.

### 2.4 Recovery (D4)

When the fast tries of a renewal fail and recovery is on, the manager does this:

1. The status becomes `recovering`, not `fail`. `current()` returns null, so the relay still
   refuses every request.
2. The lease row stays as the recovery base, with its password. Under `"unique"` the hold stays.
3. The core writes the failed renewal event once, as today, and sets `recovering_since`.
4. A timer fires after the current gap and runs one round of tries from the recovery base, with
   the fault that started the recovery.
5. A round that succeeds installs the lease, sets the status `ok`, clears `recovering_since` and
   records a `recovered` event with the outage length in seconds.
6. A round that fails doubles the gap up to `recoveryMaxSeconds`. It records nothing, so one
   outage writes one start event and one end event.
7. `stop()` ends recovery and clears the timer. A manual renew during recovery runs at once and
   resets the gap.
8. A relay request while recovering starts a round early, at most once per gap.

The first gap is `recoverySeconds`. A daemon start clears `recovering_since` and
`next_attempt_at` on every row, because no manager runs then. Recovery never sends traffic
direct, so it changes no safety property. With recovery off, a failed renewal behaves as today.

### 2.5 Network faults (D5)

A new fault kind, `network`, covers failures of the host's own network:

| Where | Codes |
|---|---|
| The connect to the lease host (`UpstreamProxyError.code`) | `EAI_AGAIN`, `ENETUNREACH`, `ENETDOWN`, `EHOSTUNREACH` |
| A provider API call, such as the Webshare list (the error `code`, or the `code` of its `cause`) | The same codes |
| The lease check | The same codes, from a new `errorCode` field of the check result |

`ENOTFOUND` stays a proxy fault, because a removed hostname is a real change.

With recovery on, a `network` fault ends the fast round at once. It counts toward no try limit
and never calls `source.renew`. The manager enters recovery with the same lease as the base. With
recovery off, a `network` fault counts as a try, as today.

### 2.6 Where the settings live (D6)

| Level | Fields | Applies to | Storage |
|---|---|---|---|
| Core settings | `leaseRecovery` (default `true`), `leaseRecoverySeconds` (30), `leaseRecoveryMaxSeconds` (300), `leaseLaunchRecovery` (default `true`, 2.9) | Every lease | Rows of the `settings` table |
| Proxy account | `assignment`, `maxProfilesPerAddress`, `onFault`, `launchRecovery` (unset inherits the core value) | Every profile on that account | A new `proxy_account_settings` table keyed by `provider` and `slug`, so the Default account has a row too |
| Profile proxy policy | `recovery`, `recoverySeconds`, `recoveryMaxSeconds`, `onFault`, `launchRecovery`, and today's `onLaunch`, `leadSeconds`, `maxAttempts` | That profile only | `source_json` of the proxy row |

The narrowest level that sets a field wins. `readPolicy` stores a new field only when the input
sets it, so an absent field reads the account or the core value at launch. `assignment` and
`maxProfilesPerAddress` stay account fields: a uniqueness rule that one profile could turn off
would let it take a held address.

A caller that creates a profile with
`{ source: "provider", provider: "webshare", account: "team-b", country: "US" }` gets every
behavior of this spec from the account and core settings.

Validation, with a 400 or 422 that names the field and the fix:

| Field | Accepted |
|---|---|
| `recoverySeconds`, `leaseRecoverySeconds` | A whole number from 5 to 3600 |
| `recoveryMaxSeconds`, `leaseRecoveryMaxSeconds` | A whole number from the first gap to 3600 |
| `onFault` | `"same"` or `"next"` |
| `launchRecovery`, `leaseLaunchRecovery` | `true` or `false`, and `null` on the account to inherit |
| `assignment` | `"random"` or `"unique"`, and `"unique"` only on a Webshare account |

### 2.7 Reporting (D7)

| Surface | Change |
|---|---|
| Profile `proxyState` | New value `recovering`, read from `recovering_since` of the lease row. |
| `GET /api/profiles/:id/proxy/lease` | Adds `recovering` (boolean), `recoveringSince`, `nextAttemptAt`, `pinned` (boolean) and `assignment`. While recovering it returns the recovery base, without the password. `lastFault` already exists. |
| `GET /api/proxy-accounts` | Each account adds `assignment`, `maxProfilesPerAddress` and `onFault`. |
| `PATCH /api/proxy-accounts/:id` | Takes the three settings, also for the Default account. The Default account still refuses a new label. |
| `GET /api/proxy-accounts/:id/pool` (new) | Per country: the address count, the held count and the free count. It reads the provider list, so it answers 502 on a provider fault and 422 for an IPRoyal account. |
| `GET` and `PATCH /api/settings` | The three recovery fields. |
| Lease events | New faults `network` and `recovered`. A new `reason` field: `exit_changed` names `reused` or `unique`. |
| `POST /api/profiles/:id/proxy/check` | While recovering it checks the recovery base, because the lease row stays. |
| `POST /api/profiles/:id/launch` | Adds `proxy: { state: "recovering", recoveringSince, nextAttemptAt }` when the profile opened in recovery (D10). The agent launch tool returns the same answer. |
| Lease events | The start event of a launch in recovery carries `recovering: true` (D10). |

The pool counts sit on their own route because each one costs a provider list call. The account
list stays a database read, so the Proxy screen does not call Webshare once per account.

### 2.8 Screens (D8)

| Screen | Change |
|---|---|
| Proxy, Config tab, Webshare account card | An Assignment select (Random, Unique), a Profiles per address field, an On fault select (Same address, Next address), and a Pool line per country: `US: 20 addresses, 12 held, 8 free`. |
| Proxy, Config tab, IPRoyal account card | No assignment controls. |
| Proxy, Config tab, every account card | A Recover at launch select: Inherit, On, Off (D9). |
| Settings | A Lease recovery group: a switch, First retry (seconds), Longest retry (seconds), and a Recover at launch switch (D9). |
| Profile editor, proxy source | The policy fields show the inherited value and its level as a placeholder, such as `30 (core setting)`. A Recover at launch select: Inherit, On, Off (D9). |
| Profile tile, table and hover card | A `Recovering` chip with the next try time, in the warn tone. |

![The account cards, the pool states, Lease recovery, the editor fields and the Recovering chip (screens.svg, drawn by 2026-12-20-lease-recovery-unique-address-boards.py)](assets/2026-12-20-lease-recovery-unique-address/screens.svg)

The board draws each row of the table above, with a numbered pin on each change. The Recover at
launch controls are one select or switch beside the other recovery fields, so the board does not
draw them.

### 2.9 Recovery at launch (D9, D10)

The same integration proposed this change in a follow-up (A3). A launch of a profile with a
stored lease checks that lease first. A pinned lease, or one whose check met a network
fault, is tried again (2.3, 2.5). When that fast round
fails and every condition below holds, the launch goes on in recovery:

| Condition | Value |
|---|---|
| Recovery | on, at the level that decides (2.6) |
| Recovery at launch | on, at the level that decides (2.6) |
| A stored lease | exists, its expiry is not past, and a unique launch need not leave it |
| The lease | is pinned, or its check met a `network` fault |
| Every failed check and try | `timeout`, `connect_failed`, `unavailable` or `network` |
| `stillValid` of the stored lease | true, or the source has no `stillValid` |
| A stored exit region | the last passed check of the lease saved its exit time zone |
| The lease | belongs to the profile proxy, not to a proxy rule of a tab or a domain |

1. The manager enters recovery with the stored lease as the base, as in 2.4. `start()` returns
   null, the status is `recovering`, and `current()` returns null.
2. The engine opens with the relay on the manager. The relay refuses every request. Nothing goes
   direct.
3. The launch takes the exit time zone and location of the last passed check of the lease. The
   lease row saves them at each install, in `exit_region`.
4. The launch answer adds `proxy: { state: "recovering", recoveringSince, nextAttemptAt }`, and
   the start event carries `recovering: true`.
5. The same timer runs: the first gap `recoverySeconds`, doubled up to `recoveryMaxSeconds`. A
   relay request starts a round early. Each round checks the stored lease, with the exit gate
   when the profile has one. A round that passes installs the lease, sets `ok` and records
   `recovered`.

A failed check maps to a fault by its code and status: a code of 2.5 is `network`, `ETIMEDOUT`,
an undici timeout or an abort by a deadline is `timeout`, HTTP 503 or SOCKS reply 1 or 2 is
`unavailable`, HTTP 407 or a refused SOCKS login is `auth_rejected`, and another socket code is
`connect_failed`. An error with no code and no status maps to no fault. The check result carries
the upstream status in a new `errorStatus` field for this.

The launch fails at once with 502, as before, in these cases:

| Case | Why |
|---|---|
| No stored lease, such as at a first launch or after a purge. | Nothing to recover to. |
| `auth_rejected`, a wrong exit country, a gate rejection, or an error that maps to no fault. | The address or the password is wrong. |
| `stillValid` answers false, and no other address passes. Under `"unique"` a full pool gives the no-free-address message. | The address is gone. |
| The stored lease expired. | A past expiry cannot be checked again. |
| A lease that is not pinned meets a timeout. | A `"next"` lease moves to a fresh address, as before. |
| No stored exit region, such as a lease row from before this change with no passed check since. | The fingerprint has no time zone to open with. |
| A proxy rule lease. | The proposal covers the profile proxy only. |
| Recovery, or recovery at launch, is off. | The setting turns it off. |

`launchRecovery` resolves like the other fields of 2.6: the profile, then the account, then
`leaseLaunchRecovery` of the core.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. A new migration adds `proxy_address_holds` and `proxy_account_settings`, and adds
   `recovering_since`, `next_attempt_at` to `proxy_leases` and `reason` to `proxy_lease_events`.
2. The migration seeds one hold per provider lease row, with `claimed_at` from `acquired_at`.
   It never moves, changes or deletes a lease row.
3. An account with no settings row reads the defaults: `"random"`, 1 and `"next"`.
4. A stored profile policy keeps its fields. The new fields are absent, so they read the account
   and core values.
5. Recovery is on for every lease after the update (Q1).
6. A backup with proxy secrets carries the account settings, the Default account included, and
   the hold of each lease slot. A lease never travels, so the hold travels in its place. A
   restore that keeps the profile id writes the holds back, and a copy gets none. A target that
   has settings for the account keeps its own. A launch then claims the held address first,
   and a core start keeps a hold that has no lease row.
7. Recovery at launch (D9) adds `launch_recovery` to `proxy_account_settings` and
   `exit_timezone` to `proxy_leases`, both nullable. An existing lease row has no saved exit time
   zone until its next passed check. The account setting travels in a backup with the others.

### 3.2 Documentation

- [Programmable proxy](2026-11-19-programmable-proxy.md) gains a status note that names this spec
  for renewal, faults and Webshare picks.
- `docs/proxy-scripts.md` lists the `network` and `recovered` faults, and says that recovery
  also serves a script lease.
- `docs/clients.md` tells an integration to name a unique account in its provider proxy and to
  send no policy. The Python and Node clients already send `account`, so their code does not
  change.

### 3.3 Synthetic checks

The lease manager takes a fake `clock` and `sleep`, so each case runs in milliseconds. The gate is
`ah config get harness.gateCommand`, and `ah spec render` checks this document.

| Case | Required observation |
|---|---|
| `unique`, 3 profiles and 3 addresses | Each profile holds a different address. |
| `unique`, 3 profiles and 2 addresses, cap 1 | The third launch fails with the no-free-address message. |
| `unique`, cap 2 | No address holds more than 2 leases. |
| Two picks at once | They never take the same address. |
| Existing duplicate | The oldest holder keeps the address. The other gets a free one and an `exit_changed` event with reason `unique`. |
| Stop and relaunch | The profile gets the same address. |
| 20-minute outage | The relay refuses traffic during the outage. The same address returns within `recoveryMaxSeconds` after it ends. One `recovered` event. |
| `recovery: false` | Today's behavior: status `fail`, no later try, the lease row and hold deleted. |
| `EAI_AGAIN` for 10 minutes | No `source.renew` call, no try counted, and the same lease afterwards. |
| One timeout on a pinned address | The same address returns. No `renew` call. |
| Address gone from the list | One `renew` call, to a free address. |
| Profile with no policy on a `unique` account | It gets the account behavior with no field sent by the caller. |
| `stop()` during recovery | No further timer fires. |
| Relay request while recovering | It gets the fail-closed error, and starts at most one early round per gap. |
| Check route while recovering | It checks the recovery base. |
| `unique` on an IPRoyal account | 422 with the reason. |
| Account pool route | The counts match the fixture list and the holds. |
| Daemon start | No row reports `recovering`. |
| Existing lease manager tests | Pass unchanged. |
| Launch, pinned stored lease, every try times out | The start resolves, the state is `recovering` with the stored lease as the base, and a later round installs the same address. |
| Launch, stored lease, `EAI_AGAIN` with `onFault: "next"` | The same, with the start fault `network`. |
| Launch, pinned stored lease, a refused connect or HTTP 503 | The same. |
| Launch route in an outage | 200 with `proxy.state` `recovering`, the relay refuses traffic, the start event carries `recovering: true`, and the same address carries traffic after the outage. |
| Launch, no stored lease, network down | 502. |
| Launch, stored lease, HTTP 407 | 502, and the stored lease stays. |
| Launch, stored lease no longer listed, pool full | 502 with the no-free-address message. |
| Launch, `"next"` lease, every candidate times out | 502, as before. |
| Launch, no stored exit region | 502. |
| Launch of a proxy rule lease in an outage | 502. |
| Each level of `launchRecovery`, and recovery off | The narrowest level decides, and recovery off fails the launch. |
| The exit region | The launch answer of the lease service carries the saved exit time zone. |

### 3.4 Live qualification

- **L1. Outage on a real lease.** One profile on a Webshare account with `assignment: "unique"`.
  Block the lease host for 10 minutes. The profile reports `recovering`, a traffic capture shows
  no connection from the profile to a public host, and the profile carries traffic again on the
  same exit within 5 minutes after the block ends.
- **L2. Unique pool.** Launch every profile of a Webshare account at cap 1. No two exits match.
- **L3. Launch in an outage (D9, D10).** Stop a profile on a unique Webshare account. Block the
  lease host. Launch the profile. It opens and reports `recovering`, a capture shows no connection
  to a public host, and it carries traffic on its stored exit within 5 minutes after the block.

Results on 2026-12-20, on a test core with the Chrome 159 engine and a Webshare account that the
user named (A2). A firewall rule on the test core made the outage.

| Case | Observation |
|---|---|
| L2 | One country of the account held 3 addresses. Three profiles launched on 3 different exits. The fourth launch failed with 502 and the no-free-address message. The pool route then read 3 held and 0 free in that country. |
| L1 | The rule blocked all traffic of the core for 10 minutes. During the block the relay answered 502 and the lease route read `recovering: true`. The profile carried traffic again on the same exit 224 s after the block ended, inside the 5-minute bound. The log holds one `timeout` start event and one `recovered` event. |
| L1 capture | During the block the core and its engines reached the leased proxy addresses, the provider's servers and two hosting addresses that DNS could not name. No address of the probed target site appears. |
| L3 | A passed launch saved the exit region, and the profile stopped. The rule then blocked all traffic of the core for 5 minutes. A launch during the block answered 200 with `proxy.state` `recovering`, after its fast round of checks. The start event carried `recovering: true`, and the relay refused every request. The profile carried traffic again on its stored exit 191 s after the block ended, with one `recovered` event. |
| L3 capture | During the block the core and its engines reached the stored lease address and the provider's own servers only. No address of a website appears. |

### 3.5 Risks

- **Recovery tries against a dead provider.** The cap holds it to one round every 5 minutes per
  lease.
- **A pinned slow address.** A slow but listed address stays, by design. The gate or a manual
  renew moves it.
- **A short pool fails launches.** The message names the cause and the cap. Silent sharing
  would hide it.
- **Duplicate resolution moves some profiles once.** Only the newer holders of a shared address
  move, and each move has an event.
- **A trashed profile keeps its address.** A restore needs it back. Purge releases it (Q3).

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Does recovery default to on? | On. It keeps fail-closed and only adds later tries. |
| Q2 | Is `EHOSTUNREACH` a network fault or a proxy fault? | A network fault. |
| Q3 | Does a stopped or trashed profile keep its address reserved? | Yes, until the profile is purged or moves to another proxy. |
| Q4 | Does `unique` also apply to script sources that return fixed hosts? | No. Webshare only. |

## 4. Amendments

| ID | Amendment (user, YYYY-MM-DD) |
|---|---|
| A1 | The core owns unique assignment, pinning and recovery, and holds their settings. An integration only asks for a unique address (user, 2026-12-20). |
| A2 | Build the spec, then run the live cases on a Webshare account that the user names (user, 2026-12-20). |
| A3 | A launch of a profile with a saved address, whose check fails only on a timeout or a network fault, opens the browser with all traffic blocked, reports `recovering` with the next try, and runs the same recovery timer. It is a setting in the core, on the proxy account and on the profile. A launch with no saved address, or with a fault that needs a person, still fails at once. The user then named the integration's follow-up proposal as the request: "this" (user, 2026-12-20). |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | With `assignment: "unique"`, no address serves more leases than `maxProfilesPerAddress`, also under concurrent picks. | The unique and concurrent cases, and L2. | proven |
| D2 | A short pool fails the launch with the no-free-address message and shares nothing beyond the cap. | The short-pool case. | merged |
| D3 | A pinned lease keeps its address across stop, fault and outage, and moves only when the address is gone, the country changes, the gate rejects it or a person renews. | The stop, timeout and address-gone cases. | merged |
| D4 | A failed lease of a running profile recovers on its own after an outage, within the gap cap. | The 20-minute outage case, and L1. | proven |
| D5 | A local network fault neither counts as a try nor moves the lease. | The `EAI_AGAIN` case. | merged |
| D6 | A profile created with no policy gets the account and core settings, and a profile field overrides them. | The no-policy case, and a case with a profile override. | merged |
| D7 | The proxy state, the lease route, the account routes, the settings route, the check route and the lease events report assignment and recovery. | API tests during the outage and unique cases. | merged |
| D8 | The Proxy screen edits the account settings and shows the pool use, Settings edits recovery, and a recovering profile shows its chip. | UI tests, and the board of 2.8. | merged |
| R1 | No request goes direct while a lease is missing or recovering. | The outage case, and L1 with a traffic capture. | merged |
| R2 | `assignment: "random"`, `onFault: "next"` and `recovery: false` keep today's behavior. | The recovery-off case, and the existing lease manager tests pass unchanged. | merged |
| R3 | An existing database migrates with every lease row intact and one hold per provider lease. | A migration test on a database with leases. | merged |
| R4 | The account settings and the holds survive a backup and a restore. | A transfer test. | merged |
| R5 | The client docs show an integration how to get a unique, pinned address with only an account name. | `docs/clients.md` holds the example, and its account field matches the client input types. | merged |
| D9 | A launch whose stored lease is pinned, or meets a network fault, and fails only on `timeout`, `connect_failed`, `unavailable` or `network`, opens fail-closed and installs the same lease when the fault ends. Every other case of 2.9 fails at once with 502. | The launch cases of 3.3, and L3. | merged |
| D10 | A launch in recovery carries the exit region of the last passed check of the stored lease, the launch answer reports `proxy.state` `recovering`, and the start event carries `recovering: true`. | The launch route and exit region cases of 3.3. | merged |
| R6 | Recovery at launch is a setting of the core, the proxy account and the profile, the narrowest level wins, and Settings, the account card and the profile editor edit it. | A test for each level, the settings and account API tests, and UI tests. | merged |
