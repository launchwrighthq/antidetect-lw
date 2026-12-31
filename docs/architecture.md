# Architecture

This document covers the engine patch groups (spec section 2.2), the engine
store and the engine of each launch, the hidden launch, the automation layers
(spec section 2.7) and the warm-up service. The product specification
is `docs/specs/2026-11-17-antidetect-browser.md`.

## Processes

The desktop app is three parts over one engine payload (spec section 2.6).

| Part | Package | Role |
|---|---|---|
| Core daemon | `app/core` | Owns the app and device databases, the proxy checks, the engine launcher and the MCP server. Serves the HTTP+JSON API on `/api`. |
| UI | `app/ui` | A React application. Reaches the daemon over HTTP (`app/ui/src/api/client.ts`). |
| Shell | `app/shell` | A Tauri window over the system webview. Loads the UI and points it at the daemon. |

The engine is a separate C++ payload the core daemon launches, one process per
profile, each with its own `user-data-dir` (D12). The reference fake engine
(`engine/fake-engine`) answers the same IPC contract for tests.

## Engine patch groups

The engine is a forked Chromium. Each patch changes one fingerprint surface at
its lowest truthful point, not in page script (D1). The patches live as a
numbered series under `engine/patches/`, rebased onto the pinned tag
(`engine/build/CHROMIUM_TAG`). Every surface reads its value from one device
config the renderer reads before the first navigation (spec section 2.2).

| Patch | Surface group |
|---|---|
| `0001-base-device-profile-and-automation-ipc` | The device-config channel and the private automation IPC. |
| `0002-navigator` | `userAgent`, `platform`, `hardwareConcurrency`, `deviceMemory`, `languages`, `maxTouchPoints`, `userAgentData`. |
| `0003-uach` | The `Sec-CH-UA*` client-hint headers, matched to `userAgentData`. |
| `0004-screen` | `width`, `height`, `devicePixelRatio`, `screen.orientation`. |
| `0005-webgl` | The unmasked vendor and renderer, the parameters, and per-profile readback noise. |
| `0006-canvas` | Per-profile noise on `toDataURL`, `getImageData` and `toBlob`. |
| `0007-audio` | Per-profile noise on the `OfflineAudioContext` rendered buffer and the `AnalyserNode` float reads. |
| `0008-rects` | Sub-pixel noise on `getClientRects` and `getBoundingClientRect`. |
| `0009-fonts` | The font list and metrics, matched to the claimed OS. |
| `0010-timezone-icu` | `Date`, `Intl`, the timezone offset and the first day of week. |
| `0011-mediadevices` | `enumerateDevices` labels and counts. |
| `0012-netinfo` | `effectiveType`, `downlink`, `rtt`, `saveData`. |
| `0013-sensors` | The mobile motion and orientation sensors from the motion model. |
| `0014-misc` | `plugins`, `mimeTypes`, `speechSynthesis`, `Battery`, `Gamepad`. |
| `0015-tls-h2` | The TLS ClientHello (JA3, JA4) and the HTTP/2 settings. |
| `0016-automation-hardening` | `navigator.webdriver` false, no `cdc_*` globals, no DevTools side effect visible to the page. |

Each patch lands its override files and marks one call-site edit into an existing
Chromium file with an IMPLEMENT block. The build completes those edits during the
rebase, where the real surrounding lines exist (spec section 2.9 step 4). The
build pipeline treats an IMPLEMENT block as open work, never as built.

## The device config and the launch path

A device profile is one JSON document that fills every surface of the table above
(`contracts/src/deviceConfig.ts`). The Python data package writes device profiles
into the device database (`contracts/db/device-schema.sql`); the core daemon reads
them (`app/core/src/deviceDb.ts`).

The launch path (`app/core/src/sessionManager.ts`):

1. The session manager resolves the engine of the launch from the engine store
   (see below).
2. It reads the profile's bound device config from a hardware preset or the
   device database, applies the release fields of the launch engine, and merges
   the profile's own noise seeds into it, so the readback hash is stable per
   profile and unique across profiles (D3, R3).
3. It refuses data that a newer engine wrote, and takes a snapshot of data that
   an older major wrote.
4. It resolves the profile's proxy config, reading the password from the keychain,
   and opens the relays of the proxy rules (see below).
5. The engine host (`app/engine-host`) spawns the engine binary of the launch
   with the profile's `user-data-dir` and the proxy flags, waits for the private
   socket, connects and sends the IPC launch call with the device config.
4. The engine reads the config before the first navigation, so every patched
   surface agrees (spec section 2.2).

The device config reaches the engine over the IPC launch call, not the command
line, so a renderer reads it before the first navigation and no fingerprint value
sits in the process arguments.

## The engine store and the engine of a launch

One machine holds several engine versions side by side
(`docs/specs/2026-11-22-engine-version-updates.md` sections 2.7 to 2.10). The
store is `<data dir>/engines/`, or `ANTIDETECT_ENGINE_DIR`. Each engine sits in a
folder named by its full version, with an `engine.json` manifest that names the
binary, its sha256, the build commit, the stable date of its major and the stable
date of the next major. `tools/engine-install.sh` installs a published release
into the store and asks a running core to rescan.

The core scans the store at start and on `POST /api/engines/rescan`
(`app/core/src/engineStore.ts`). It sorts each folder into one condition:

| Condition | Meaning | Launches |
|---|---|---|
| `ok` | The newest point of its major, with a valid manifest and binary hash. | yes |
| `replaced` | An older point of a major that has a newer `ok` point. | no |
| `no-device-data` | A major with no release file in `packages/device-catalog/data/releases/`. | no |
| `broken` | A missing or invalid manifest, or a binary whose hash differs. | no |

`ANTIDETECT_ENGINE_PATH` adds one more engine, whose version comes from
`<binary> --version`. With no real engine, the core registers the fake engine
once per release major (141 and 152), so the tests cover two majors.

Each launch picks its engine (`app/core/src/engineResolve.ts`). A profile on
Latest (`profile_options.engine_major` null) runs the newest `ok` major. A pinned
profile runs the newest `ok` point of its major, and a pin to a major with no
`ok` engine gets 422 `engine_not_installed` with the install command. The engine
host takes the binary path per launch (`EngineLaunchOptions.enginePath`), with
the same switch list for every engine. A running session keeps its engine when
the store changes.

The manifest also says whether the build has the automation endpoint: its
`checks` list `verify-automation`, with any result. The engine host uses that
answer when the endpoint does not open (`app/engine-host/src/engineHost.ts`):

| Manifest | Wait | Result |
|---|---|---|
| Lists the check | 60 s | The engine stops, and the launch answers 503, code `automation_timeout`. |
| Does not list it | 2 s | A plain browser. Each automation call fails with `NO_AUTOMATION_ENDPOINT`. |
| No `engine.json` beside the `ANTIDETECT_ENGINE_PATH` binary | 60 s | A plain browser. The `NO_AUTOMATION_ENDPOINT` message names the wait. |

The release fields of the launch config come from the engine
(`app/core/src/engineRelease.ts`): the user agent, the brands, the plugins and
the TLS template from the release file of the engine major, and `chromeVersion`
and the Chrome and Chromium entries of `fullVersionList` from the engine's full
version. The rule holds for catalog devices, hardware presets and `devices.db`
rows. The catalog itself renders at start at the newest release major.

Chromium writes the version that last opened a `user-data-dir` into its
`Last Version` file. A launch on an older engine gets 409 `engine_downgrade`
and leaves the folder as it was (`app/core/src/dataVersion.ts`). The first launch
on a newer major copies the folder to
`<data dir>/engine-snapshots/<profile id>/<old version>/` without the cache
folders, before the engine starts (`app/core/src/engineSnapshot.ts`). One
snapshot per profile exists, and the core deletes snapshots and restored-over
copies 30 days after they were made, at core start. Each `ok` real engine gets
its own host capability probe, and the device fit answers for the Latest engine
(`app/core/src/hostCompatibility.ts`).

## The proxy per tab and per domain

A profile holds proxy rules beside its profile proxy
(`docs/specs/2026-12-16-tab-and-domain-proxy.md`). A domain rule sends its domains and their
subdomains through its own proxy, in every tab. A tab rule sends everything that the page of one
tab loads. The code is in `app/core/src/proxyRules/`.

Each request takes the first route that applies: the domain rule with the longest match of the
host, the rule of the tab, the profile proxy. The engine picks the route, because only the engine
knows the tab.

### The relays and the route table

Each rule in use has its own relay on its own port of 127.0.0.1 (`startRuleRelay` in
`app/proxy/src/ruleRelay.ts`). A relay serves one upstream: a manual proxy, or the lease of a
provider or a script. Two rules with the same provider hold two leases, and each renews alone.

The engine gets a route table of rule ids, ports and domains. The table holds no proxy host and no
login. The core sends it in two ways:

| Time | Way |
|---|---|
| Launch | The file `proxy-routes.json` in the profile folder, mode 0600, named by `--antidetect-proxy-routes`. The engine reads it before it restores a tab. The core removes it when the session ends. |
| Running profile | `setProxyRoutes` for the whole table, and `setTabProxy` or `newTab` for the rule of a tab. |

A profile with no rule gets no switch and no relay.

### A launch, a set and a failure

A launch opens the relays and writes the file just before the engine starts. It starts the leases
and the checks beside the engine, so a slow proxy holds no launch. The relay holds the first
requests of a rule for at most 60 s. Five seconds after the launch the core removes each tab rule
that no restored tab names.

A tab rule ends with its tab. The core compares the tab rules with the open tabs every 60 s. It
removes a rule, with its relay and its lease, when two checks in a row find no tab that names it.

A set on a running profile starts the new relay, checks the proxy, sends the table, and then
closes the old relay. A proxy that does not answer in 60 s gets `proxy_unreachable`, and nothing
changes. The changes of one profile run one after the other (`ruleLifecycle.ts`, `ruleService.ts`).

Every change of a domain rule saves the whole list of domain rules (`ruleListSave.ts`). The core
checks the new proxies at the same time, inside the same 60 s. It then sends one table and runs one
database transaction. So two rules can trade a domain, and a refusal leaves every rule as it was. A
rule with an unchanged proxy keeps its relay, its lease and its open connections.

A closed rule stops its lease for good, also while the lease still starts or renews. A stopped
lease saves nothing, and a set that still checks its proxy ends with the session. So a slow proxy
of an ended session never holds the next launch.

A set, a renew and a check of a rule each take 60 s at most, from the arrival of the call
(`timeLimit.ts`). The wait for earlier changes of the profile counts too, and a call whose time runs
out in that wait changes nothing. A renew that runs out of time leaves the old lease in force. A
check that runs out of time answers the rule with state `failed`.

A change that comes while the engine launches or closes goes to the database, and the replaced or
removed rule stops its lease at once. Its relay answers 502 until the launch ends and the core
sends the new table.

A proxy that fails later blocks its own traffic with 502. No rule falls back to another route. The
502 has an empty body, because a page can read it. The reason is in the state of the rule: a
manual proxy reads `failed` after a request fails on it, and `ok` after a request or a check works.

An engine from before the route methods ignores the switch. The core reads the engine binary for
the name of the switch (`engineRouteSupport.ts`) and refuses the launch of a profile with a rule
with `engine_lacks_proxy_rules`, before an engine starts.

### What follows which route

| Traffic | Route |
|---|---|
| Documents, frames, subresources, WebSocket, dedicated workers, downloads, prerender | The domain rule of the host, then the tab rule. |
| DNS of a routed host | The proxy resolves it. |
| Preconnect and prefetch | The route of the request. The engine skips a preconnect whose tab it does not know. |
| WebRTC | The domain rule of the page's own site, then the tab rule, with `disable_non_proxied_udp`. |
| Service worker between a page and the network | A tab with a rule bypasses it. |
| Own requests of service and shared workers | The rule that every client tab shares, else the domain rule, else the profile proxy. |
| Network error reports of a page in a tab with a rule | Not sent. |
| Extension background, favicons, updates, safe browsing | The domain rule, then the profile proxy. |

### Where the rules live

`proxy_rules` and `proxy_rule_domains` hold the rules, and each rule has its own `proxies` row and
secret. `proxy_leases` has the key `(profile_id, rule_id)`, with an empty `rule_id` for the profile
proxy. The session data of a tab names its rule, so an id stays the same in a restored copy and is
unique per profile only.

| Action | Domain rules | Tab rules |
|---|---|---|
| Clone | Copied, each with its own row and secret. | Not copied. |
| Delete for good | Removed with their rows, leases and secrets. | The same. |
| Export, backup, restore | In the manifest. The passwords follow the proxy secrets switch. | The same. |
| Team profile | In the encrypted team record. A change needs `profile.edit`. | In the archive, with the password. A change needs `profile.launch`. |

### The routes and the tab menu

`ruleRoutes.ts` serves the HTTP routes, and `ruleActions.ts` gives the same functions to the agent
tools. No answer holds a username or a password. `GET /api/tab-proxy-requests` is a long poll over
the clicks on `Proxy for this tab` in the tab menu. One loop per session reads them from its
engine, and the app opens the Tab proxies dialog on that tab.

## The extension library

A user adds a Chrome extension once to a library on the core's machine, and turns
it on per group or per profile (`docs/specs/2026-11-22-profile-extensions.md`).
The service is `app/core/src/extensionLibrary.ts`. Each route of
`app/core/src/extensionRoutes.ts` is one call into it.

### Storage

| Place | What it holds |
|---|---|
| `<dataDir>/extensions/<id>/<version>/` | The unpacked files of one version, with the developer key as manifest `key`, so the Chrome id stays the same for every version |
| `<dataDir>/extensions/.staging/<stageId>/` | A staged add, update or replace, with its `stage.json`. It goes after commit, cancel or 1 hour |
| `<dataDir>/extensions/.store-icons/<id>` | The cached store icon of one Chrome id. The core rebuilds a missing file |
| `extensions` | One row per Chrome id: the source, the current, previous and available versions, the manifest facts, `last_checked_at`, and `removed_at` |
| `group_extensions` | The extensions a group turns on |
| `all_profile_extensions` | The extensions that every profile turns on, with or without a group (All profiles) |
| `profile_extensions` | A profile's own `on` or `off` row, its `purge_pending` flag and `data_removed_at` |
| `store_listings` | One row per Chrome id that a store search or a detail page gave: the name, the description, the icon URL, the user count and the rating |

All SQL is in `app/core/src/extensionStore.ts`. A row with `removed_at` set is an
entry that Remove from library left with purge rows. It stays hidden from the
library and from every launch set, and goes when the last purge clears. A row
with a NULL `state` carries only a purge for a profile that follows its group.

The core keeps the current, previous and available version folders of each entry,
and every folder that a running session holds. It deletes the other
folders after a commit, an update, a rollback, a removal and at core start.

### Updates

A Web Store entry is checked on request and at core start when `last_checked_at`
is older than 24 hours (`app/core/src/extensionUpdates.ts`). The check first claims
the entry with one `UPDATE ... WHERE last_checked_at < ?`, so two core processes
never check one entry twice. A newer version is staged, verified and moved to its
version folder at once. When it adds a permission, a host permission or a
content-script match, `review_permissions` lists them and the update waits for
`{"acceptPermissions":true}`.

### The launch path

1. The session manager asks the library for the profile's launch set:
   the inherited set, plus the profile's `on` rows, minus its `off` rows,
   sorted by id (`app/core/src/launchSet.ts`). The inherited set joins the
   All profiles extensions and the extensions of the profile's group
   (`ExtensionStore.inheritedIds`).
2. An extension whose `minimum_chrome_version` is above the profile's engine stays
   out, and the launch answer carries a warning that names it.
3. The engine host passes the version folders as one `--load-extension` switch
   and the purge ids as `--antidetect-remove-extension-data`. A profile with no
   extension gets neither switch.
4. The engine clears the data of each purge id before it loads any extension, and
   answers `removedExtensionData`. The core then clears `purge_pending` and sets
   `data_removed_at`.

The shared-set warning (`app/core/src/sharedSetWarning.ts`) groups the profiles
by their sites-visible set. A set of 2 or more extensions that 5 or more profiles
share shows in the library and in each such profile's editor.

### The store catalog

The Extensions screen shows popular extensions and a store search
(`docs/specs/2026-12-09-extensions-marketplace.md`). The service is
`app/core/src/storeCatalog/storeCatalog.ts`, behind the routes of `storeRoutes.ts`
in the same folder.

| Route | Source | Network call |
|---|---|---|
| `GET /api/store/popular` | `popularExtensions.json`, 24 entries, with `installed` per entry | None |
| `GET /api/store/search?q=` | The search page of `chromewebstore.google.com`, read by `searchPageParser.ts` | One page per query. A per-process cache answers the same query for 60 seconds and holds 50 queries |
| `GET /api/store/icon/:id` | The icon URL of the popular file or of `store_listings`, else the `og:image` tag of the detail page | One image from `lh3.googleusercontent.com`, then none for 7 days |
| `GET /api/extensions/stage/:stageId/icon` | The manifest icon of the staged package | None |

The search cache and the icon files are caches that each core process rebuilds.
No answer of another route depends on them. Each store call uses the machine's
direct connection and no cookie. An icon and a package call send the Chrome
user agent of the newest installed engine. A store page call sends the `curl`
user agent, which passes the consent redirect that Google sends in some regions. A page or an
icon has a deadline of 15 seconds, and a package download
has 30 seconds to the first byte and 120 seconds in total (`storeRequest.ts`).
A store failure answers one of the codes of spec 2.9 (`storeHttpErrors.ts`).

### The default group

One group can be the default group (`docs/specs/2026-11-23-default-group.md`).
The column `groups.is_default` holds 1 for it and 0 for every other group. The
partial unique index `idx_groups_single_default` lets one row at most hold 1.
`PUT /api/groups/:id/default` takes `{"isDefault": true}` or `false`.
`setGroupDefault` clears the old default and marks the new one in one transaction.

`ProfileStore.create` (`app/profiles/src/profileStore.ts`) puts a profile with no
chosen group in the default group. An explicit `groupId` wins. The UI, the API and
bulk create share that path, so the extensions of the default group reach each
new profile. A delete of the default group leaves no default, and a later new
profile gets no group.

### Install with groups

`POST /api/extensions/stage/:stageId/commit` takes an optional `{"groupIds":[...]}`.
The core checks each group id first. An unknown id answers 422 `unknown_group`,
and the commit writes nothing. The `extensions` row and the `group_extensions`
rows then go in with one transaction (`ExtensionStore.insert`).

A stage lists `risks`, such as `proxy_permission` for an extension that can replace the profile
proxy. The commit then needs `"acceptRisks":["proxy_permission"]`, or it answers 422 with that
code. The Add and Install dialogs send it after the person ticks "I accept this risk". The agent
tool `install_extension` refuses such a package.

### The live load

An extension that enters the launch set of a running profile loads into its
engine with no restart (`app/core/src/extensionLiveLoad.ts`). An extension that
leaves the set leaves at the next launch.

| Change | Route | Sessions and extensions of the sync |
|---|---|---|
| Install with groups | `POST /api/extensions/stage/:stageId/commit` | Every running profile, the committed extension |
| Group or All profiles assignment | `PUT /api/extensions/:id/groups` | Every running profile, that extension |
| Profile state `on` or `inherit` | `PUT /api/profiles/:id/extensions/:extensionId` | That profile, that extension |
| Profile moved to another group | `PATCH /api/profiles/:id` | That profile, every extension |

1. For each running session, `syncRunningProfiles` reads the launch set and drops
   each id whose folder the session holds. `LaunchedSession.extensionFolders`
   lists the launch folders and each later loaded folder.
2. It answers `needs_restart` and sends nothing for an id with `purge_pending`,
   and for an extension whose `minimum_chrome_version` is above the session's engine.
3. It sends the other folders in one `loadExtensions` call of the engine IPC
   (`contracts/src/engine-ipc.md`), with a deadline of 30 seconds.
4. The session records a folder only after the engine answers `loaded`.

| Engine answer | Status in `liveLoad` |
|---|---|
| `loaded` | `loaded` |
| The error code `unknown_method`, from an engine build before the method | `needs_restart` |
| `failed`, no answer in 30 seconds, or another error | `failed`, with the message |

Each answer of the four routes carries `liveLoad`, a list of
`{profileId, profileName, extensionId, status, message}`. A profile that is not
running has no entry. A failed load never undoes the database change, so the
next launch loads the extension. The core writes one stderr line per failure
with the profile id and the extension id.

The syncs of one profile run one after the other, so two changes at once send
each folder once. The queue and the held folders describe engine processes that
this core process owns. A second core process has its own sessions, and it reads
the same rows at their next launch.

## The hidden launch

A hidden launch runs a profile on a private screen that no person sees
(`docs/specs/2026-11-21-hidden-display.md`). On a host with a display GPU, the
engine draws on the same GPU as a visible launch, on both GPU backends. A host with
no display GPU draws in software
(`docs/specs/2026-11-25-server-no-gpu-daemon.md`).

### The launch body

| Body of `POST /api/profiles/:id/launch` | Result |
|---|---|
| None, `{}` or `{"display": "visible"}` | Visible launch, as before. Reply `{sessionId, display: "visible"}`. |
| `{"display": "hidden"}` | Hidden launch. Reply `{sessionId, display: "hidden"}`. |
| Another `display` value | 422, code `invalid_display`. |
| Any body, profile running | 409, code `already_running`, with the `display` of the running session. |

The session manager keeps the display of each session, and the display ends with
the session. No table stores it. For a hidden launch the core passes
`display: {width, height}` (`HiddenScreen`) in `EngineLaunchOptions`. With no
`display`, the engine host launches visible.

### The compositor lifecycle

The engine host runs these steps for a hidden launch:

1. It finds the display GPU with `displayGpuVendor()`
   (`app/engine-host/src/vulkanDriver.ts`). It maps that GPU to its
   `/dev/dri/cardN` and `/dev/dri/renderDN` nodes through `/sys/class/drm`.
2. It makes a run folder under `$XDG_RUNTIME_DIR/antidetect-lw`, mode 0700. The
   folder holds the private `config` and `cache` folders and the compositor log.
3. It starts a private session bus with the rules of
   `engine/build/private-bus.conf`: no service activation, no desktop variable.
4. It starts `kwin_wayland --virtual` under `bwrap` on the socket
   `antidetect-hidden-<id>`. The compositor gets the private bus,
   `XDG_CONFIG_HOME` and `XDG_CACHE_HOME`. It gets no `DISPLAY`,
   `WAYLAND_DISPLAY` or `DBUS_SESSION_BUS_ADDRESS` of the user.
5. It waits 10 s at most for the socket. On timeout it stops the compositor and
   throws `HiddenDisplayFailedError` with the last log lines. The route answers
   503, code `display_failed`.
6. It starts the engine with `WAYLAND_DISPLAY` set to the absolute socket path,
   the private bus, `--ozone-platform=wayland` and no `DISPLAY`. The other
   switches are those of a visible launch.

With no `WAYLAND_DISPLAY`, Chrome opens `wayland-0`, the user's desktop. The
absolute path prevents that fallback. The private config folder keeps KWin's
`kwinoutputconfig.json` and `kglobalshortcutsrc` out of the user's desktop config.

The compositor stops after the engine exits, for each cause: a stop, an engine
crash, a failed launch and a core shutdown. The private bus and the run folder
stop with it. When the compositor dies first, the engine loses its display and
exits. The session then ends as on an engine exit.

### The GPU pin

KWin's virtual backend takes the first render node that it can open. On a laptop
with two GPUs, that can be the discrete GPU, while the desktop and the host probe
use the display GPU. The engine draws on the GPU of the compositor that it
connects to. `bwrap` therefore gives the compositor a `/dev/dri` with only the two
nodes of the display GPU: `--tmpfs /dev/dri`, then a `--dev-bind` of each node.
The engine keeps the full `/dev/dri`. The vulkan backend keeps its
`VK_LOADER_DRIVERS_SELECT` filter.

A host with no display GPU render node under `/sys/class/drm` draws in software
instead. The engine host starts KWin virtual directly, with no `bwrap` pin, and
sets `KWIN_COMPOSE=Q`, `LIBGL_ALWAYS_SOFTWARE=1` and `GALLIUM_DRIVER=llvmpipe` for
Mesa llvmpipe. The engine adds `--disable-gpu --enable-unsafe-swiftshader`, so WebGL
runs on ANGLE SwiftShader. The reported WebGL vendor, renderer, limits and
extensions still come from the device profile (patch 0005, `ClaimedParameter`), so
the page never reads SwiftShader or llvmpipe. A host with a display GPU keeps the
pin.

### The screen size

The output width is the larger of `screen.width` and the first window width. The
output height is the larger of `screen.height` and the first window height
(`app/core/src/profileWindow.ts`). The scale is 1. The engine spoofs `screen` and
the device pixel ratio from the device config, as on a visible launch.

### The display field and the show route

`GET /api/profiles` and `GET /api/profiles/:id` add `display` to each summary. It
is `"visible"` or `"hidden"` while a session runs, and `null` otherwise. The focus
route replies `{id, display}` and never shows a hidden profile (see
[The focus route](#the-focus-route)).

`POST /api/profiles/:id/show` makes a profile visible:

| Profile state | Show does |
|---|---|
| Running hidden, engine with the live move | Moves the windows to the desktop. No restart. Reply `{sessionId, display: "visible", restarted: false}`. |
| Running hidden, older engine | Stops the session and waits for the engine to exit. Then it launches visible on the same profile folder, with `restarted: true`. |
| Running visible | No change. Reply `{sessionId, display: "visible"}` of the running session. |
| Idle | A visible launch, with `restarted: true`. |
| Launching or being deleted | 409, as a launch. |

A Wayland window cannot move to another compositor, so show restarts an engine
without the live move (see [The live move](#the-live-move)). An engine with it moves
the running window and does not restart.
Every stop of a real engine on Linux and Windows first calls the engine's `close`
method and waits 5 s for the exit, so the browser writes its cookies. SIGTERM
alone exits at once and loses the cookies of the last 30 s. SIGTERM, then
SIGKILL, stay the fallback, and macOS always takes them. `--restore-last-session`
reopens the tabs. When the visible launch fails after the stop, the reply is the
launch error and the profile is idle. The app tile shows a running hidden
profile with the chips "Running" and "Hidden", and a Show button next to Stop.

### The agent display setting

The core setting `agentDisplay` (`app/core/src/settingsStore.ts`) says where an agent launch with
no `display` argument draws (`docs/specs/archive/2026-12-16-agent-display-and-live-move.md` 2.2). Settings,
General shows it as the select "Agent browser window". A missing row reads as `hidden`, so the
setting needs no migration. `PATCH /api/settings` answers 422, code `invalid_setting`, for a
value that is not in the table.

| Value | `launch_profile` with no `display` | `show_profile` |
|---|---|---|
| `hidden` (default) | Off the desktop. | Fails with `show_not_allowed`. The person presses Show. |
| `auto` | Off the desktop. | Moves the profile to the desktop. |
| `visible` | On the desktop. | Moves the profile to the desktop. |

An explicit `display` of `launch_profile` wins over the setting. The launch route, the Python
client and the Node client keep the default `visible`. On a host with no hidden display, a launch
that the setting hides opens visible. The tool result then holds `display: "visible"` and
`displayReason`, the gap. An explicit `display: "hidden"` still fails with `display_unavailable`.

### The live move

An engine with the live move keeps one state per browser process: on or off the desktop. The
switch `--antidetect-off-desktop` starts it off, and the automation method `setDesktopPresence`
with `{onDesktop}` changes it (`contracts/src/engine-ipc.md`). The process, the page, its forms
and its connections stay. Every window of the profile follows the state, and a window that opens
while the state is off starts off.

| System | Off the desktop |
|---|---|
| Linux, Wayland | The window gives up its `xdg_toplevel`. |
| Linux, X11 | The window is withdrawn. |
| Windows | The window is cloaked and leaves the taskbar and Alt+Tab. |
| macOS | The window is transparent, takes no mouse input and leaves Mission Control. |

A page gets no `focus`, `blur`, `resize`, `visibilitychange` or screen event from a move. Two
device fields keep the other values the same on and off the desktop. `screen.refreshRate` (60 Hz
when absent) goes to the engine as `--antidetect-frame-rate`, capped at the fastest monitor.
`media.prefersReducedMotion` (false when absent) sets the media query and its client hint.

| Call | Result |
|---|---|
| `POST /api/profiles/:id/show`, `show_profile` | Moves a running profile to the desktop and brings it to the front. The reply adds `restarted`. |
| `POST /api/profiles/:id/hide`, `hide_profile` | Moves a running profile off the desktop. A hidden profile stays hidden. |

`hide_profile` takes only a profile that an agent launched or showed, and fails with
`not_agent_session` on a window that a person opened. The hide route takes both. Both tools and the
hide route fail with `not_launched` on a profile that does not run, and so does a show that a stop
overtakes. The show route launches an idle profile. After a move, the profile summary, the running
record and the restore set hold the new display. When the engine gives no answer in 10 s, the call
fails with `display_failed`, and the next show or hide asks the engine again.

### Which hidden form runs

| Host and engine | Hidden launch | Show |
|---|---|---|
| Desktop session, engine with `setDesktopPresence` | Off the desktop, in place | Live, `restarted: false` |
| Desktop session on Linux with KWin, older engine | Private screen, as above | Restart, `restarted: true` |
| No desktop session (server, container) | Private screen, as above | `display_unavailable` |
| Other | `display_unavailable` | Not reached |

A desktop session is a `WAYLAND_DISPLAY` or `DISPLAY` in the core environment on Linux, and a
logged-in user session on Windows and macOS. The in-place form needs no `kwin_wayland`, `bwrap`
or `dbus-daemon`. A hide on an engine without the live move fails with `engine_too_old`, and
the message names the engine version that can hide. A hide on a host with no hidden display
fails with `display_unavailable`.

### Unsupported hosts

A hidden launch needs Linux, `kwin_wayland`, `bwrap` and `dbus-daemon` on `PATH`,
`XDG_RUNTIME_DIR`, and `--password-store=basic` in the engine args. When one is
missing, the engine host throws `HiddenDisplayUnavailableError`. The route answers
422, code `display_unavailable`, and the message names the gap. A host with no
display GPU is not a gap: it draws in software. A visible launch on such a host
works as before.

### The engine check

`engine/build/verify-automation.sh <chrome> --hidden [--backend default|vulkan]`
runs the engine automation checks on the same kind of private compositor. It
skips by name the four checks that read X11 window state
(`engine/build/README.md`).

### The server image

A server container image runs the core daemon on a Linux host with no GPU. It holds
Node 22, the core daemon, the pinned Linux engine, the KWin virtual compositor and
base fonts, so every profile draws in software. `ANTIDETECT_HOST` binds the daemon
to `0.0.0.0`, so worker containers reach it by service name, and `GET /api/health`
answers `200 {"status":"ok","engine":"real"}` only when a usable engine resolves.
`tools/build-core-image.sh` builds the image, and `app/core/deploy/README.md` holds
the run detail.

## The automation layers

An agent drives a profile the way a person does, and the page sees no difference
(spec section 2.7). The agent-control spec
`docs/specs/2026-11-20-agent-control-real-engine.md` moves the input path into the
engine (section 2.5, D6). It supersedes the OS-level input layer of the browser
spec.

### The input path, from planner to engine

1. The planners (`app/engine-host/src/input`) turn an action into one gesture. A
   pointer gesture is a human bezier path with a small overshoot, in viewport CSS
   pixels. A key gesture carries a dwell and a flight time per key. A scroll
   gesture is a list of wheel steps.
2. The automation client (`app/engine-host/src/automationClient.ts`) hands the
   gesture to its injector. `type` and `press` take a snapshot first and click the
   ref with a human gesture when `focusedRef` names another element.
3. `EngineInputInjector` (`app/engine-host/src/input/engineInputInjector.ts`) sends
   the gesture in one `dispatchGesture` call over the private socket. With a
   mobile device config it sets `touch`, so a click becomes a tap and a scroll a
   touch drag (D8).
4. The automation client then sends the action call (`click`, `type`, and so on)
   with `humanInput: true`, so the engine records that the gesture ran.
5. The engine converts each sample to window coordinates and replays it at its
   `offsetMs` into the event sink of the profile's window. The OS cursor does not
   move, and several profiles take input at the same time.

The session manager (`app/core/src/sessionManager.ts`) builds one
`EngineInputInjector` per session over that session's own engine client. It takes
`touch` from `navigator.userAgentData.mobile` of the launch device config, and the
viewport from its `screen` width and height. The fake engine records each
`dispatchGesture`, so the same injector runs against both engines. `hover` and
`dropFiles` on a touch profile fail with `hover_not_supported_on_touch` before any
engine call. A test can pass another injector factory, such as one that returns a
recording injector. The native OS bindings in `nativeInput.ts` are not used.

`dropFiles` plans a human path from the viewport edge nearest the drop zone to its
centre, and sends the path in the `dropFiles` call. The engine replays it as a drag
that carries the files (spec section 2.11).

### The read layer

The read layer gives the agent the page state over the private IPC inside the
engine, reachable only from the local core service, never from the page
(`contracts/src/engineIpc.ts`). It is not the public CDP endpoint.

## The CDP path

A user's Playwright or Puppeteer script can drive a profile with Playwright and
Puppeteer access on (`ProfileOptions.automation.cdp.enabled`, automation-port spec
`docs/specs/2026-11-22-automation-port.md`). This path sits beside the private
endpoint. The MCP tools and the HTTP tool route keep the private endpoint only.

| Path | Client | Transport into the engine | Input |
|---|---|---|---|
| Private endpoint | MCP tools, HTTP tool route, Python client | `contracts/src/engine-ipc.md` on the unix socket | Planned gestures (`dispatchGesture`) |
| CDP path | Playwright `connectOverCDP`, Puppeteer `connect` | The engine's DevTools pipe, fds 3 and 4 | Planned gestures with human input on, raw `Input.*` with it off |

A message on the CDP path takes these steps:

1. The client opens `ws://127.0.0.1:<port>/cdp/<profileId>/<token>` on the core's
   own HTTP listener. `connectOverCDP(httpEndpoint)` first reads
   `/json/version` under the same path (`app/core/src/cdpRoutes.ts`).
2. The guards (`app/core/src/cdpGuards.ts`) check, in order, a loopback peer, a
   loopback `Host`, no `Origin`, a running profile with the switch on and the token.
   A second client gets 409 `cdp_busy`.
3. The bridge (`app/core/src/cdpBridge.ts`) passes each text frame to the pipe
   as one message, and each pipe message back as one frame. Before a frame goes
   out, the fingerprint guard (`cdpMethodGuard.ts`) refuses the methods of spec
   2.8. With human input on, the input router (`cdpInputRouter.ts`) answers the
   `Input.*` calls of spec 2.6 itself and replays them through the private
   endpoint, on the tab lane of the tool dispatcher.
4. The engine host (`app/engine-host`) starts the engine with
   `--remote-debugging-pipe` only for such a profile. Chrome reads commands on fd 3
   and writes replies on fd 4, one JSON message per NUL byte (`cdpPipe.ts`).

The input router maps a CDP session to a tab through the DevTools target id that
`listTabs` returns as `targetId` on a CDP launch. With the extension switch on,
extension pages, popups and side panels carry `targetId` too, so human input
reaches them as it reaches a tab. With the switch off, the router refuses human
input on an extension target with `extension_automation_off`. A service worker
target stays raw CDP. The core's own calls on the pipe
use ids from 2^30 + 1 to 2^31 - 1, so they never meet a client id. When the
client leaves, the core detaches each session the client attached, then turns off
auto-attach, target discovery and the download behavior (`cdpSessionReset.ts`).

The token is 32 random bytes per launch, held only in the session object. A stop,
a crash or a Show ends it. A log line names the path as
`/cdp/<profileId>/<redacted>`. Every launch config carries `navigator.webdriver:
false`, because the pipe switch turns on Chrome's `AutomationControlled` feature.
The launch reply, `GET /api/profiles`, `GET /api/profiles/:id` and MCP
`list_profiles` carry `cdp: { wsEndpoint, httpEndpoint, connected }`, or null with
the switch off, a stopped profile, or the fake engine.

## The MCP server wiring

The core daemon hosts an MCP server whose tools map to human-shaped actions
(`app/mcp`, D8). The core wires the real automation client into the server:

1. `app/core/src/automationController.ts` adapts the engine-host automation client
   to the MCP `EngineController` interface. Each MCP input tool runs through the
   planners and the engine input path above.
2. `app/core/src/mcpTarget.ts` implements the MCP `ControllerResolver` over the
   session manager (agent-control spec 2.10).
3. `app/core/src/buildCore.ts` builds the MCP server from that resolver and hands
   it to the service. The service starts the server on the Settings listen
   address, off by default (spec section 3.1).

### Profile selection

Every MCP tool takes an optional `profile`, except `backup_job`, which takes a job id.
The resolver reads `profile` as follows:

| `profile` | Target |
|---|---|
| Absent | The focused session: the one the session manager last launched, or the one the focus route set. With no launched session, the call fails. |
| The id of a launched profile | That session. |
| An exact name that one stored profile has, and that profile is launched | That session. |
| A name that two or more stored profiles share | Fails with `invalid_profile`. The agent then passes the id. |
| Any other value, or a profile that is not launched | Fails with `no_such_profile`. |

The names come from the `profiles` table (`app/core/src/profileNames.ts`).
`list_profiles` returns each launched profile with `id`, `name`, `focused`,
`launched` and `engine`. Its `launched` argument takes `true` (the default),
`false` for the profiles that do not run, or `"all"`. `launch_profile`,
`stop_profile` and `focus_profile` take a required `profile`, the id or the exact
name of any stored profile, and call the core functions of the launch, stop and
focus routes (agent-windows spec 2.4). `launch_profile` takes `display`
(`visible` or `hidden`) and `startPages`. With no `display`, the agent display
setting applies (see [The agent display setting](#the-agent-display-setting)).
`show_profile` and `hide_profile` take the same `profile` and call the functions of
the show and hide routes (see [The live move](#the-live-move)). `delete_profile` takes the same `profile`
and calls the function of `DELETE /api/profiles/:id`: the profile stops, then goes
to the trash, or goes for good with `permanent: true`. It returns `trashed`
(agent-delete-profile spec). `engine` is `real` when the core runs with an engine path, else `fake`,
the same value as `GET /api/health`. The MCP layer queues calls per profile and
tab, as the next section describes. Calls to two profiles run at the same time.

### Tab targeting

Every tab-scoped tool takes an optional `tab` (agent-control spec 2.13, D15 to
D17). `list_tabs`, `new_tab`, `close_tab`, `pin_tab`, `unpin_tab` and `move_tab`
manage the tabs of one profile. Each `list_tabs` entry carries `pinned` and
`index`, its place in the tab strip of its window. `pin_tab` and `unpin_tab` send
the engine method `pinTab`, and `move_tab` sends `moveTab`, which moves a tab in
its window, to another window or to a new window (tab pin spec
`docs/specs/2026-12-16-tab-pin-and-move.md`). A
tool call with no `tab` resolves the default tab's id once, at its start: it calls
`listTabs` and takes the one tab with `default: true`, the active tab of the last
active window. A `listTabs` error fails the call. The tool then runs as if it
named that id. Every engine call of the tool goes to that tab, also when another
agent opens or closes a tab meanwhile. The MCP layer puts `tab` into the engine
params (`app/mcp/src/tabTarget.ts`).
`app/core/src/automationController.ts` passes it to the automation client, which
keeps the pointer position and the element boxes per tab. The MCP queue has one
lane per profile and tab, so calls to two tabs run at the same time and calls to
one tab run in order. A call with no `tab` queues on the lane of the tab it
resolved, so it runs in order with a call that names that tab. `list_tabs`,
`new_tab`, `get_cookies`, `set_cookies` and `clear_cookies` use a `profile` lane. An unknown tab
fails with `no_such_tab`, and closing the only tab fails with `last_tab`. A pin or a
move of an extension surface fails with `not_normal_window`, and a `move_tab`
window that names no open window fails with `no_such_window`. The HTTP tool route
answers each of these codes with 422. `close_tab`, `pin_tab`, `unpin_tab` and
`move_tab` run on the lane of the tab they name. The window synchronizer does not
mirror a pin or a move.

### Extension surfaces

An agent drives installed extensions behind a switch per profile,
`ProfileOptions.automation.extensions` (extension-automation spec
`docs/specs/2026-12-14-extension-automation.md`). The switch is off by default,
and a restore or an import writes it off. The engine enforces it. Every launch
starts with extension automation off, and the core sends `setExtensionAutomation`
after the launch handshake and again when a save changes the value of a running
profile (`app/core/src/extensionEngineGate.ts`). One gate so covers the MCP tools,
the HTTP tool route, the warm-up robot and CDP human input.

With the switch on, `listTabs` lists each extension surface beside the web tabs.
Each entry carries `kind` and `extensionId`:

| `kind` | What it is | Id | `close_tab` |
|---|---|---|---|
| `tab` | A web page in a tab | `tab-<n>` | Closes the tab |
| `extension_page` | A `chrome-extension://` page in a tab | `tab-<n>` | Closes the tab |
| `extension_window` | The tab of a popup window that an extension opened | `tab-<n>` | Closes the window |
| `extension_popup` | The toolbar popup | `popup-<n>` | Closes the popup |
| `side_panel` | An extension page in the side panel | `panel-<n>` | Closes the panel |

Every page and input tool takes a surface id as its `tab`. Input runs through the
in-engine replay of the input path above, as on a tab. `evaluate` with
`world: "main"` in an extension page reaches the `chrome.*` APIs of the extension.
A call with no `tab` never resolves to a surface, because a surface is never the
default tab. A popup that an agent opened stays open when its window loses focus.

The tools of `contracts/src/mcpExtensionTools.ts` open, script and control the
surfaces. `app/mcp/src/extensionToolHandlers.ts` maps each one to one engine
method, except `wait_for_extension_surface`, which polls `listTabs` every 100 ms.
The four lifecycle tools (`list_extensions`, `install_extension`,
`set_extension_enabled`, `remove_extension_data`) call the core port
`app/core/src/extensionLifecycle.ts` instead. They read the switch from
`profile_options`, so they also work on a stopped profile. Turning an extension
off on a running profile unloads it at once through `unloadExtensions`, and the
next launch loads exactly the launch set. An engine without the methods answers
`engine_without_extension_automation`, and the editor shows the engine hint.

### The focus route

`POST /api/profiles/:id/focus` makes a running profile the focused session
(agent-control spec 2.12). It answers 200 with `{ id, display }`, where `display`
is `"visible"` or `"hidden"` (hidden-display spec 2.5). The engine process keeps
running, with the same session and pid. The route moves no window, and a hidden
profile stays hidden. A stored profile that is not running answers 409, code
`not_launched`, and an unknown id answers 404.

`POST /api/profiles/:id/raise` brings the window of a running profile to the front,
for a click on its `running` state (sidebar-layout spec 2.5). It answers 200 with
`{ id, raised }`, where `raised` is false when the desktop refused. A hidden profile
answers 409, code `hidden_display`. No agent tool calls this route.

The same actions are available to a person through the UI, so a session is
identical whether a person or an agent runs it.

## The profile trash

A profile has three states (organisation spec 2.7, D6). The app database holds
the state in `profiles.deleted_at`, so every replica reads the same state.

| State | `deleted_at` | What exists |
|---|---|---|
| Live | `NULL` | The row, the user-data-dir, the proxy row, the options, the tags and the window icon. |
| Trashed | ISO 8601 time of the move | The same as live. The live list and the counts leave the profile out. |
| Purged | No row | Nothing. The purge ran `removeProfileData`, which deletes the row last. |

`app/core/src/trashLifecycle.ts` holds the moves between the states:

| Move | Function | Steps |
|---|---|---|
| Live to trashed | `moveToTrash` | Stops a running session, then in `sessions.whileIdle` forgets the proxy lease and sets `deleted_at`. |
| Trashed to live | `restoreFromTrash` | Clears `deleted_at`. A live profile gives 409 `not_in_trash`. |
| Trashed or live to purged | `purgeProfile`, `emptyTrash` | `removeProfileData` in `sessions.whileIdle`. |

An ephemeral profile and a delete with `permanent=true` skip the trash (D8). A
proxy row that only a trashed profile uses stays until the purge, because
`ProxyStore.removeUnshared` counts the trashed row as a user. A tag, status or
group delete changes a trashed profile in the same way as a live one.

### The purge pass

`app/core/src/trashPurge.ts` purges each trashed profile whose `deleted_at` is
older than the `trashRetentionDays` setting (default 30, 0 turns it off). The
service starts the pass after the ephemeral sweep, then runs it each hour. Every
replica runs the timer. A pass first takes the `trashPurgeClaim` settings row with
one statement that succeeds only when the stored time is absent or older than 50
minutes. A pass that does not take the claim stops, so one pass per hour does the
work. Each purge runs in `sessions.whileIdle` and checks the row again first, so a
restore that wins the race keeps the profile. A failed purge goes to the service
journal with the id and the folder, and the next pass retries it.

## Cookie files

A person, an agent or a script moves a profile's cookies in or out as a JSON or a
Netscape `cookies.txt` file (`docs/specs/2026-11-22-cookie-import-export.md`). Every
read and write goes through the cookie manager of the engine. The core never opens
the `Cookies` SQLite of a profile (D1).

### The codec

`contracts/src/cookieFile.ts` parses and writes both formats with no I/O. It finds
the format from the content: `[` or `{` is JSON, anything else is Netscape.
`contracts/src/cookieImportPlan.ts` checks each entry before the engine: expiry,
the Chromium size limits, duplicates and the country of the domain. It gives the
report, one entry per input in input order, with no cookie value. The core service
and the MCP tools call the same two modules, so every surface gets one report.

### The cookie routes

`app/core/src/cookieService.ts` holds the logic, and `app/core/src/cookieRoutes.ts`
adapts it to HTTP.

| Route | Answer |
|---|---|
| `POST /api/profiles/:id/cookies/import?format&mode&dryRun` | The report. The body is the file bytes, `application/octet-stream`, at most 4 MiB (route body limit). |
| `POST /api/profiles/:id/cookies/export` | The file, with `Cache-Control: no-store`, an attachment name, `X-Cookie-Export-Left-Out` and `X-Cookie-Export-Count`. A stopped profile answers 409 `not_launched`. |
| `GET /api/profiles/:id/cookies` | The editor state: `running`, the count and the top 10 sites of a running profile, `pending` and `lastImport`. |
| `DELETE /api/profiles/:id/cookies/import/pending` | 204. The pending import is cancelled. |

The limits answer 413 `cookie_file_too_large`, 422 `too_many_cookies` and 400
`invalid_cookie_file` with the position of the first error. An import into a
launching profile answers 409 `launching`. Every body has the `{ code, message }`
shape of the other routes.

An `onRequest` hook (`app/core/src/localHost.ts`) refuses a `Host` other than
`127.0.0.1`, `localhost` or `[::1]` with the core port: 403 `forbidden_host`. A
DNS-rebinding page then cannot read a session token (D12). The service passes the
bound port to `buildHttpApi`. On a loopback bind, a second hook covers every route
of the HTTP server and checks the host name only (cookie spec A3). A core bound beyond
loopback (`ANTIDETECT_HOST`) skips it. The MCP port (`app/mcp/src/listen.ts`) applies the
same name check on a loopback MCP address (cookie spec A4). Both read the names from
`contracts/src/localHost.ts`.

The MCP tools `import_cookies` and `export_cookies` call the same service through
the `cookieFiles` option of `createToolDispatcher`.

### The live import and the pending import

A running profile gets the cookies at once. With `replace`, the service calls
`clearCookies {}` first. It calls `setCookies` in batches of 500, reads the jar back
with `getCookies`, and marks each written cookie that is not there as `evicted`.
A profile that stops during the write fails the call with 409 `not_launched` and
the partial report. Nothing is queued then.

A stopped profile gets a pending import (`app/core/src/cookieImportStore.ts`):

1. The accepted cookies go to the keychain under `cookie-import/<profileId>`. A row
   in `cookie_imports` holds the state `pending`, the mode, the format, the counts
   and the report. No row holds a value. A second import replaces the pending one.
2. At the next launch, the session manager calls `prepare` of
   `app/core/src/pendingCookieImport.ts`. It moves the row from `pending` to
   `applying` in one transaction, so a second replica finds nothing to apply.
3. `app/core/src/cookieHandoff.ts` writes the payload to a file with mode 0600: in
   the private socket folder (mode 0700) on Linux and macOS, in `os.tmpdir()` on
   Windows. The engine host passes it in `--antidetect-cookie-import`.
4. The engine reads the file, deletes it, and writes the cookies before the first
   tab sends a request. `launch` answers the results in `cookieImport`.
5. The core deletes the file in a `finally` step. It reads the jar back, saves the
   report with state `applied`, and removes the keychain entry.
6. A launch that throws, or an engine that answers no `cookieImport`, puts the row
   back to `pending`.

A cancel and a profile delete (`app/core/src/profileRemoval.ts`) remove the rows
and the keychain entry. The core logs counts and reasons only, never a value.

A restore of a backup on another install queues the archived cookies as a pending
import with mode `replace` (`app/core/src/transfer/pendingCookieImport.ts`). That
row has no stored report, so the launch builds one from the payload.

## Downloads

The browser routes a download to its download manager, not to a renderer, so the network capture
never sees it. The engine installs one download manager delegate per launch
(`contracts/src/engine-ipc.md`, the Downloads section). A policy on the delegate decides where the
bytes go, the engine records each download, and the client reads the record and the bytes back over
the private IPC. The types are `contracts/src/engineDownloads.ts`.

### The policy

`setDownloadPolicy` arms the delegate for the session, or for one tab with the optional `tab`. A
later call replaces the policy.

| Policy | Where the bytes go | Record |
|---|---|---|
| `memory` | Process memory, up to `maxDownloadBytes` (64 MiB default, 256 MiB maximum). | Yes, with the bytes. |
| `save` | A file under the named `folder`. | Yes, with `savedPath`. |
| `default` | The profile's default folder, the stock shelf and the prompts. | No record. |

With nothing armed the delegate keeps the `default` behavior, and `readDownloads` tracks no such
download. A `memory` download over `maxDownloadBytes` interrupts with `download_too_large` and holds
no bytes. A `save` `folder` that fails the path guard of the file tools (`pathCheck.ts`) interrupts
with `path_refused` before any byte is written, and a write error interrupts with `save_failed`. The
browser flags some downloads as dangerous, such as an executable, and the delegate accepts a flagged
download and records the reason on `danger`; `acceptDanger: false` reverses this with
`download_dangerous`.

### The record ring and the body read

The engine keeps one `DownloadRecord` per download in a ring of the last 200
(`DOWNLOAD_LIMITS.recordRing`). A record carries the final `url`, `suggestedFilename`, `mimeType`,
`totalBytes`, `receivedBytes`, `state`, `proxyRule`, `savedPath`, `danger` and the times. `state`
goes from `started` to `receiving` to `complete`, or to `interrupted` or `canceled`, and the record
gets a new `seq` at each change, so a reader merges records by `downloadId`.

A download keeps the tab's identity. It takes the tab's proxy route, then the host's domain rule,
then the launch proxy, and it carries the tab's cookies for the URL's host. So a file behind a login
arrives as the signed-in browser gets it. `startDownload` fetches a URL that no page link points at:
the caller navigates the tab to the authenticated area first, then starts the download.

`readDownloads` returns the records in `seq` order with a `cursor` for the next call.
`readDownloadBody` streams one 4 MiB chunk at a time with `offset`, `size`, `totalSize` and `eof`.
While the download is `receiving`, the read returns the bytes held so far with `eof` false, and
`totalSize` grows with each read; `save` reads the file on disk and `memory` reads memory.
`waitForDownload` matches the first download that starts after the call against an optional `url`
glob, and `cancelDownload` stops a download and drops its body.

### The client and the agent surface

The MCP tools `read_downloads`, `start_download`, `save_download`, `wait_for_download`,
`read_download_body` and `cancel_download` map to these methods
(`contracts/src/mcpDownloadTools.ts`). The Python and the Node client reach the same methods
through a `Downloads` handle, `page.downloads()`, which mirrors the capture handle of
`page.capture()`. The client READMEs describe each member.

## The warm-up service

The warm-up service browses a new profile like a person for a few days, so the
profile gets history, cookies and a cache before first use. The contract is
`docs/specs/2026-11-22-profile-warmup.md`. The service runs inside the core
daemon (D1), in `app/core/src/warmup/`, with one concern per file.

| Part | File | Role |
|---|---|---|
| Plan, session and event stores | `planStore.ts`, `sessionStore.ts`, `eventStore.ts` | The tables `warmup_plans`, `warmup_sessions` and `warmup_events` of `contracts/db/app-schema.sql`. |
| Schedule | `schedule.ts` | Writes one session row per profile per day at plan creation. |
| Tick | `scheduler.ts` | Renews, recovers, misses and claims sessions every 30 s. |
| Gates | `gates.ts` | The checks before plan creation and before each session. |
| Session runner | `sessionRunner.ts` | Launches the profile, runs the browsing loop and stops the profile. |
| Robot | `browsingLoop.ts`, `robotTools.ts`, `linkRules.ts`, `cookieBanner.ts`, `search.ts`, `video.ts` | Picks the next action and calls the tools. |
| Site lists | `siteLists.ts`, `siteListStore.ts` | The built-in JSON lists of `app/core/warmup-sites/` and the user lists of `warmup_site_lists`. |
| Login wall count | `loginWallStore.ts` | The table `warmup_login_walls`: per list site host, the sessions in a row with a login wall. |
| Service | `warmupService.ts`, `planService.ts` | Builds the parts and serves the routes of `app/core/src/warmupRoutes.ts`. |

`buildCore.ts` builds the service with the session manager, the shared
`ToolDispatcher`, the proxy lease service, the proxy check and the self-test
store. `service.ts` starts the tick after the HTTP server listens. On stop, it
stops the tick before it stops the sessions. Each running warm-up session then
goes back to `due` with the rest of its budget, or `missed` by the 5-minute
rule of the tick.

### The tick and the claim

Every core runs a tick every 30 s (D2). The tick runs on every replica, and a
claim in one statement makes each session run on one core:

1. Renew the claim of each session that this core runs to now plus 90 s.
2. Mark a `running` session with an expired claim `interrupted`. It becomes
   `due` with the rest of its budget when 5 minutes or more of its window
   remain, else `missed`.
3. Mark a `due` session `missed` when its window ended.
4. Claim due sessions up to the free slots of the `warmupConcurrency` setting
   (1 to 4, default 2, per core) with
   `UPDATE warmup_sessions SET state = 'claimed', owner = ?, claim_expires_at = ? WHERE id = ? AND state = 'due'`.
   A core that changes zero rows lost the claim.
5. Delete events older than 30 days. Every replica may run the delete.

A due session of a profile that runs for the user or an agent waits for a later
tick (D13).

### The session

A session checks the gates, launches the profile through
`SessionManager.launch` with the plan display, and sets the dialog policy to
dismiss. It then runs the browsing loop until the budget is spent or a stop rule
fires. At the end it reads the cookie count and stops the profile through
`SessionManager.stop`. The stop calls the engine `close` first, so the cookies
stay. A session runs hidden by default (D9).

Each tool call goes through `ToolDispatcher.run` with the profile id, as the
HTTP tool route does. The robot opens no outside endpoint, so it needs no
`automation.allowAgents`.

### The tool allowlist

`robotTools.ts` is the only path from the robot to the engine (D7). Its guard
refuses every tool outside `ROBOT_TOOL_ALLOWLIST`, a `world` other than
`isolated`, an `evaluate` script other than the fixed robot scripts of
`linkRead.ts`, a script on any other tool, and a key other than `Enter`.

| The robot does | The robot never does |
|---|---|
| Reads the page with `snapshot`, `list_frames`, the load state tools and the fixed isolated-world link read. | Runs a script in the main world, `wait_for_function` or `locator_evaluate`. |
| Clicks an internal link with `click_at` at a point inside the link box. | Clicks an external link, an ad, a download, or an account, cart, checkout, subscribe or donate link. |
| Types a list search term into the search element, then presses `Enter`. | Types into any other element or submits another form. |
| Clicks a cookie banner button, a play button and a video link. | Signs in, signs up, posts, buys, grants a permission or touches a captcha. |

Warm-up adds no page signal (D14). A warm-up launch takes the hidden launch path
of the engine host, with no DevTools port, no extension and no
`--enable-automation`.

### The gates

The service checks the gates at plan creation and before each session.

| Gate | Passes when | Code |
|---|---|---|
| Proxy | The profile has a proxy, and its TOR option is off. | `no_proxy`, `tor_unsupported` |
| Exit | The proxy check reaches the exit. A provider or script proxy reads the lease country after the launch. | `proxy_failed` |
| Geography | The exit country, the locale country and the list country are equal. The global list is exempt. | `geo_mismatch` |
| List | A site list exists for the locale country. | `no_site_list` |
| Display | A hidden plan runs on a host with hidden display support. | `display_unavailable` |
| Self-test | The latest config-consistency check passes. Plan creation only. | `self_test_failed` |
| One plan | The profile is in no other active plan. Plan creation only. | `already_warming` |

`POST /api/warmup/check` answers one verdict per profile with the locale country
and the exit country. `POST /api/warmup/plans` is all or nothing: one failed
profile gives 422 `profiles_refused` with the verdicts, and no plan is saved.

### The stop rules

| Rule | Seen when | Session end |
|---|---|---|
| Captcha | A captcha frame, a Google `/sorry/` URL, or the title "Just a moment..." for 15 s | `stopped`, `captcha`. The profile pauses in the plan, and the stop event keeps a PNG screenshot. With solving on for the profile, the solver chain runs first (Captcha solvers below). |
| Login wall | A visible password input, or a redirect to an account path | The robot leaves the site. The third login wall ends the session as `stopped`, `login_wall`. |
| Proxy failure | A navigation error whose name starts with `ERR_PROXY_`, `ERR_TUNNEL_` or `ERR_SOCKS_`, `ERR_TIMED_OUT` on two hosts in a row, or no working lease | `failed`, `proxy_failed`. The next session stays scheduled. |
| Exit moved | A lease renewal reports another exit country | `stopped`, `geo_mismatch` |
| Navigation errors | Three failed navigations in a row for another reason | `failed`, `navigation_failed` |
| User | Stop, Show or a delete of the profile, or Stop on the plan | `stopped`, `stopped_by_user` |

The user always wins (D13). `POST /api/profiles/:id/stop` and `/show` end a
running warm-up session with `stopped_by_user`, then act as before. A delete of
the profile stops its session and ends its plan rows. `GET /api/profiles` adds
`warmup` to each summary: `null`, or `{planId, state, done, total, nextAt}`.

At the end of each session, the runner writes the list sites that gave a login
wall and the list sites that the robot reached with no wall. A wall adds 1 to the
count of the host, and a visit with no wall sets it to 0. The count lives in
`warmup_login_walls`, because events go after 30 days. `GET /api/warmup/site-lists`
gives each list `loginWalls`: `[{url, sessions}]` for each entry at 3 sessions
or more. The "Warm-up sites" section of Settings shows a warning for each one.
## Captcha solvers

The core detects a captcha on a running profile and runs an ordered chain of
solvers on it. The contract is `docs/specs/2026-12-02-captcha-solvers.md`, and
`docs/specs/2026-12-14-captcha-puzzle-mode.md` adds puzzle mode. The code lives
in `app/core/src/solvers/`, one concern per file. Solving is on by default, and
the built-in solver needs no key (D1).

| Part | File | Role |
|---|---|---|
| Watcher | `watcher.ts` | One watcher per running profile with the automation endpoint and solving on. It reads each tab every 2 s. |
| Detector | `detect/detector.ts`, `detect/frameScan.ts`, `detect/frameSignals.ts`, `detect/recipes.ts` | Finds the challenges of a tab: kind, site key, widget options and frame. The site recipes name the image text captchas. |
| Runs | `solverRuns.ts` | One run per tab at a time: the setting gates, the delay before solving, the check that the challenge is still there, and the 10-minute page pause after a failure. |
| Chain | `chain.ts` | Walks the chain entries in the operator's order, gives each its attempts, and records every try in `solver_events` with the entry's mode. |
| Built-in solver | `solve/builtin.ts`, `solve/humanSteps.ts` | Waits for a Turnstile to pass alone, else clicks the Turnstile or reCAPTCHA v2 checkbox once with in-engine human input. |
| Provider registry | `providers/registry.ts` | One entry per createTask provider: base URL, task type names per kind, proxy format, Turnstile option fields, poll interval and prices. |
| Provider adapter | `providers/createTaskAdapter.ts`, `providers/taskBuilder.ts`, `providers/postJson.ts`, `providers/providerSolver.ts` | `createTask`, `getTaskResult` and `getBalance` for every entry, and the error rules of spec 2.5. |
| Delivery | `solve/delivery.ts`, `solve/success.ts` | Puts a provider answer on the page and runs the success check of its kind. |
| Puzzle entries | `puzzle/puzzleSolvers.ts`, `serviceState.ts` | Pairs a widget driver with the answer source of one service. Both entries of a service share its key and its marks. |
| reCAPTCHA grid driver | `puzzle/recaptchaDriver.ts`, `puzzle/gridRead.ts`, `puzzle/gridReadScript.ts`, `puzzle/recaptchaFrames.ts`, `puzzle/gridAsk.ts` | Reads the grid frame, asks the answer source, clicks the tiles and Verify, and reads the verdict. |
| hCaptcha driver | `vision/roundDriver.ts`, `vision/hcaptchaFrames.ts`, `puzzle/hcaptchaPoints.ts` | Runs the hCaptcha rounds with a vision answer or with the click points of a service. |
| Answer sources | `vision/visionGridSource.ts`, `vision/gridAnswer.ts`, `providers/puzzleSources.ts`, `providers/capsolverLabels.ts` | Answer a grid ask with tiles, or a coordinate ask with points. |
| Stores | `solverSettingsStore.ts`, `solverKeys.ts`, `solverEventsStore.ts` | The settings row `solvers`, the keys `solver-key/<provider id>` of the secret store, and the table `solver_events`. |
| Service | `solverService.ts` | Builds the parts and serves the routes, the agent tools and the warm-up. |
| Routes | `app/core/src/solverRoutes.ts` | `/api/solvers`, `/api/solver-keys/:provider`, the provider test and the events read. |

### The watcher and the input lane

A watcher starts when a session starts with a live automation endpoint and
solving is on for the profile. Solving is on when the profile's
`solver_mode` is `on`, or `inherit` with the master switch on. A session with
`NO_AUTOMATION_ENDPOINT` gets no watcher, and `GET /api/solvers` lists it in
`noEndpointProfileIds`. The engine sends no push events, so the watcher reads
`listFrames` of each tab every 2 s. The watcher and the warm-up read one list
of captcha origins, `CAPTCHA_ORIGINS` of `app/core/src/warmup/pageChecks.ts`.

Each solver try runs on the tab lane of the shared `ToolDispatcher`
(`runOnTab`), the lane that agent tools use. An agent gesture and a watcher
gesture on one tab therefore never interleave (D9). The watcher does not act on
a sync follower while the synchronizer drives it.

The engine sessions are children of one core process. The watchers and the
runs in flight are therefore process state, and each core watches only its own
sessions.

### The chain and the provider registry

For one challenge, the chain skips a solver that is off, lacks the kind, lacks
a key, or is a paid solver past the daily cap of paid solves. Each usable
solver gets "Attempts per solver" tries, while the challenge total stays under
"Attempts per captcha". A provider error picks the next step: a refused key or
a zero balance marks the provider unavailable until the key changes or a Test
passes. A captcha that fails every attempt starts a pause of that page (10
minutes by default).

Every provider of version 1 (CapSolver, Capzy, 2Captcha and Anti-Captcha)
speaks the createTask protocol. One adapter serves them all, and a provider is
one entry of `providers/registry.ts`. A provider with the same protocol is one
more entry. A provider with another protocol is one adapter file with the same
three operations: create, result and balance.

Provider requests go from core directly to the provider, never through the
profile's proxy, with a 15 s timeout per HTTP request. The adapter reads the
key for each task from the secret store. No log line, route answer or event row
holds a key, a token or a proxy password.

### Chain entries and puzzle mode

A chain entry is a solver id and a mode. In `token` mode a service solves the
captcha on its own machine and returns a token. In `puzzle` mode the profile's
browser opens the puzzle and clicks it, and the solver only answers. Built-in
and the vision solvers have a puzzle entry only. CapSolver, 2Captcha and
Anti-Captcha have both entries, and Capzy has a token entry only. The default
chain lists every puzzle entry before the first token entry.

A puzzle entry runs one widget driver with one answer source. The reCAPTCHA
grid driver reads the tiles, the prompt and the Verify button in the grid frame.
It clicks tile centers and asks again for each replaced tile. The hCaptcha
driver runs the rounds of the vision solvers, or clicks the points of a
coordinate service and then the submit button.

| Answer source | reCAPTCHA grid | hCaptcha round |
|---|---|---|
| Claude vision, OpenAI vision | Tile numbers from one picture | Click points from the two-shot schema |
| CapSolver | `ReCaptchaV2Classification` | None |
| 2Captcha | `GridTask` | `CoordinatesTask` |
| Anti-Captcha | `ImageToCoordinatesTask`, each point mapped to its tile | `ImageToCoordinatesTask` |

The round picture is an engine screenshot. No page script reads, fetches or
draws the picture. A puzzle try writes one `solver_events` row with the summed
cost of its asks, so the daily cap counts it once. A stored chain from before
modes reads with each new puzzle entry right before its service's token entry.

### What a provider receives

| Data | Sent when |
|---|---|
| The page URL and the site key or Arkose public key | Every provider task. |
| The widget options: Turnstile action and cdata, the invisible and Enterprise flags of reCAPTCHA, the Arkose subdomain and blob | When the page has them. |
| The captcha image, base64 | An image text captcha. |
| The round picture, an engine screenshot of the reCAPTCHA tile table or the hCaptcha frame, with the prompt or instruction text | A puzzle entry of that service asks for an answer. |
| The proxy host, port, login and password, and the profile's user agent | "Solve through the profile's proxy" is on, the provider has a proxy task for the kind, and the route of the page has one fixed upstream proxy (plain HTTP or SOCKS5). The route is the domain rule of the host, the rule of the tab, or the launch proxy. |
| Cookies | Never. |

The built-in solver sends nothing out. It only clicks in the page. The excluded
sites setting keeps a host away from every solver, and a kind that is off is
only logged.

### Agents and the warm-up

The agent tools `captcha_state` and `solve_captcha` reach the service through
the `captcha` option of `createToolDispatcher`. The dispatcher resolves the
profile and the tab, then calls the service outside the tab lane, because each
try takes that lane itself. `solve_captcha` runs the chain once with the app's
attempt settings, also when automatic solving is off, and its result names the
`mode` of the entry that ran. `captcha_state` lists the usable entries of each
challenge in `covering`. A sync follower refuses it with `sync_active`. The Python client calls both tools as
`page.captcha_state()` and `page.solve_captcha(timeout_ms=...)`.

With solving on for the profile, the warm-up captcha stop rule asks the chain
first. On `solved` the session goes on. On any other outcome the rule stops the
session and pauses the profile in its plan, as before (D11).

## The window synchronizer

A person acts in one leader window, and the core repeats each action in every
follower profile (`docs/specs/2026-11-22-window-synchronizer.md`). The run lives
in `app/core/src/sync/`, one concern per file.

| File | Concern |
|---|---|
| `syncService.ts` | The one sync of the core: start, pause, resume, stop, add and drop, the follower controls, Send text and the session hooks. |
| `syncRefusals.ts` | The refusal codes of spec 2.12, checked before any engine call. |
| `syncSetupStore.ts` | The settings row `syncSetup`: the last leader, followers, delay range and launch display. |
| `syncRoutes.ts` | The `/api/sync` routes and their body and answer shapes. |
| `syncPicture.ts` | The follower picture: a `screenshot` scaled to 320 px wide at most. |
| `leaderReader.ts`, `actionBuilder.ts` | The `readInputEvents` loop and the events-to-actions table of spec 2.5. |
| `followerRunner.ts`, `followerChecks.ts`, `targetLocators.ts` | Per follower: the queue, the delay, the target match, the replay and the page check. |
| `dialogWatch.ts`, `textVariants.ts`, `windowArrange.ts`, `kwinPlacement.ts` | The dialog outcome check, Send text variants and the window layout. |

### The data flow

1. `POST /api/sync` runs the refusals, launches each stopped follower (hidden by
   default), and probes each engine with `getWindowBounds`. An engine that answers
   `unknown_method` refuses with `engine_unsupported`.
2. The service calls `startInputCapture` on the leader, opens the leader's active
   tab URL in each follower's first tab, and sets `setDialogPolicy` `accept` on
   each follower tab.
3. The leader reader waits on `readInputEvents` with `waitMs` 25,000. The action
   builder turns the events into actions.
4. The service puts each action into the queue of every follower runner. Each
   runner waits its own random delay, finds the target, replays the action with
   its own random source, and checks the result. A paused sync drops each action.
5. The dialog watch reads `readDialogs` of the leader and the followers every
   2 s. The same tick checks that each member session still runs.
6. Stop calls `stopInputCapture`, clears every queue and sets the dialog policy
   of each follower tab back to `show`. Every profile keeps running.

The run state is process memory, like the session map, because the engines are
child processes of this core. The tool dispatcher asks `guardInput` before each
input tool, so an agent input tool on a sync profile fails with `sync_active`
(409). `ProfileSummary.sync` gives the tile its Leader or Follower chip. A leader
session that ends, by a stop, a crash or a closed window, ends the sync with
`leader_stopped`. A follower session that ends makes that follower `error` with
`session_stopped`. A follower that `POST /api/profiles/:id/show` restarts visible
stays in the sync after its page check. The log line of an action holds its kind
and status, never typed text or a target descriptor.

## Batches

A bulk action runs as one batch job in the core (bulk-actions spec 2.2 to 2.5). The job
runs in the core process, because that process owns the engine processes. The state
lives in the `batches` and `batch_items` tables, so every reader sees the same rows.

### The routes

| Route | Reply |
|---|---|
| `POST /api/batches` with `{action, profileIds?, params?}` | 201 with the `BatchDto` |
| `GET /api/batches`, query `state=active` or none | The batches, newest first, with no items |
| `GET /api/batches/:id` | The `BatchDto` with every item, or 404 `no_such_batch` |
| `POST /api/batches/:id/cancel` | The `BatchDto`; an ended batch answers 200 as it is |
| `POST /api/profiles/csv/preview` with `{csv}` | The CSV preview; it writes nothing |

`app/core/src/batchRoutes.ts` holds the routes. A planner per action checks the whole
request and refuses before any write: more than 1000 profile ids is 413 `too_many_items`,
an empty list is 422 `no_profiles`, and an unknown action or bad params is 422
`invalid_params`. The two CSV routes take a body of 4 MiB, so a CSV over 2 MiB reaches the
413 `csv_too_large` check. Each item calls the `CoreApi` method of the single route, so an
item ends with the code of that route. A bulk delete therefore moves the profiles to the trash.

A CSV create row writes its `tags` and `start_pages` cells through `organisationPort.ts`. Its
`cookies_file` cell goes through `cookieImportPort.ts` to the cookie file service, which
queues the import for the first launch. A failure at any step removes the new profile with its
proxy row, its cookie import and its user-data-dir.

### Item and batch states

| Item state | Meaning |
|---|---|
| `queued` | Not started. |
| `running` | In flight. |
| `done` | The action succeeded. |
| `failed` | The action failed; `code` and `message` say why. |
| `skipped` | Not run: `already_running`, `in_other_batch`, `low_memory`, `display_unavailable`, `invalid_row` or `not_found` (restore only). |
| `cancelled` | Not run, because of a cancel. |
| `interrupted` | Queued or in flight when the core stopped. |

A batch is `running`, `cancelling`, `finished`, `cancelled` or `interrupted`. A cancel
starts no new item. Items in flight finish, and queued items become `cancelled`.

### Limits

| Limit | Value |
|---|---|
| Items per batch | 1000 |
| CSV text | 2 MiB |
| Launches in flight | `bulkLaunchConcurrency` of `AppSettings`, default 2, range 1 to 6, shared by every `launch` and `restore` batch |
| Stops in flight | 8 |
| Every other action | 1 at a time |

Before each launch item, `app/core/src/memoryGuard.ts` reads `MemAvailable` of
`/proc/meminfo` on Linux and `os.freemem()` elsewhere. Below 1.5 GiB the item fails
`low_memory`, and the queued items are `skipped` with that code. A `display_unavailable`
failure skips the queued items in the same way. A profile in a queued or running item of
an open batch is `skipped` with `in_other_batch` in a new batch. A tile launch and a
single API call never wait for a batch slot.

### The restart rule

At start, before the HTTP server listens, the core sets each `queued` or `running` item
of a `running` or `cancelling` batch to `interrupted`, and that batch to `interrupted`.
It resumes nothing and starts no engine. A stopping core writes no batch row after the
stop. Each batch start and end deletes the ended batches beyond the 20 newest.

No batch row holds CSV text, a proxy line, a username or a password. The store drops the
`csv`, `lines` and `line` keys and every key that names a password or a username before
it writes `params_json`. An item names its proxy as `type host:port`.

## Stop all and the restore set

One route stops every running profile, and the core keeps the set of profiles that a
person launched, so one click starts them again
(`docs/specs/archive/2026-12-15-stop-all-restore-running.md`).

### The routes

| Route | Reply |
|---|---|
| `POST /api/running/stop`, no body | 202 `{batchId, saved}`. 409 `nothing_running` when no profile runs or launches. |
| `GET /api/restore-set` | 200 `{savedAt, cause, profiles: [{id, name, display}]}`, or 200 `null`. |
| `POST /api/restore-set/launch`, no body | 202 `{batchId}`. 409 `no_restore_set` when no set exists. |
| `DELETE /api/restore-set` | 204. A missing set is no error. |

`app/core/src/restoreSetRoutes.ts` holds the routes, and `restoreSetService.ts` the steps.
Stop all saves the restore set with cause `stop_all`, cancels each active `launch` and
`restore` batch, and starts one `stop` batch on the running and launching profiles. A stop
item waits for a launch in flight to end, then stops the profile. `saved` counts the rows
of the new set. When no running profile has a row, the old set stays and `saved` is 0.

`GET /api/restore-set` leaves out a profile that is deleted or in the trash. A set with no
live profile reads `null`. `cause` is `stop_all` or `core_stop`.

### The running record

The `running_profiles` table holds one row per running profile that a person launched,
with its display. `app/core/src/runningRecordStore.ts` owns it and the `restore_set` table.

| Event | `running_profiles` |
|---|---|
| A launch with the `ui` origin ends with a running engine | Upsert the row. |
| Show of a hidden profile with the `ui` origin | The stop deletes the row, and the visible launch writes it again. |
| A stop, with any reason, or an engine exit | Delete the row. |
| A core stop | Keep every row. |
| A core start | Copy the rows to `restore_set` with cause `core_stop`, then delete them, in one transaction. No row keeps the old set. |

The origin is `ui` when the request has `x-antidetect-via: ui` and no `Authorization`
header. The launch route, the show route and `POST /api/batches` read it. A launch batch
keeps it as `origin` in its params. An MCP tool, an agent token, a client with no header
and a warm-up launch get no origin and write no row. An ephemeral profile writes no row.

### The restore batch

`POST /api/restore-set/launch` starts one batch with action `restore`. Its params are
`{profiles: [{id, display}], origin}`, in launch order. The core deletes the set in the
transaction that creates the batch. Each item calls `CoreApi.launchProfile` with its own
display and opens no start page. A profile that runs or launches is `skipped` with
`already_running`, and a deleted or trashed profile is `skipped` with `not_found`.

A restore batch takes the launch slots and the memory guard of a launch batch. Retry
failed sends `POST /api/batches` with action `restore`, the failed ids and the same
params, so each item keeps its display.

## The one-window mode

The setting `windowMode` chooses `separate`, the default, or `one-window`
(`docs/specs/2026-12-17-one-window-in-engine.md`). In `one-window`, the running visible
profiles form one group. Each profile still runs its own engine process, and each engine
window shows the profile bar inside it. One member window is on the desktop at a time, so the
desktop sees one normal window with one taskbar entry.

| Part | Role |
|---|---|
| Core bar service (`app/core/src/profileBar/`) | Keeps the member order, the active member and whether the group is shown, in process memory, because they describe this core's own engines. It runs the switch, reads the event ring of each engine and serves `GET /api/profile-bar`. |
| Bar page (`app/ui/src/profileBar/`) | The page at `/profile-bar?host=<profile id>`. It polls `GET /api/profile-bar` and draws the tabs. The menus and the hover card load `/profile-bar/pop` in a bubble of the engine. |
| Engine | `setOneWindow` adds the bar view on the dock side of each normal window and gives every window one app id: on Linux one per group size, with a desktop entry and a count icon that the core writes, else `antidetect-lw-profiles`. `setDesktopPresence` takes the engine off the desktop and back. `getWindowBounds`, `setWindowBounds` and `activateWindow` carry a switch. `readProfileBarKeys` reports the switch keys and the window events (`contracts/src/engine-ipc.md`). |
| Desktop shell | Long-polls `GET /api/shell/requests` and brings the home screen to the front on a `showMain` request. The tray item Show profiles posts `POST /api/profile-bar/show`. |

### The bar view

The core sends `setOneWindow` with `barUrl`, `dock` and `appId` to each member engine. The
engine shows `barUrl` in a web view beside the page: 40 px high at the bottom or the top, 200 px
wide at the left or the right (`profileBarDock` of `/api/settings`, default `bottom`). The view
runs in an off-the-record profile of its own, with no extension and no proxy, and it is no CDP
target. A page of the profile reads `outerWidth`, `outerHeight`, `screenX` and `screenY` without
the bar. On Linux every member window draws Chrome's classic frame, so all members look the same.

The bar page talks to its engine with `window.open` on its own origin. `/__antidetect-engine/pop`
opens the bubble of a menu or the hover card, `/__antidetect-engine/pop-close` closes it, and
`/__antidetect-engine/show-main` asks for the home screen. The engine opens no window for these
paths.

### One member on the desktop

The active member is on the desktop while the group shows. Every other member is off it through
`setDesktopPresence`, and its pages keep drawing, so an agent keeps working in a profile behind.
A window that a member opens while off the desktop starts off the desktop. When the group forms
or a member joins (a mode change, a launch, the end of a window sync, the start of the core
service), the core reads `onDesktop` from each `setOneWindow` answer. It then keeps exactly one
member on the desktop: the active one, else the first in tab order, or none while the group is
hidden. The core does not reattach the engines that ran before its own restart.

A switch starts from a tab click, a switch key, the launch menu or the running badge of the home
screen. The core runs these steps:

1. `getWindowBounds` on the old member: `restoredBounds` and `state`.
2. `setWindowBounds` with the same bounds and state on the new member.
3. `setDesktopPresence` `onDesktop: true` on the new member, then `activateWindow` with the
   activation token of the input.
4. `setDesktopPresence` `onDesktop: false` on the old member.

The token comes from the engine that took the input: a switch key or a `barInput` event of the
bar view carries `activationToken`. A switch from the home screen uses the token that the shell
posts to `POST /api/profile-bar/activation-token`. With no token, `activateWindow` asks with the
engine's own last input serial. On a native Wayland engine the desktop picks the place of the
shown window (`positioned: false`).

### Window controls

Minimize, maximize, move and resize are the window's own controls, and the desktop keeps that
state. The core reads it only at a switch.

| Event | Effect |
|---|---|
| `windowClose`: the close button, `Alt+F4`, `Ctrl+Shift+W` or a close of the last tab | The engine keeps the window. The core takes every member off the desktop, and the group is hidden. No profile stops. |
| Show profiles, or the running badge of a member | The active member, or the clicked one, comes back on the desktop and takes the front. |
| `exiting`: Exit of the browser menu | That profile stops. The tab to its left becomes active and takes the `restoredBounds` and `state` of the event. |
| `showMain` | The core queues a `ShellRequest` `{kind: "showMain", token}`. The shell takes it from `GET /api/shell/requests?waitMs=` (25000 at most) and shows the home screen. |

Agents keep the hidden display: a hidden session gets no tab. A visible agent launch starts with
`--antidetect-off-desktop` and joins as a tab behind the active one. `show_profile` adds a tab
behind, `hide_profile` removes the tab, and no agent call switches the group. A profile in a
running window sync stays a separate window. A profile whose engine answers `unknown_method` to
`setOneWindow` stays a separate window too, and the right menu of the bar lists it under
"Needs a newer engine".

## Profile backup and transfer

One encrypted file holds a whole profile
(`docs/specs/2026-11-22-profile-backup-transfer.md`). A manual export writes an
`.adprofile` file, and a scheduled or manual backup writes an `.adbackup` file.
Both use archive format 2 and differ in the key kind only.

### Archive format 2

The plaintext is a pax tar, compressed with gzip level 1 (spec 2.2, D1). The
entries come in a fixed order, so a preview reads the head of the file only.

| Entry | Content |
|---|---|
| `manifest.json` | The profile row, the options, the group, the proxy, the device configs, the counts, the source install id and the engine version. At most 4 MiB. |
| `secrets.json` | The proxy password and the named secrets. Present only when the profile has one. |
| `cookies.json` | Every cookie in plaintext, in the cookie-import-export JSON format. |
| `user-data/<path>` | Each kept file of the user-data-dir. One list in `app/profiles/src/archive/exclusions.ts` holds the left-out rules. |
| `checksums.json` | The SHA-256 and size of each `user-data/` entry, `cookies.json` and `secrets.json`. |

The file opens with a plain header: the magic `ADVPPROF`, the format version,
the key kind, the scrypt cost, a salt, a key id and a nonce prefix (spec 2.3).
AES-256-GCM chunks of 1 MiB plaintext follow. Each nonce holds the chunk counter
and a last-chunk flag, and the header is the associated data of every chunk.
A wrong key fails chunk 0 with `wrong_passphrase`. A changed, cut or reordered
file fails with `archive_damaged`.

### The two key kinds

| Key kind | Source | Where it lives |
|---|---|---|
| Passphrase | The person types it at export, 12 characters or more. scrypt N 2^17, r 8, p 1. | Nowhere. The export job holds it in memory only. No row and no log line holds it. |
| Backup key | 32 random bytes, made at the first backup or recovery key request. | The keychain, under `backup/key`. |

`POST /api/backups/recovery-key` shows the backup key as a recovery key in
Crockford base32. A backup opens on the same install with no prompt. On another
install, the import form takes the recovery key in place of a passphrase.

### Jobs and the profile hold

Export and backup run as rows in `transfer_jobs` with byte progress (spec 2.13,
D12). The UI reads `GET /api/transfer-jobs/:id`. A running row is the hold mark
that every core process reads, so a launch during a job answers 409
`profile_busy` with the operation (D9). `ProfileSummary.busyOperation` carries
the operation to the tile. A core start marks a running row of a stopped core
`failed` with error `interrupted`, and removes its `.partial` file. It also
removes each restore staging folder that a stopped core left.

Import is one multipart request (`app/core/src/importMultipart.ts`). The key
fields come before the `file` part, and the file streams into the restore with
no copy on disk. A preview sends the first 8 MiB of the file only. A restore
extracts into a staging folder, checks every checksum, writes the rows in one
transaction, and then renames the folder into place (D11).

### Transferred devices

The archive carries the bound device config and the preset config (spec 2.7,
D6). A target that holds the same id in `devices.db` or the shipped catalog uses
its own copy. A target that lacks the id stores the archived copy in the app
table `transferred_devices`. `withTransferredDevices` wraps the device resolver,
so launch, the editor and the self-test resolve the id after `devices.db` and the
catalog. A transferred device stays out of the device list and the random pool.

### The backup schedule

Settings hold `backupsEnabled`, `backupIntervalHours` (6, 12, 24 or 168),
`backupKeep` (1 to 50) and `backupFolder` (spec 2.14, D13). Every core process
runs a tick each 60 seconds. A due profile gets a claim row in `backup_slots`,
keyed by the profile id and the slot number. The insert that wins runs the
backup, so each slot runs once with any number of core processes. A profile with
no launch since its newest backup is skipped. A profile that runs when its
backup is due backs up after its stop. Each file goes to
`<backupFolder>/<profile id>/<UTC time>.adbackup` with a row in
`profile_backups`, and the oldest files past `backupKeep` go.

## Team sharing

A team shares profiles between users and machines. The design is in
`docs/specs/2026-11-22-team-sharing.md`. Self-hosting is in `docs/team-server.md`.
A core with no team stays in the team state `off` and works as before.

### The team server

The team server is the workspace package `app/team-server`: Node 22, TypeScript
and Fastify (D1). It serves JSON routes under `/v1`. The core and the server
share the wire types of `contracts/src/teamApi.ts` and the role table of
`contracts/src/teamPermissions.ts`.

The server holds no state in process memory. Every request reads and writes
PostgreSQL, so two replicas behind one load balancer give the same answers.
Archive bytes go between the core and the S3-compatible object store through
presigned URLs and never pass through a server process.

| Part | Holds |
|---|---|
| PostgreSQL | Users, sessions, invites, machines, groups and grants, key wraps, the recovery bundle, profiles, revisions, run locks, agent tokens and activity events. |
| Object store | One encrypted archive per profile revision, in the bucket `antidetect-profiles`. |

Scheduled jobs run on one replica at a time. Each replica wakes every 10
minutes and calls `pg_try_advisory_lock`. Only the replica that gets the lock
prunes revisions to the newest 10, deletes pending uploads older than 24 hours,
deletes events older than 365 days and purges profiles deleted 30 days ago.

The local core stays bound to `127.0.0.1` (D2). Only the core talks to the
server. The UI and the agents talk to the local core as before, and the core
enforces the run lock on every launch path.

### Roles and agent tokens

The roles are `owner`, `admin`, `member` and `viewer` (D4). Owner and admin
act in every group. A member or a viewer acts only in a granted group, at the
lower of the team role and the grant. `canDo` encodes the table of spec 2.5.
The server enforces it, and the core runs the same check so the UI greys out a
refused action.

An agent token is `avp_<id>_<secret>` and acts as its creator with a capped
role and group list (`capSubject`). The core checks a token through
`POST /v1/tokens/introspect` and caches the answer for 10 minutes, or 24 hours
while offline. A loopback request with no token acts as the signed-in user. A
request on any other address with no valid token gets 401.

### The run lock

A team profile runs on one machine at a time (D8, D9, D10). The lock is a row of
`run_locks` with a lock lease of 150 s, a heartbeat every 30 s and a fence
number. Each acquire raises the fence, so an upload from an earlier session
cannot commit.

| Constant | Value | Source |
|---|---|---|
| Lock lease | 150 s after the last heartbeat the server processed | `TEAM_LOCK_LEASE_SECONDS` |
| Heartbeat | 30 s | `TEAM_HEARTBEAT_SECONDS` |
| Holder self-stop | 120 s after the last heartbeat answer | `TEAM_SELF_STOP_SECONDS` |
| Server call timeout | 10 s | `TEAM_CALL_TIMEOUT_SECONDS` |
| Takeover wait | 180 s at most | `TEAM_TAKEOVER_WAIT_SECONDS` |

The lock covers the session and its upload. The core takes it before the
download and releases it after the upload commits. A holder with no heartbeat
answer for 120 s stops its engine and keeps its data as `upload_pending`. That
ends at least 20 s before the lease can pass to another machine.

A takeover of a live lock asks the holder to stop and upload. After the lease
expires, an admin or the same user may take the stale lock with no upload. At
start, the core reads `team_sessions` and closes every engine of a team profile
that an earlier core process left running, before it serves `/api`.

A checkout (phase 4) is a lock of kind `checkout` for 1 to 7 days. The profile
then launches on its machine with no server call until check-in.

### The key model

Profile data, profile records and group names are end-to-end encrypted with a
256-bit key per group and version (D6, D7). The server stores ids, sizes, times
and lock state in clear, and nothing else it could read.

| Key | Where it lives |
|---|---|
| Machine key | An X25519 key pair per machine. The private key is the core keychain entry `team/machine-key`. |
| Group key | Wrapped to each approved machine of a user who may read the group: ephemeral X25519, HKDF-SHA256, AES-256-GCM. |
| Recovery key | A key pair whose private key is sealed with a 26-character recovery code. Every group key is also wrapped to it. |

A new machine waits in `pending_approval` until an admin, or the same user on an
approved machine, approves it. Both cores show the same 6-group fingerprint of
the new key. The approving core then wraps each group key the user may read.
Revoking a machine or removing a user deletes the wraps and marks each affected
group `rotation_due`. The next online admin core makes key version N+1.

### The sync path

A team profile keeps its local profile id as its team id on every machine
(D17). The local table `team_profiles` holds the group, the local revision, the
record version, the sync state and the highest head and record version the core
has seen. The core refuses a lower value from the server, so a server cannot
roll a profile back without notice.

1. Share packs the user-data-dir as archive format 2 of `profile-backup-transfer`
   with the backup key kind and commits it as revision 1. The key is
   `archiveKey(groupKey, profileId, rev)` (HKDF-SHA256), so an archive opens only
   as its own profile and revision. `app/core/src/team/teamArchive.ts` is the one
   adapter over the sibling archive job.
2. Before a launch, when the local revision is behind the head, the core
   downloads the head, checks its sha256, extracts it into a new folder, then
   swaps the folder in. On another install the sibling rule applies: the cookie
   and password files go, the plaintext cookie list waits as a pending cookie
   import, and the launch answer reports `passwordsLeftBehind` and
   `cookiesQueued`. A device the machine lacks goes to `transferred_devices`.
3. After the engine exits, the core holds the profile, packs and uploads a new
   revision on top of the head with its fence, commits it, then releases the lock.
4. A failed upload stays `upload_pending` and retries every 60 s.

A commit whose parent is not the head answers 409 `stale_parent`, and the
profile goes to `conflict`. The user keeps the server copy or keeps theirs; no
merge exists (D11). A settings edit sends its record version and gets 409
`record_changed` when another edit came first. Offline, a team profile cannot
launch or change settings unless it is checked out (D13).

The core polls `GET /v1/profiles?since=<cursor>` every 10 s while online and
keeps the answer in `team_cache` for offline display.

### The activity outbox

Every team action writes one event to `activity_outbox` in `app.db`, in the same
transaction as the local change it records (D14). The core sends unsent events
in batches to `POST /v1/events`. The event id is a core UUID, so a resend counts
as a duplicate and never as a second event.

An event carries the core time `at`, and the server adds `received_at`. The UI
shows both times when they differ by more than 120 s. The server has no route
that changes or deletes an event. Only the retention job deletes events older
than 365 days.
