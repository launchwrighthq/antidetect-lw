# Antidetect LW: the shipped app and its options

Date: 2026-11-19
Status: approved

This spec continues `2026-11-17-antidetect-browser.md` (the founding spec, approved). The founding
spec defines the engine, the device database, the proxy layer, the automation layer and the
self-test. This spec fixes the final shape of the product a person installs and uses: how it ships
per platform, the profile tiles on the home screen, the background service, and the four option
groups a person sets on each profile. It supersedes the screen layout of founding section 2.6 (a
row list and a flat editor) with a tile home and a grouped editor. Every other part of the founding
spec stands.

## 1. Scope and current behavior

### 1.1 What the owner asked

The owner asked for the final shape of the product:

- The app ships as a built app for Ubuntu, WSL, Windows and macOS.
- The home screen shows the profiles, saved to a config folder on local disk. A person creates and
  edits any number of profiles.
- The app stays in the background, and each profile shows its status: running or closed, and the
  proxy state.
- Each profile is a tile with its name and a device icon.

Each profile has a name and four option groups:

1. Google services, on or off, default off. Off stops Google search and every report to Google
   that the engine can stop.
2. Device, profile and platform. The person picks Mobile or Desktop first, then a platform:
   Android or iOS for Mobile, Windows, macOS or Linux for Desktop. A hardware preset, such as a
   phone or a desktop model, sets every value. An Advanced section sets each switch, such as the
   GPU or ARM, by hand.
3. Proxy. Every proxy type, set by hand or through automation, with provider imports (Webshare,
   IPRoyal, DataImpulse and others), a TOR yes or no flag and a country chooser.
4. Automation. The standard Playwright MCP, the Google browser MCP, and a custom API.

The spec comes first, with a design of the app.

### 1.2 Current implementation

The founding spec's engine and launch path are built and proven on a real Chromium binary. The app
is a Tauri shell, a Node and TypeScript core service and a React UI. The parts this spec changes:

| Area | Built today | Gap this spec fills |
|---|---|---|
| Home | A profile row list (`ProfileList.tsx`, `ProfileRow.tsx`), with search, filter and groups. | A tile grid with a device icon and live status per card (2.3). |
| Live status | A static status badge per row. | A running or idle state, updated while a profile runs, and the proxy state on the tile (2.4). |
| Background | The core service runs while the window is open. | A background service with a tray, so profiles run with the window closed (2.4). |
| Editor | One flat form (`ProfileEditor.tsx`). | An editor grouped into Identity, Device and platform, Proxy, Automation, Self-test (2.5). |
| Google services | None. | A per-profile toggle, default off (2.5, option 1). |
| Device choice | A device picked from the database table (`DevicePicker.tsx`). | Class, then platform, then a hardware preset, with an Advanced override (2.5, option 2). |
| Proxy | A proxy form with provider import (`ProxyEditor.tsx`, founding R18). | A country chooser and a TOR flag on top (2.5, option 3). |
| Automation | The MCP server in the core (founding R11). | A per-profile automation panel: the endpoint, Playwright MCP, Google MCP, a custom API (2.5, option 4). |
| Distribution | The Tauri shell scaffold (`app/shell/src-tauri`). | A signed installer per OS: Linux, WSL, Windows, macOS (2.2). |

### 1.3 Related specs

`2026-11-17-antidetect-browser.md` is the founding spec. It owns the engine (its section 2.2), the
device database (2.3), the proxy rules (2.5), the automation layers (2.7) and the self-test (2.8).
This spec reuses its decision IDs D1 to D17 and adds D20 onward. It supersedes the screen layout of
its section 2.6 only.

### 1.4 Exclusions

- No new engine surface. This spec draws the app over the surfaces the founding spec already
  defines.
- No iOS Safari engine. A mobile profile is Android Chrome on a native ARM build (founding D10). The
  editor lists iOS as a platform, and marks it limited until an iOS engine exists (Q20).
- No hosted account or sync. Profiles and settings stay on local disk (founding 1.5).
- No proxy pool supply. The app imports and checks proxies the user brings (founding 1.5).
- No light theme in v1. The app ships the one dark theme it has today (D28).

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D20 | The home screen is a tile grid, one card per profile, with a device icon, the OS and Chrome version, the proxy state and the last trust score. It replaces the row list of founding 2.6. | The user asked for beautiful tiles with a name and a device icon. A card holds status and the launch action better than a dense row. | The row list of founding 2.6. |
| D21 | The app runs as a background service with a system tray. Each tile shows a live running or idle state, and the proxy state, while the window is open or closed. | The user asked that the app stay in the background while each profile shows its status. The core already owns the launcher and the MCP server. | A foreground-only window that must stay open for a profile to run. |
| D22 | The profile editor groups its settings into Identity, Device and platform, Proxy, Automation and Self-test, one group per option the user listed. | The user listed four option groups. A grouped editor maps to them and keeps each group short. | One long flat form (the built editor). |
| D23 | Device choice is class first (Desktop or Mobile), then platform, then a hardware preset that fills the whole device config from a real machine. An Advanced section overrides any single surface. | The user asked for Mobile or Desktop, then a platform, then a prebuilt hardware option, plus advanced per-switch control. | Raw per-field entry only, which cannot stay internally consistent (founding D13). |
| D24 | Google services default to off. A per-profile toggle blocks Google search, sign-in, sync and telemetry at the engine. | The user set the default to off. | On by default, which sends traffic and stats to Google. |
| D25 | The proxy group adds an exit-country chooser and a TOR yes or no flag on top of the proxy types and provider imports of founding D17. | The user asked for a country chooser and a TOR flag. | Proxy entry with no country picker and no TOR path. |
| D26 | Automation exposes one local MCP endpoint. Playwright MCP, Google's browser MCP and a custom HTTP API all drive a profile through it, over the stealth input layer of founding D7 and D8. | The user listed Playwright MCP, Google MCP and a custom API. One endpoint over the stealth layer keeps rule 7. | Re-exposing raw CDP, which founding D7 rejects as detectable. |
| D27 | The app ships as a signed installer per OS: a Linux AppImage and deb, the Linux build under WSL, a Windows installer, and a notarized macOS dmg. | The user wants the app shipped for Ubuntu, WSL, Windows and macOS. | A source-only distribution the user builds. |
| D28 | The design system is the app's current dark palette, promoted to named tokens. | The built UI is already a coherent dark surface. | A light-theme clone of another app, which discards the built palette. |
| D29 | The Tauri shell, the Linux installer and the Windows installer build on the Ubicloud `ubicloud-standard-30` runner, the Windows one cross-compiled with cargo-xwin and NSIS. Every installer ships unsigned. A macOS build needs a Mac and uses a free ad-hoc signature. A paid Apple or Authenticode certificate is optional, only to remove the unknown-publisher warning. | The Ubicloud runner already builds the engine, so no developer needs a local Rust toolchain. Linux and Windows cross-build on one Linux host, so no certificates and no Windows machine are needed. Only macOS needs its own hardware. | Requiring signing certificates to build, or marking the Windows installer blocked on a Windows runner. |
| D30 | A per-profile toggle, default on, hides the installed extensions from every website. The extensions keep working. A page cannot load a resource by the fixed extension id. `externally_connectable` keeps stock behavior, so only a site that the extension names can message it (A34). | The owner asked that sites such as Google see no extensions while the extensions work as usual. A fixed id is the probe every extension-detection script uses. Chrome accepts no `<all_urls>` and no top-level wildcard in `externally_connectable`, so only the vendor's own sites can reach the extension, and a vendor sign-in needs that channel. | A fake generic extension list, which a probe cannot confirm and which adds a tell. Removing the content-script globals, which breaks the extension (MetaMask needs `window.ethereum`). |
| D31 | The engine ships its own browser icon: an original cyberpunk aperture emblem, made with fal nano-banana-pro. It replaces the Chromium product logo in every size the build reads. | The user asked for a unique cyberpunk Chromium-style icon wired into the browser. | The stock Chromium logo, and the Google Chrome logo, which is a trademark. |
| D32 | Google services off disables only the browser's own calls to Google: sync, telemetry, background networking, the component updater and pings. It blocks no host. This revises D24. | The host rule on `clients*.google.com` broke Gmail, Drive and Calendar, which call Google APIs on `clients6.google.com`. The user asked that Gmail login keep working. | Host-resolver rules for the suggest, analytics and tag-manager hosts (D24 as built). |
| D33 | The app ships a catalog of real devices in `app/core/devices/`: at least 20 Android phones read from real devices on BrowserStack, and at least 20 desktops built from documented hardware. The catalog is the preset list and joins the device list. A profile created with a name only gets a random catalog device. | The user found four presets too few and asked for name-only profile creation. | Synthetic presets derived from two reference configs. Keeping a device a required field at create. |
| D34 | The UI uses a light theme by default, built from shared primitives and tokens. The Help modal and the sidebar status footer are removed. This revises D28. | The owner asked for a white, professional UI, and called the Help text unreadable. | The dark palette of D28. |
| D35 | The app icon is a rack of the engine emblems in the same chrome and neon style, so the app and the browser differ in the dock. | The user asked for two different icons in one style. | One icon for both. |
| D36 | A proxy with a username reaches the engine through a local relay that each launch starts on 127.0.0.1. The relay adds the credentials upstream, and the proxy check uses the same relay. Secrets live in `<dataDir>/secrets.json` with mode 0600. The check reads ipinfo.io by default, and the exit timezone sets the launch timezone unless the profile overrides it. | Chrome's `--proxy-server` carries no username or password, and an in-memory keychain lost every password at restart. A check that reads nothing gives no exit country or timezone. | A browser extension or the Chrome login prompt for proxy auth, which a site can detect or which needs a click. An OS keychain adapter (libsecret, DPAPI) now: a later step behind the same `KeychainStore` interface. |
| D37 | Each profile has two initials and one color, the chosen one or a stable one from its id. The app tile shows them as an avatar and a color strip. The browser window shows them too: the title ends in the profile name, the window frame takes a tint of the color (D40), and on Linux the dock icon is the emblem with an initials badge. A mobile profile opens in a phone-shaped window. | The user runs several profile windows at once and could not tell them apart. | Browser profile avatars, which live inside one user-data-dir and do not reach the window title or the dock. |
| D38 | A mobile device config (`navigator.userAgentData.mobile` true) makes every tab a phone. The page lays out at `screen.width` by `screen.availHeight` minus 56 CSS px, reads the config pixel ratio, a coarse pointer, no hover and touch events, and is drawn scaled from the top-left corner to fit the window. The browser sets it on each main frame widget with no DevTools session. A desktop config gets no change. | The user asked that a phone profile report a real phone viewport at any window size, as DevTools device mode does. 56 px is the Chrome Android toolbar; the catalog phones report `availHeight` equal to `height`. | A DevTools session with `Emulation.setDeviceMetricsOverride`, which a page can detect. Resizing the window to the phone size, which breaks when the user resizes it. |
| D39 | Every launch reopens the profile's last session in one window, also after a crash, with `--restore-last-session` and `--hide-crash-restore-bubble`. App messages float as toasts in a corner. | The user saw an empty window with a restore prompt, and a message above the grid moved the tiles. | Chrome's default start page with its restore prompt. Messages in the page flow. |
| D40 | The profile color tints only the window frame and the tab strip, through an engine color mixer read from `--antidetect-profile-color`. The toolbar, the pages and the New Tab page keep the default theme. A profile that an earlier build themed with `--install-autogenerated-theme` returns to the default theme. This revises the toolbar color of D37. | Chrome's autogenerated theme painted the whole New Tab page in the profile color, and the user rejected it. | `--install-autogenerated-theme`, and Chrome's user color, which also tints the New Tab page. |
| D41 | The locale is the main setting of a profile (see "Locale and region (D41)"). It sets the Intl locale, `navigator.languages`, the Accept-Language header and the first day of the week. A new profile gets `en-GB`. The time zone and the location come from the locale, or from the proxy exit when the region source is `proxy`. The manual overrides win. This revises the exit time zone default of D36. | The user asked for one main setting with a country flag, a UK English default, and time zone and location that follow it. | The exit time zone as the default for every profile (D36), which ties the claimed region to whatever proxy is set. |
| D42 | The proxy check adds IP intel of the exit from three free sources with no API key: ip-api.com, ipwho.is and ipinfo.io (see "Proxy IP intel (D42)"). The app database caches it per IP for 24 hours. | The user asked for VPN, data-center and other flags, the country, region and ISP, from free public APIs. | ipapi.is, whose keyless answer lost its detection flags and allows 30 lookups a day. Paid APIs and APIs that need a key. |
| D43 | `--window-size` sizes only the tabbed browser windows of a profile. A popup window, from `chrome.windows.create` or `window.open`, keeps the size its opener asks for. | Stock Chromium applies `--window-size` to every new window, so a 423 x 330 extension popup opened at the full profile window size. | Opening the first window at its size through the automation endpoint after launch, which shows a wrong-size window first. `--start-maximized`, which Chromium already limits to tabbed windows but which ignores the claimed screen size. |
| D44 | With Google services off, the engine starts no request to a Google host that no page caused (see "Google services off: no Google request that no page caused (D44)"). The command adds `--antidetect-google-services-off` and feature switches, and the engine skips `/ListAccounts`, the policy FCM registration and the doodle fetch under that switch. With Google services on, the engine stays stock. The core host probe launches with the same switches. This revises D32. | The owner approved the engine patch (A33). QA counted about 12 Google requests per idle session from the profile exit, and the host probe called Google from the real address. | A host-resolver rule, which breaks the Gmail sign-in page (R43). GCM off in full, which also stops Web Push after a page subscribes. Removing the host probe, whose answer the device fit reads (hardware-leaks spec D9). |

### 2.2 Distribution and the shipped app (D27)

The app ships one installer per operating system, unsigned by default. The founding build order
(D14) sets the sequence: Linux x64 first, then the others. Each installer carries the app (the
shell, the core and the UI) and fetches or bundles the matching engine payload on first run. The
shell, the Linux installer and the Windows installer build on the Ubicloud Linux runner, the Windows
one cross-compiled with cargo-xwin and NSIS (D29). A macOS build needs a Mac and uses a free ad-hoc
signature. A paid certificate is optional, only to remove the operating system's unknown-publisher
warning for distribution.

| OS | Installer | Signing |
|---|---|---|
| Linux (Ubuntu) | An AppImage and a deb. | A detached signature. |
| WSL | The Linux build. It launches the Linux engine, or the Windows engine over the WSL interop path. | The Linux signature. |
| Windows | An NSIS or MSI installer. | An Authenticode certificate. |
| macOS | A dmg. | An Apple Developer ID, notarized. |

The app stores its data under the OS application-data directory: the profile database, the device
database, and one `user-data-dir` per profile (founding 2.4, 2.11). A person creates an unlimited
number of profiles. No profile, proxy credential or cookie leaves the machine.

### 2.3 The profile tiles home (D20)

The home screen is a tile grid. Each tile is one profile. The default and the first-run states:

![The home screen, a tile per profile with its live status](assets/2026-11-19-antidetect-app/home-tiles.svg)

![The home screen on first run, with one primary action](assets/2026-11-19-antidetect-app/home-empty.svg)

A tile holds, top to bottom: a device icon (a monitor or a phone) and a status pill (running or
idle); the profile name; the OS and the Chrome version in a monospace line; a proxy chip (the exit
country and the latency, or the fault) and a trust chip (the last self-test score, colored by band);
and a footer with Launch or Stop and an overflow menu. A running tile carries a green ring.

The left rail holds the groups (All, Running, and the user's own groups) with a count each, a New
group action, and the background service status at its foot. The toolbar above the grid holds
search, a status filter, a sort and the profile count. The first-run state shows one empty state
with New profile and Import, and nothing else.

### 2.4 The background service and per-profile status (D21)

The core service runs as a background process with a system tray. It starts at login when the user
turns that on in Settings. It owns the running profiles, the proxy checks and the MCP server, so a
profile keeps running with the window closed. The tray menu lists the running profiles and opens the
window.

Each tile reads its live state from the core: idle, launching, running or paused. A running profile
shows its proxy state (ok with a latency, a warning, or a fault) and pauses rather than leaking to
the local network when its proxy fails (founding D6, rule 5). The rail foot shows the core state and
the MCP listen address.

The Settings MCP switch opens and closes the MCP server at once, and it is off on a fresh install.
`ANTIDETECT_MCP_ENABLED=true` or `false` in the core environment overrides the switch, and the
switch then refuses a change with `invalid_setting`. The installers do not set the variable.

### 2.5 The profile editor and its option groups (D22)

The editor opens on a profile. A left sub-nav lists the groups: Identity, Device and platform,
Proxy, Automation and Self-test. The header carries the profile name and Save and Cancel.

Option 1, Google services, sits in Identity. Option 2 is Device and platform. Option 3 is Proxy.
Option 4 is Automation.
The Identity group also holds the Hide extensions toggle (D30).

#### Option 1 and 2: Identity, Google services, device and platform (D23, D24)

![The editor, the device and platform group, with the Google services toggle](assets/2026-11-19-antidetect-app/editor-device.svg)

The Identity group holds the name, the group, the color and notes. It also holds the Google services
toggle, default off. Off stops Chrome sync, telemetry and background calls to Google, and Gmail sign-in still works (D24, D32).

#### Google services off: no Google request that no page caused (D44)

With Google services off, the engine command adds `--antidetect-google-services-off` and a list of
disabled features to `GOOGLE_DISABLE_FLAGS`. The engine reads the switch in three places. With
Google services on, the command has none of these switches and the engine stays stock. The table
lists each call that QA counted and what closes it.

| Traffic annotation | Request | Closed by |
|---|---|---|
| `gaia_auth_list_accounts` | `accounts.google.com/ListAccounts`, 5 to 6 per session | Engine: `GaiaCookieManagerService::TriggerListAccounts` returns at once under the switch. |
| `gcm_checkin`, `gcm_registration` | `android.clients.google.com`, 3 to 4 checkins per session | Engine: no `UserFmRegistrationTokenUploader` under the switch. Its two policy FCM registrations start GCM. |
| `logo_service` | `www.google.com/async/ddljson` | Engine: `NewTabPageHandler::GetDoodle` answers no doodle under the switch. The New Tab page keeps the plain logo. |
| `network_time_component` | `clients2.google.com/time/1/current` | Feature `NetworkTimeServiceQuerying` off. |
| `aim_eligibility_fetch` | `www.google.com/async/folae` | Feature `AimEnabled` off. |
| `autofill_query` | `content-autofill.googleapis.com` | Feature `AutofillServerCommunication` off. Autofill keeps its local field rules. |
| `one_google_bar_service`, `promo_service` | `www.google.com/async/newtab_ogb`, `newtab_promos` | Features `NtpOneGoogleBar` and `NtpMiddleSlotPromo` off. The New Tab page shows no Google bar. |
| `omnibox_zerosuggest` | `www.google.com/complete/search` with no typed text | Features `ZeroSuggestPrefetching`, `ZeroSuggestPrefetchingOnSRP` and `ZeroSuggestPrefetchingOnWeb` off. |
| Preconnect, no request | A TLS tunnel to `www.google.com` through the profile proxy, 2 per 10 idle minutes | Feature `PreconnectToSearch` off. |
| `spellcheck_hunspell_dictionary` | `redirector.gvt1.com`, host probe only | The host probe launches with `GOOGLE_DISABLE_FLAGS`. |

A page that loads Google, such as the Gmail sign-in page, still reaches every Google host (R43). A
page that subscribes to Web Push still starts GCM. A suggestion request after the person types in
the address bar stays, because the person caused it.

The Device and platform group reads class first: Desktop or Mobile. The platform choice follows the
class: Windows, macOS or Linux for Desktop; Android or iOS for Mobile (iOS limited, Q20). A hardware
preset gallery then lists real machines of that platform (a Dell XPS 15, a Surface Pro, a Pixel
phone). Picking one fills the whole device config from a consistent device profile (founding 2.3):
the GPU, the screen, the cores, the memory and the rest. The Advanced section overrides any single
surface: the CPU architecture (x86-64 or ARM64), the GPU strings, the core and memory counts, the
touch points, the sensors, the languages and the timezone source. The consistency validator
(founding 2.8) checks the result before it reaches the engine.

#### Option 3: Proxy (D25)

![The editor, the proxy group, with the country chooser and the TOR flag](assets/2026-11-19-antidetect-app/editor-proxy.svg)

The Proxy group sets the type (HTTP, HTTPS, SOCKS5, SSH or WireGuard, founding D17), the source (a
manual endpoint or a provider), the host, the port, and the exit country. A country chooser asks the
provider for an endpoint in that country. A TOR flag routes the profile over TOR instead of the
proxy, through the local TOR SOCKS endpoint of Settings, General. `ANTIDETECT_TOR_SOCKS` overrides
that field. The app runs no tor daemon and has no default endpoint, so a TOR launch with none set
answers 422 with a message that names both places. Import from provider loads endpoints from Webshare, IPRoyal or DataImpulse by API key
(founding R18). IPRoyal lists proxies per sub-user only: the import reads the sub-users, then asks
one `geo.iproyal.com` proxy for each, in the chosen country. DataImpulse publishes no call that lists
proxies, so its import fails with the manual setup: `gw.dataimpulse.com`, port 823 or 824, and the
dashboard login. Check proxy runs the launch check (founding 2.5): it reads the exit IP and country,
confirms the timezone matches, and proves DNS resolves at the proxy and WebRTC shows the exit only,
with no local-address leak.

The Source selector, the lease panel and the Proxy scripts screen are in
[2026-11-19-programmable-proxy.md](2026-11-19-programmable-proxy.md).

#### Locale and region (D41)

`contracts/src/locales.ts` lists the locales. Each one has an id, a label, a country, the language
list, a time zone, the capital as the location, and the first day of the week. A profile stores
`options.locale` and `options.regionSource`. A new profile gets `en-GB` and `locale`. A profile
saved before D41 has no locale and keeps its device config's own locale.

A launch sets `locale`, `navigator.languages` and `firstDayOfWeek` from the profile locale. It
passes `--accept-lang` with the launched `navigator.languages`, so the header matches the page.
The time zone and the new `geolocation` field of the device config follow this order:

| Order | Time zone | Location | Accuracy |
|---|---|---|---|
| 1 | `timezoneOverride` | `geoOverride` | 10 m |
| 2 | The exit time zone, when the region source is `proxy` | The exit location from the IP intel, when the region source is `proxy` | 20 m |
| 3 | The locale time zone | The locale capital | 20 m |
| 4 | The exit time zone, for a profile with no locale | None | |
| 5 | The device config time zone | None | |

The tile and the profile detail carry `locale`, the effective locale. The UI compares its country
with `exitCountry` to show the flag and the padlock, or a warning on mismatch.

#### Proxy IP intel (D42)

After a reachable check, the core looks up the exit IP directly, not through the proxy. It asks
the three sources at once with a 4 second deadline each. A failed source becomes a note in
`sources`, and the other answers still merge.

| Source | Terms read on 2026-11-20 | Fields used |
|---|---|---|
| ip-api.com | No key, non-commercial use, 45 requests a minute, plain HTTP only | `countryCode`, `regionName`, `city`, `lat`, `lon`, `isp`, `org`, `as`, `mobile`, `proxy`, `hosting` |
| ipwho.is | No key, commercial use allowed, 1,000 requests a day | `country_code`, `region`, `city`, `latitude`, `longitude`, `connection.isp`, `connection.org`, `connection.asn` |
| ipinfo.io | No token, 50,000 requests a month | `country`, `region`, `city`, `loc`, `org` (the AS number and its owner) |

The merge takes the majority country, and the region, city and location of a source that agrees
with it. A flag is true when any source says true, false when a source says false and none says
true, and null when no source answers it. The connection is `datacenter` on a hosting flag,
`mobile` on a mobile flag, `residential` when a source says not hosting, and `unknown` otherwise.
ip-api.com's `proxy` flag covers a proxy, a VPN and a Tor exit, so it sets `proxy` only.
No free source answers `vpn` or `tor`, so both stay null.

The `ip_intel_cache` table holds one result per IP for 24 hours, for every replica. A lookup
claims the row in one statement first, and a replica that loses the claim returns no intel. A
lookup where every source failed is not cached. The check result carries `intel`, and the proxy
record keeps `lastIntel` from the last check.

#### Option 4: Automation (D26)

![The editor, the automation group, with the MCP endpoint and the connectors](assets/2026-11-19-antidetect-app/editor-auto.svg)

The Automation group shows one local MCP endpoint and a toggle that allows agents to drive the
profile, off by default. The connectors list binds the drivers to that endpoint: Playwright MCP (the
standard browser-automation tools), Google's browser MCP (through the project skill), and a custom
HTTP API (plain REST to the local endpoint). Every connector drives the profile over the stealth
input layer of founding D7, so a page sees no automation signal (rule 7).

The MCP endpoint refuses a profile whose Allow agents toggle is off with `agents_not_allowed`, and
`list_profiles` leaves that profile out. The tool route of the Python and Node clients
(`POST /api/profiles/:id/tools/:name`) and the core's own warm-up robot do not read the toggle.

#### Hide extensions from websites (D30)

The Identity group holds a Hide extensions toggle, default on. On, the engine starts with
`--antidetect-hide-extensions`, and the browser forwards the switch to every renderer.

The engine then treats every web-accessible resource of every extension as `use_dynamic_url`.
`chrome.runtime.getURL()` returns `chrome-extension://<session guid>/<path>`, so the extension
loads its own resources as before. A page that requests `chrome-extension://<extension id>/<path>`
gets a load error, the same error as for an extension that is not installed. The guid changes each
browser session, so a site cannot keep a list of it.

`externally_connectable` keeps stock behavior (A34). A page whose URL an extension lists in its
`externally_connectable` matches gets `chrome.runtime` and can message that extension. Every other
page gets no `chrome.runtime` from it. Chrome refuses `<all_urls>` and top-level wildcards in those
matches, so only the vendor's own sites can reach the extension. The Proton VPN sign-in on
`account.proton.me` needs this channel: with it blocked, the page reports "Extension timed out".

Some changes stay visible by nature: a change that a content script makes to the page, such as the
`window.ethereum` object of MetaMask or the field icons of a password manager. A site that the user uses with
the extension needs that change. Off restores stock Chrome behavior.

#### Name-only profiles and the device catalog (D33)

`app/core/devices/` holds one JSON file per real device: an id, a label, the class, the platform,
the source of its values, and the full device config. The core checks every file at start and
stops with the file name when one fails `validateDeviceConfig`. Every config claims Chrome 141,
the engine version. The hardware values come from the real device.

The catalog fills the preset gallery and joins the device list. A create request without
`deviceProfileId` binds a uniformly random device from the device list.

### 2.7 The browser icon (D31)

The engine window, the taskbar entry and the desktop entry show the Antidetect LW icon. The source
is `engine/branding/product_logo.png`, a 1024 pixel square with a transparent background.
`engine/branding/make_assets.py` writes every Chromium logo file from it into
`engine/branding/theme/`, a mirror of `chrome/app/theme/`: the PNG sizes from 16 to 256 pixels, the
Linux `product_logo_32.xpm`, the Windows `.ico` files, the macOS `app.icns` and the tray mono icon.
`engine/build/brand.py` copies the mirror into the Chromium tree. The engine CI runs it after
`integrate.py`.

### 2.6 The design system (D28)

The app keeps its current dark palette, promoted to named tokens in `app/ui/src/styles.css`. The
boards of this spec read those tokens, so a board and the build share one source of color. The
palette has one dark surface, a mint accent for the
launch and the primary action, a monospace for technical values, and status colors for the proxy and
the trust bands. v1 ships this one theme.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. The profile database gains the fields these options need: the Google-services flag, the hardware
   preset id, the exit country, the TOR flag, and the per-profile automation state. A migration adds
   them with safe defaults (Google off, TOR off, automation off) and never drops a profile.
2. Settings gain the autostart toggle (D21) and keep the MCP listen address and the data directory
   (founding 3.1).
3. The installers write to the OS application-data directory. A first run with no database creates an
   empty one.
4. `profile_options` gains `locale` and `region_source`, and `proxies` gains `last_intel`, through
   the added-column list of `app/profiles/src/db.ts`. An existing row gets no locale and the
   `locale` region source. The new `ip_intel_cache` table holds the intel cache (D41, D42).

### 3.2 Documentation

- The boards of section 2 live under `docs/specs/assets/2026-11-19-antidetect-app/`:
  `home-tiles.svg`, `home-empty.svg`, `editor-device.svg`, `editor-proxy.svg` and
  `editor-auto.svg`. The script `assets/2026-11-19-antidetect-app-boards.py` generates them from the
  app tokens.
- Operator help in the app covers the four option groups and the background tray.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Tile status | A test launches and stops a profile and the tile moves idle, running, idle, with the ring on while running. |
| Background run | A profile keeps running after the window closes, and the tray lists it. |
| Google off | With the toggle off, the engine blocks Google search, sign-in, sync and telemetry; with it on, they work. |
| Preset fills the config | Picking a hardware preset fills every device surface, and the result passes the consistency validator. |
| Advanced override | An Advanced change to the GPU or the architecture reaches the launched engine and reads back. |
| Country and TOR | A country choice returns a matching endpoint; the TOR flag routes over TOR; the check panel shows the exit, clock, DNS and WebRTC. |
| One endpoint, three drivers | Playwright MCP, the Google MCP and a custom HTTP call each drive a launched profile through the one endpoint. |
| Gate | `ah config get harness.gateCommand` runs green. |
| Spec render | `ah spec render docs/specs/2026-11-19-antidetect-app.md` renders this document. |

### 3.4 Live qualification

- **L20. Install per OS.** The signed installer installs and launches on Ubuntu, WSL, Windows and
  macOS, and launches a profile on each.
- **L21. A person runs the full flow.** A person creates a profile, picks a preset, binds a proxy
  with a country, launches it from a tile, and reads the trust score, with no code.
- **L22. An agent drives a tile.** An agent connects to the endpoint and drives a launched profile
  through each connector, confirmed by founding L3.

### 3.5 Risks

- **The preset library.** A hardware preset is only as real as its device profile. A thin library
  limits the believable set. The device database (founding 2.3) is the source, and its freshness
  rule applies.
- **iOS expectation.** The user listed iOS. A Chromium engine cannot present as iOS Safari. The
  editor marks iOS limited until an iOS engine exists (Q20), to avoid a false promise.
- **Background service trust.** An autostart background process must be clear about what runs. The
  tray and the rail foot name the running profiles and the endpoint, so nothing runs unseen.
- **TOR exit quality.** TOR exits are often flagged by the platforms the user targets. The flag is
  offered, and the self-test score warns when an exit scores low.
- **Extension hiding limits.** An extension that builds a resource URL from its fixed id, such as
  a content-script CSS `__MSG_@@extension_id__` URL, cannot load that resource on a page while
  hiding is on. The user turns hiding off for that profile.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q20 | Whether v1 lists iOS as a mobile platform at all, given no iOS engine. | The editor lists iOS and marks it limited and unselectable until an iOS engine exists. |
| Q21 | The first hardware presets to ship per platform. | The database seeds a Windows laptop, a macOS laptop, a Linux laptop and a Pixel phone, and the list grows with the collector. |
| Q22 | Whether the custom automation API is REST, or the same MCP over HTTP. | The custom API is the MCP contract over local HTTP, so one contract serves every driver. |
| Q23 | Whether to produce a macOS build, and whether to pay for code signing. | The Linux and Windows installers build unsigned on the Ubicloud runner. A macOS build waits for a Mac; paid signing waits until public distribution needs it. Neither blocks the user's own use. |

## 4. Amendments

| ID | Amendment |
|---|---|
| A20 | The owner decided: the product ships as an installed app per OS, with a tile home, a background service, and four option groups: Google services, device and platform, proxy, and automation (D20 to D28). |
| A21 | The owner decided: the Tauri shell and the installers build on the Ubicloud CI runner, not on the local machine (D29). |
| A22 | The owner decided: the app ships unsigned, and no code-signing certificate is needed to build it. The Windows installer cross-builds on the Linux runner with cargo-xwin, and a macOS build needs a Mac and is ad-hoc signed (D29 revised). |
| A23 | The owner decided: the installed extensions stay hidden from websites while they keep working, and the browser gets a unique cyberpunk Chromium-style icon made with fal nano-banana, wired into the engine (D30, D31). |
| A24 | The owner decided: the app gets its own icon in the browser icon style. The UI is white and professional, and the Help text goes. The catalog ships at least 20 real phones and 20 real desktops, researched with agents and BrowserStack, and a profile can be created from a name only. Google services off must not block Gmail sign-in (D32 to D35). |
| A25 | The owner decided: profile windows must be easy to tell apart, with two initials on the profile icon and the profile color as a border or strip. A mobile profile opens in a phone-sized window that the person can resize, while websites read the phone viewport (D37). |
| A26 | The owner decided: each profile starts with its recent tabs fully reopened in one window, with no empty page and no restore prompt. App messages do not move the profile grid (D39). |
| A27 | The owner decided: the locale is the main setting of a profile. The tile shows the flag and a secure padlock when the proxy country matches the locale, and a warning on mismatch. The default locale is UK English. The time zone and the location follow the locale, and Advanced changes them. The proxy tab shows VPN, data-center and other flags from free public APIs, and the country, region and ISP (D41, D42). |
| A28 | The owner decided: a profile can be pinned as its own launcher. The native pin is the choice: every launched profile gets a visible desktop entry that launches it, so the dock offers Pin to Dash and Activities finds it by name. GNOME Shell 50 offers Pin to Dash only for an entry that `should_show()`, which `NoDisplay=true` blocks. This revises R59. |
| A29 | The owner decided: `2026-11-22-profile-backup-transfer.md` is approved with its defaults. This revises the 2.2 sentence "No profile, proxy credential or cookie leaves the machine": they leave only inside an encrypted file that the person exports or a backup folder that the person picks. The app sends nothing anywhere. |
| A30 | The owner decided: the Linux installer becomes one `.run` file that carries the core, the UI, the engine, the fonts and the window, built by the cloud app build (`2026-12-06-one-file-installer.md` D1, D4). This revises the Linux row of D27 and the check of R35. |
| A31 | The owner decided: an extension popup, such as the card confirmation of a password manager, opens at the size it asks for, not at the full window size (D43). |
| A34 | The owner decided on 2026-12-19: Hide extensions keeps stock `externally_connectable`. With it blocked, the Proton VPN extension sign-in on `account.proton.me` timed out. This revises D30 and R41. |
| A33 | The owner decided: with Google services off, the engine stops its own Google calls, and the host probe stops calling Google with no proxy. A QA run of main found the engine calling `accounts.google.com/ListAccounts` and other Google hosts at idle with Google services off (D44). |
| A32 | The owner decided: the Mac and Windows builds run on a build machine of that OS, with no CI runner (`2026-12-06-one-file-installer.md` A2). The Windows path of R35 is the one-file `setup.exe` with the core, the engine and the fonts, built by `tools/build-windows-installer.sh` (one-file-installer R9). The NSIS setup of the cloud app build holds the shell only, so it is not the Windows installer of R35. This revises the Windows part of A21, A22 and R35. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| R20 | The home shows one tile per profile with the name, the device icon, the OS and Chrome version; the empty state offers New profile and Import only. | The "tile status" check, and a first-run test showing the empty state. | built |
| R21 | A tile shows a live running or idle state, with a ring while running, updated as the profile starts and stops. | The "tile status" check passes. | built |
| R22 | The core runs as a background service with a tray, and a profile keeps running with the window closed. | The "background run" check passes. | built |
| R23 | A tile shows the proxy state (exit country and latency, or the fault) and the last trust score. | A UI test launches a profile and reads the proxy and trust chips. | built |
| R24 | The device group picks class, then platform, then a hardware preset. | A UI test walks Desktop to Windows to a preset and the config fills. | built |
| R25 | A hardware preset fills every device surface from a consistent device profile. | The "preset fills the config" check passes. | merged |
| R26 | The Advanced section overrides any single surface, including GPU and CPU architecture, and the change reaches the engine. | The "advanced override" check passes. | merged |
| R27 | Google services default to off, and off stops Chrome sync, telemetry and background calls to Google (D32). | The "Google off" check passes. | merged |
| R28 | The proxy group offers an exit-country chooser that returns a matching endpoint. | The "country and TOR" check confirms the country. | merged |
| R29 | A TOR yes or no flag routes the profile over TOR. | The "country and TOR" check confirms the TOR path. | merged |
| R30 | The proxy group imports endpoints from Webshare, IPRoyal and DataImpulse by API key. | A test imports a list from each provider with a fake key (founding R18). | merged |
| R31 | The proxy check proves the exit IP, the clock, DNS at the proxy and WebRTC exit-only, with no local-address leak. | The "country and TOR" check reads the panel (founding R4). | merged |
| R32 | Automation exposes one local MCP endpoint, off by default, that an agent drives. | The "one endpoint, three drivers" check passes. | merged |
| R33 | Playwright MCP drives a profile through the endpoint over the stealth input layer. | The "one endpoint, three drivers" check drives Playwright (founding R11, R12). | merged |
| R34 | Google's browser MCP and a custom HTTP API drive a profile through the same endpoint. | The "one endpoint, three drivers" check drives both. | merged |
| R35 | An installer builds and launches on Linux, WSL and Windows, unsigned: Linux from the Ubicloud runner, Windows on a Windows build machine (A32); a macOS build needs a Mac. Paid code signing is optional. | The app-build CI produces the Linux installer, `tools/build-windows-installer.sh` builds the Windows one-file `setup.exe` (one-file-installer R9); L20 installs and launches them. | deployed |
| R36 | The app starts in the background at login when the user turns autostart on, and the tray opens the window. | A test sets autostart and confirms the background start and the tray. | built |
| R37 | The home searches, filters by status and groups the tiles. | A UI test exercises search, the status filter and a group. | built |
| R38 | The app and the boards read one dark design-token source. | The boards render from `app/ui/src/styles.css`, and the build uses the same tokens. | built |
| R39 | The Identity group has a Hide extensions toggle, default on, saved per profile. On adds `--antidetect-hide-extensions` to the engine command. | Unit tests on the options store, the engine command and the editor. | built |
| R40 | With hiding on, a page cannot load an extension resource by the fixed extension id, and the extension still loads it through `chrome.runtime.getURL()`. | `engine/build/verify-hide-extensions.sh` loads a test extension and probes from a page. | built |
| R41 | With hiding on, a page that an extension lists in `externally_connectable` can send it a message and gets the reply. A page that no extension lists gets no `chrome.runtime`. | The same script sends a message from a listed page and reads `typeof chrome.runtime` on an unlisted page. | built |
| R42 | The engine shows the Antidetect LW icon in every logo size the build reads. | `engine/build/brand.py --check` confirms every target file matches the mirror. | built |
| R43 | Google services off adds no host-resolver rule, and the Gmail sign-in page loads and reaches `clients6.google.com`. | A unit test on the engine command, and a live check with the compiled engine. | built |
| R44 | The device catalog holds at least 20 phones and 20 desktops, each from a named source, and every config passes `validateDeviceConfig`. | The core loads the catalog at start, and a test counts each class. | built |
| R45 | A profile created with a name only gets a random device from the device list. | An HTTP API test creates a profile without `deviceProfileId`. | built |
| R46 | The UI opens in a light theme, has no Help modal, and saves a new profile with a name only. | UI tests, and screenshots of the home and the editor. | built |
| R47 | The app icon and the browser icon differ and share one style. | The shell icons come from `icons/icon-source.png`, the engine icons from `engine/branding/product_logo.png`. | built |
| R48 | A profile with an HTTP, HTTPS or SOCKS5 proxy that has a username launches through the local relay. The engine command names only `http://127.0.0.1:<port>`, and the upstream receives the credentials and the target hostname. | Relay tests against a fake Basic-auth HTTP proxy and a fake RFC 1929 SOCKS5 server, engine host tests, and a live page load of the compiled engine through the relay. | built |
| R49 | Wrong proxy credentials fail with an error that names the proxy and not the credentials, and the browser shows no proxy login prompt. | Relay tests send a CONNECT and a plain GET with a wrong password and read the 502 reason. | built |
| R50 | The relay stops when the session closes, when the browser exits, and when the launch fails. | Engine host tests with a relay double. | built |
| R51 | Every proxied launch passes `--proxy-bypass-list=<-loopback>` and `--webrtc-ip-handling-policy=disable_non_proxied_udp`, built by `app/proxy/src/launchArgs.ts`. | Engine command tests and `engine/build/verify-webrtc-policy.sh`. | built |
| R52 | A proxy password survives a daemon restart in `<dataDir>/secrets.json`, mode 0600. The daemon refuses to start when the file is open to group or others. | File keychain tests and a core test in a temp dir. | built |
| R53 | A profile update without a proxy password keeps the stored one, a new password replaces it, and a new username is saved. The UI reads only `credentialSet`. | HTTP API tests. | built |
| R54 | `POST /api/profiles/:id/proxy/check` checks the saved proxy with its stored credentials through the relay and records the exit IP, country and latency. | HTTP API tests and relay checker tests. | built |
| R55 | The proxy check returns the exit IP, country and IANA timezone with no API key and no setting. `ANTIDETECT_EXIT_IP_URL` and `ANTIDETECT_GEO_URL` still override it. | A request to `https://ipinfo.io/json` from the build machine, and the live relay check. | built |
| R56 | A launch takes the time zone in the D41 order: `timezoneOverride`, then the exit time zone with the `proxy` region source, then the locale time zone, then the exit time zone for a profile with no locale. The stored device keeps its time zone. | Session manager tests. | built |
| R57 | The app tile and the editor show the profile initials and color from `profileInitials` and `profileColor`. | UI tests on the avatar, the tile strip and the color field. | built |
| R58 | A launch passes `--antidetect-profile-name`, `--antidetect-profile-color` with the profile color, and `--window-size` for a mobile device or `--start-maximized` for a desktop one. Every window title ends in the profile name. | A core test on the window arguments, and a title read from a real window. | built |
| R59 | On Linux, a launch writes a visible desktop entry and an initials icon for the profile, passes the matching `--class`, and a delete removes both. The entry's command launches the profile through the core, so the dock offers Pin to Dash and a pinned icon starts the profile. A launch of a running profile answers 409, which the launcher treats as success; with the core down the launcher shows a desktop notification (A28). | Core tests with temporary folders and a fake core, and a pin and click on a Linux desktop. | built |
| R60 | A launch reopens the last session's tabs in one window after a clean stop and after a crash, with no restore prompt. | An engine command test, and a real-browser check: two tabs, stop, relaunch, the same two tabs. | built |
| R61 | Launch, stop and error messages float in the bottom-right corner and do not move the profile grid; a success message closes after 4 seconds. | UI tests on the toasts and the profile list. | built |
| R62 | With `--antidetect-profile-color`, the frame and the tab strip show the tint, and the New Tab page keeps its default background. A profile with a saved autogenerated theme returns to the default theme. | A real-window check that reads the frame and the page colors. | built |
| R63 | With the Google Pixel 9 config, a page with a viewport meta tag reads `innerWidth` 412, `innerHeight` 868, `devicePixelRatio` 2.625, screen 412x924, `pointer: coarse`, `hover: none` and `ontouchstart`, at a 1600x1000 and a 500x900 window, and a mouse click reaches the page as a phone tap: touch events, then `mousedown`, `mouseup` and `click`. A desktop config and no config read none of that. | `engine/build/verify-mobile-viewport.sh <chrome>`, headless and with `--headful`. | built |
| R64 | A new profile reads `options.locale` `en-GB` and `options.regionSource` `locale`. A profile saved before D41 reads no locale. An edit that sends no locale keeps the stored one. An unknown locale or region source answers 400 with the value in the message. | HTTP API tests and a migration test on an older database. | built |
| R65 | A launch with a locale sets `locale`, `navigator.languages`, `firstDayOfWeek`, the time zone and `geolocation` from it, accuracy 20. The `proxy` region source takes the exit time zone and location first. `geoOverride` wins with accuracy 10. A profile with no locale keeps its device locale and languages. | Session manager tests and the end-to-end readback test. | built |
| R66 | Every real launch passes `--accept-lang=` with the launched `navigator.languages` joined by commas. | Engine command tests. | built |
| R67 | `POST /api/proxy/check` and `POST /api/profiles/:id/proxy/check` return `intel` for a reachable exit, and the proxy record returns `lastIntel` from the last check. | HTTP API tests. | built |
| R68 | The intel lookup asks ip-api.com, ipwho.is and ipinfo.io with no API key, 4 seconds each. A failed source is a note in `sources`, and the rest still merge. A residential proxy exit reads `US`, `residential`, proxy true; `8.8.8.8` reads `datacenter`, hosting true. | Merge tests on recorded source JSON, and a live lookup of both addresses. | built |
| R69 | The sources see one lookup per IP per 24 hours across replicas. A peer's open claim returns no intel, a claim older than 60 seconds is taken over, and a lookup with no answering source is not cached. | Cache tests on a real SQLite app database. | built |
| R70 | The profile summary and detail carry `locale`: the profile locale, else the locale of the hardware preset or the bound device. | HTTP API tests. | built |
| R71 | With a `geolocation` field in the device config, `navigator.geolocation` returns its coordinates and accuracy in every frame after the user grants the permission, and the engine sends no request to the Google location service. Without the field, behavior stays stock. | `engine/build/verify-geolocation.sh` on a compiled engine, which also counts Google location requests in the net log. | built |
| R72 | With `--window-size`, a popup that `chrome.windows.create` opens at 423 x 330 reads 423 x 330 from `chrome.windows.get`, and a new tabbed window still opens at the `--window-size` size. | An integrate test on a stock excerpt of `browser_window_state.cc`, and a popup probe on the compiled engine under Xvfb. | built |
| R73 | With Google services off, a new profile that idles 10 minutes and then loads one page starts no request to a Google host that the page did not cause. The net log holds none of the traffic annotations of D44. | Integrate tests on stock excerpts, an engine command test, and the net log of a compiled engine launched through the core. | built |
| R74 | With Google services on, the same run shows the stock calls, `/ListAccounts` included, and the command holds no D44 switch. | An engine command test, and the net log of the same run with the toggle on. | built |
| R75 | The host probe at core start launches with `GOOGLE_DISABLE_FLAGS`, and its net log holds no request to a Google host. | A host probe argument test, and the net log of the probe launch of the R73 run. | built |
