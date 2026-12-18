# Proxy per tab and per domain

Date: 2026-12-16
Status: approved

A profile has one proxy today, and every request of every tab uses it. A person or an agent cannot
send one site or one tab through another exit without a second profile. This spec delivers:

1. **Domain proxies.** A profile holds rules. A rule sends its domains and their subdomains through
   its own proxy, in every tab.
2. **Tab proxies.** One open tab gets its own proxy, for everything that its page loads.
3. **One order.** A domain rule wins over the tab proxy. The tab proxy wins over the profile proxy.
4. **Two ways to set it.** The app sets both for a person. Agent tools, the HTTP API and the Python
   and Node clients set both for an agent.

A change applies to a running profile with no restart. A proxy that fails blocks its own traffic
and never falls back to another exit.

## 1. Scope and current behavior

### 1.1 What the user asked

> ## proxy
> - Allow agent and user to set proxy per:
>
> A. tab
> B. domain
>
> on top of general profile proxy. Per domain overrides per tab, per tab overrides general
>
> Analyze, write a spec

(2026-12-16.)

### 1.2 Acting accounts

Synthetic checks use fake upstream proxies and local pages on 127.0.0.1. The live case L1 uses a
throwaway profile and two paid test proxies. It needs the owner's go-ahead and no site
account.

### 1.3 Current implementation (local `main` `a9772e6`, Chromium 159.0.8154.58)

| Area | Implemented | Gap |
|---|---|---|
| Profile proxy | `profiles.proxy_id` names one `proxies` row: `static`, `provider` or `script` (`app/core/src/proxyStore.ts`). | One proxy per profile. |
| Launch | The engine gets one `--proxy-server` at start (`app/proxy/src/launchArgs.ts`). | The engine has no second proxy and no way to change the first. |
| Relay | `startProxyRelay` serves one upstream on one 127.0.0.1 port. It runs for a static proxy with a username, and for every lease (`app/proxy/src/relay.ts`). | It sees the target host of a request. It does not see the tab. |
| Script routes | A proxy script can route by host with `FindProxyForURL`. | It names only proxies with no login, or the one lease. It has no UI, no agent tool and no tab. |
| Leases | `proxy_leases` holds one row per profile. | A second provider proxy in a profile has no place for its lease. |
| Edit while running | A change of the profile proxy applies at the next launch. | No live change. |
| Agent tools | No tool reads or sets a proxy. | Programmable proxy Q5 left it out. |
| Restored tabs | `--restore-last-session` reopens the last tabs at each launch, before the core connects to the engine. | A tab proxy must be in force before that first load. |

Three facts in the Chromium source shape the design. All three were read on 2026-12-16.

| Fact | Consequence |
|---|---|
| `net::ProxyDelegate::OnResolveProxy` can replace the proxy of each request. It gets the URL and no tab. | The engine can route by domain there. Routing by tab needs a tab key on the request. |
| Socket pools and HTTP/2 sessions are keyed by proxy chain. | A distinct local port per proxy keeps the connections of two exits apart. |
| `SessionService::AddTabExtraData` stores a value with a tab, and session restore gives it back. | A tab can keep its proxy through a restart. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| Programmable proxy [2026-11-19-programmable-proxy.md](2026-11-19-programmable-proxy.md) Q5 and the exclusion "MCP tools for proxy control" | Agents get tools for tab and domain proxies. The profile proxy stays out of the agent tools. |
| Programmable proxy D4 (fail closed) | Kept, and extended to each tab and domain proxy (D6). |
| Programmable proxy D11 (one lease per profile) | A lease belongs to a profile proxy or to one rule (D10). |
| Founding spec [2026-11-17-antidetect-browser.md](2026-11-17-antidetect-browser.md) D6 (DNS and WebRTC through the proxy) | Kept per route (2.5). |
| Captcha solvers [2026-12-02-captcha-solvers.md](2026-12-02-captcha-solvers.md) 2.7 | A provider task uses the proxy of the page with the captcha (D13). |
| Tab pin [2026-12-16-tab-pin-and-move.md](2026-12-16-tab-pin-and-move.md) D5 | A moved tab keeps its tab proxy. |

### 1.5 Exclusions

- A rule that goes direct, from the real IP address (Q2).
- A rule by URL path, port or resource type.
- Separate cookies, storage or fingerprint per tab. Tabs of a profile stay one identity.
- A time zone, language or location per tab. They stay those of the launch.
- An automatic list of the domains that a site uses.
- Agent tools that set the profile proxy or renew a lease.
- Bulk edit, CSV import and window sync of rules.
- The warm-up gates and the cookie import country check. Both keep reading the profile proxy only.
- SSH and WireGuard as a tab or domain proxy.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | The order for each request is: domain rule, tab proxy, profile proxy. The first that applies takes the request. | The user set this order. | Tab first: the user asked for the opposite. |
| D2 | The engine picks the route. Each proxy in use gets its own relay on its own local port. The engine maps a domain or a tab to a port (2.4). | Only the engine knows the tab. One place then holds the whole order, and a profile with no proxy keeps its direct path. | Domain rules in the relay: no engine change for them, but the order splits over two places, and a direct profile would need a relay for all its traffic. |
| D3 | A domain rule matches the host of each request. A domain covers itself and its subdomains. The longest match wins. One rule can hold several domains (2.2). | One domain then always sees one exit, whichever page loads it. | Match the site in the address bar and send the whole page: a shared host such as a login or CDN then sees several exits for one cookie. The tab proxy covers that need (Q1). |
| D4 | A tab proxy covers everything that the tab's page loads, less the domains of rules (2.5). | The user set a tab as the unit. | Only the main document: the page would load from two exits. |
| D5 | A tab or domain proxy takes every source of a profile proxy: a manual endpoint, a provider or a script. | One proxy model and one form. | Manual only: a sticky mobile exit for one tab would need a second profile. |
| D6 | A proxy that fails blocks its own traffic. It never falls back to the tab, profile or direct route. Other routes keep working (2.7). | A silent fallback shows the wrong address to the site. | Fall back to the next proxy in the order. |
| D7 | A change applies at once to a running profile. The core checks the new proxy first and refuses one that does not answer. A tab change reloads the tab (2.6). | A relaunch loses page state in every tab. A reload ends the old page's open connections. | Change with no reload: WebSockets and streams stay on the old exit. |
| D8 | A tab that a page opens takes the tab proxy of that page's tab. A tab opened by the person from the tab strip, or by `new_tab`, starts with none. | A sign-in popup must show the same address as its opener. | Never inherit: OAuth popups would use another exit. |
| D9 | Domain rules belong to the profile and stay until removed. A tab proxy stays with its tab through a browser restart, and ends when the tab closes (2.8). | `--restore-last-session` reopens tabs. A restored tab with no proxy would load the same site from another exit. | Tab proxies for one session only. |
| D10 | Each rule has its own `proxies` row, secret and lease. Two rules with the same provider get two sessions. | The store, the keychain path and the exit gate work as they are. | Rules that share the profile's lease: both would show one exit. |
| D11 | The check compares the exit with the time zone of the profile and warns on a mismatch. The warning never blocks. | The launch fixed the time zone, and a page can compare it with the address. | Refuse a foreign exit: the user may want it. |
| D12 | The app has a Domain proxies section in the profile editor and a Tab proxies dialog on a running profile. The tab menu of the browser has an item that opens the dialog (2.10). | The editor holds saved settings. A tab exists only while the profile runs. | A proxy form inside the browser UI: a second copy of the form in C++. |
| D13 | A captcha provider task uses the route of the page that shows the captcha. | A token solved from another address can be refused. | Keep the profile proxy for every task. |
| D14 | A profile with rules does not launch on an engine that cannot route them. The core refuses before the engine starts. | An old engine ignores the unknown switch and sends all traffic through the profile proxy. | Launch with a warning. |

### 2.2 Domain rules (D3)

| Input | Result |
|---|---|
| `example.com` | Matches `example.com` and every subdomain. |
| `www.example.com` | Matches `www.example.com` and what is below it. Not `example.com`. |
| `*.example.com` or `https://www.example.com/a` | Saved as `example.com` and `www.example.com`. |
| A name with non-ASCII letters | Saved and matched in punycode. |
| An IP address | Matches that address only. |
| A single label, such as `de` | Matches every host under it. |
| A port, or a name that is not a valid host | Refused with `invalid_domain`. |
| A domain that another rule of the profile holds | Refused with `domain_taken`. |

With rules for `example.com` and `shop.example.com`, a request to `a.shop.example.com` takes the
second. Upper case and a trailing dot do not matter. A rule holds 1 to 50 domains. A profile holds
at most 50 domain rules and 50 tab proxies.

A page often loads hosts outside its own domain. Those requests take the tab proxy or the profile
proxy. To send a whole page through one exit, set a tab proxy or list its other domains in the rule.

### 2.3 Tab proxies (D4, D8)

The tab proxy belongs to the tab, so it stays through navigation, a pin and a move to another
window. Only a tab of a normal or popup window takes one. A toolbar popup and a side panel fail
with `not_normal_window`.

An opened tab shares the rule of its opener, so both use one lease. A change on one of them then
gives that tab its own rule. The other keeps the old one.

### 2.4 Routing in the engine (D2)

1. The core starts one relay per rule in use. A relay serves one upstream on one port.
2. Each request that a tab starts carries the key of its tab into the network service.
3. `OnResolveProxy` matches the host with the domain table, then the key with the tab table. A
   match replaces the proxy list with that one port. No match keeps the launch proxy.
4. The replaced list has one entry. It never holds a direct entry.

The relay today refuses a static proxy with no username. A rule relay accepts it, so every rule
takes one path.

| Engine interface | Content |
|---|---|
| Switch `--antidetect-proxy-routes=<file>` | The whole table at start: rule id and port, and domain and rule id. The engine reads it before it restores a tab. The file holds no host of a proxy and no secret. |
| `setProxyRoutes { routes, domains }` | Replaces the whole table of a running engine. |
| `setTabProxy { tab, rule, reload? }` | Sets the rule of a tab, or clears it with `null`, and reloads the tab. It writes the rule id to the tab's session data. |
| `newTab { proxyRule? }` | Opens a tab with its rule set before the first request. |
| `TabInfo.proxyRule` | The rule id of the tab, or absent. |
| `readTabProxyRequests { since, waitMs }` | The clicks on the tab menu item (2.10). It reads like `readProfileBarKeys`. |

The fake engine models the table, the tab rules and the menu event. A shared file of match cases
in `contracts/conformance/` tests the TypeScript and the C++ matcher.

### 2.5 What follows which route (D4)

| Traffic | Route |
|---|---|
| Documents, frames, subresources, `fetch`, WebSocket, dedicated workers, downloads, prerender, `sendBeacon` | Domain rule of the host, then the tab. |
| DNS for a routed host | Resolved by the proxy. The engine makes no local lookup, as with a profile proxy today. |
| A download that resumes or retries | The rule that the download started with, also after its tab closes. A rule that is gone fails the resume. |
| Payment manifests and background fetch | The route of the page or of the service worker that starts them. |
| Missing intermediate certificates | Not fetched for a routed host. The fetch would leave the route. |
| Preconnect and prefetch | The same route as the request. Where the engine cannot name the tab, it skips the preconnect. |
| WebRTC | The domain rule of the page's own site, then the tab. The page gets the policy `disable_non_proxied_udp`, also in a profile with no proxy. |
| WebTransport and HTTP/3 | Fail or fall back to TCP, as with a profile proxy today. |
| Service worker, between the page and the network | A tab with a proxy skips service workers for its own requests. The page sees what it sees after a hard reload: `navigator.serviceWorker.ready` resolves, and the page has no controller. |
| Service worker and shared worker, their own requests | The tab rule when every client tab of the worker has the same rule. Else the domain rule, then the profile proxy. |
| Network error reports of a page in a tab with a proxy | Not sent. |
| A request of a page on macOS for a host with Okta single sign-on | The route of its page. Stock Chromium hands it to Apple's URLSession, which skips every route and the profile proxy. The engine never takes that path (A5). |
| Extension background, favicons of the browser UI, updates, safe browsing | Domain rule, then the profile proxy. |

The WebRTC row matters most for a profile with no proxy. Its policy today allows UDP from the
public interface, so a routed page could show the real address.

A page of a tab with no rule follows today's path with no change.

### 2.6 Set, change and clear (D7)

On a running profile, a set does these steps:

1. Start the relay of the new proxy. A provider or script proxy gets its lease, with its exit gate.
2. Run the relayed proxy check. A failure, or no answer in 60 s, stops here with
   `proxy_unreachable`. The old route stays.
3. Send the table and the tab rule to the engine.
4. Close the old relay when no tab or domain uses it. Its open connections end.
5. Tab proxy: reload the tab. A page that came from a form post loads its URL with GET.
6. Domain rule: end the open connections to its domains in every tab. Pages do not reload.

A clear does steps 3 to 6. The tab or domain then takes the next route of the order. On a stopped
profile, the core saves a domain rule with no check, as it does for the profile proxy.

The answer of a set names the exit IP, the country and the warnings. The warnings are
`timezone_mismatch` (D11) and `site_open_in_other_tab`. The second means that another tab with
another route shows the same site, so that site sees one login from two addresses.

### 2.7 Failure and recovery (D6)

| Case | Behavior |
|---|---|
| The proxy fails while it runs | A lease renews, as the programmable proxy spec says. A static proxy answers 502 with an empty body, so a page learns nothing about the proxy. |
| Every renewal fails | The rule reads `failed`. Its traffic gets 502. Other routes keep working. |
| A rule fails at launch | The launch goes on. The relay holds the first requests of the rule for at most 60 s, then answers 502. A failed profile lease still stops the launch, as today. |
| A tab names a rule that no longer exists | Its requests fail. The dialog shows `missing`, and a set or a clear repairs it. |
| The core stops | The relays close and no routed request leaves. The profile proxy behaves as today. |
| TOR is on | TOR takes the place of the profile proxy. Rules apply on top. |
| A headless backup run | It loads no page and takes no rule. |

### 2.8 Persistence (D9, D10)

| Table or key | Content |
|---|---|
| `proxy_rules` (new) | `id`, `profile_id`, `kind` (`domain` or `tab`), `proxy_id`, `created_at`, `updated_at`. |
| `proxy_rule_domains` (new) | `profile_id`, `domain`, `rule_id`. `(profile_id, domain)` is unique. |
| `proxy_leases`, `proxy_lease_events` | Gain `rule_id`, empty for the profile proxy. The key of a lease is `(profile_id, rule_id)`. |
| Keychain `proxy-lease/<profileId>/<ruleId>/password` | The lease password of a rule. The path of the profile lease stays. |
| Session data of the tab, key `antidetect.proxy_rule` | The rule id, which says nothing about the proxy. |

The relays, the ports and the lease timers live in the core process that owns the browser. After a
launch restores its tabs, the core deletes each tab rule that no tab names. During a session it
looks every 60 s and deletes a rule that no tab names twice in a row, with its relay and lease. A
tab reopened from the history after that reads `missing` (2.7).

| Action | Rules |
|---|---|
| Clone | Domain rules are copied, each with its own `proxies` row and secret. Tab rules are not. |
| Delete for good | Every rule goes, with its proxy row, lease and secret. |
| Export, backup and restore | Both kinds travel. Secrets follow the same switch as the profile proxy. Leases never travel. |
| Team profile | Domain rules are part of the team record and need `profile.edit`. Tab rules travel in the profile archive and need `profile.launch`. |

### 2.9 Agent tools, API and clients

`proxy` in each call is a proxy line, such as `http://user:pass@host:port`, or the object that
`PATCH /api/profiles/:id` takes today.

| Agent tool | Arguments | Result |
|---|---|---|
| `set_tab_proxy` | `tab`, `proxy` | `{ tab, rule, exitIp, exitCountry, warnings }` |
| `clear_tab_proxy` | `tab` | `{ tab }` |
| `set_domain_proxy` | `domains`, `proxy` | `{ rule, exitIp, exitCountry, warnings }`. It replaces the proxy of a rule with the same domains. |
| `clear_domain_proxy` | `domains` | `{ removed }`. It takes the domains out of their rules. A rule with no domain goes. |
| `list_proxies` | none | The profile proxy, the domain rules and the tab rules, each with its label, exit, country and state. |
| `new_tab` | gains `proxy` | The tab opens on that proxy. Its first request uses it. |

Each entry of `list_tabs` gains `proxy`, the label `type host:port` of the tab proxy, or no field.
No answer, log line or activity entry holds a username or a password.

| Method and path | Behavior |
|---|---|
| `GET /api/profiles/:id/proxy/rules` | The answer of `list_proxies`. |
| `POST /api/profiles/:id/proxy/domain-rules`, `PATCH` and `DELETE .../:ruleId` | Add, change and remove a domain rule. |
| `PUT /api/profiles/:id/proxy/domain-rules` | Saves the whole list of domain rules in one step, or changes nothing. The editor uses it, so two rules can swap a domain. |
| `PUT` and `DELETE /api/profiles/:id/tabs/:tab/proxy` | Set and clear a tab proxy. |
| `POST /api/profiles/:id/proxy/rules/:ruleId/check` and `/renew` | Check one rule, or renew its lease. |

| Code | Cause |
|---|---|
| `proxy_unreachable` | The check or the lease of the new proxy failed. Nothing changed. |
| `invalid_proxy`, `invalid_domain` | The value does not parse. The message never repeats a proxy line. |
| `domain_taken` | A domain is in another rule of the profile. |
| `too_many_rules` | The profile holds 50 rules of that kind. |
| `no_such_tab`, `not_normal_window`, `not_launched` | As in the other tab tools. |
| `engine_lacks_proxy_rules` | The engine of the profile cannot route rules (D14). |

Python and Node gain `Tab.set_proxy()` and `Tab.clear_proxy()`, the `proxy` argument of a new tab,
and session methods to set, clear and list domain rules. Node uses its own name style.

### 2.10 Screens (D12)

![The Domain proxies section, the add dialog and the Tab proxies dialog (screens.svg, drawn by 2026-12-16-tab-and-domain-proxy-boards.py)](assets/2026-12-16-tab-and-domain-proxy/screens.svg)

| Element | Built from |
|---|---|
| Domain proxies section | New section in `ProxyGroup.tsx`. It shows with No proxy, Proxy and TOR. |
| Domain proxy dialog | `Dialog`, `ProxyForm`, `ProxySourceFields` and `ProxyCheck`, all as they are. |
| Tab proxies dialog | New. `Dialog` with one row per tab. The same proxy form opens under the row. |
| Entry in the app | `Tab proxies` in the profile menu, on for a running profile. |
| Entry in the browser | `Proxy for this tab` in the tab menu. The engine reports the click, and the app opens the dialog on that tab. |

The tab menu item raises the app window the way the home button of the profile bar does. Where the
desktop refuses the raise, the app window shows an attention mark and the dialog waits in it.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. `contracts/db/app-schema.sql` adds `proxy_rules` and `proxy_rule_domains`.
2. A migration rebuilds `proxy_leases` with the new key and adds `rule_id` to
   `proxy_lease_events`. It copies every row. It never drops a lease or an event.
3. An existing profile has no rule and launches with the same engine arguments as before.
4. The engine change needs an engine release for each platform, then an app build.
5. No env key and no infrastructure change.

Build order: contracts and fake engine, core and relays, engine, agent tools and clients, then the
screens.

### 3.2 Documentation

- `contracts/src/engine-ipc.md`: the switch, the methods, the menu event and the codes.
- `docs/architecture.md`: the route table, the relays and table 2.5.
- `docs/clients.md`: the client methods. The generated client API document gains the routes.
- `docs/proxy-scripts.md`: one line that a script route applies only inside its own proxy.
- The Help panel: the order, the subdomain rule and the shared cookies of tabs.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Order | Three fake proxies log their targets. A ruled host reaches only the domain proxy from a tab with a tab proxy. Another host in that tab reaches only the tab proxy. A plain tab reaches only the profile proxy. |
| Match | The shared cases cover subdomains, the longest match, punycode, case, a trailing dot and IP addresses. Both matchers agree. |
| No fallback | With the tab proxy stopped, the tab loads nothing. The other fake proxies and the target log no connection from it. |
| First request | `new_tab` with `proxy` and a restored tab send their first request to the tab proxy. |
| Live change | A set on a running tab ends its WebSocket, reloads it and moves every later request. Another tab keeps its WebSocket. |
| Refused set | A dead proxy gives `proxy_unreachable`, and the tab keeps its route with no reload. |
| Popup | A `window.open` page uses the proxy of its opener from its first request. |
| WebRTC | A profile with no proxy opens a page with a tab proxy, and then one on a ruled domain. No candidate holds a local or public address of the host, and a STUN server gets no UDP packet. |
| Service worker | A site with a registered worker loads in a tab with a proxy. The page's requests reach only the tab proxy. |
| Preconnect | No fake proxy logs a CONNECT to a host whose route is another proxy. |
| Secrets | A scan of every API answer, tool answer, log and the routes file finds no test password. |
| Old engine | A profile with a rule gets `engine_lacks_proxy_rules`, and no engine process starts. |
| No rule | The existing launch, relay and session tests pass, with the same engine arguments. |

The gate is `bash tools/verify.sh`. `engine/build/verify_automation.py` runs the order, WebRTC,
service worker, popup and restore cases on a real engine build, headless, with local pages. This
document renders with `ah spec render`.

### 3.4 Live qualification

- **L1. Three exits in one profile.** A throwaway profile has a profile proxy, one tab proxy and
  one domain rule, in three countries. An IP check page in two tabs and on the ruled domain
  records three addresses. The WebRTC and DNS parts of the leak test run in the tab with the proxy.

Record of L1 on 2026-12-16, at branch commit `1884fb9` with the Linux engine of build
`49752103617`, on a hidden display. The profile was ephemeral, so the stop deleted it.

| Reading | Proxy | Result |
|---|---|---|
| `api.ipify.org` in the plain tab | Profile proxy, provider A, country X | An address in country X, the same as the profile exit of `list_proxies`. |
| `api.ipify.org` in the tab with a proxy, before and after the domain rule | Tab proxy, provider A script, country Y | An address in country Y, the same as the tab rule exit. |
| `icanhazip.com` in both tabs | Domain rule, provider B script, country Z | An address in country Z in both tabs, the same as the domain rule exit. |
| WebRTC candidates with a public STUN server, in both tabs | | No candidate. |
| The address of the test machine | | In no reading. |
| Host lookups in the engine net log | | The engine sent no DNS query for a test host. Each connection went to a local relay. The only lookups were local cache and hosts file reads (task types 4 and 9). |

`set_domain_proxy` gave the warning `timezone_mismatch`, as D11 expects for an exit in country Z.

### 3.5 Risks

- **One identity, two addresses.** Tabs share cookies and the device. A site that is open in two
  tabs with two proxies sees one visitor from two addresses. The warning of 2.6 and the text in
  the dialog say so. Separate accounts need separate profiles.
- **One page, two addresses.** A domain rule splits a page when the page loads other hosts. A
  captcha host can then see another address than the site does. A tab proxy avoids it, unless a
  domain rule takes one of the page's hosts.
- **Time zone.** A foreign exit does not match the time zone, language and location of the
  profile. D11 warns.
- **Incomplete certificate chains.** Some servers leave out an intermediate certificate, and the
  browser then downloads it. A routed host with such a server shows a certificate error, because
  that download has no tab and would show another address.
- **Worker requests.** A push message or a background sync of a service worker belongs to no tab.
  It can use the profile proxy for a site that a tab shows through another one. A domain rule for
  that site closes the gap.
- **Engine upkeep.** The tab key crosses several Chromium interfaces, and each Chromium update can
  move them. The engine checks of 3.3 find a path that lost its key.
- **Cost.** Each provider rule holds its own session and runs its own exit gate at launch.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Does "per domain" mean each request to that domain, or the whole page when that domain is in the address bar? | Answered 2026-12-16: each request to the domain and its subdomains (A1). |
| Q2 | May a rule send a domain direct, with no proxy, from the real address? | Answered 2026-12-16: no (A2). |
| Q3 | Must a tab keep its proxy after the browser restarts? | Answered 2026-12-16: yes (A3). |

## 4. Amendments

| ID | Amendment (user, YYYY-MM-DD) |
|---|---|
| A1 | A domain rule takes each request to its domains and their subdomains, whichever page sends it (user, 2026-12-16: "yes" to the default of Q1). |
| A2 | No rule sends a domain direct (user, 2026-12-16: "correct"). |
| A3 | A tab keeps its proxy after a browser restart (user, 2026-12-16: "yes"). |
| A4 | The live case L1 may run with paid test proxies on a throwaway profile (user, 2026-12-16: "yes live test allow"). |
| A5 | No request of a page goes to Apple's URLSession on macOS, so the routes and the profile proxy cover Okta single sign-on hosts too (user, 2026-12-16: "ok do it"). |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | A domain rule takes a request before the tab proxy, and the tab proxy before the profile proxy. | The order case on the fake engine and on a real engine build. | merged |
| D2 | Two tabs and one domain of a running profile use three proxies at the same time, and no connection of one serves another. | The order case on a real engine build reads the logs of three fake proxies. | merged |
| D3 | A rule matches its domains and their subdomains by request host, and the longest match wins. | The shared match cases pass in TypeScript and C++. | merged |
| D4 | Each traffic kind of 2.5 takes the route of its row. | Engine checks for documents, WebSocket, workers, WebRTC, preconnect and service workers. | merged |
| D5 | A tab and a domain each accept a manual, a provider and a script proxy. | Core tests for each source with fake upstreams. | merged |
| D6 | A failed tab or domain proxy blocks its own traffic, and no other proxy and no direct socket carries it. | The no fallback case. | merged |
| D7 | A set or a clear applies to a running profile with no relaunch. A dead proxy is refused and changes nothing. | The live change and refused set cases. | merged |
| D8 | A tab opened by a page uses its opener's tab proxy from the first request. A tab opened from the tab strip has none. | The popup case on a real engine build. | merged |
| D9 | Domain rules survive a core restart. A restored tab sends its first request through its tab proxy. | A restart test, and the restore case on a real engine build. | merged |
| D10 | Two rules with the same provider hold two leases, and each renews alone. | A core test with a fake clock. | merged |
| D11 | A set with an exit in another time zone succeeds and answers `timezone_mismatch`. | A core test. | merged |
| D12 | A person adds, edits and removes a domain rule in the editor, and sets and clears a tab proxy in the dialog and from the tab menu. | UI tests, a check of the tab menu on a real engine build, and the built screens beside the board. | merged |
| D13 | A captcha provider task carries the proxy of the page that shows the captcha. | A solver test with a tab proxy and a domain rule. | merged |
| D14 | A profile with rules does not start on an engine that cannot route them. | The old engine case. | merged |
| R1 | The five agent tools and the `proxy` argument of `new_tab` behave as 2.9 says, and `list_tabs` shows the tab proxy. | Contract, MCP and core route tests. | merged |
| R2 | The HTTP routes and the error codes of 2.9 answer as written. | API tests. | merged |
| R3 | The Python and Node clients set, clear and list tab and domain proxies. | Client tests, and both client coverage tests. | merged |
| R4 | No API answer, tool answer, log or routes file holds a proxy username or password. | The secrets case. | merged |
| R5 | An existing database migrates with every lease and lease event kept, and a profile with no rule launches with the same engine arguments. | A migration test on a pre-change database, and the no rule case. | merged |
| R6 | Clone, delete, export, restore and team sync treat rules as 2.8 says. | One core test per action. | merged |
| R7 | `site_open_in_other_tab` is in the answer when another route shows the same site. | A core test. | merged |
| R8 | The documents of 3.2 describe the new behavior. | Read the documents. | merged |
| R9 | Three exits show in one live profile, with no WebRTC or DNS leak in the tab with a proxy. | The L1 record. | proven |
| A5 | On macOS, no request of a page goes to Apple's URLSession. | An integrate test, and a macOS engine build. | merged |
