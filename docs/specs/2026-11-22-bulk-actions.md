# Bulk actions: create, select and act on many profiles

Date: 2026-11-22
Status: approved

Today every profile action in the app works on one profile. A user who runs 50 shop accounts
creates 50 profiles by hand, pastes 50 proxies one at a time and clicks Launch 50 times. The app
has no file import for profile lists, and the Import button reaches a route that answers 501.
This spec delivers:

1. **CSV import.** A CSV file with one profile per row creates many profiles. A preview shows
   each row, its errors and its warnings before anything is written.
2. **Create several.** A short form creates N profiles from one name pattern, one group, one
   device rule, one locale and one proxy rule.
3. **Multi-select.** A checkbox on each tile, shift-click for a range, and "Select all" for the
   profiles that the filter shows.
4. **Bulk actions.** Launch (visible or hidden), stop, delete, clone, assign proxies, move to a
   group, add or remove tags and run the self-test on the selection.
5. **One batch job in the core.** Each bulk action runs as a job with an id and one result per
   profile. The UI shows the progress and the error of each profile, and a Cancel button.
   Launches run under a concurrency limit and a memory guard.

## 1. Scope and current behavior

### 1.1 What the user asked

The agent offered a ranked list of common antidetect features that the app lacks. The owner
approved features 1 to 8, 10 and 11, declined 9 and deferred 12. Each approved feature gets its
own spec.

The approved row of the feature table for this spec:

| # | Feature | What it is |
|---|---|---|
| 3 | Bulk actions | Create many profiles from a CSV file, start or stop many at once, give proxies to a batch |

The scope of this spec: the CSV columns (name,
group, device or device filter, proxy line, locale, start pages, tags, notes, an optional cookies
file path), a quick "create N profiles" form, multi-select, the bulk actions above, per-item
progress and errors, a concurrency limit for launches and a cancel.

### 1.2 Acting accounts

The actor is the person at the app on this machine, and any local client of the HTTP API (the
Python client, a script). No live case in this spec uses a real site account or a paid proxy.
A live case that launches the real engine runs on the hidden display only, so no window opens on
the user's desktop.

### 1.3 Current implementation (local `main`)

| Area | Implemented | Gap |
|---|---|---|
| Profile routes | `app/core/src/httpApi.ts`: `POST /api/profiles`, `PATCH /api/profiles/:id`, `POST /api/profiles/:id/clone`, `DELETE /api/profiles/:id`, `POST /api/profiles/:id/launch` (body `{"display"}`), `/stop`, `/show`, `/self-test`. Each takes one profile. | No route takes a list of profiles. |
| Import route | `POST /api/profiles/import` throws `HttpError(501)`. `app/ui/src/screens/ImportDialog.tsx` posts one encrypted export file to it through `client.importProfile`. | No CSV import. The encrypted archive belongs to profile-backup-transfer. |
| Create | `CoreApi.createProfile` takes `CreateProfileRequest` (`name`, `deviceProfileId`, `groupId`, `color`, `notes`, `proxy`, `options`, `timezoneOverride`, `geoOverride`). No device given picks `randomDeviceId` from the complete catalog devices (`app/core/src/deviceCatalog.ts`). | No device filter on create, no spread over devices, no group by name. |
| Device fit | `app/core/src/deviceFit.ts` lists the shortfalls of a device on this host. `hostCompatibility.ts` gives the fitter. `GET /api/devices` filters by `os`, `deviceClass`, `chromeVersion`, `freshness`, `search`. | Create never reads the fit. |
| Session manager | `app/core/src/sessionManager.ts` starts one engine per profile. It refuses a second launch of one profile (`already_running`). | No limit on launches in flight. No memory check before a launch. |
| Clone | `ProfileStore.clone` (`app/profiles/src/profileStore.ts`) copies the row with new seeds and an empty user-data-dir. The clone keeps the same `proxy_id`. | A later in-place proxy edit of the clone changes the source profile too (`CoreApi.resolveProxy` updates the row it finds). |
| Delete | `CoreApi.deleteProfile` stops the session and removes the data under `sessions.whileIdle` (`profileRemoval.ts`). | Permanent. No trash. |
| Proxies | `POST /api/proxy/providers/:provider/import` lists endpoints. A provider source (`source: "provider"`) gives each profile its own lease (programmable-proxy spec). The proxy line parser is `app/ui/src/app/parseProxy.ts`, UI only. | The core cannot parse a proxy line. No way to give a list of proxies to a list of profiles. |
| Self-test | `SelfTestStore.run` checks the bound device config and stores one row. It launches nothing. | One profile per call. |
| Home screen | `app/ui/src/screens/ProfileList.tsx` polls `GET /api/profiles` every 2500 ms. `ProfileTile.tsx` has Launch or Stop, Show, and a menu with Edit, Clone, Check proxy, Self-test and Delete. | No selection, no checkbox, no bulk action. |
| Tags, trash, start pages | None. | Owned by profile-organisation. |
| Cookies files | None. | Owned by cookie-import-export. |

One running real-engine profile uses about 650 MB of proportional set size (PSS) over 12
processes. One private compositor of the hidden display uses about 230 MB resident.

### 1.4 Related specs

- [Antidetect LW app](2026-11-19-antidetect-app.md): the tile grid, the editor and the proxy
  group.
- [Hidden display](2026-11-21-hidden-display.md): the launch body and the hidden screen.
- [Programmable proxy](2026-11-19-programmable-proxy.md): provider and script proxy sources and
  leases.
- [Agent control on the real engine](2026-11-20-agent-control-real-engine.md): the MCP profile
  selection by id or exact name.
- Sibling specs of 2026-11-22: profile-organisation (tags, trash, start pages, notes),
  cookie-import-export (the cookies file formats and the import into one profile),
  profile-backup-transfer (the encrypted archive and `POST /api/profiles/import`), team-sharing
  (the run lock across machines) and profile-warmup.

| Earlier row | Change in this spec |
|---|---|
| App spec D20 (tile grid) | Each tile gains a checkbox. A selection bar replaces the toolbar while a selection exists (2.8). |
| App spec R20 (empty state offers New profile and Import only) | The two buttons stay. Import opens a menu of two sources, and New profile gains "Create several" (2.11). |
| App spec 2.5 clone keeps the proxy row | A bulk proxy assignment gives a profile with a shared proxy row its own new row. The source profile keeps its proxy (2.7). |

### 1.5 Exclusions

- No schedule. A batch runs once, when the user starts it.
- No CSV export of the profile list.
- No MCP tool for batches. The HTTP routes serve scripts and the Python client.
- No Python client wrapper for the batch routes in this spec.
- No bulk change of the bound device of an existing profile. The device is fixed at creation (app
  spec D3).
- No bulk warm-up and no bulk window mirroring. Those belong to profile-warmup and
  window-synchronizer.
- No design of tags, trash, start pages or cookies files. This spec calls the services of the
  sibling specs that own them.
- No batch across machines. A run lock across machines belongs to team-sharing.
- No detection-site self-test. The bulk self-test runs the local config check that exists today.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | Each bulk action is one batch job in the core: `POST /api/batches` starts it, `GET /api/batches/:id` reads it, `POST /api/batches/:id/cancel` stops it. Clients poll (2.2). | The core runs as a background service (app spec D21), so a job outlives a closed window. One place enforces the launch limit for every client. Each client reads the same per-item results. | Many single calls from the UI: the job dies when the window closes, the limit holds for one window only, and every client writes its own loop. A streamed channel (SSE or WebSocket): no route streams today, and the UI and the Python client already poll. |
| D2 | Batch and item state live in two app database tables, `batches` and `batch_items`. The core process that owns the engine processes runs the job. A core start marks the open items of an unfinished batch `interrupted` and resumes nothing (2.3). | State survives a restart and every reader sees the same rows (instance-agnostic rule). Engine processes are local to the process that started them (`sessionManager.ts`). | A module-level map: a restart loses the results. An automatic resume: a reboot would start dozens of browsers with no person present. |
| D3 | Each item calls the same `CoreApi` method as the single route: `createProfile`, `launchProfile`, `stopProfile`, `deleteProfile`, `cloneProfile`, `updateProfile`, `runSelfTest` (2.4). | One behavior for one profile and for many. A fix in the single path fixes the batch. | A separate bulk path in the stores: two behaviors drift apart. |
| D4 | Hard limits: 1000 items per batch, a CSV body of 2 MiB at most, launches in flight set by `bulkLaunchConcurrency` (default 2, range 1 to 6), stops 8 at a time, every other action one item at a time (2.5). | Each engine costs about 650 MB PSS and each hidden launch adds a compositor of about 230 MB (1.3). The preview, the progress list and the tile grid load every row. | No limit: one click could start 200 engines on a machine with a few GB free. |
| D5 | A memory guard runs before each launch item. Below 1.5 GiB of available memory the item fails with `low_memory` and the rest of the launch items are `skipped` with the same code (2.5). | 1.5 GiB holds one hidden engine (about 650 MB plus 230 MB) with a margin. A clear stop beats a swapping machine. | Wait until memory frees: the batch can hang for hours with no signal. |
| D6 | A host-level failure (`low_memory`, `display_unavailable`) ends the batch early. The queued items get `skipped` with that code (2.5). | The same cause fails every later item. One line explains it, not 200 identical errors. | Run every item: 200 identical failures. |
| D7 | Cancel stops the start of new items. Items in flight finish. Queued items become `cancelled`. Cancel undoes nothing, and the panel offers "Stop launched" after a cancelled launch batch (2.6). | An engine spawn or a folder delete cannot stop half way safely. | Abort in-flight items: a half-started engine or a half-deleted folder. |
| D8 | The core parses the CSV. `POST /api/profiles/csv/preview` validates with no write. The batch parses the same text again. A batch with an invalid row is refused unless `skipInvalid` is true (2.9). | The UI, a script and the Python client get the same rules and the same errors. The preview and the run cannot disagree. | Parse in the UI: a script then needs its own parser. Trust a preview result: the file can change between preview and run. |
| D9 | A create item is all or nothing. A failure after the profile row exists removes that profile with its data (2.9). | A second import of the fixed file makes no duplicate. | Keep the half-made profile: the user cleans up by hand and a re-import duplicates it. |
| D10 | A random or filtered device pick deals from a shuffled pool of the matching complete devices with no repeat until the pool is used up. A device with host shortfalls is dealt only when no fitting device matches, with a warning (2.10). | Twenty profiles on one device model form a cluster that a site can link. A device that the host cannot back leaks (hardware-leaks spec D9). | Independent random picks: repeats come early. Refuse the batch when the pool is smaller than N: the user then cannot create 50 profiles from 20 devices. |
| D11 | Proxy assignment has five modes: one each, round robin, one shared, provider lease and none. Every profile gets its own proxy row, also in shared mode. All lines are parsed before the first write (2.7). | A shared row couples later edits: one edit changes every profile on that row. A bad line found at item 40 leaves a half-assigned batch. | One shared row for shared mode: an edit of one profile changes all of them. |
| D12 | The proxy line parser moves from `app/ui/src/app/parseProxy.ts` to `contracts/src` and the core and the UI both import it. A line with no scheme is HTTP (2.7). | The core now parses proxy lines too. Two parsers drift apart (code-limits: extract on the second copy). | A second parser in the core. |
| D13 | Multi-select on the home grid: a checkbox on each tile, shift-click for a range in the shown order, "Select all N" for the filtered profiles, Escape to clear. The selection never holds a profile that the filter hides (2.8). | A bulk delete must act only on profiles that the user can see. | Keep hidden profiles in the selection: a delete can reach profiles that the user did not see. |
| D14 | A progress panel docks at the right of the home screen. It shows the counts, a bar, one row per item with its state and error, and Cancel. It reattaches to an active batch after a reload (2.6). | The tiles stay visible, so the user watches the profiles start. A closed and reopened window finds the job. | A modal dialog: it hides the tiles and blocks other work for minutes. |
| D15 | A bulk delete calls the single delete path. With the trash of profile-organisation it moves profiles to the trash. Without it, the confirm button reads "Delete N permanently", and 10 or more profiles need the number typed (2.4). | The bulk path follows the single path when the trash lands. A permanent delete of many profiles needs a second look. | A bulk-only trash: two delete behaviors. |
| D16 | Tags, start pages and trash come from profile-organisation. Cookies files come from cookie-import-export. Until a sibling lands, its menu entry is absent and a non-empty CSV column is a row error that names it (2.12). | The owners design their data. A silently ignored column loses the user's data. | Design tags or cookie formats here. Ignore an unsupported column. |
| D17 | "Create several" takes a count, a name pattern with `{n}`, a start number, a group, a device rule, a locale, a proxy rule and notes, and starts a `createMany` batch (2.11). | Many users need N similar profiles with no file. | Only CSV: a file for 10 identical profiles is extra work. |
| D18 | A name that exists already, or repeats in the file, is a warning. "Create several" starts at the next free number of its pattern (2.9). | The MCP selection by name refuses a shared name (`app/core/src/mcpTarget.ts`). Names may repeat today, so a refusal would break old data. | Refuse duplicates: profiles with shared names exist already. |
| D19 | A profile in an active batch is `skipped` with `in_other_batch` in a new batch. The launch limit counts batch launches only. A tile click is never queued behind a batch (2.5). | Two jobs on one profile race. A person who clicks Launch expects a start now. | A global launch semaphore in the session manager: a tile click waits behind 200 queued launches with no feedback. |
| D20 | The core keeps the 20 newest finished batches and prunes older ones when a batch starts (2.3). | The panel needs the last result. Old rows have no reader. | Keep every batch: the table grows with no reader. |
| D21 | Bulk actions add no signal that a page can read. Launches use the existing path. The proxy dialog warns when one exit serves several profiles (2.13). | The product hides automation and keeps each profile consistent. | None. |

### 2.2 The batch API (D1)

| Route | Body | Reply |
|---|---|---|
| `POST /api/batches` | `{action, profileIds?, params?}` | 201 with the `BatchDto`. |
| `GET /api/batches` | Query `state=active` or none | The `BatchDto` list, newest first, items left out. |
| `GET /api/batches/:id` | None | The `BatchDto` with every item. 404, code `no_such_batch`. |
| `POST /api/batches/:id/cancel` | None | The `BatchDto`. A finished batch answers 200 and stays as it is. |
| `POST /api/profiles/csv/preview` | `{csv}` | The preview (2.9). It writes nothing. |

The actions and their `params`:

| `action` | `profileIds` | `params` |
|---|---|---|
| `createFromCsv` | none | `{csv, skipInvalid?}` |
| `createMany` | none | `{count, namePattern, startNumber?, group?, device, locale?, proxy?, notes?}` (2.11) |
| `launch` | required | `{display?: "visible" or "hidden"}`. Absent is visible, as on the single route. |
| `stop`, `delete`, `clone`, `selfTest` | required | none |
| `assignProxy` | required | `{mode, lines?, line?, provider?, country?, lifetimeMinutes?}` (2.7) |
| `move` | required | `{groupId: string or null}` or `{groupName}`. A new name creates the group. |
| `tags` | required | `{add: string[], remove: string[]}`. Needs profile-organisation. |

`BatchDto` holds `id`, `action`, `state`, `createdAt`, `finishedAt`, `params` with every secret
left out, `total`, `counts` per item state and `items`. An item holds `seq`, `profileId`, `row`
(the CSV row number, else null), `label` (the profile name), `state`, `code`, `message`,
`resultProfileId` (a created or cloned profile) and `proxy` (`type host:port`, never a username
or a password).

| Batch state | Meaning |
|---|---|
| `running` | Items are queued or in flight. |
| `cancelling` | Cancel arrived. Items in flight finish. |
| `finished` | Every item ended. Some can have failed. |
| `cancelled` | Cancel arrived and every item ended. |
| `interrupted` | The core stopped while the batch ran. |

| Item state | Meaning |
|---|---|
| `queued` | Not started. |
| `running` | In flight. |
| `done` | The action succeeded. |
| `failed` | The action failed. `code` and `message` say why. |
| `skipped` | Not run: `already_running`, `in_other_batch`, `low_memory`, `display_unavailable`, `invalid_row`. |
| `cancelled` | Not run, because of a cancel. |
| `interrupted` | Queued or in flight when the core stopped. |

An item error keeps the code of the single route: `already_running`, `display_unavailable`,
`display_failed`, `not_found` and the others. A refused batch answers before any write:

| Case | Status and code |
|---|---|
| More than 1000 items | 413, `too_many_items` |
| CSV body over 2 MiB | 413, `csv_too_large` |
| A CSV row is invalid and `skipInvalid` is not true | 422, `invalid_rows`, with the row errors |
| An unknown action, or params that do not fit the action | 422, `invalid_params` |
| Mode `each` with fewer lines than profiles | 422, `not_enough_proxies`, with both counts |
| A proxy line that does not parse | 422, `invalid_proxy_line`, with the line number and never the line |
| An empty `profileIds` | 422, `no_profiles` |

The UI polls `GET /api/batches/:id` every 1000 ms while the batch is `running` or `cancelling`.
A batch of 1000 items gives a reply of about 200 kB on the loopback interface. That is the
estimate of the item shape above, not a measurement.

### 2.3 Persistence and restart (D2, D20)

`contracts/db/app-schema.sql` gains two tables. The loader adds them to an existing database
with `CREATE TABLE IF NOT EXISTS`, and drops nothing.

| Table | Columns |
|---|---|
| `batches` | `id`, `action`, `state`, `params_json` (no secret), `total`, `created_at`, `finished_at` |
| `batch_items` | `batch_id` (cascade delete), `seq`, `profile_id`, `row_number`, `label`, `state`, `code`, `message`, `result_profile_id`, `proxy_label`, `started_at`, `finished_at` |

The job writes each item state change to `batch_items` as it happens. A reader therefore sees the
same counts on every poll and after a restart.

At start, the core sets every `queued` or `running` item of a `running` or `cancelling` batch to
`interrupted`, and the batch to `interrupted`. It starts no item. An engine that a batch started
before the stop is a normal session or an exit, as today. At each batch start the core deletes
finished batches beyond the 20 newest.

The core is one local service per machine and owns its engine processes. The job runs in that
process because it calls the session manager. The batch state lives in the database, so a second
reader, such as a second UI window, reads the same rows.

### 2.4 The actions (D3, D15)

| Action | One item does | Notes |
|---|---|---|
| `launch` | `CoreApi.launchProfile(id, display)` | A running profile is `skipped`, `already_running`. |
| `stop` | `CoreApi.stopProfile(id)` | A profile that is not running ends `done`, as on the single route. An ephemeral profile is deleted, as today. |
| `delete` | `CoreApi.deleteProfile(id)` | It stops a running profile first, as today. With the trash of profile-organisation, the single path moves to the trash and so does the batch. |
| `clone` | `CoreApi.cloneProfile(id)` | One copy per profile, named `<name> copy`. `resultProfileId` holds the new id. |
| `selfTest` | `CoreApi.runSelfTest(id)` | The local config check. It launches nothing. |
| `assignProxy` | `CoreApi.updateProfile(id, {proxy})` with the rules of 2.7 | |
| `move` | `CoreApi.updateProfile(id, {groupId})` | |
| `tags` | The tag service of profile-organisation | Absent until that spec lands. |
| `createFromCsv`, `createMany` | `CoreApi.createProfile`, then the cookies import of cookie-import-export when the row names a file | All or nothing per row (2.9). |

The delete confirm names the count and the first five names. Without a trash, the button reads
"Delete N permanently". For 10 profiles or more, the button stays disabled until the user types
the number N. With the trash, the button reads "Move N to trash", and no number is needed.

### 2.5 Limits, memory guard and early stop (D4, D5, D6, D19)

| Limit | Value | Reason |
|---|---|---|
| Items per batch | 1000 | The preview table, the progress list and the tile grid render every row. `GET /api/profiles` has no paging. A larger set goes in several batches. |
| CSV body | 2 MiB | 1000 rows of about 2 KiB each, notes included. |
| Notes per row | 4000 characters | One notes field, not a document. |
| Launches in flight | `bulkLaunchConcurrency`, default 2, range 1 to 6 | One engine is about 650 MB PSS and one hidden compositor about 230 MB (1.3). Six hidden starts hold about 5.2 GB at steady state, before any start peak. L1 measures the peak. |
| Stops in flight | 8 | A stop waits for a process exit and uses little memory. |
| Every other action | 1 at a time | The stores write SQLite synchronously, so parallel items gain nothing. |

`bulkLaunchConcurrency` is a key of `AppSettings`. `PATCH /api/settings` refuses a value outside
1 to 6 with 422, and the Settings screen shows it as a number field.

Before each launch item, the job reads the available memory: `MemAvailable` of `/proc/meminfo`
on Linux, `os.freemem()` elsewhere. Below 1.5 GiB the item fails with `low_memory`, and the job
marks every queued launch item `skipped` with `low_memory`. The panel shows one line: "Launch
stopped: 1.2 GB free, 1.5 GB needed."

A `display_unavailable` failure ends the batch the same way. The host lacks `kwin_wayland`,
`bwrap` or a display GPU, so every later hidden launch fails with the same cause.

A profile that another `running` batch holds is `skipped` with `in_other_batch` when the new
batch starts. A tile click and a single API call never wait for a batch. A single launch during a
batch can push the engine count above the limit. The memory guard still holds for the batch
items.

### 2.6 Progress, cancel and retry (D7, D14)

The panel docks at the right of the home screen, 400 px wide, under the top bar. It shows:

- The head: the action and the count, such as "Launch 24 profiles, hidden".
- A bar and the counts: done, failed, skipped, running, queued.
- One row per item: the profile name, a state chip and the error message under a failed row.
  Failed rows sort first once the batch ends.
- While the batch runs: Cancel. During `cancelling`: "Cancelling, 2 launches finish".
- When the batch ends: Close, "Retry failed" and, after a launch batch, "Stop launched".

"Retry failed" starts a new batch with the same action and params on the failed, skipped and
interrupted profiles. After a core restart it is the way on (3.5). It exists for `launch`, `stop`, `delete`, `clone`, `selfTest`, `move` and `tags`. The
core keeps no CSV text and no proxy line, so `createFromCsv`, `createMany` and `assignProxy` show
the failed rows with their row numbers, and the user fixes the file or the list.

"Stop launched" starts a `stop` batch on the items that ended `done`.

On load, the home screen reads `GET /api/batches?state=active` and opens the panel for an active
batch. A closed panel reopens from a "1 batch running" chip in the selection bar row.

### 2.7 Proxy assignment (D11, D12)

| Mode | Input | Result |
|---|---|---|
| `each` | `lines`, one proxy per line | Profile 1 gets line 1, profile 2 gets line 2, in the order of the selection. Fewer lines than profiles is refused. Extra lines stay unused, and the reply counts them. |
| `roundRobin` | `lines` | Like `each`. After the last line it starts again at line 1. |
| `shared` | `line` | Every profile gets the same endpoint, each in its own row. |
| `provider` | `provider`, `country`, `lifetimeMinutes?` | Every profile gets its own provider source, so each holds its own lease (programmable-proxy spec D1). |
| `none` | none | Every profile loses its proxy. |

The order of the selection is the shown order of the tiles when the user opened the dialog. The
dialog lists the first 10 pairs, profile name and `type host:port`, before the user confirms.

The rules for each item:

1. All lines parse before the first write. A line that does not parse refuses the batch, with
   its line number.
2. A line with a scheme (`http://`, `https://`, `socks5://`) takes its type. A line without one
   is HTTP.
3. A profile whose proxy row no other profile uses gets the row updated in place.
4. A profile whose proxy row another profile uses, such as a clone, gets a new row. The other
   profile keeps its proxy.
5. The password goes to the keychain through `ProxyStore.create` or `update`, as today. No batch
   row, log line or reply holds a line, a username or a password.

The provider import button of the dialog calls `POST /api/proxy/providers/:provider/import` and
fills the list with `host:port:username:` lines. The provider list gives no password, so the
dialog adds one password field that applies to every imported line.

`parseProxy` and `ACCEPTED_FORMATS` move to `contracts/src/proxyLine.ts`. The editor paste field
(`ProxyPaste.tsx`) keeps its behavior. Only its import path changes.

### 2.8 Multi-select on the home screen (D13)

| Input | Result |
|---|---|
| Click the tile checkbox | Toggles that profile. The checkbox shows on hover, and on every tile while a selection exists. |
| Shift-click a checkbox | Selects every profile between the last clicked tile and this one, in the shown order. |
| "Select all N" in the selection bar | Selects every profile that the current filter shows. |
| Escape, or "Clear" | Empties the selection. |
| A filter, search or rail change | Drops the selected profiles that the new filter hides. |
| A poll that no longer lists a profile | Drops it from the selection. |

The selection lives in the UI state of the home screen. It is a per-window view choice, so it
needs no database row.

While a selection exists, the selection bar replaces the search and filter row. It holds "N
selected", "Select all N", "Clear", then Launch (a menu: Visible, Hidden), Stop, Proxy, Move to
group (a menu of the groups and "New group"), Tags (when profile-organisation exists) and More (a
menu: Clone, Self-test, Delete). A selected tile has an accent outline and a checked box. A
running tile keeps its accent ring.

![Home with a selection: Today and Target](assets/2026-11-22-bulk-actions/home-selection.svg)

### 2.9 CSV import (D8, D9, D18)

The file is UTF-8, with or without a byte order mark. The first line is the header. The
separator is a comma or a semicolon: the separator of the header line holds for the file.
Quoting follows RFC 4180. Column names are case-insensitive and may come in any order. An
unknown column refuses the file, so a typo does not drop data.

| Column | Required | Value |
|---|---|---|
| `name` | yes | 1 to 120 characters. |
| `group` | no | A group name. A new name creates the group once. An existing name matches without regard to case. |
| `device` | no | A device id of `GET /api/devices`, or a filter such as `os=Windows class=windows-desktop chrome=141 freshness=fresh`. Empty picks from every complete device. |
| `proxy` | no | One proxy line in a format of `ACCEPTED_FORMATS`. |
| `locale` | no | A locale id of `contracts/src/locales.ts`, such as `en-US`. Empty keeps the default. |
| `start_pages` | no | URLs separated by `\|`. Needs profile-organisation. |
| `tags` | no | Tags separated by `\|`. Needs profile-organisation. |
| `notes` | no | Up to 4000 characters. |
| `cookies_file` | no | An absolute path to a cookies file on this machine. Needs cookie-import-export, which owns the formats and the size limit. |

Example:

```csv
name,group,device,proxy,locale,notes
Shopper-US-07,Shop US,os=Windows chrome=141,socks5://u7:pw7@203.0.113.7:1080,en-US,Demo note
Shopper-US-08,Shop US,,203.0.113.8:8000:u8:pw8,en-US,
```

The preview (`POST /api/profiles/csv/preview`) returns one row per line:

| Field | Content |
|---|---|
| `row` | The line number in the file, the header is line 1. |
| `name`, `group`, `locale` | The parsed values. `group` says whether the group is new. |
| `device` | The device id and label, or the filter and its match count. The shortfalls of the device on this host. |
| `proxy` | `type host:port`, never the credentials. |
| `errors` | `{column, code, message}`, such as `unknown_locale`, `no_device_matches`, `invalid_proxy_line`, `needs_profile_organisation`. |
| `warnings` | Such as `duplicate_name`, `device_shortfall`, `shared_exit` (two rows with one proxy endpoint). |

A filter pick in the preview is a sample. The run deals the devices again under D10, so the
preview names the filter and its match count, not a final device.

A create item runs `createProfile`, then the cookies import when the row names a file. A failure
at any step removes the profile that the item created, with its proxy row and its user-data-dir,
through `removeProfileData`. The item then ends `failed` with the row number.

The core keeps the CSV text only for the length of the request and the job. No table and no log
holds it, because a proxy column holds passwords.

![CSV import: pick a file, then the preview](assets/2026-11-22-bulk-actions/csv-import.svg)

### 2.10 Device rules (D10)

The `device` cell of a CSV row and the device rule of "Create several" take three forms:

| Form | Pick |
|---|---|
| Empty, or "Random" | A complete device from the full catalog pool. |
| A filter | A complete device that matches every key. Keys: `os`, `class`, `chrome` (the major version) and `freshness` (`fresh` or `all`). |
| A device id | That device. An unknown id is a row error. |

One batch keeps one shuffled pool per distinct rule. Each pick takes the next device from that
pool. A used-up pool shuffles again. Devices with no shortfall on this host come first. A device
with a shortfall is dealt only when no fitting device matches, and its item gets the
`device_shortfall` warning with the shortfall lines of `deviceFit`.

### 2.11 Create several and the entry points (D17)

The top bar Import button opens a menu: "Profiles from CSV" (this spec) and "Profile backup"
(profile-backup-transfer, which owns `ImportDialog.tsx` and the archive). The New profile button
gains a menu arrow with "Create several". The first-run empty state keeps its two buttons, which
open the same choices.

"Create several" is a normal-width dialog:

| Field | Default | Rule |
|---|---|---|
| Count | 10 | 1 to 1000. |
| Name pattern | `Profile {n}` | Must hold `{n}`. `{n}` is zero-padded to the digits of the last number. |
| Start number | The next free number of the pattern | 1 or more. |
| Group | The group of the rail, else none | An existing group or a new name. |
| Device | Random | Random, a filter (OS, class, Chrome major) or one device (2.10). |
| Spread devices | On | Off picks each device independently. |
| Locale | The default locale | A locale of `LocalePicker`. |
| Proxy | None | None, a pasted list (one each or round robin) or a provider lease (2.7). |
| Notes | Empty | Up to 4000 characters. |

The dialog shows the first and the last name, such as "Shopper-US-07 to Shopper-US-16".

![Create several](assets/2026-11-22-bulk-actions/quick-create.svg)

![Assign proxies to the selection](assets/2026-11-22-bulk-actions/assign-proxy.svg)

![The progress panel: running, cancelling, finished with failures](assets/2026-11-22-bulk-actions/batch-progress.svg)

![Delete confirm with and without the trash](assets/2026-11-22-bulk-actions/delete-confirm.svg)

### 2.12 Sibling dependencies (D16)

| Piece | Owner | Before the owner lands | After |
|---|---|---|---|
| Tags (`tags` column, Tags menu, `tags` action) | profile-organisation | The column is a row error `needs_profile_organisation`. The menu entry is absent. The action answers 422 `invalid_params`. | The batch calls its tag service. |
| Start pages (`start_pages` column) | profile-organisation | Row error `needs_profile_organisation`. | The create item writes the start pages through its service. |
| Trash | profile-organisation | A bulk delete is permanent, with the typed count (2.4). | A bulk delete moves to the trash. |
| Cookies file (`cookies_file` column) | cookie-import-export | Row error `needs_cookie_import`. | The create item imports the file through its service. |

### 2.13 Detection safety (D21)

- A batch launch calls the same `launchProfile` as a tile. It adds no DevTools port, no
  `navigator.webdriver` and no extension.
- A batch writes the same profile rows as the editor. Each new profile gets its own noise seeds
  from `ProfileStore.create`.
- Device spread (D10) keeps a batch from piling many profiles onto one device model.
- The proxy dialog and the CSV preview warn when one exit endpoint serves several profiles. Many
  profiles behind one IP form a cluster that a site can link.
- Several launches at one moment from one exit can also form a link. The concurrency limit spaces
  them. Q4 asks whether a fixed gap between starts is wanted.

### 2.14 Components

| Element | Component | New or reused |
|---|---|---|
| Tile checkbox and selected outline | `ProfileTile.tsx` | Changed: a `selected` prop and an `onToggle(id, shift)` event. |
| Selection bar | `SelectionBar.tsx` | New: the toolbar row cannot hold the actions. |
| Action menus | The `.menu` markup of `ProfileTile.tsx` | Reused. |
| Progress panel | `BatchPanel.tsx` | New: no docked panel exists. |
| CSV dialog, Create several, Assign proxies, Delete confirm | `ui/Dialog.tsx` (normal and `wide`) | Reused. Four new dialog bodies. |
| Proxy list field | A `textarea` with the line count | New body. `ProviderImport.tsx` is reused for the import button. |
| Device rule field | `deviceFilter.ts` and the selects of `DevicePicker.tsx` | Reused. |
| Locale field | `LocalePicker.tsx` | Reused. |
| State chips | `Chip` of `ui/layout.tsx` | Reused. |
| Batch client | `api/client.ts` methods `startBatch`, `getBatch`, `listBatches`, `cancelBatch`, `previewCsv` | New. |

The repository keeps no capture of the shipped home screen, so the Today column of the home board
is a plain box. `2026-11-22-bulk-actions-boards.py` draws every board.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. `contracts/db/app-schema.sql` adds `batches` and `batch_items`. The loader adds them to an
   existing database. The migration never drops or rewrites the profile table.
2. `AppSettings` adds `bulkLaunchConcurrency`, default 2. An old database reads the default.
3. No environment variable and no secret is added.

### 3.2 Documentation

- `docs/architecture.md` gains a "Batches" section: the routes, the item states, the limits and
  the restart rule.
- The Help text of the CSV dialog lists the columns, and the "Copy header" button copies the
  header line.

### 3.3 Synthetic checks

The gate command (`python3 .claude/agent-harness/bin/ah config get harness.gateCommand`) runs
them. They use the fake engine, so no window opens. `ah spec render` checks this document.

| Case | Required observation |
|---|---|
| Batch launch limit | A launch batch of 10 with `bulkLaunchConcurrency` 2, on an engine stub that holds each launch, never has more than 2 items `running`. Every item ends `done`. |
| Memory guard | With available memory stubbed at 1.0 GiB, the first launch item fails `low_memory` and the rest are `skipped`, `low_memory`. No engine starts. |
| Hidden unavailable | A hidden launch batch on a host with no compositor: item 1 fails `display_unavailable`, the rest are `skipped` with it. |
| Cancel | Cancel during a launch batch of 10: items in flight end `done`, queued items end `cancelled`, the batch ends `cancelled`. |
| Restart | A core stopped during a batch, then started: the open items read `interrupted`, the batch reads `interrupted`, and no new engine starts. |
| Retention | After 25 finished batches, `GET /api/batches` lists 20. |
| Other batch | A profile in a running batch is `skipped`, `in_other_batch`, in a second batch. |
| Too many | 1001 profile ids answer 413 `too_many_items`. A 3 MiB CSV answers 413 `csv_too_large`. |
| CSV preview | A file with an unknown locale, a bad proxy line and a duplicate name gives two row errors and one warning, and writes no row. |
| CSV separators | A semicolon file, a BOM and a quoted cell with a comma parse like the comma file. |
| Unknown column | A header with `nmae` is refused with the column name. |
| Invalid rows | A file with one invalid row is refused 422 `invalid_rows`. With `skipInvalid` the valid rows are created and the invalid row is `skipped`, `invalid_row`. |
| Row all or nothing | A row whose cookies step fails (stub service) leaves no profile, no proxy row and no user-data-dir. |
| Device spread | 20 profiles from a filter that matches 8 fitting devices use each device 2 or 3 times. A filter with only shortfall devices gives `device_shortfall` warnings. |
| Proxy each | 5 profiles and 4 lines answer 422 `not_enough_proxies`. 5 lines give one line each, in the selection order. |
| Proxy shared | 3 profiles in shared mode get 3 proxy rows with one endpoint. An edit of one leaves the other two unchanged. |
| Proxy on a clone | A clone and its source share a row. A bulk assignment to the clone gives it a new row, and the source keeps its proxy. |
| No secret stored | After a proxy batch and a CSV batch, `batches`, `batch_items` and the core log hold no password and no username. |
| Parser moved | The UI paste field and the core parse each line of the parser tests to the same fields. |
| Delete without trash | Selecting 12 profiles shows "Delete 12 permanently", disabled until "12" is typed. |
| Multi-select | Shift-click from tile 2 to tile 6 selects 5. A search that hides 2 of them leaves 3 selected. Escape clears. |
| Panel reattach | A reload during a batch reopens the panel with the same counts. |
| Settings range | `PATCH /api/settings` with `bulkLaunchConcurrency` 7 answers 422. |

### 3.4 Live qualification

- **L1. Hidden batch launch on a Linux host.** Create 6 test profiles with no proxy through
  "Create several". Start a hidden launch batch with `bulkLaunchConcurrency` 2, then 6. Record per
  run the time from batch start to the last `done`, the peak of the summed engine PSS and the
  lowest `MemAvailable`. No window opens on the desktop. Stop and delete the profiles after. No
  site account and no paid proxy is used. The readings set the default of Q1.

### 3.5 Risks

- **Memory exhaustion.** Many engines fill memory and swap. The memory guard and the launch limit bound it. The guard reads available
  memory, which does not count the start peak of launches in flight.
- **A big batch from one exit.** Many profiles behind one proxy endpoint can be linked by a site.
  The preview and the proxy dialog warn. The user decides.
- **Duplicate names.** MCP selection by name refuses a shared name. The preview warns, and the
  quick form numbers from the next free number.
- **A sibling lands late.** The CSV columns and menus of tags, start pages and cookies stay
  refused until profile-organisation and cookie-import-export land. The rest of the feature works
  without them.
- **A large grid.** The tile grid renders every profile with no paging. Near 1000 profiles the
  home screen may slow down. That is not measured.
- **A long job across a restart.** A restart marks the batch `interrupted` and resumes nothing.
  The user starts "Retry failed" on purpose.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Is 2 the right default for launches in flight? | 2, until L1 gives the timing and the memory. |
| Q2 | Is 1000 items per batch enough? | 1000. |
| Q3 | Should the CSV take a separate `proxy_type` column? | No. The scheme of the line gives the type, and no scheme is HTTP. |
| Q4 | Should a launch batch wait a fixed gap between starts, to space starts from one exit? | No gap. The concurrency limit alone spaces them. |
| Q5 | Should the selection survive a filter change, with a "3 hidden" note? | No. A filter change drops the hidden profiles (D13). |
| Q6 | Should the MCP server get a batch tool? | No. Agents use the HTTP routes. |

### Live readings, 2026-11-23

L1 ran on a Linux host, from the branch of this spec.

| Field | Value |
|---|---|
| Engine | A component build of Chromium 141.0.7390.54. This is not the release build. |
| Core | A private core on port 5233 with a temporary data folder, `--no-sandbox --password-store=basic --ozone-platform=wayland`, MCP off, and the exit-IP and geo URLs on a local stub. |
| Profiles | 6 profiles from one `createMany` batch (`os=Windows`), no proxy, one start page on a local server (`http://127.0.0.1:5235/`). |
| Sampling | Every 1 s: the summed `Pss` of `/proc/<pid>/smaps_rollup` for each process under the core whose executable is the engine, and the same for `kwin_wayland`. |

| Measure | Concurrency 2 | Concurrency 6 |
|---|---|---|
| Batch start to the last `done` | 4.2 s | 3.7 s |
| Items `done` | 6 of 6 | 6 of 6 |
| Peak summed engine PSS, up to 20 s after the last `done` | 1433 MiB | 1409 MiB |
| Peak summed engine PSS before the last `done` | 1231 MiB | 1014 MiB |
| Peak summed hidden compositor PSS | 457 MiB | 457 MiB |
| Peak of engine and compositor PSS together | 1887 MiB | 1866 MiB |
| Engine processes at the peak | 48 | 48 |
| Stop batch to the last `done` | 0.4 s | 0.7 s |
| Engine processes after the stop batch | 0 | 0 |

No window opened on the desktop. The engine sockets connected 42 times to the 6 hidden compositors, 0 times to `wayland-0`, 0 times to X11 and 0 times to the decoy desktop of the core. A 1 s sample is coarse for a batch of about 4 s, so the peak before the last `done` can miss a short spike. The available-memory readings of the host stay out of the repository.

One engine held about 240 MiB PSS and one compositor about 76 MiB. Section 1.3 gives about 650 MB and 230 MB for the release build with real pages. The component build splits its shared libraries over more processes, and one local page loads little, so these readings do not replace 1.3 for sizing. Concurrency 6 did not shorten the batch here.

The script is a one-off `bulk_l1.py` outside the repository. It starts a private session bus, a decoy `kwin_wayland --virtual` as the core's `WAYLAND_DISPLAY`, the local page and stub servers and the core. It then runs `PATCH /api/settings`, a launch batch and a stop batch per concurrency, and a delete batch at the end. It stops every process it started and deletes the data folder.

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: every open question of section 3 takes its default as the answer, and the build starts. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | A client starts a bulk action with one `POST /api/batches`, reads its progress with `GET /api/batches/:id` and stops it with `POST /api/batches/:id/cancel`. The job keeps running when the UI window closes. | The "Batch launch limit" and "Cancel" checks, and a test that closes the client and reads the batch to its end. | merged |
| D2 | Batch and item states survive a core restart. A restart marks open items `interrupted` and starts no engine. | The "Restart" check. | merged |
| D3 | Each batch item gives the same result and the same error code as the single route for that profile. | A test runs each action once singly and once in a batch of one, and compares the profile and the code. | merged |
| D4 | The core refuses more than 1000 items and a CSV over 2 MiB, keeps launches in flight at or below `bulkLaunchConcurrency`, and refuses a setting outside 1 to 6. | The "Too many", "Batch launch limit" and "Settings range" checks. | merged |
| D5 | Below 1.5 GiB of available memory a launch item fails `low_memory` and the remaining launch items are `skipped` with it. | The "Memory guard" check. | merged |
| D6 | A `display_unavailable` failure skips the rest of the batch with that code. | The "Hidden unavailable" check. | merged |
| D7 | Cancel lets items in flight finish, marks queued items `cancelled`, and the panel offers "Stop launched" after a launch batch. | The "Cancel" check and a UI test. | merged |
| D8 | The CSV preview writes nothing and reports row errors and warnings. A batch with an invalid row is refused unless `skipInvalid` is true. | The "CSV preview", "CSV separators", "Unknown column" and "Invalid rows" checks. | merged |
| D9 | A failed create row leaves no profile, proxy row or user-data-dir. | The "Row all or nothing" check. | merged |
| D10 | Random and filtered picks spread over the matching fitting devices, and a shortfall device comes with a warning. | The "Device spread" check. | merged |
| D11 | Proxy assignment gives each profile its own row in every mode, refuses short lists and bad lines before any write, and never changes the proxy of a profile outside the batch. | The "Proxy each", "Proxy shared" and "Proxy on a clone" checks. | merged |
| D12 | The UI paste field and the core parse every proxy line format to the same fields. | The "Parser moved" check. | merged |
| D13 | Checkbox, shift-click range, "Select all N", Escape, and the filter rule work on the home grid. | The "Multi-select" check. | merged |
| D14 | The progress panel shows counts, per-item states and errors, Cancel and "Retry failed", and reopens after a reload. | The "Panel reattach" check and a UI test of a batch with a failed item. | merged |
| D15 | Without a trash, a bulk delete of 10 or more needs the typed count. With the trash of profile-organisation, the batch moves profiles to the trash. | The "Delete without trash" check. The trash case: `app/core/tests/batchParity.integration.test.ts` reads the batch-deleted profile in the trash, and `SelectionBar.test.tsx` shows "Move 12 to trash". | merged |
| D16 | Before profile-organisation and cookie-import-export land, the `tags`, `start_pages` and `cookies_file` columns give row errors that name the owner, and the Tags menu is absent. | A CSV test with each column, and a UI test. With both siblings: `batchOrganisation.test.ts`, `csvCookies.test.ts` and the Tags menu tests of `SelectionBar.test.tsx`. | merged |
| D17 | "Create several" creates N profiles with the pattern, group, device rule, locale, proxy rule and notes. | A UI test creates 12 profiles and reads their names, groups and locales. | merged |
| D18 | A duplicate name gives a `duplicate_name` warning, and "Create several" starts at the next free number. | The "CSV preview" check and a UI test with "Profile 1" to "Profile 3" present. | merged |
| D19 | A profile in an active batch is `skipped` with `in_other_batch`, and a tile launch during a batch starts at once. | The "Other batch" check and a test that launches from a tile while a batch holds its two slots. | merged |
| D20 | The core keeps the 20 newest finished batches. | The "Retention" check. | merged |
| D21 | A batch launch adds no page-readable signal, and the proxy dialog and the preview warn about a shared exit. | A test compares the engine arguments of a batch launch and a tile launch. A UI test reads the warning. | merged |
| R1 | No batch table, item row, reply or log line holds a proxy username, a password or the CSV text. | The "No secret stored" check. | merged |
| R2 | `docs/architecture.md` describes the batch routes, the states, the limits and the restart rule. | Read the section. | merged |
| R3 | L1 records the time, the peak engine PSS and the lowest available memory of a 6-profile hidden batch at concurrency 2 and 6 on a Linux host, with no window on the desktop. | The L1 record with its date. | proven |
