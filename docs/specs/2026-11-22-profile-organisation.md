# Profile organisation: tags, status labels, search, trash and start pages

Date: 2026-11-22
Status: approved

A user with many profiles cannot find one fast. The home searches only the name, the device line,
the exit country and the group. The status list is fixed to five words in a database check. A
delete removes the profile folder at once, with no way back. A profile always opens on its last
session and never on a page the user chose. This spec delivers:

1. **Tags.** Many tags per profile, each with a color. The user creates, renames, recolors and
   deletes them, and filters the home by them.
2. **Status labels.** A list that the user edits: names, colors, order. The five current statuses
   become the first entries of the list, so no profile loses its status.
3. **Search, filters and sort.** One search box over name, notes, tags, proxy host and device.
   Filters for group, tag, status, running, hidden, device type and proxy country. Five sorts.
4. **Notes.** The existing notes field becomes searchable, gets a length limit and shows on the
   tile.
5. **Trash.** Delete moves a profile to the trash. The user restores it, deletes it for good, or
   empties the trash. The core purges a profile after a number of days the user sets.
6. **Start pages.** A list of URLs per profile that open at each launch, in the same way as a URL
   the user types.

## 1. Scope and current behavior

### 1.1 What the user asked

The agent offered a ranked list of common antidetect features that the app lacks. The owner
approved features 1 to 8, 10 and 11, declined 9 and deferred 12. Each approved feature gets its
own spec.

The approved row of the feature table:

| # | Feature | What it is |
|---|---|---|
| 11 | Profile organisation | Tags, status labels, search, a trash bin that can restore, start pages per profile |

The scope of this row also covers notes per profile, the filter list, sorting and the
auto-purge after N days.

### 1.2 Acting accounts

All behavior is local to one core daemon and its app database. No live account is needed. The
start page checks load pages from a local test server only.

### 1.3 Current implementation (before this spec)

| Area | Implemented | Gap |
|---|---|---|
| Groups | `groups` table in `contracts/db/app-schema.sql`, `app/profiles/src/groups.ts`, `GET /api/groups`, `POST /api/groups`. The rail lists groups with counts and a New group action. | No rename and no delete route. This spec keeps groups as they are (1.5). |
| Status | `profiles.status` with `CHECK (status IN ('new', 'warming', 'active', 'flagged', 'retired'))`. `ProfileStatus` in `app/profiles/src/index.ts` and `app/ui/src/api/types.ts`. The editor shows a status select in edit mode only. The toolbar has a status filter. | The list is fixed by the check. The tile does not show the status. No color. |
| Notes | `profiles.notes`, a textarea in `app/ui/src/screens/editor/IdentityGroup.tsx`, `notes` in `ProfileDetail`. | Not in `ProfileSummary`, not searchable, not on the tile, no length limit. |
| Tags | None. `git grep` finds no tag table, type or route. | All of it. |
| Search | `filterProfiles` in `app/ui/src/screens/profileFilter.ts` runs in the browser over the polled list: name, OS, Chrome version, exit country and group name. `ProfileFilter` in the store matches the name only. `GET /api/profiles` takes no query. | No notes, tags, proxy host or form factor. API and MCP clients cannot filter. |
| Filters | The rail picks All, Running or one group. The toolbar picks one status. | No tag, hidden, device type or proxy country filter. One status at a time. |
| Sort | `recent` (last launch) and `name`. | No created, status or trust sort. |
| Delete | `DELETE /api/profiles/:id` calls `CoreApi.deleteProfile`, which stops the session and runs `removeProfileData` in `app/core/src/profileRemoval.ts`: the lease, the window icon, an unshared proxy row, the user-data-dir, then the row. | No trash, no restore. A mistake loses the cookies and the history for good. |
| Launch pages | `buildRealEngineCommand` in `app/engine-host/src/engineCommand.ts` passes `--restore-last-session` and no URL (app spec D39). | No start page. |
| MCP | `list_profiles` in `contracts/src/mcpTools.ts` takes no argument and lists the launched profiles: `id`, `name`, `focused`, `engine` (`app/core/src/mcpTarget.ts`). | No filter, no status, no tags. |

The home today has a rail with groups, a search field, a status filter and a sort.

### 1.4 Related specs

This spec continues `2026-11-19-antidetect-app.md` (the tile home, 2.3, and the grouped editor,
2.5). It uses the hidden display of `2026-11-21-hidden-display.md` and the tab methods of
`2026-11-20-agent-control-real-engine.md` 2.13.

| Earlier row | Change in this spec |
|---|---|
| Browser spec `2026-11-17-antidetect-browser.md` 2.4, Identity: "a status (new, warming, active, flagged, retired)" | The status is an entry of a user list. The five values become its first entries (D3). |
| Browser spec R10: "lists, creates, clones, groups, exports and deletes profiles" | A delete moves the profile to the trash. A purge deletes it (D6). |
| App spec 2.3: "The toolbar above the grid holds search, a status filter, a sort and the profile count." | The toolbar holds search, a Filters button, a sort and the count. Active filters show as chips (D5). |
| App spec R37: "The home searches, filters by status and groups the tiles." | The core runs search and filters. The home sends the query (D4). |
| App spec D39: every launch reopens the last session. | Unchanged. Start pages open after the restore, in new tabs, and skip a URL already open (D9). |
| Agent-control spec 2.13 (D15), `newTab` | `newTab` gains an optional `foreground` (D10). |
| Agent-control spec D12: `list_profiles` lists the launched profiles. | Still the launched profiles. It gains filters and the status and tags of each profile (D12). |
| Python-client spec, `Client.delete_profile`: "Delete the profile and its data." | Unchanged for the client. It sends `?permanent=true` (D8). |

Sibling specs of 2026-11-22 that depend on this one:

| Spec | What it takes from this spec |
|---|---|
| `2026-11-22-bulk-actions.md` | The tag model and its store operation for many profiles at once (D2), and the trash for a bulk delete (D6). It owns the multi-select UI and its routes. |
| `2026-11-22-profile-backup-transfer.md` | Whether an archive carries tags, the status and the start pages. It owns the archive format. |
| `2026-11-22-team-sharing.md` | How tags, statuses and the trash sync between machines. It owns the server part. |

### 1.5 Exclusions

- Group rename and nested groups. Amendment A2 adds group delete.
- A saved search or a smart group.
- The multi-select UI, bulk tag, bulk status and bulk delete. `2026-11-22-bulk-actions.md` owns
  them.
- Full-text ranking, fuzzy match and accent folding. Search is a case-insensitive substring match.
- A start page with a script, a cookie or a form value. A start page is one URL.
- A trash for groups, tags, statuses, proxies or scripts. Only profiles go to the trash.
- The disk size of a trashed profile in the trash view.
- Encryption of notes at rest. The app database holds notes as plain text, as today (3.5).
- MCP tools that create, edit, delete or restore a profile.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | Every new piece of state lives in the app database: three new tables and three new columns. See 2.2. | Shared and durable state lives in the database (instance-agnostic rule). | A JSON file in the data folder: a second replica cannot read it. |
| D2 | Tags are rows of a `tags` table with a unique name and a `#RRGGBB` color. A join table links a profile to 0 to 100 tags (A4). See 2.3. | Many tags per profile need a join. A rename then changes one row. | A comma list in a profile column: a rename rewrites every profile, and a filter needs `LIKE`. |
| D3 | Statuses are rows of a `profile_statuses` table. A new `profiles.status_id` column holds the status. The five seeded rows keep the ids `new`, `warming`, `active`, `flagged` and `retired`. See 2.4. | The old column has a `CHECK` that refuses a new value. SQLite cannot drop a `CHECK` without a table rebuild. | A rebuild of `profiles`: the app spec says a migration never drops the profile table. |
| D4 | The core runs search, filters and sort on `GET /api/profiles`. A new `GET /api/profiles/facets` gives the counts for the rail and the filter menu. The home sends its query and draws the answer. See 2.5. | One filter implementation serves the UI, HTTP clients and MCP. Notes stay out of the polled list. | The filter in the browser and a copy in the core: two copies drift. Notes in every poll: up to 10,000 characters per profile every 2.5 s. |
| D5 | The toolbar gets a Filters menu, and each active filter shows as a removable chip. The rail adds a Tags section and a Trash entry. See 2.6. | Seven filter kinds do not fit in the toolbar as selects. | One select per filter kind: seven selects push the sort off a 1440 px window. |
| D6 | A delete sets `profiles.deleted_at` and keeps the user-data-dir. Restore clears it. A purge runs the delete of today. See 2.7. | The user asked for a trash bin that can restore. The cookies and the history are the value of a profile. | A move of the folder to a trash folder: a rename across disks can fail, and the row must still hold the path. |
| D7 | The core purges a trashed profile after `trashRetentionDays`, default 30. A purge pass runs at core start and each hour, under a claim row in `settings`. See 2.8. | A trash that never empties fills the disk with profile folders. A claim keeps one purge pass at a time. | A timer per replica with no claim: two replicas purge the same profile at once. |
| D8 | An ephemeral profile skips the trash. `DELETE /api/profiles/:id?permanent=true` purges at once. The Python client sends `permanent=true`. See 2.7. | An ephemeral profile is throwaway by contract. The Python client documents that delete removes the data. | Trash for every delete: a scripted client fills the trash in one run. |
| D9 | Start pages are an ordered list of up to 10 `http` or `https` URLs in the profile options. The core opens them after the engine confirms the launch, through the engine endpoint `newTab`. A URL already open in a restored tab is skipped. See 2.9. | `newTab` opens a tab through Chrome's own tab path with a typed transition and a user gesture. The page cannot tell it from a typed URL. | URLs on the engine command line: Chrome adds them to every restored session, so tabs pile up. Chrome's startup URL preference: it turns off session restore (app spec D39). |
| D10 | `newTab` gains an optional `foreground`. The first start page opens in the foreground. When the window holds only an empty start tab, the core closes that tab after the start pages open. See 2.9. | The user sees the first start page, not an empty tab. | `navigate` on the empty tab: the engine `navigate` sets no user gesture, so the request lacks `Sec-Fetch-User: ?1` (2.9). |
| D11 | Notes keep their column. The core refuses a note over 10,000 characters. The tile shows a notes icon with the first line as its title. See 2.10. | Notes exist. The gap is search, a limit and a sign on the tile. | A separate notes table with history: no request for history. |
| D12 | `list_profiles` keeps listing the launched profiles. It gains optional `search`, `tag` and `status` arguments, and each entry gains `status` and `tags`. See 2.11. | An agent picks among running profiles by tag ("the warming ones"). MCP has no launch tool, so idle profiles stay out. | Listing every profile in MCP: it changes agent-control D12 for no tool that uses it. |

### 2.2 Data model and migration (D1)

| Object | Shape | Notes |
|---|---|---|
| `tags` | `id TEXT PRIMARY KEY`, `name TEXT NOT NULL`, `color TEXT NOT NULL`, `created_at TEXT NOT NULL` | `CREATE UNIQUE INDEX idx_tags_name ON tags(name COLLATE NOCASE)`. |
| `profile_tags` | `profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE`, `tag_id TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE`, `PRIMARY KEY (profile_id, tag_id)` | Index on `tag_id`. A new table, so the foreign keys hold on an upgraded database too. |
| `profile_statuses` | `id TEXT PRIMARY KEY`, `name TEXT NOT NULL`, `color TEXT NOT NULL`, `position INTEGER NOT NULL`, `created_at TEXT NOT NULL` | `CREATE UNIQUE INDEX idx_profile_statuses_name ON profile_statuses(name COLLATE NOCASE)`. |
| `profiles.status_id` | `TEXT` | Added by `addMissingColumns` in `app/profiles/src/db.ts`. That function copies no `REFERENCES` clause, so the store enforces the link (2.4). |
| `profiles.deleted_at` | `TEXT` | ISO 8601. `NULL` means live. Index `idx_profiles_deleted`. |
| `profile_options.start_pages` | `TEXT` | A JSON array of URL strings. `NULL` means none. |
| `settings` rows | `trashRetentionDays`, `trashPurgeClaim` | The existing key/value table. |

`openDatabase` runs one new step after `addMissingColumns`, in one transaction:

1. When `profile_statuses` is empty and no profile has a `status_id`, insert the five seeded rows
   of 2.4.
2. Set `status_id = status` on every profile row whose `status_id` is `NULL`.

Both steps are idempotent. A second start changes no row. The migration never drops a table, never
drops a column and never deletes a profile. The old `profiles.status` column stays in place. The
store stops reading and writing it, so new rows keep its default `'new'`.

### 2.3 Tags (D2)

A tag has a name of 1 to 32 characters after trimming, unique without regard to case. Its color is
`#RRGGBB`. A new tag takes the next color of `PROFILE_PALETTE` in
`contracts/src/profileIdentity.ts` when the request names none. A profile holds 0 to 100 tags (A4).

| Route | Body | Result |
|---|---|---|
| `GET /api/tags` | none | `[{ id, name, color, count }]`, by name. `count` counts live profiles only. |
| `POST /api/tags` | `{ name, color? }` | `201` and the tag. A taken name gives `409` with `code: "tag_exists"`. |
| `PATCH /api/tags/:id` | `{ name?, color? }` | The tag. Same `409` on a taken name. |
| `DELETE /api/tags/:id` | none | `204`. The tag leaves every profile. No profile changes otherwise. |
| `POST /api/profiles`, `PATCH /api/profiles/:id` | `tagIds: string[]` | Replaces the tag set. An unknown id gives `422` with `code: "unknown_tag"`. More than 100 gives `422` with `code: "too_many_tags"` (A4). |

`ProfileSummary` and `ProfileDetail` gain `tags: [{ id, name, color }]`, by name. The profile
store gains `assignTag(tagId, profileIds, "add" | "remove")`, which changes many profiles in one
transaction. `2026-11-22-bulk-actions.md` exposes it over HTTP. A clone copies the tags.

### 2.4 Status labels (D3)

The seeded rows, in order:

| Position | `id` | `name` | `color` |
|---|---|---|---|
| 0 | `new` | New | `#2563EB` |
| 1 | `warming` | Warming | `#CA8A04` |
| 2 | `active` | Active | `#16A34A` |
| 3 | `flagged` | Flagged | `#DC2626` |
| 4 | `retired` | Retired | `#6C7874` |

A user status gets a fresh id. The status at position 0 is the status of a new profile and of a
clone. The list holds 1 to 30 statuses, each with a unique name of 1 to 24 characters.

| Route | Body | Result |
|---|---|---|
| `GET /api/statuses` | none | `[{ id, name, color, position, count }]`, by position. |
| `POST /api/statuses` | `{ name, color }` | `201`, added at the end. `409` `status_exists` on a taken name. |
| `PATCH /api/statuses/:id` | `{ name?, color? }` | The status. |
| `PUT /api/statuses/order` | `{ ids: string[] }` | The list in the new order. The ids must be exactly the current set, else `422` `order_mismatch`. |
| `DELETE /api/statuses/:id?replaceWith=<id>` | none | `204`. Every profile with the status, trashed ones too, moves to `replaceWith` in the same transaction. A status in use with no `replaceWith` gives `409` `status_in_use` with the count. The last status gives `409` `last_status`. |

`ProfileSummary.status` and `ProfileDetail.status` stay strings and now hold the status id. The
seeded ids equal the old values, so a client that reads `status` keeps working. `PATCH
/api/profiles/:id` with an unknown `status` gives `422` with `code: "unknown_status"`. The UI reads
names and colors from `GET /api/statuses`.

### 2.5 Search, filters and sort (D4)

`GET /api/profiles` takes these query parameters. Each is optional. Different parameters combine
with AND. Repeated values of one parameter combine with OR.

| Parameter | Values | Matches |
|---|---|---|
| `search` | text | Each word of the text, split on spaces, matches at least one field: the name, the notes, a tag name, the group name, the proxy host, the device OS, the short OS, `chrome <version>`, the form factor, the exit country. Case-insensitive substring. |
| `group` | a group id, or `none` | The profile's group. |
| `tag` | a tag id, repeatable | The profile holds the tag. |
| `status` | a status id, repeatable | The profile's status. |
| `running` | `true` | Tile status `running` or `launching`. |
| `display` | `hidden` or `visible` | A running session on that display (hidden-display spec 2.5). |
| `formFactor` | `desktop` or `mobile` | The bound device. |
| `country` | an ISO 3166-1 alpha-2 code, repeatable, or `none` | The exit country of the last proxy check. `none` matches a profile with no proxy or no check. |
| `sort` | `recent` (default), `name`, `created`, `status`, `trust` | `recent`: last launch, newest first, never-launched last. `created`: newest first. `status`: list position. `trust`: highest score first, none last. Every sort breaks ties by name. |

The proxy host is the static host, or the host of the current lease for a provider or script
source. A trashed profile never matches. An unknown parameter value gives `422` with
`code: "invalid_query"` and names the parameter. The answer stays a JSON array of
`ProfileSummary`, so `Client.profiles()` keeps working.

`GET /api/profiles/facets` answers the counts of all live profiles, with no search and no filter: `{ all, running, hidden, trash, groups: [{ id, count }], tags: [{ id, count }],
statuses: [{ id, count }], countries: [{ code, count }], formFactors: { desktop, mobile } }`.

The filter runs in one pure module of the core over the summaries. A profile's notes stay in the
core, so the polled list does not grow with them. With 2,000 profiles, a filtered
`GET /api/profiles` answers in 200 ms or less on a Linux host (3.3).

### 2.6 The home (D5)

![Home: Today and target, with the Tags rail section, the Trash entry, filter chips and the tile status and tags](assets/2026-11-22-profile-organisation/home-tiles.svg)

| Element | Behavior | Component |
|---|---|---|
| Rail, Tags | Under Groups: each tag with its color dot and count. A click filters by that tag. | `SideItem` with a new dot. |
| Rail, Trash | At the foot of the rail with the trash count. Opens the trash view (2.7). | `SideItem`. |
| Search | Placeholder "Search name, notes, tags, proxy, device". The home sends the query 150 ms after the last key. | Existing search input. |
| Filters | A button with the count of active filters. It opens a menu with Status, Tags, Device, Proxy country and Display sections. Each option shows its facet count. | New `FilterMenu`, built from `Chip` and the kit checkbox. |
| Filter chips | One chip per active value under the toolbar, each with a close icon, and "Clear all". | `Chip` with a close button. |
| Sort | Recent, Name, Created, Status, Trust score. | Existing select. |
| Tile, status | A chip with the status color dot and name, after the live status chip. | `Chip` with a dot color. |
| Tile, tags | Up to three tag chips, then "+N". | `Chip`. |
| Tile, notes | A notes icon when the profile has notes. Its title is the first line, up to 120 characters. | New `note` icon in `app/ui/src/ui/icons.tsx`. |
| Tile, delete | The menu says "Move to trash". It needs no confirm. A toast says "Moved Shopper-US-01 to the trash" with an Undo button that restores. | Existing `Toasts`. |

The home keeps its query in `localStorage` as a per-viewer convenience, inside `try`/`catch`. A
missing or broken entry gives the empty query.

![Filters menu open, and the empty state when no profile matches](assets/2026-11-22-profile-organisation/home-filters.svg)

The empty state for no match says "No profile matches the filter." and offers "Clear filters".

### 2.7 Trash (D6, D8)

| Action | Route | Behavior |
|---|---|---|
| Move to trash | `DELETE /api/profiles/:id` | Stops a running session, forgets the proxy lease, and sets `deleted_at`. Keeps the row, the user-data-dir, the proxy row, the options and the tags. `204`. |
| Delete at once | `DELETE /api/profiles/:id?permanent=true` | Runs `removeProfileData` as today. Works on a live or a trashed profile. `204`. |
| List the trash | `GET /api/trash` | `[ProfileSummary & { deletedAt, purgeAt }]`, newest deletion first. `purgeAt` is `null` when retention is off. |
| Restore | `POST /api/profiles/:id/restore` | Clears `deleted_at`. Returns the summary. A live profile gives `409` `not_in_trash`. |
| Empty the trash | `DELETE /api/trash` | Purges every trashed profile. Returns `{ purged, failed: [{ id, message }] }`. |

A trashed profile refuses launch, show, focus, clone, edit, proxy check and self-test with `409`
and `code: "profile_in_trash"`. `GET /api/profiles/:id` still answers, with `deletedAt` set. The
MCP resolver skips trashed profiles when it matches a name, so a trashed name causes no
ambiguity. An ephemeral profile never enters the trash: its delete purges at once, as today.

The window icon stays until the purge, because a restore needs it. A proxy row that only a trashed
profile uses stays until the purge, because `removeUnshared` counts the trashed profile as a user.
A group, tag or status delete changes trashed profiles in the same way as live ones.

![Trash view with restore and delete forever, and the empty trash](assets/2026-11-22-profile-organisation/home-trash.svg)

The trash view lists each profile with its name, group, tags, the deletion date and "Purges in N
days". Each row has Restore and Delete forever. Delete forever and Empty trash each ask for an
inline confirm, in the same way as the tile delete today.

### 2.8 Auto-purge (D7)

`trashRetentionDays` is an `AppSettings` field: an integer from 0 to 365, default 30. 0 turns the
auto-purge off. Settings shows it under Organisation.

The purge pass runs at core start and then each hour. A pass first claims the `trashPurgeClaim`
row: one `UPDATE` sets it to the current time where the stored time is older than 50 minutes or
absent. A pass that changes no row stops, because another pass holds the claim. The pass then
purges each profile whose `deleted_at` is older than the retention. Each purge runs in
`sessions.whileIdle` and calls `removeProfileData`, which deletes the row last. A failed purge
goes to the service journal with the id and the folder, and the next pass retries it.

### 2.9 Start pages (D9, D10)

`ProfileOptions` gains `startPages: string[]`, default `[]`. The editor shows them in a new "On
launch" section of the Identity group (2.12).

Each entry is checked when it is saved:

| Input | Result |
|---|---|
| `example.com/path` | Stored as `https://example.com/path`. |
| `http://` or `https://` URL | Stored as the WHATWG URL serialization. |
| Any other scheme (`file:`, `chrome:`, `javascript:`, `data:`) | `422` `invalid_start_page`, with the entry. |
| Longer than 2,048 characters, or more than 10 entries | `422` `invalid_start_page`. |

After the engine confirms `launch`, and before `POST /api/profiles/:id/launch` answers, the core
opens the start pages through the session's `AutomationClient`:

1. `listTabs`, to read the restored tabs.
2. For each start page in order, skip it when a tab already shows the same URL without its
   fragment.
3. Open the first remaining start page with `newTab { url, window: false, foreground: true }`
   and each other one with `foreground: false`.
4. When step 1 found exactly one tab and it showed `about:blank` or `chrome://newtab/`, close it
   with `closeTab`.

The launch body gains `startPages: boolean`, default `true`. `false` skips the start pages, for
a script that drives its own tabs. The launch answer gains
`startPages: { opened: string[], skipped: string[], failed: [{ url, message }] }`. A failed start
page never fails the launch. The step has a total limit of 5 s. A hidden launch opens start pages
in the same way.

**Why the page cannot tell.** The engine `newTab` calls `chrome::AddAndReturnTabAt`. In Chromium
141 source, that function builds `NavigateParams` with `PAGE_TRANSITION_TYPED`, and
`NavigateParams.user_gesture` defaults to true. The request then carries what Chrome sends for an
address-bar navigation: `Sec-Fetch-Site: none`, `Sec-Fetch-Mode: navigate`,
`Sec-Fetch-Dest: document`, `Sec-Fetch-User: ?1`, and no `Referer`. The page reads
`document.referrer` as empty and the navigation entry type as `navigate`. The transition type
itself is not readable by a page. This reading of the source is not yet confirmed on the build, so
3.3 checks the headers.

The engine `navigate` method of `navigate_method.cc` calls `LoadURLWithParams` with a typed
transition but sets no `has_user_gesture`. Its request therefore lacks `Sec-Fetch-User: ?1`. This
spec does not use it, and reports the gap to the owner of the agent-control spec (3.5).

No start page adds a DevTools port, an extension or a command-line switch. The endpoint is the
existing Unix socket of the session.

### 2.10 Notes (D11)

The note limit is 10,000 characters. `POST` and `PATCH /api/profiles` refuse a longer note with
`422` and `code: "notes_too_long"`. The editor textarea shows a character counter under it.
`ProfileSummary` gains `notesPreview`: the first line of the note, cut to 120 characters, or
`null`. The full note stays in `ProfileDetail` only.

### 2.11 MCP and HTTP clients (D12)

`list_profiles` takes three optional arguments: `search` (the text rule of 2.5), `tag` (a tag id
or an exact tag name, repeatable as an array) and `status` (a status id or an exact name). Each
entry gains `status` (the status name) and `tags` (the tag names). It still lists launched
profiles only. An unknown tag or status name gives the tool error `invalid_argument`.

HTTP clients use the parameters of 2.5. `packages/antidetect-client` keeps
`Client.profiles()` as it is, and `Client.delete_profile` sends `?permanent=true` (D8).

### 2.12 The editor and Settings

![Editor Identity group: status, tags, notes and the On launch section](assets/2026-11-22-profile-organisation/editor-identity.svg)

| Element | Behavior | Component |
|---|---|---|
| Status | A select of the user list, with color dots. It now shows in create mode too, with position 0 chosen. | Existing select. |
| Tags | The tag chips of the profile, each with a remove icon, and an "Add tag" combobox. Enter on a new name creates the tag. | New `TagPicker`, built from `Chip` and the kit input. |
| Notes | The existing textarea with the counter of 2.10. | Existing. |
| On launch | One URL input per start page with a remove icon, and "Add start page". The hint says "These pages open in new tabs each time the profile starts. A page that is already open is not opened again." | New `StartPagesField`, built from the kit input and `Button`. |

![Settings, Organisation: statuses, tags and trash retention](assets/2026-11-22-profile-organisation/settings-organisation.svg)

Settings gains an Organisation section. It holds the status list (name, color, up and down
buttons, delete with a "Move its profiles to" select), the tag list (name, color, count, delete),
and "Keep deleted profiles" with a number of days.

The built Organisation section, captured on 2026-11-23 with the fake engine:

![The built Settings Organisation section: statuses, tags and the trash retention](assets/2026-11-22-profile-organisation/built-settings-organisation.png)

New icons for `app/ui/src/ui/icons.tsx`: `tag`, `trash`, `filter`, `restore`, `note`. Each is a
16-unit line icon in the style of the kit.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. Add the tables, columns and indexes of 2.2 to `contracts/db/app-schema.sql`.
2. Add the seed and backfill step of 2.2 to `openDatabase`, in its own file under
   `app/profiles/src/`.
3. Add `trashRetentionDays` to `AppSettings` and `settingsDefaults` (default 30).
4. Add `startPages` to `ProfileOptions`, `defaultProfileOptions` and `profileOptionsStore`.

The migration never drops a table or a column, never deletes a profile and never moves a
user-data-dir. No env key and no infrastructure change applies: the core is a local daemon.

### 3.2 Documentation

- `docs/architecture.md`: the trash lifecycle (live, trashed, purged) and the purge pass.
- `contracts/src/engine-ipc.md`: `newTab` gains `foreground`.
- `packages/antidetect-client/README.md`: `delete_profile` deletes at once, also with a trash.
- The MCP tool description of `list_profiles` names its new arguments.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Upgrade | A database written before this spec, with profiles in all five statuses opens. Each profile keeps its status, `GET /api/statuses` lists the five seeds, and a second start changes no row. |
| Custom status | A new status "Banned" saves on a profile. Deleting it with `replaceWith=active` moves the profile to Active. Deleting it in use with no `replaceWith` gives `409` `status_in_use`. |
| Tags | A tag named "ads" refuses a second "ADS" with `409`. A rename shows on every tagged profile. A delete leaves the profiles with no other change. |
| Search | One seeded profile per field (notes, tag, proxy host, device OS) is found by a word that only that field holds. Two words match only a profile that holds both. |
| Filters | Each parameter of 2.5 returns the expected ids on a seeded set. Two `tag` values give the union. `tag` and `status` give the intersection. `formFactor=hidden` gives `422`. |
| Speed | With 2,000 seeded profiles, `GET /api/profiles?search=shop&tag=<id>` answers in 200 ms or less on a Linux host, with the date of the reading. |
| Trash | A delete keeps the user-data-dir and hides the profile from `GET /api/profiles`. Restore brings it back with its cookies file unchanged. Launch of a trashed profile gives `409` `profile_in_trash`. |
| Ephemeral and permanent | An ephemeral delete and a `?permanent=true` delete remove the folder and the row at once. |
| Auto-purge | With retention 1 day and a `deleted_at` two days old, one pass removes the folder and the row. Two passes started together purge each profile once. Retention 0 purges nothing. |
| Start pages | A launch with two start pages on a local HTTPS test server opens both. The server records `Sec-Fetch-Site: none`, `Sec-Fetch-User: ?1`, `Sec-Fetch-Mode: navigate`, `Sec-Fetch-Dest: document` and no `Referer`. The page reads `document.referrer === ""`. |
| Start page restore | A second launch, after the first left both start pages open, opens no new tab. |
| Start page off | `{"startPages": false}` opens no start page. |
| Start page input | `javascript:alert(1)` and `file:///etc/passwd` give `422` `invalid_start_page`. `example.com` saves as `https://example.com/`. |
| MCP | `list_profiles {"tag": "ads"}` lists only the launched profiles with that tag, each with `status` and `tags`. |
| UI | A UI test sets a tag filter, a status filter and a search, removes one chip, moves a profile to the trash, undoes it, and restores another from the trash view. |

Speed reading, 2026-11-23 on a Linux host under outside load: 2,000 seeded profiles,
`GET /api/profiles?search=shop&tag=<id>` answered in 57.7 ms (median of 5 runs: 47.4, 48.2, 57.7,
74.6 and 74.8 ms), against the limit of 200 ms. The test is `app/core/tests/profileSearchSpeed.test.ts`.

The real-engine start page checks run on a private Xvfb or a private `kwin_wayland --virtual`, or
on the hidden display, never on the user's desktop. The gate is
`python3 .claude/agent-harness/bin/ah config get harness.gateCommand`. The document checks are
`ah lint` and `ah spec render` on this file.

### 3.4 Live qualification

- **L1. Start page on the real engine.** Launch a throwaway profile on the hidden display with
  one start page on a local HTTPS server that logs request headers. Record the headers and the
  page's `document.referrer` with the engine build id and the date. No outside site is needed.

### 3.5 Risks

- **The source reading of 2.9 is wrong.** If `AddAndReturnTabAt` sends no user gesture on the
  build, the start page request lacks `Sec-Fetch-User`. L1 and the synthetic header check catch
  it. The fix is an engine change in `newTab` that sets the gesture, not a fallback to `navigate`.
- **The engine `navigate` lacks a user gesture.** Agents that call `navigate` send a request with
  no `Sec-Fetch-User: ?1`, unlike a typed URL. This spec does not change it. The owner of
  `2026-11-20-agent-control-real-engine.md` decides.
- **Trash fills the disk.** A trashed profile keeps its folder for up to 30 days. Retention and
  Empty trash limit it.
- **Notes hold secrets.** A user can type a password into notes, which the app database stores
  as plain text. The notes hint says "Do not keep passwords here."
- **A start page reveals intent.** A start page that loads a login page at each launch builds a
  visit pattern. That is the user's choice, and the default list is empty.
- **The old status column.** A tool that reads `profiles.status` directly from SQLite sees
  `'new'` for every new row. No code in the repository does after this change.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | The feature row names New, Warming, Ready and Banned as example statuses. Should the seeds use these names? | The seeds keep the five current names. The user renames them in Settings. |
| Q2 | Does the "hidden" filter mean a profile running on the hidden display? | Yes: `display=hidden`. |
| Q3 | Should start pages also open when the restored session already has tabs? | Yes, except a URL already open. |
| Q4 | Is 30 days the right default retention? | 30 days. |
| Q5 | Should a trashed profile count against a future profile limit or the team seat count? | It does not count. `2026-11-22-team-sharing.md` decides. |


### Real-engine readings, 2026-11-23

Engine: a component build of Chromium 141.0.7390.54 from main plus the engine-lane fixes, a local `out/linux-x64/chrome` build. Every run used a private Xvfb, a private `kwin_wayland --virtual` or new headless.

| Row | Check | Result |
|---|---|---|
| D9 | `verify-automation.sh` cases `start_page_headers` and `start_page_restore` | PASS in headless, `--headful` and `--hidden` |
| R3 | Engine socket path: `start_page_headers` on the hidden display, local HTTPS server | `/start-one` and `/start-two?q=1` sent `sec-fetch-site: none`, `sec-fetch-user: ?1`, `sec-fetch-mode: navigate`, `sec-fetch-dest: document`, no Referer, and `document.referrer` was empty. The check drives the engine socket directly, the way the core does. |
| R3 | App path (L1), 2026-11-23: a private core on 127.0.0.1:5223 with a temporary data folder, `ANTIDETECT_ENGINE_PATH=<chromium>/src/out/linux-x64/chrome`, `ANTIDETECT_ENGINE_ARGS="--password-store=basic --ignore-certificate-errors-spki-list=<self-signed SPKI>"` and stubbed exit IP and geo URLs. `POST /api/profiles` with `deviceProfileId: "dell-xps-15-9530-win11"` and `options.startPages` `https://127.0.0.1:5224/start-one` and `https://127.0.0.1:5224/start-two?q=1`, then `POST /api/profiles/:id/launch {"display":"hidden"}`, then `POST /api/profiles/:id/tools/evaluate` per tab | The launch answered 200, engine 141.0.7390.54, both pages opened. Each request sent `Sec-Fetch-Site: none`, `Sec-Fetch-Mode: navigate`, `Sec-Fetch-User: ?1`, `Sec-Fetch-Dest: document`, `Upgrade-Insecure-Requests: 1` and no Referer. The device identity applied: `User-Agent` Windows NT 10.0 Chrome/141.0.0.0, `sec-ch-ua-platform: "Windows"`, `Accept-Language: en-GB,en;q=0.9`. In both tabs `document.referrer` was `""` and the navigation type was `navigate`. |

## 4. Amendments

| ID | Amendment |
|---|---|
| A4 | The owner decided on 2026-12-15: a profile holds 0 to 100 tags, not 0 to 20. A tag sync puts one tag per website on a profile, so a profile with 20 websites reached the old cap. The editor hint, the full-field placeholder and the `too_many_tags` message say 100. |
| A3 | The owner decided: the sidebar takes a new layout. Profiles holds All, Running and Trash; Groups is a section of its own with the groups under it; a small add button sits on the right of the Groups head. This replaces the rail order of 2.6. Tags follow Groups as a third section with the same head. |
| A2 | The owner decided: the sidebar group row can delete its group behind a reusable confirm dialog, and the profiles of a deleted group stay with no group. This replaces "Group delete" in the out-of-scope list of 1.5. A right click on a group in the sidebar opens a menu with Delete group. A confirm dialog, built as one reusable component, asks first. `DELETE /api/groups/:id` removes the group and answers `204`, or `404` for an unknown id. Its profiles, live and trashed, stay with `group_id` `NULL`. The extension rows of the group go with it. |
| A1 | The owner decided: every open question of section 3 takes its default as the answer, and the build starts. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | Tags, statuses, the trash state and start pages persist in the app database and survive a core restart. | A test writes each, restarts the core on the same data folder and reads them back. | merged |
| D2 | A profile holds 0 to 100 tags (A4) with unique names and colors. A tag rename shows on every tagged profile, and a tag delete removes it from every profile and changes nothing else. | The "Tags" synthetic check. | merged |
| D3 | The user edits the status list: add, rename, recolor, reorder, delete with a replacement. A database from before this spec keeps every profile's status after the upgrade. | The "Upgrade" and "Custom status" checks. | merged |
| D4 | `GET /api/profiles` searches and filters by every parameter of 2.5 and sorts by each of the five sorts. `GET /api/profiles/facets` gives the counts. | The "Search" and "Filters" checks. | merged |
| D5 | The home shows the Tags rail section, the Trash entry, the Filters menu, the filter chips, and the status, tags and notes icon on each tile, as on the boards. | The "UI" check and a capture of the built home beside `home-tiles.svg`. | merged |
| D6 | A delete moves a profile to the trash with its folder intact. Restore brings it back unchanged. A trashed profile refuses launch with `profile_in_trash`. | The "Trash" check. | merged |
| D7 | The core purges a trashed profile after the retention, once, even with two passes at once. Retention 0 turns it off. | The "Auto-purge" check. | merged |
| D8 | An ephemeral delete and a `permanent=true` delete remove the data at once. `Client.delete_profile` removes the data at once. | The "Ephemeral and permanent" check and a client test. | merged |
| D9 | Each start page opens in a new tab at launch, skips a URL already open, and sends the request headers of a typed URL. | The "Start pages", "Start page restore" and "Start page off" checks. | merged |
| D10 | The first start page is the active tab, and an empty start tab is closed. | A test on the fake engine reads `listTabs` after launch. | merged |
| D11 | A note over 10,000 characters is refused, notes are searchable, and the tile shows the notes icon with the first line. | The "Search" check and a UI test. | merged |
| D12 | `list_profiles` filters by `search`, `tag` and `status`, and each entry carries `status` and `tags`. | The "MCP" check. | merged |
| R1 | Start page input accepts only `http` and `https`, at most 10 entries of 2,048 characters each. | The "Start page input" check. | merged |
| R2 | A filtered `GET /api/profiles` over 2,000 profiles answers in 200 ms or less on a Linux host. | The "Speed" check, with the dated reading in the spec. | merged |
| R3 | On the real engine, a start page request carries `Sec-Fetch-Site: none` and `Sec-Fetch-User: ?1` and no `Referer`. | L1, with the engine build id and the date. | proven |
| A4 | A profile takes 100 tags, and a 101st tag gives `422` `too_many_tags` through `PATCH /api/profiles/:id`, a create and a tag assign. The editor and the error message say 100. | A store test and a route test set 100 tags, then try 101. A UI test reads the message. | pushed |
| A3 | The sidebar shows All, Running and Trash under Profiles, then a Groups head with a small New group button on its right and the groups under it. | A UI test reads the order of the entries and opens the name field from the head button. | merged |
| A2 | A right click on a sidebar group offers Delete group behind a confirm dialog. After the delete the group is gone, each of its profiles still exists with no group, and the list shows All when the deleted group was the filter. | A route test deletes a group that holds a profile and reads the profile. A UI test runs the menu, cancels once, then confirms. | merged |
| R4 | The Settings Organisation section edits statuses, tags and the retention, as on `settings-organisation.svg`. | A UI test and a capture of the built section. | merged |
