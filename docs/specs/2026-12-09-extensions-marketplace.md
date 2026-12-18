# Extensions marketplace

Date: 2026-12-09
Status: draft

Status note, 2026-12-14: [Agent automation of extensions](2026-12-14-extension-automation.md) unloads an extension that leaves the launch set of a running profile at once.

The Extensions screen starts empty. To add an extension, the user finds its Chrome Web Store page
in another browser, copies the link and pastes it into a dialog. Some link forms are refused, a
network failure shows "internal error", and the preview shows a letter where the icon belongs. An
added extension reaches a running profile only after a restart. This spec delivers:

1. **Popular extensions at once.** The Extensions screen shows a grid of popular extensions with
   icon, name and description before the user types anything.
2. **Store search.** A search field finds any Chrome Web Store extension by name. A pasted link or
   id works in the same field.
3. **Icons that load.** Store cards, the install preview, the library rows and the editor rows
   each show the real icon. The core fetches and caches store icons.
4. **Install in one dialog.** Install downloads and verifies the package, shows its permissions and
   asks which groups get it. One confirmation adds it to the library and to those groups.
5. **Install into running profiles.** A running profile whose set gains an extension loads it at
   once, with no restart.
6. **New profiles of a group get its extensions.** A profile created from a group lands in that
   group and loads the group's extensions at its first launch.

## 1. Scope and current behavior

### 1.1 What the user asked

The owner asked for these changes:

- The Extensions screen shows popular extensions at once.
- The user can search the store and pick an extension there.
- Icons load.
- Today the user searches for the store page elsewhere and pastes the link, and the paste does not
  always work.
- An added extension installs in running profiles.
- Each new profile of a group starts with the group's extensions.

The owner asked for an analysis and a spec first, then a build end to end by agents.

### 1.2 Acting accounts

The local core service acts for the one desktop user. The store search, the store icons and the
package download call Google's public Chrome Web Store with no account, over the machine's direct
connection. The live cases in 3.4 download public extensions and create no wallet, no vault and no
account. A live case is not permission to use a real account.

### 1.3 Current implementation (before this spec)

| Area | Implemented | Gap |
|---|---|---|
| Extensions screen | `app/ui/src/screens/Extensions.tsx` lists the library rows. The Add dialog (`extensions/AddExtensionDialog.tsx`) has the tabs Web Store, .crx file and Folder. | No popular list and no search. The user needs the store link from another browser. |
| Store link parsing | `app/core/src/storeRef.ts` accepts `https://chromewebstore.google.com/detail/<slug>/<id>`, the old `chrome.google.com/webstore` form and a bare id. | A link without the slug is refused (`storeRef.test.ts` checks that). The store itself serves `/detail/<id>`. |
| Store download | `app/core/src/webStoreClient.ts` calls `clients2.google.com/service/update2/crx` with `prodversion` of the newest engine. It accepts HTTP 200 only. | No timeout. A DNS, TLS or connection error becomes `{"message":"internal error"}`. HTTP 204, the store's answer for "no version for this Chrome", shows as "HTTP 204". |
| Error texts | `codeText` in `app/ui/src/api/client.ts` maps error codes to user text. | No case for `invalid_input` or `web_store_failed`, so the raw server message shows. |
| Icons | The core serves the manifest icon of a library entry at `GET /api/extensions/:id/icon`. `ExtensionIcon` falls back to the first letter. | The install preview and the editor rows pass `hasIcon={false}` and always show a letter. No store icon exists before the download. |
| Store listing data | None. Only the update service is called. | No name, icon, description or user count for an extension that is not in the library. |
| Group extensions | `group_extensions` rows are read at each launch: `launchSet` = group rows plus profile `on` rows minus profile `off` rows. A profile in a group loads the group's extensions with no copy step. | The Add flow ends in the library. Assign is a second dialog on the row. |
| New profile and its group | `profileStore` puts a new profile in `input.groupId`, else in the default group. | The New profile action passes no group, so a profile made while another group is selected lands in the default group. |
| Running profile | `sessionManager` passes the launch set as `--load-extension` at launch. The editor offers Restart. | No path loads an extension into a running engine. Profile-extensions D4 rejected it. |
| Engine IPC | `contracts/src/engine-ipc.md` lists the methods. Extensions travel only on the command line. | No method loads an extension. |

On 2026-12-09 a request to `https://chromewebstore.google.com/search/metamask?hl=en` with a
desktop Chrome user agent returned HTTP 200 and 615295 bytes. The page holds one array per result
with the id, the icon URL on `lh3.googleusercontent.com`, the name, the rating, the rating count
and the description. A request to `/detail/<id>` returned HTTP 200 with the icon in the
`og:image` meta tag.

### 1.4 Related specs

This spec continues [Per-profile extensions](2026-11-22-profile-extensions.md) and
[Default group](2026-11-23-default-group.md).

| Earlier row | Change in this spec |
|---|---|
| Profile-extensions D4, "A change applies at the next launch" | An extension that enters the launch set of a running profile loads at once (D6). An extension that leaves the set still leaves at the next launch. |
| Profile-extensions D4, rejected option "Hot loading into a running browser through an engine method" | Accepted for loading (D6). The user asked for it. |
| Profile-extensions D5, two-step add with a preview | Kept. The store install dialog is the preview, and it also takes the groups (D5). |
| Profile-extensions D6, direct connection | Kept, and extended to the store search and the store icons (D9). |
| Profile-extensions 2.6, accepted link forms | Wider (D8). |
| Profile-extensions D12, component row "Extension icon" | The preview and the editor rows show the icon too (D4). |
| `contracts/src/engine-ipc.md`, "never over the socket" | The launch set still travels on the command line. A later extension travels over the socket (D6). |

### 1.5 Exclusions

- Unloading an extension from a running profile. Off, removal and "Remove data" apply at the next
  launch, as profile-extensions 2.5 and 2.10 say.
- Applying an update to a running profile. A running profile keeps the version folder it loaded.
- Store categories, screenshots, reviews, the full description and the privacy disclosure of a
  listing.
- Add-ons from other stores.
- A store sign-in, and paid extensions.
- Installing from the Chrome Web Store page inside a profile's own browser window.
- A Manifest V2 mark on a store card. The search page does not state the manifest version. The
  install dialog refuses such a package with the existing text.
- A new engine release on GitHub and the deploy to other machines. Section 3.1 names the step.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | The Extensions screen has one search field, the Installed list and a store grid below it. The grid shows Popular with an empty field, and search results with a query (2.2). | The user asked for popular extensions at once on the Extensions screen. One screen keeps the library and the store in view together. | A separate Store place in the side bar. A store tab that hides the library. |
| D2 | The popular list is a file in the core with 24 entries or fewer. Each entry holds id, name, description, category and icon URL (2.3). | The list shows with no network call and no parse risk. The entries cover common needs: wallets, password managers, blockers, tools. | The store's own "popular" page, which changes shape and ranks themes and VPNs that the library refuses. |
| D3 | Search calls the store's search page from the core and reads the results out of the page (2.4). | The store has no public search API. The page answers a plain GET, measured on 2026-12-09. | A third-party index, which adds a second supplier and stale data. A web view of the store inside the app, which cannot hand the pick to the library. |
| D4 | The core serves every store icon from its own cache at `GET /api/store/icon/:id`. It fetches only from `lh3.googleusercontent.com`. The preview and the editor rows show the package icon (2.5). | One code path, one error fallback, icons that survive offline. The client never names a URL, so the route cannot fetch an arbitrary host. | `<img>` straight to Google from the UI: no cache, no fallback control, and one more caller of Google. |
| D5 | Install is one dialog: stage, preview, pick groups, confirm. The commit takes the groups (2.6). | The user wants to choose an extension and have it installed. The preview of profile-extensions D5 stays, because it shows the permissions. | Install with no preview. A second Assign step after the add. |
| D6 | A running profile loads an extension that enters its launch set, through a new engine IPC method `loadExtensions` (2.7). | The user asked for installs into running profiles. A wallet session must not be lost to a restart. | Restart of the profile by the app, which drops the session state. A DevTools port with `Extensions.loadUnpacked`, which the engine does not open by design. |
| D7 | A profile created while a group is selected lands in that group. It loads the group's extensions at its first launch (2.8). | The user asked that each new profile of a group start with the group's extensions. The launch set already reads the group rows. | Copying the group's rows into the profile at creation, which would freeze the set. |
| D8 | The store reference parser accepts every store link that holds one extension id. Download failures have their own codes and texts, and a 30-second deadline (2.9). | The user reports that the paste does not always work. Three causes are in 1.3. | Keeping the strict forms. |
| D9 | Search, icons and downloads use the machine's direct connection, a 15-second deadline for a page or an icon, a Chrome user agent of the engine version for an icon and a package, and the `curl` user agent for a store page (2.10). | Same reason as profile-extensions D6: the library is shared, so no profile proxy applies. | A profile proxy. A saved proxy picked in Settings (Q4). |

### 2.2 The Extensions screen (D1)

| Today | Target |
|---|---|
| ![Extensions library, the board of the profile-extensions spec](assets/2026-11-22-profile-extensions/library.svg) | ![Extensions screen with the search field, the Installed list and the Popular grid](assets/2026-12-09-extensions-marketplace/store.svg) |

The Today picture is the library board of the profile-extensions spec, with the old top bar. The
side bar replaced the top bar later, and the library rows are the same. The boards come from
`assets/2026-12-09-extensions-marketplace-boards.py`.

| Element | Component | Note |
|---|---|---|
| Search field | The kit text input with the `search` icon | Reused. |
| Installed rows | `ExtensionRow` | Reused. |
| Store card | New `StoreCard` | New, because the app has no card of a store listing. |
| Category chips | New `CategoryChips`, local to the screen | A row of toggle buttons. |
| Installed chip | The kit status chip | Reused. |
| Install dialog | `ui/Dialog.tsx` with the preview block of `AddExtensionDialog` | The preview block moves to its own component, and both dialogs use it. |
| Group checkboxes | The checkbox rows of `AssignDialog` | Reused. |
| Icon | `ExtensionIcon` with a `src` prop | One component for the store, stage and library icons. |

| Part | Content |
|---|---|
| Header | Title, "Check for updates" and "Add from file". "Add from file" opens the existing dialog with the tabs .crx file and Folder. |
| Search field | Placeholder "Search the Chrome Web Store, or paste a link". It has the focus when the screen opens with an empty library. |
| Installed | The existing library rows. With an empty library the section shows one line: "No extensions yet. Pick one below." |
| Store grid | Heading "Popular" with an empty field. Heading "Results for <query>" with a query. |

![Board of the Extensions screen with the store](assets/2026-12-09-extensions-marketplace/store.svg)

A store card shows the icon, the name, a description of two lines at most, and the user count when
the listing has one. Its action is "Install". A card whose id is in the library shows the chip
"Installed" in place of the action.

| Search field input | Behavior |
|---|---|
| Empty | The Popular grid. |
| Text of 2 characters or more | The store search, 400 ms after the last key. A newer query cancels the older answer. |
| A store link or a 32-letter id | No search. The install dialog opens for that id. |
| No result | "No extension matches <query>." |
| Search failure | A banner with the text of the error code (2.9) and "Try again". The field still accepts a link. |

The Popular grid has category chips: All, Wallets, Passwords, Privacy, Tools. A chip filters the
grid in the browser.

### 2.3 The popular list (D2)

The file is `app/core/src/storeCatalog/popularExtensions.json`. `GET /api/store/popular` returns it
with `installed` per entry. The route makes no network call.

The list starts with these extensions:

| Category | Extensions |
|---|---|
| Wallets | MetaMask, Phantom, Trust Wallet, Rabby Wallet, OKX Wallet, Coinbase Wallet, Keplr, TronLink |
| Passwords | Bitwarden, 1Password, LastPass, Proton Pass |
| Privacy | uBlock Origin Lite, AdGuard AdBlocker, Ghostery, Privacy Badger |
| Tools | Google Translate, Dark Reader, Tampermonkey, Cookie-Editor, Grammarly, SponsorBlock, Momentum, Loom |

Every entry must pass the library refusals of profile-extensions 2.8 on the current engine. The
script `tools/check-popular-extensions.mjs` stages each id against the real store and prints each
refusal. The build runs it once (L1). An entry that is refused leaves the file. The script is not
part of the gate, because the gate makes no network call.

A VPN extension never enters the list. It needs the `proxy` permission, which the library refuses.

### 2.4 Store search (D3)

`GET /api/store/search?q=<text>` returns `{items: StoreListing[]}` with 30 items at most.

`StoreListing` is `{id, name, description, users, rating, ratingCount, installed}`. `users`,
`rating` and `ratingCount` are null when the page does not give them.

1. The core requests `https://chromewebstore.google.com/search/<encoded text>?hl=en`.
2. A parser in its own file reads each result array out of the page: id, icon URL, name, rating,
   rating count and description.
3. The core writes each result to the table `store_listings` (2.5), so the icon route knows the
   icon URL.
4. The core answers from a per-process cache for 60 seconds per query. The cache holds 50 queries
   at most. A second core process rebuilds it, and the answer does not depend on it.

A page with HTTP 200 and no readable result array, where the page also has no "no results" state,
fails with `web_store_search_unreadable`. The parser never guesses. A query under 2 characters or
over 100 is refused with 422.

### 2.5 Icons (D4)

| Icon | Source | Route |
|---|---|---|
| Store card | The listing's icon URL, at 128 px | `GET /api/store/icon/:id` |
| Install preview | The staged package's manifest icon | `GET /api/extensions/stage/:stageId/icon` |
| Library row | The manifest icon, as today | `GET /api/extensions/:id/icon` |
| Editor row | The manifest icon | `GET /api/extensions/:id/icon` |

`GET /api/store/icon/:id` works as follows:

1. The core finds the icon URL of the id: the popular file first, then `store_listings`.
2. With no URL, the core requests `https://chromewebstore.google.com/detail/<id>?hl=en`, reads the
   `og:image` tag and writes the row.
3. The core refuses a URL whose host is not `lh3.googleusercontent.com` or whose scheme is not
   `https`.
4. The core fetches the image with the size suffix `=s128`. It accepts PNG, JPEG and WebP of
   1 MB at most.
5. The core stores the bytes in `<dataDir>/extensions/.store-icons/<id>` and answers with
   `cache-control: max-age=86400`.
6. A stored icon younger than 7 days is served with no network call. An older one is served and
   refreshed in the background.

A failure answers 404. Every icon element falls back to the first letter of the name on an error,
so no card shows a broken image. The icon cache is a local file cache that the core rebuilds. No
answer of another route depends on it.

New table in `contracts/db/app-schema.sql`:

| Table | Columns |
|---|---|
| `store_listings` | `id` (Chrome id, primary key), `name`, `description`, `icon_url`, `users`, `rating`, `rating_count`, `fetched_at` |

### 2.6 Install (D5)

1. The user presses Install on a card, or enters a link or an id.
2. The UI calls `POST /api/extensions/stage` with `{"source":"store","ref":"<id>"}`. The dialog
   shows "Downloading from the Chrome Web Store" with the card's icon and name.
3. The dialog shows the preview of profile-extensions 2.6: name, version, permissions, reach,
   warnings, and a refusal that blocks the confirm.
4. Below the preview, "Install in" lists every group with a checkbox and its count of running
   profiles. The default group is checked (Q1). "Library only" is the state with no box checked.
5. The user presses "Install". The UI calls `POST /api/extensions/stage/:stageId/commit` with
   `{"groupIds":[...]}`.
6. The core commits the entry, writes the `group_extensions` rows in the same transaction and
   runs the live load of 2.7.
7. The answer carries the entry and `liveLoad` (2.7). The dialog closes, and a notice says, for
   example, "MetaMask installed. Loaded in 3 running profiles."

A commit with an unknown group id is refused with 422 and writes nothing. A commit without
`groupIds` behaves as today. Cancel calls the existing `DELETE` of the stage.

![Install dialog with the preview and the group checkboxes](assets/2026-12-09-extensions-marketplace/install-dialog.svg)

![Board of the install dialog](assets/2026-12-09-extensions-marketplace/install-dialog.svg)

An id that the library already holds opens no download. The card shows "Installed", and a pasted
link for it scrolls to its library row.

### 2.7 Load into running profiles (D6)

New engine IPC method:

| Method | Params | Result |
|---|---|---|
| `loadExtensions` | `folders`: absolute version folders | `loaded`: one `{id, folder}` per extension that the engine enabled. `failed`: one `{folder, message}` per folder that it could not load. |

The engine loads each folder as the `--load-extension` path does: location `kCommandLine`, the id
from the manifest `key`. The extension is therefore the same object after a restart, and its data
stays under the same id. The engine answers after each load finishes or fails. A folder that is
loaded already counts as `loaded`. `--antidetect-hide-extensions` covers a later extension as it
covers a launch extension, because the switch belongs to the process.

The core runs one function, `syncRunningProfiles`, after each change that can add to a launch set:

| Change | Route |
|---|---|
| Install with groups | `POST /api/extensions/stage/:stageId/commit` |
| Group assignment | `PUT /api/extensions/:id/groups` |
| Profile state `on` or `inherit` | `PUT /api/profiles/:id/extensions/:extensionId` |
| Profile moved to another group | the profile update route |

For each running session, the function computes the launch set and subtracts the ids that the
session holds. The session holds the ids of its launch and of each later `loaded` answer. The
function sends the rest in one `loadExtensions` call per session.

| Case | Status in `liveLoad` | What the user sees |
|---|---|---|
| The engine loaded it | `loaded` | "Loaded in <n> running profiles." |
| The engine does not know `loadExtensions` (an engine build before this spec) | `needs_restart` | The existing restart banner, with "This engine version loads new extensions at the next launch." |
| The extension's minimum Chrome is above the session's engine | `needs_restart` | The warning of profile-extensions 2.5. |
| The profile has `purge_pending` for the id | `needs_restart` | The restart banner. The purge must run before the extension writes data. |
| The engine answered `failed`, or the call timed out after 30 seconds | `failed`, with the message | A warning that names the profile and the message. The row stays, so the next launch loads it. |

`liveLoad` is a list of `{profileId, profileName, extensionId, status, message}`. A live load
failure never rolls back the database change. A profile that is not running needs no entry.

A session records a `loaded` id only after the engine's answer. Two changes at once for one
session run one after the other, so no folder is sent twice.

The fake engine implements `loadExtensions`. It reads each folder's `manifest.json`, derives the id
from `key`, answers `failed` for a folder with no manifest, and lists the loaded ids in a test
read-out. The core path then has a test with no compiled engine.

The engine check `verify-user-extensions.sh` gains the case `live_load`: launch with no extension,
call `loadExtensions`, read the extension's page change in a new tab, write extension data, restart
with `--load-extension` and read the data back.

### 2.8 New profile in a group (D7)

| Entry point | Group of the new profile |
|---|---|
| New profile, with a group selected in the rail | That group. The editor shows it in Identity, and the user can change it before saving. |
| New profile, with no group selected | The default group, as today. |
| Create several, with a group selected | That group. |
| Clone | The group of the source, as today. |

The first launch of the new profile computes its launch set from the group rows, so it loads every
extension of the group. The profile editor's Extensions section shows those rows as "From group"
before the first launch.

### 2.9 Store references and failures (D8)

The parser accepts a reference when it is a bare 32-letter id of a to p, or a link that meets all
of these:

- the scheme is `https` or `http`;
- the host is `chromewebstore.google.com` or `chrome.google.com`;
- exactly one path segment is a 32-letter id of a to p.

A query string and a fragment are ignored. Surrounding white space is trimmed. So
`https://chromewebstore.google.com/detail/<id>`, `.../detail/<slug>/<id>?hl=en&pli=1` and
`.../detail/<slug>/<id>/reviews` each give the id.

| Failure | HTTP | Code | User text |
|---|---|---|---|
| The text is no store link and no id | 422 | `invalid_store_ref` | "This is not a Chrome Web Store link or an extension id." |
| DNS, TLS or connection error | 502 | `web_store_unreachable` | "Cannot reach the Chrome Web Store. Check this computer's connection." |
| No answer within the deadline | 504 | `web_store_timeout` | "The Chrome Web Store did not answer in time." |
| Download answers 204 | 422 | `web_store_no_version` | "The store has no version of this extension for Chrome <major>." |
| Download answers 404 | 404 | `web_store_not_found` | "The store has no extension with this id." |
| Any other status | 502 | `web_store_failed` | "The Chrome Web Store answered HTTP <status>." |
| Search page not readable | 502 | `web_store_search_unreadable` | "The store search changed. Paste the extension link instead." |
| No engine installed | 422 | `engine_not_installed` | "Install an engine first. The store needs the engine's Chrome version." |

`codeText` in the UI holds each code. The download deadline is 30 seconds to the first byte and
120 seconds in total. Each error log line carries the extension id or the query, and the cause.

### 2.10 Network use (D9)

| Call | Host | Deadline |
|---|---|---|
| Search page | `chromewebstore.google.com` | 15 s |
| Detail page, for an icon URL | `chromewebstore.google.com` | 15 s |
| Icon | `lh3.googleusercontent.com` | 15 s |
| Package and update check | `clients2.google.com` and its redirect target | 30 s to the first byte, 120 s in total |

An icon call and a package call send `User-Agent` of desktop Chrome with the major version of the
newest installed engine. A search page call and a detail page call send `User-Agent: curl/8.5.0`,
because the store redirects a Chrome user agent with no cookie to `consent.google.com` from some
regions (measured 2026-12-09). Each call sends `Accept-Language: en`. No call sends a cookie. The browser of a profile still makes
no call to Google. The screen footnote says "Store search, icons and downloads use this
computer's connection, not a profile proxy."

Opening the Extensions screen calls no Google host for the popular list. It calls
`lh3.googleusercontent.com` once per popular icon that the cache does not hold.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. `contracts/db/app-schema.sql` gains `store_listings` with `CREATE TABLE IF NOT EXISTS`. No row
   of another table changes.
2. The core creates `<dataDir>/extensions/.store-icons/` at the first icon fetch.
3. `integrate.py` gains the step for `loadExtensions`. A new engine build carries it. An engine
   without it keeps the restart behavior (2.7), so the app change ships before the engine release.
4. The engine release and its install on other machines follow
   `engine/build/README.md`. They need the user's word, as each release does.
5. A migration never deletes a library entry, a group row or extension data.

No new env key and no new core config key.

### 3.2 Documentation

- `docs/architecture.md`: the store catalog, the icon cache and the live load.
- `contracts/src/engine-ipc.md` and `contracts/src/engineIpc.ts`: `loadExtensions`, and the
  changed first sentence of "Extension switches".
- `engine/channel.md` and `engine/build/README.md`: the integrate step and the `live_load` case.
- `docs/specs/2026-11-22-profile-extensions.md`: a status note that names this spec for D4.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Reference parser | The three link forms of 2.9 and a bare id give the id. A link with two ids, another host and plain text are refused with `invalid_store_ref`. |
| Search parser | A recorded search page fixture gives the ids, names, icon URLs and descriptions. A page with no result array fails with `web_store_search_unreadable`. A recorded empty-result page gives an empty list. |
| Search route | Against a local fake store: the request carries the query, the user agent and `hl=en`. A second call within 60 seconds makes no request. Results land in `store_listings`. |
| Popular route | The answer equals the file, with `installed` true for a library id, and the fake store records no request. |
| Popular file | Each entry has a 32-letter id, a name, a category of the four, and an `https://lh3.googleusercontent.com/` icon URL. No id repeats. |
| Icon route | A fake image host: the first call fetches and stores, the second makes no request. A URL of another host is refused with no request. A 2 MB image and an HTML body each give 404. An unknown id reads `og:image` from the fake detail page. |
| Failure codes | Each row of 2.9 against a fake store that refuses the connection, stalls, or answers 204, 404 and 500. |
| Commit with groups | The entry and the group rows exist after one call. An unknown group id writes nothing. |
| Live load, core | With the fake engine and two running profiles of the group, the commit answers two `loaded` entries, and the fake engine lists the id. A stopped profile has no entry. |
| Live load, old engine | A fake engine that answers "unknown method" gives `needs_restart`. |
| Live load, skips | `purge_pending` and a high minimum Chrome each give `needs_restart` and send no folder. |
| Live load, once | Two changes at once for one session send each folder once. |
| New profile group | A UI test: New profile with a group selected posts that `groupId`. With none selected it posts no `groupId`. |
| UI | Tests of the Popular grid, the category chips, the search states of 2.2, the Installed chip, the install dialog with groups, the `liveLoad` notice, and the icon fallback. |
| Preview and editor icons | The preview requests the stage icon route. The editor row requests the library icon route. |
| Engine check | `verify-user-extensions.sh` case `live_load` on a compiled binary. |

The gate is `bash tools/verify.sh` (`ah config get harness.gateCommand`). This document renders
with `ah spec render docs/specs/2026-12-09-extensions-marketplace.md`.

### 3.4 Live qualification

- **L1. Popular list against the real store.** `tools/check-popular-extensions.mjs` stages each
  entry with a temporary data dir. The record lists each id, its version and its refusal or "ok".
- **L2. Search and icons.** With the dev core and a temporary data dir, search "metamask" and
  "bitwarden". Record the first three names of each, and a screenshot of the grid with icons.
- **L3. Install into a running profile.** With the real engine build of this spec, on a private
  display, launch one profile of a test group. Install uBlock Origin Lite into the group from the
  store grid. Record the `liveLoad` answer and the extension in `chrome://extensions` of the
  running window, with no restart. Create a second profile in the group, launch it and record the
  same extension.

No live case opens a window on the user's desktop.

### 3.5 Risks

- **Search page change.** Google can change the page shape. Search then fails with
  `web_store_search_unreadable`. The popular grid, a pasted link and "Add from file" still work.
  The fixture test does not notice a change at Google. L2 does.
- **Icon URL change.** A popular entry's icon URL can go stale. The route then reads the detail
  page, and the card falls back to the letter when that fails too.
- **Rate limit.** Google can answer 429 to many searches. The 400 ms wait and the 60-second cache
  limit the calls. The user sees `web_store_failed` with the status.
- **A popular entry turns Manifest V2 or gains `proxy`.** The install dialog refuses it with the
  existing text. L1 finds it at the next list review.
- **Live load in a page that is open.** A content script runs in tabs that load after the
  extension. An open tab gets it after a reload, as in stock Chrome. The notice says "Reload open
  tabs to use it there."
- **Engine without the method.** Until the user installs the new engine, running profiles keep the
  restart behavior. The banner says so.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Which groups does the install dialog check at the start? | The default group only. |
| Q2 | Which extensions belong in the popular list? | The list of 2.3, less each entry that L1 refuses. |
| Q3 | Should Off or a removal also unload the extension from a running profile? | No. It leaves at the next launch. |
| Q4 | Should the store calls go through a saved proxy? | No. The direct connection. |
| Q5 | How does the store search pass the consent redirect that Google sends in some regions: with a consent cookie, or with a user agent that is no browser? | The `curl` user agent on the two store pages, and no cookie (2.10). A cookie would state a consent that the user did not give. |

### Live readings, 2026-12-09

The readings of L2 and of the install used the worktree build of the core with the fake engine, a temporary data dir
and port 4961. Headless Chrome took the pictures, and no window opened on the desktop. L3 used
the same core with the real engine build of this spec, on a private Xvfb display and port 4962.

**L1. Popular list against the real store.** `node tools/check-popular-extensions.mjs
141.0.7390.54` staged each entry. The names are the store's own.

```
nkbihfbeogaeaoehlefnkodbefgpgknn  MetaMask  13.60.0.0  ok
bfnaelmomeimhlpmgjnjophhpkkoljpa  Phantom  26.45.0  ok
egjidjbpglichdcondbcbdnbeeppgdph  Trust Wallet  26.48.2  ok
acmacodkjbdgmoleebolmdjonilkdbch  Rabby Wallet  0.94.19  ok
mcohilncbfahbmgdjkbpemcciiolgcge  OKX Wallet  4.27.12  ok
hnfanknocfeofbddgcijnmhnfnkdnaad  Coinbase Wallet extension  3.151.1  ok
dmkamcknogkgcdfhhbddcghachkejeap  Keplr  0.13.53  ok
ibnejdfjmmkpcnlpebklmnkoeoihofec  TronLink  4.12.2  ok
nngceckbapebfimnlniiiahkandclblb  Bitwarden Password Manager  2026.11.0  ok
aeblfdkhhhdcdjpifhhbdiojplfjncoa  1Password – Password Manager  8.12.48.25  ok
hdokiejnpimakedhajhdlcegeplioahd  LastPass: Free Password Manager  4.159.0  ok
ghmbeldphafepmbegfdlkpapadhbakde  Proton Pass: Free Password Manager  1.45.0  ok
ddkjiahejlhfcafbddmgiahcphecmpfh  uBlock Origin Lite  2026.1204.2038  ok
bgnkhhnnamicmpeenaelnjfhikgbkllg  AdGuard AdBlocker  5.6.2.23  ok
mlomiejdfkolichcflejclcbmpeaniij  Ghostery AdBlocker for Privacy  10.6.16  ok
pkehgijcmpdhfbdbbnkijodmdjhbjlgp  Privacy Badger  2026.9.15.2  ok
aapbdbdomjkkjkaonfhkkikfgjllcleb  Google Translate  2.0.18  ok
eimadpbcbfnmbkopoojfekhnkhdbieeh  Dark Reader  4.9.135  ok
dhdgffkkebhmkfjojejmpbldmpobfkfo  Tampermonkey  5.5.1  ok
hlkenndednhfkekhgcdicdfddnkalmdm  Cookie-Editor  1.13.0  ok
kbfnbcaeplbcioakkpcpgfkobkghlhen  Grammarly: AI Writing Assistant and Grammar Checker App  14.1354.0  ok
mnjggcdmjocbbbhaepdhchncahnbgone  SponsorBlock for YouTube - Skip Sponsorships  6.1.6  ok
laookkfknpbbblfpciffpaejjkokdgca  Momentum  2.28.2  ok
liecbddmkiiihnedobmlmillhodjkdmb  Loom – Screen Recorder & Screen Capture  5.5.219  ok
24 of 24 entries are ok for Chrome 141.0.7390.54
```

**L2. Search and icons.** The icons and the search pass.

| Reading | Result |
|---|---|
| `GET /api/store/popular` | HTTP 200 with 24 entries, and no call to a Google host. |
| `GET /api/store/icon/<id>` for each of the 24 popular ids | HTTP 200 for all 24. The picture in 2.2 shows them. |
| `GET /api/extensions/stage/<stageId>/icon` for a real stage of uBlock Origin Lite | HTTP 200. The picture in 2.6 shows it. |
| `GET /api/store/search?q=metamask` | HTTP 200 with 7 results. |
| `GET /api/store/search?q=bitwarden` | HTTP 200 with 10 results. |

The first build sent a Chrome user agent on the store pages, and both searches answered HTTP 502
with status 302. The store redirects a search page and a detail page to `consent.google.com` when
the request has a Chrome user agent and no cookie. The user agents
`node` and `store-catalog/1.0` get the same redirect. The user agent `curl/8.5.0` gets HTTP 200, so
the page client sends it (2.10, Q5). The readings below come through the search route of the core.

| Query | Results | First three names |
|---|---|---|
| metamask | 7 | MetaMask, MetaMask Flask DEVELOPMENT BUILD, MetaShield Pro |
| bitwarden | 10 | Bitwarden Password Manager, Gateholm Vault, Bytewarden Password Manager |

**Install into running profiles, fake engine.** The data dir held the group "Test group" with three
profiles. "Test A" and "Test B" ran on the fake engine, which reports Chrome 152.0.7977.54. "Test C"
was stopped. The stage downloaded MetaMask from the real store. `POST
/api/extensions/stage/<stageId>/commit` with `{"groupIds":["<Test group>"]}` answered:

```json
{
  "id": "nkbihfbeogaeaoehlefnkodbefgpgknn",
  "name": "MetaMask",
  "version": "13.60.0.0",
  "runningProfiles": 2,
  "liveLoad": [
    {"profileName": "Test A", "extensionId": "nkbihfbeogaeaoehlefnkodbefgpgknn", "status": "loaded", "message": null},
    {"profileName": "Test B", "extensionId": "nkbihfbeogaeaoehlefnkodbefgpgknn", "status": "loaded", "message": null}
  ]
}
```

The answer has no entry for the stopped profile. Each entry also carries its `profileId`, left out
here. The library row in the picture of 2.2 shows the installed extension with its group.

**L3. Install into a running profile, real engine.** The engine is a local build of
Chromium 141.0.7390.54. The group "L3 group"
held the running profile "L3 first". Before the install, the snapshot of `chrome://extensions` in
its window did not name uBlock Origin Lite. The stage took the link
`https://chromewebstore.google.com/detail/ddkjiahejlhfcafbddmgiahcphecmpfh`, which has no name
part. The commit with the group answered:

```json
{"id":"ddkjiahejlhfcafbddmgiahcphecmpfh","version":"2026.1204.2038","runningProfiles":1,
 "liveLoad":[{"profileId":"00000000-0000-4000-8000-000000000001","profileName":"L3 first",
  "extensionId":"ddkjiahejlhfcafbddmgiahcphecmpfh","status":"loaded","message":null}]}
```

| Reading | Result |
|---|---|
| Snapshot of `chrome://extensions` in "L3 first" after the commit, with no restart | Names uBlock Origin Lite. |
| New profile "L3 second" created in the group and launched | Its `chrome://extensions` names uBlock Origin Lite. |
| `engine/build/verify-user-extensions.sh` on the same binary | `PASS live_load`, and every other case passes. |

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | None yet. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | The Extensions screen shows the search field, the Installed list and the Popular grid as soon as it opens, with no user input. | UI test. A built screenshot beside the board. | merged |
| R1 | A card of an extension that the library holds shows "Installed" and no Install action. | UI test. | merged |
| R2 | The category chips filter the Popular grid. | UI test. | merged |
| D2 | `GET /api/store/popular` answers the popular file with `installed` per entry and makes no network call. | API test with a fake store that records requests. | merged |
| R3 | Every popular entry stages with no refusal on the current engine. | L1 record of `tools/check-popular-extensions.mjs`. | merged |
| D3 | A query of 2 characters or more returns store results with id, name and description, and a result installs through the same dialog as a popular card. | Parser test on a recorded page. Route test on a fake store. L2 record. | merged |
| R4 | A search page that the parser cannot read gives `web_store_search_unreadable`, and the field still accepts a link. | Parser, route and UI tests. | merged |
| R5 | A link or an id in the search field opens the install dialog with no search call. | UI test. | merged |
| D4 | Each store card shows the store icon through the core route, and the route fetches only from `lh3.googleusercontent.com`. | Icon route tests. L2 screenshot. | merged |
| R6 | A second request for a stored icon younger than 7 days makes no network call. | Icon route test. | merged |
| R7 | The install preview and the editor rows show the package icon. | UI tests of both. API test of the stage icon route. | merged |
| R8 | An icon that fails to load shows the first letter of the name, never a broken image. | UI test. | merged |
| D5 | One confirm in the install dialog adds the extension to the library and to the checked groups. | API test of commit with `groupIds`. UI test. | merged |
| R9 | A commit with an unknown group id writes no entry and no group row. | API test. | merged |
| D6 | A running profile whose launch set gains an extension loads it with no restart, and the answer lists it as `loaded`. | Core test with the fake engine. `verify-user-extensions.sh` `live_load`. L3 record. | merged |
| R10 | The engine loads a later extension under the same id as a launch with `--load-extension`, and its data survives a restart. | `verify-user-extensions.sh` `live_load`. | merged |
| R11 | An engine without `loadExtensions`, a pending purge and a minimum Chrome above the engine each give `needs_restart`, and the restart banner shows. | Core and UI tests. | merged |
| R12 | A live load failure names the profile and the message, and leaves the database change in place. | Core test with a failing fake engine. | merged |
| R13 | Group assignment, a profile state of `on` or `inherit`, and a profile's move to another group each load the new extensions into that running profile. | Core tests per change. | merged |
| R14 | Two changes at once for one running profile send each folder to the engine once. | Core test. | merged |
| D7 | A profile created with a group selected lands in that group, and its first launch loads the group's extensions. | UI test of the posted `groupId`. Core test of the launch set. L3 record. | merged |
| D8 | A store link with no slug, with a query string or with a trailing path segment installs the extension. | Parser tests. | merged |
| R15 | Each failure of 2.9 answers its code, and the UI shows its text. | API tests against a fake store. UI test of `codeText`. | merged |
| R16 | A store call that gets no answer ends at its deadline with `web_store_timeout`. | API test with a stalled fake store and a short test deadline. | merged |
| D9 | Each store call goes over the direct connection with no cookie. An icon call and a package call send the Chrome user agent of the engine version, and a store page call sends `curl/8.5.0`. | Fake store test that records the headers. | merged |
| R17 | The profile-extensions checks stay green: a profile with no extension launches with the recorded argument list. | The existing R22 test of `engineCommand.test.ts`. | merged |
