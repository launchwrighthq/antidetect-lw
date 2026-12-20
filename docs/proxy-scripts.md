# Proxy scripts

A proxy script tells the local relay where to send a profile's traffic. It can also acquire and
renew a proxy lease, for example a mobile sticky session. The design is in the Programmable proxy
spec (D7, D8, D9 and sections 2.4 to 2.9).

## What a script is

A script is a PAC file. It may add two hooks, `acquire` and `renew`, and a `meta` object. The
relay evaluates it as a classic script, the same way a browser reads a PAC file. An unchanged PAC
file is a valid script.

| Name | Required | Role |
|---|---|---|
| `meta` | Yes, unless the file is plain PAC | Declares the name, the upstream hosts, the secrets and the default params. |
| `FindProxyForURL(url, host)` | No | Standard PAC routing. `UPSTREAM` names the current lease. |
| `acquire(ctx, request)` | No | Returns a new lease. A script with no `acquire` is plain PAC and cannot use `UPSTREAM`. |
| `renew(ctx, lease, fault)` | No | Returns a new lease, or `null` to give up. With no `renew`, renewal calls `acquire`. |

A profile uses a script through its proxy source `{ source: "script", scriptId, params?, policy? }`.
A script with no `FindProxyForURL` sends every request to the lease.

A tab proxy or a domain proxy can also use a script. A route of that script applies only inside its
own proxy: it never sees a request that another rule or the profile proxy carries.

A plain PAC file holds no lease. The profile launches with no acquire, and the relay follows the
PAC result for each request. `PROXY UPSTREAM` gets 502, and the Renew route answers 422.

## meta

```js
var meta = {
  name: "IPRoyal mobile",
  upstreamHosts: ["geo.iproyal.com"],
  secrets: ["iproyal.username", "iproyal.password"],
  params: { country: "us", lifetimeMinutes: 120 }
};
```

| Field | Type | Meaning |
|---|---|---|
| `name` | string | The name the Scripts tab of the Proxy screen shows. |
| `upstreamHosts` | string array | The only hosts a lease or a PAC result may name. |
| `secrets` | string array | The only secret names `ctx.secret` may read. |
| `params` | object | Default params. A profile's script params override them. |

A save parses the script. The API refuses a syntax error or a `meta` that does not match the table.

## Hooks: inputs and outputs

### acquire(ctx, request)

`request` holds the profile and its wish for an exit.

| Field | Meaning |
|---|---|
| `profileId` | The profile that needs a lease. |
| `country` | Optional. The requested exit country, ISO 3166-1 alpha-2. |
| `params` | The profile's script params. |

`acquire` returns a lease object.

| Field | Required | Meaning |
|---|---|---|
| `type` | Yes | `HTTP`, `HTTPS` or `SOCKS5`. |
| `host` | Yes | Must be in `meta.upstreamHosts`. |
| `port` | Yes | The upstream port. |
| `username` | No | The upstream username. |
| `password` | No | The upstream password. The app stores it in the keychain only. |
| `country` | No | The exit country the lease promises. The post-acquire check compares it. |
| `expiresAt` | No | Epoch milliseconds. An absent `expiresAt` never expires. |

### renew(ctx, lease, fault)

`lease` is the current lease. `fault` names the cause of the renewal (see Faults). `renew` returns
a new lease of the same shape, or `null`. A `null` gives up, and the relay fails closed.

### FindProxyForURL(url, host)

The relay calls it once for each new connection. It returns a PAC result string.

| PAC result | Relay action |
|---|---|
| `PROXY UPSTREAM` | The current lease. |
| `PROXY h:p`, `HTTPS h:p`, `SOCKS5 h:p` | That proxy, with no authentication, only when `h` is in `upstreamHosts`. A plain PAC file with no `upstreamHosts` may name any proxy. |
| `DIRECT` | Only for `localhost`, or a loopback or private IP literal. Any other host gets 502. |
| A list (`a; b`) | The relay tries each entry in order with the same rules. |

## ctx

| Member | Behavior |
|---|---|
| `ctx.secret(name)` | The keychain value of a name listed in `meta.secrets`. Another name throws. |
| `ctx.randomString(n, alphabet?)` | A cryptographic random string of `n` characters. The default alphabet is letters and digits. |
| `ctx.now()` | Milliseconds since the epoch. |
| `ctx.params` | `meta.params` merged with the profile's script params. The profile wins. |
| `ctx.log(message)` | A line in the test output and the lease event. Secret values show as `[secret]`. |

## PAC helpers

These standard helpers work as in a browser.

| Helper | Answer |
|---|---|
| `isPlainHostName(host)` | `true` when the host has no dot. |
| `dnsDomainIs(host, domain)` | `true` when the host ends in the domain. |
| `localHostOrDomainIs(host, hostdom)` | `true` on an exact match, or when an unqualified host matches the first label. |
| `shExpMatch(str, pattern)` | Shell glob match with `*` and `?`. |
| `weekdayRange`, `dateRange`, `timeRange` | Calendar and clock tests, as in the PAC standard. |
| `convert_addr(ip)` | An IPv4 literal as a 32-bit number. |

The DNS helpers never resolve a name. A local DNS lookup would leak the profile's target to the
local resolver.

| Helper | Answer |
|---|---|
| `dnsResolve(host)` | `null`. |
| `isResolvable(host)` | `false`. |
| `isInNet(host, pattern, mask)` | `false`. |
| `myIpAddress()` | `127.0.0.1`, the unresolved answer. |

## The DIRECT rule

The relay fails closed. One request from the real IP unmasks the profile, so `DIRECT` is limited.

| Case | Result |
|---|---|
| `DIRECT` for `localhost` | Direct connection. |
| `DIRECT` for a loopback IP literal (`127.0.0.0/8`, `::1`) | Direct connection. |
| `DIRECT` for a private IP literal (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`) | Direct connection. |
| `DIRECT` for any other host | 502. No socket opens to the target. |
| No working lease | 502 with an empty body. Never a direct connection. |

## The guard: upstreamHosts and secrets

An imported script could try to send the stored credentials to its own host. The guard refuses
that.

| Case | Result |
|---|---|
| A lease host outside `meta.upstreamHosts` | Refused. |
| A PAC proxy host outside `meta.upstreamHosts` | Refused. A plain PAC file with no `upstreamHosts` holds no lease and no secret, so it may name any proxy. |
| A lease host or port that holds a secret value | Refused. |
| `ctx.secret` for a name outside `meta.secrets` | Throws. |
| A log line or an error message with a secret value | The value shows as `[secret]`. |

## Limits

Scripts run in QuickJS compiled to WebAssembly (`quickjs-emscripten`).

| Limit | Value |
|---|---|
| Memory | 32 MB per script. |
| `FindProxyForURL` call | 50 ms. |
| `acquire` or `renew` call | 2 s. |
| Network | None. `fetch`, `XMLHttpRequest` and `require` are undefined. |
| File system | None. |
| Timers | None. |

A call over its deadline or its memory limit ends as a `timeout` fault.

## Faults

A fault is the cause of a renewal. The relay passes it to `renew`, and the lease event records it.

| Fault | Cause |
|---|---|
| `expired` | The lease reaches `leadSeconds` before `expiresAt`. |
| `auth_rejected` | The upstream answers 407. |
| `unavailable` | The upstream answers 503. |
| `connect_failed` | The relay cannot connect to the upstream. |
| `timeout` | The upstream does not answer in time, or a script call runs over its limit. |
| `country_mismatch` | The post-acquire check finds an exit outside the requested country. |
| `manual` | `POST /api/profiles/:id/proxy/renew` or the Renew button. |
| `reputation` | The lease failed the exit gate (see Gate). |
| `network` | The host's own network fails: `EAI_AGAIN`, `ENETUNREACH`, `ENETDOWN` or `EHOSTUNREACH` on the connect, a provider call or the check. `ENOTFOUND` stays a proxy fault. |
| `recovered` | A recovery round succeeds. The event records the outage length in seconds. |

A script hook that throws gives a fault with the error message, redacted.

## Renewal policy

The profile's `policy` is `{ onLaunch, leadSeconds, maxAttempts }`. The defaults are `reuse`, 60
and 3.

| Trigger | Behavior |
|---|---|
| Launch | `reuse` keeps the stored lease when it has not expired and passes the check. `fresh` always acquires. |
| Expiry | The relay renews `leadSeconds` before `expiresAt`. |
| Upstream failure | The relay renews and retries the request once on the new lease. |
| Post-acquire check | The relay runs the proxy check. A wrong country is `country_mismatch` and renews. |
| Manual | `POST /api/profiles/:id/proxy/renew` or the Renew button. |

A gated lease (see Gate) makes 6 attempts when the profile sets no `maxAttempts`.

A failure renewal makes at most `maxAttempts` attempts in a row, 1 s, 2 s and 4 s apart. After
the last failed attempt the relay fails closed and the profile shows proxy state `fail`. A renewal
moves new connections to the new lease. Open tunnels finish on the old upstream, and Chrome does
not relaunch.

Each renewal writes a lease event: the time, the fault, the old exit and the new exit.
A launch whose acquire fails writes the event `acquire_failed`, and the profile shows `fail`.

### Recovery

Recovery also serves a script lease. When the fast attempts of a renewal fail, the profile shows
proxy state `recovering`, not `fail`. The relay stays fail-closed and refuses every request. A
timer then runs one round of attempts after each retry interval. The interval doubles after each
failed round, up to the cap. A `network` fault ends the fast attempts at once, uses up no attempt
and never calls `renew`.

The core settings `leaseRecovery` (default `true`), `leaseRecoverySeconds` (30) and
`leaseRecoveryMaxSeconds` (300) set recovery for every lease. The policy fields `recovery`,
`recoverySeconds` and `recoveryMaxSeconds` of a profile override them. With recovery off, a failed
renewal ends in `fail`, and a `network` fault counts as an attempt.

A launch recovers too. The stored lease must be pinned (`onFault: "same"`), or its check must meet
a `network` fault. When every attempt fails only with `timeout`, `connect_failed`, `unavailable` or
`network`, and the source still lists the address, the profile opens in `recovering`. It takes the
exit time zone and location of the last passed check of that lease. A lease with no such check,
any other fault, and a proxy rule of a tab or a domain fail the launch as before. The core setting
`leaseLaunchRecovery` (default `true`), the account field `launchRecovery` and the policy field
`launchRecovery` turn it on and off, and it needs recovery on.

## Gate

The exit gate checks the reputation of an exit before the relay uses it. The design is in
the Proxy exit gate spec. The app runs the probes, not the script: the sandbox
still has no network. A script with no gate keeps the plain check, and no probe request leaves.

The gate runs on every lease the relay installs: acquire, renew, and reuse at launch. The probes
run in parallel through the candidate lease, after the exit IP and intel lookup of the check. A
failed gate renews the lease with the fault `reputation`. The event message names each failed
probe, such as `google: 302 to /sorry/`. When every attempt fails, the relay fails closed with
`acquire_failed`.

### meta.gate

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
```

| Field | Required | Meaning |
|---|---|---|
| `probes` | Yes | The probes to run, from the table below. An unknown name refuses the script at save. |
| `intel.reject` | No | The intel flags that fail the `intel` probe: `vpn`, `proxy`, `tor`, `hosting`, `datacenter`. Default: all five. |
| `onUnknown` | No | Per probe, `pass` or `fail` when the probe has no answer. Defaults are in the table below. |

### Probes

Each probe has a deadline of 10 seconds and gives `pass`, `fail` or `unknown`, with a reason.

| Probe | Request through the exit | Fail when | Unknown when | `onUnknown` default |
|---|---|---|---|---|
| `ipv4` | The exit IP of the check, and `GET https://api64.ipify.org`, which answers over IPv4 or IPv6. | Either answer is an IPv6 address. | The second request fails. | `pass` |
| `intel` | None. It reads the merged intel of the check. | A flag of `intel.reject` is true. `datacenter` matches `connection` `datacenter`. | No intel source answered. | `pass` |
| `google` | `GET https://www.google.com/search?q=<word>&hl=en`, no redirect, with the profile's User-Agent and Accept-Language. It reads the status, the headers and at most 64 KB of body. | Status 429, a redirect to a `/sorry/` path, a body that holds `unusual traffic`, or a refused tunnel. | A timeout. | `fail` |
| `microsoft` | `GET https://login.live.com/`, no redirect. | A refused tunnel or a 5xx status. | A timeout. | `fail` |

`<word>` is a random pick from a fixed list of 50 common English words. A timeout fails `google`
and `microsoft` by default, because a blocked exit can answer `504` after a long delay.

### accept(ctx, report)

An optional hook that adds a rule of the script over the probe results. It runs in the sandbox
after the probes, under the 2 s deadline of `acquire` and `renew`.

```js
function accept(ctx, report) {
  var intel = report.intel;
  if (intel && intel.connection !== "mobile") return "not a mobile carrier";
  return true;
}
```

| Return | Result |
|---|---|
| `true` | The hook accepts the lease. |
| A string | The lease is rejected with that string as the reason, the same as a failed probe. |
| An exception | The lease is rejected with the error message. |

`report` holds the gate report fields below, and `intel`: the merged IP intel of the check, or
`null` when no source answered.

### The report

The lease row stores the report, and `GET /api/profiles/:id/proxy/lease` returns it as `gate`.

```ts
interface GateReport {
  at: string;            // ISO time
  exitIp: string | null;
  probes: { name: "ipv4" | "intel" | "google" | "microsoft"; result: "pass" | "fail" | "unknown"; reason: string }[];
  rejected: string | null;   // null means the lease passed
}
```

A lease from before the gate has no report.

### The gate of a profile

A profile can set its own `gate` in its proxy setting, with the shape of `meta.gate`. It works for
a Provider source too, which has no `meta`.

| Source | Gate in effect |
|---|---|
| `static` | None. A static proxy cannot rotate, so `PATCH /api/profiles/:id` refuses a `gate` with 400. |
| `provider` | The profile's `gate`, or no gate. |
| `script` | The profile's `gate`, else the script's `meta.gate`, else no gate. |

A profile `gate` of `{ "probes": [] }` turns the gate off, also over a script's `meta.gate`. A
profile `gate` of null uses the script's gate.

A Webshare datacenter plan needs `hosting` and `datacenter` out of `intel.reject`. Otherwise every
exit fails the `intel` probe.

### Reuse and a changed exit

At launch, a reused lease runs the check again. When the exit IP differs from the stored one, the
relay writes the event `exit_changed` with the old and the new exit, and then runs the gate.

### Built-in scripts

The app ships two read-only scripts with all four probes on. Each has an id that starts
`builtin:` and a version. On start the core inserts a missing built-in and updates an older one.
It never changes a user script.

| Script | Upstream | Secrets | Lease |
|---|---|---|---|
| IPRoyal sticky, gated | `geo.iproyal.com` | `iproyal.username`, `iproyal.password` | A 24-hour sticky session in the profile's country, default US. |
| DataImpulse sticky, gated | `gw.dataimpulse.com:823`, HTTP | `dataimpulse.username`, `dataimpulse.password` | The username `<dataimpulse.username>__cr.<cc>;sessid.<8 random>`. A session holds one IP for about 30 minutes, so the lease expires after 30 minutes. |

Both rotate on any fault and send nothing `DIRECT`. A change or a delete of a built-in answers
409: "built-in scripts are read-only; duplicate it to change it". To change one, duplicate it
and edit the copy.

## Example: IPRoyal mobile

This script builds an IPRoyal mobile sticky session. The username carries no parameters. The
password carries the country, a session key and the lifetime. `renew` is absent, so renewal calls
`acquire` and gets a new session key.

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

Before the first test, write the two secrets with `PUT /api/proxy-secrets/iproyal.username` and
`PUT /api/proxy-secrets/iproyal.password`.

The country field lists only the countries IPRoyal serves when the secret `iproyal.apiToken`
holds an IPRoyal API token. The token comes from the IPRoyal dashboard and differs from the proxy
login. Without it, the field offers every country. A script reads the IPRoyal list when its
`meta.upstreamHosts` holds `geo.iproyal.com`. A Webshare source lists the countries of its valid
addresses. `GET /api/proxy/countries?provider=webshare&account=<slug>` lists the countries of one
account. With no `account`, the route reads the Default account.

## Provider accounts

The built-in IPRoyal and Webshare sources read the secrets of a provider account. Each provider has
a Default account, and the operator adds more in Proxy, Config. A profile picks the account in the
`account` field of its provider source. An absent `account` means the Default account. The design
is in the Proxy screen and provider accounts spec (D2, D3).

| Provider | Default account names | Names of an added account with slug `team-b` |
|---|---|---|
| Webshare | `webshare.apiKey` | `webshare.team-b.apiKey` |
| IPRoyal | `iproyal.username`, `iproyal.password`, `iproyal.apiToken` | `iproyal.team-b.username`, `iproyal.team-b.password`, `iproyal.team-b.apiToken` |

- A slug matches `^[a-z0-9][a-z0-9-]{0,31}$`, is never `default`, and is unique per provider. It
  is fixed after create. The label has 1 to 64 characters and stays editable.
- The Default account reads the names that existed before accounts. A stored value needs no
  migration.
- An empty secret fails the lease with a message that names the secret and the account label. A
  source that names a missing slug fails the lease with a message that names the slug.
- A script does not use an account. It reads the names in its own `meta.secrets`. Do not start a
  script secret name with `webshare.` or `iproyal.`, so it cannot match an account name.

## API routes

The core daemon serves these routes on `/api`.

### Scripts

| Method and path | Behavior |
|---|---|
| `GET /api/proxy-scripts` | Lists script records: `name`, `source`, parsed `meta`. |
| `POST /api/proxy-scripts` | Creates a script. Refuses a syntax error or a bad `meta`. |
| `GET /api/proxy-scripts/:id` | Reads one script record. |
| `PUT /api/proxy-scripts/:id` | Replaces a script. Refuses a syntax error or a bad `meta`. A built-in answers 409. |
| `DELETE /api/proxy-scripts/:id` | Deletes a script. A built-in answers 409. |
| `POST /api/proxy-scripts/:id/duplicate` | Copies any script into a new user script named `<name> (copy)`. |
| `POST /api/proxy-scripts/:id/test` | Runs `acquire` and one `FindProxyForURL("https://example.com/", "example.com")`. With `check: true` it also runs the proxy check through the lease. Returns the lease with no secrets, the logs and the check. A gated script also runs the gate and returns its report. |

### Secrets

| Method and path | Behavior |
|---|---|
| `GET /api/proxy-secrets` | Lists the names, each with set or empty, and `usedBy`, the names of the saved scripts whose `meta.secrets` list it. |
| `PUT /api/proxy-secrets/:name` | Writes a value to the keychain under `proxy-secret/<name>`. |
| `DELETE /api/proxy-secrets/:name` | Deletes a secret. |
| `GET /api/proxy-secrets/:name/value` | Returns `{ name, value }` for a listed name or a name of an account. 404 when the name is empty. |

Only the two value routes return a value: `GET /api/proxy-secrets/:name/value` and
`GET /api/proxy/providers/:provider/key/value`. Both answer only a Host of `127.0.0.1`, `localhost`
or `[::1]` with the core port, else 403 `forbidden_host`. Both send `Cache-Control: no-store`. On a
core with a team, both answer only an owner or an admin, else 403 `forbidden_role`.

### Provider accounts

| Method and path | Behavior |
|---|---|
| `GET /api/proxy-accounts` | Lists the accounts: Webshare, then IPRoyal, each with Default first and the added accounts by creation time. Each holds `id`, `provider`, `slug`, `label`, `builtin`, `profileCount` and `secrets`, the names with set or empty. |
| `POST /api/proxy-accounts` | `{ provider, label, slug }` adds an account: 201. 409 `slug_taken` when the provider holds the slug. 422 for a bad provider, label or slug. |
| `PATCH /api/proxy-accounts/:id` | `{ label }` renames an account. 409 `account_builtin` for `default-webshare` or `default-iproyal`. |
| `DELETE /api/proxy-accounts/:id` | Removes the account and the keychain value of each of its names: 204. 409 `account_in_use` with `profiles`, the count, when a profile uses it. 409 `account_builtin` for a Default account. |

### Proxy-list import keys

| Method and path | Behavior |
|---|---|
| `GET /api/proxy/providers/keys` | Lists `iproyal`, `webshare` and `dataimpulse`, each with set or empty. |
| `POST /api/proxy/providers/:provider/key` | `{ apiKey }` writes the key under `proxy-provider/<provider>/api-key`. |
| `GET /api/proxy/providers/:provider/key/value` | Returns `{ provider, value }`. 404 when the key is empty. |
| `DELETE /api/proxy/providers/:provider/key` | Clears the key: 204. |

### Profile lease

| Method and path | Behavior |
|---|---|
| `PATCH /api/profiles/:id` | `proxy` takes `{ source: "static", ... }`, `{ source: "provider", provider, account?, country, lifetimeMinutes?, policy? }` or `{ source: "script", scriptId, params?, policy? }`. Provider and script take an optional `gate` (see Gate). |
| `GET /api/profiles/:id/proxy/lease` | The current lease: `source`, `type`, `host`, `port`, `country`, `exitIp`, `acquiredAt`, `expiresAt`, `renewals`, `lastFault`, and `gate`, the last gate report or `null`. Never a username or a password. |
| `POST /api/profiles/:id/proxy/renew` | Renews now. A running profile switches its relay. A stopped profile stores the new lease. |
| `GET /api/profiles/:id/proxy/events` | The last 100 lease events, newest first. |
