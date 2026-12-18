# Cookie import and export

Date: 2026-11-22
Status: approved

A person cannot move a profile's cookies in or out of the app as a file today. An agent can write
and read cookies one array at a time (`set_cookies`, `get_cookies`), but only on a running
profile, with no file format, and with no partitioned cookies. This spec delivers:

1. **Import a cookie file.** A JSON file in the common cookie shape, or a Netscape `cookies.txt`
   file, goes into one profile. A running profile gets the cookies at once. A stopped profile
   gets them at its next start, before any page loads.
2. **Export a cookie file.** A running profile's cookies go out as JSON or Netscape, after a
   warning that the file signs in as the profile.
3. **A report per cookie.** Each import gives one line per cookie: written, refused with the
   Chromium reason, skipped with our reason, or evicted by the store.
4. **The same feature on every surface.** The UI (tile menu and a new editor group), the HTTP
   API, the MCP server and the Python client.
5. **Partitioned cookies (CHIPS).** The engine reads and writes the partition key, so an
   imported partitioned cookie stays partitioned.

## 1. Scope and current behavior

### 1.1 What the user asked

The agent offered a ranked list of common antidetect features that the app lacks. The owner
approved features 1 to 8, 10 and 11, declined 9 and deferred 12. Each approved feature gets its
own spec.

This spec covers row 1 of the approved table:

| # | Feature | What it is |
|---|---|---|
| 1 | Cookie import and export | Load or save a profile's cookies as a JSON or Netscape file |

### 1.2 Acting accounts

The person at the desktop acts through the UI. A local agent acts through the MCP server and the
tool route. A local script acts through the Python client. All three reach the core service on
`127.0.0.1`. No surface sends a cookie to a host outside the machine. An export goes only to a file
that the person or the script names.

Live cases use test cookies on a local probe server. A live case never imports the cookies of a
real account.

### 1.3 Current implementation (local `main`)

| Area | Implemented | Gap |
|---|---|---|
| Engine read | `getCookies` in `engine/overrides/chrome/browser/antidetect/automation/cookies_method.cc`. It calls `GetAllCookies`, or `GetCookieList` per URL with `CookiePartitionKeyCollection::ContainsAll()`. Each `Cookie` has `name`, `value`, `domain`, `path`, `expires`, `httpOnly`, `secure`, `sameSite`. | No partition key in the output. The per-URL read dedupes on name, domain and path, so one name in two partitions comes back once. |
| Engine write | `setCookies` and `clearCookies` in `cookie_write_methods.cc`. `BuildCookie` calls `CanonicalCookie::CreateSanitizedCookie` with `partition_key` `std::nullopt`, then `SetCanonicalCookie` with `include_httponly` and an inclusive same-site context. One `SetCookieResult` per input, with the `EXCLUDE_*` names on a refusal. | The engine writes cookies today. It cannot write a partitioned cookie. It writes only while it runs, after the startup tabs have loaded. |
| Contract | `contracts/src/engineIpc.ts`: `Cookie`, `CookieInput`, `SetCookieResult`, `ClearCookiesParams`. `contracts/src/engine-ipc.md` sections getCookies, setCookies and clearCookies. `LaunchResult` is `{ sessionId }`. | No `partitionKey`. No file formats. No import at launch. |
| MCP | `get_cookies` in `contracts/src/mcpTools.ts`. `set_cookies` and `clear_cookies` in `contracts/src/mcpPageTools.ts`, handled in `app/mcp/src/sessionToolHandlers.ts`. All three are in `profileWideTools`. | `set_cookies` exists already (browser-client spec D7). It takes a parsed array only, and refuses an unknown field such as `expirationDate`. No file tool. |
| HTTP | `POST /api/profiles/:id/tools/:name` (`app/core/src/toolRoute.ts`) runs `get_cookies`, `set_cookies` and `clear_cookies` on a launched profile. Fastify keeps its default body limit of 1 MiB. | No cookie route of its own. A stopped profile answers 409 `not_launched`. No Host header check on any route. |
| Python client | `antidetect-client` 0.3.1: `Session.get_cookies`, `add_cookies`, `clear_cookies` (`profile_members.py`). README section "Cookie restore" saves `get_cookies()` output as JSON and loads it back. | No file format other than the engine shape. Only a running profile. |
| Core | `sessionManager.ts` launches with `--restore-last-session` (`engineCommand.ts`), so the last tabs load at start. The engine endpoint starts in `PostBrowserStart` (`engine/channel.md`), and `launch` is its first call. | The restored tabs can send requests before the core can call `setCookies`. A cookie write after launch races them. |
| Secrets | `openFileKeychain` keeps secrets in `<dataRoot>/secrets.json` with mode 0600 (`buildCore.ts`). `app/profiles/src/crypto.ts` encrypts the profile export file. | Nothing holds a cookie payload. |
| UI | Tile menu: Edit, Clone, Check proxy, Self-test, Delete (`ProfileTile.tsx`). Editor groups: Identity, Device and platform, Proxy, Automation, Self-test (`ProfileEditor.tsx`). | No cookie action anywhere in the UI. |
| Encryption at rest | The engine encrypts the `Cookies` SQLite with OS crypt. On Linux the core passes `--password-store=basic` (hidden-display spec D11). | The core cannot read or write that file, by design (D1). |

### 1.4 Related specs

| Spec | Relation |
|---|---|
| [2026-11-20-browser-client-api.md](2026-11-20-browser-client-api.md) D7 | Owns `setCookies` and `clearCookies`. This spec extends both with `partitionKey` and keeps every other rule. |
| [2026-11-20-agent-control-real-engine.md](2026-11-20-agent-control-real-engine.md) 2.12 | Owns `getCookies`. This spec adds `partitionKey` to its output and fixes the per-URL dedupe. |
| [2026-11-20-python-client.md](2026-11-20-python-client.md) | Owns the client. This spec adds two `Client` methods. |
| [2026-11-21-hidden-display.md](2026-11-21-hidden-display.md) D11, D12 | The shared password store and the close-before-stop rule. Export of a stopped profile offers a hidden start. |
| [2026-11-19-antidetect-app.md](2026-11-19-antidetect-app.md) 2.2 | "No profile, proxy credential or cookie leaves the machine." An export is a local file that the person asks for. The core sends nothing out. |
| 2026-11-22-profile-backup-transfer.md (sibling) | Owns the whole-profile archive. It can reuse the engine read and write path of this spec for cookies. This spec does not design the archive. |
| 2026-11-22-bulk-actions.md (sibling) | Owns any import into many profiles at once. This spec imports into one profile. |

| Earlier row | Change in this spec |
|---|---|
| browser-client spec D7 | `CookieInput` gains the optional `partitionKey`. The `set_cookies` schema gains it too. |
| agent-control spec 2.12 | A partitioned `Cookie` carries `partitionKey`. The per-URL read keeps one cookie per name, domain, path and partition. |
| engine-ipc `LaunchResult` | Gains the optional `cookieImport` (2.5). |

### 1.5 Exclusions

- No import into many profiles from one call. Bulk work is the bulk-actions spec.
- No local storage, IndexedDB or session storage. Those move with the whole-profile archive.
- No encrypted cookie file. The encrypted archive is the profile-backup-transfer spec.
- No direct read or write of the `Cookies` SQLite by the core (D1).
- No export of a stopped profile without a start (D8).
- No import from a browser installed on the machine, such as reading a Chrome profile folder.
- No cookie editor that changes one cookie in a table. `set_cookies` and `clear_cookies` stay the
  agent path for single cookies.
- No HAR, `storageState` origins or `document.cookie` strings as input formats.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | Every cookie read and write goes through the engine's browser-process cookie manager. The core never opens the `Cookies` SQLite (2.5). | The engine owns OS crypt: the basic store on Linux, DPAPI on Windows, the Keychain on macOS. The table schema and the value prefix change with Chromium versions. | The core writes the SQLite with OS crypt. It must copy each platform's key handling, breaks on each engine update, and corrupts the file when the engine runs. |
| D2 | A running profile gets the import at once through `setCookies`. A stopped profile gets a pending import, applied by the engine at the next start before any tab loads (2.5). | Importing into a fresh profile before its first start is the common workflow. A write before the first tab means no page loads with the old jar. | Refuse while stopped: it blocks that workflow. Apply with `setCookies` after launch: the restored tabs already sent their requests. A short hidden launch: hidden display exists on Linux only. |
| D3 | Import reads three JSON shapes and Netscape, found from the content. JSON export writes the common extension shape (2.2, 2.3). | Files come from cookie extensions, other antidetect browsers, Playwright, Puppeteer and curl. The common shape is what other tools read. | Export the engine `Cookie` shape as the file: `get_cookies` gives it already, and other tools expect `expirationDate` and `hostOnly`. |
| D4 | `Cookie` and `CookieInput` gain an optional `partitionKey`. JSON keeps it. A Netscape export leaves partitioned cookies out and counts them (2.4). | A partitioned cookie written unpartitioned changes which site reads it. Netscape has no field for a partition. | Write it unpartitioned: a silent change of behavior. |
| D5 | The core checks every entry before the engine: expiry, sizes, duplicates. Caps: 4 MiB per file, 3,300 cookies per import (2.6). | The person sees a clear reason per cookie, and the store never evicts in silence. | Send every entry to the engine and read its reasons: an expired cookie gives no reason, and an eviction gives none. |
| D6 | A cookie domain whose country-code TLD differs from the profile's last proxy exit country gives a warning. It never blocks (2.7). | A session from another country can trigger a server-side check. The person decides. | Block the import: a `.de` cookie on a US exit is often what the person wants. |
| D7 | Import has two calls: a dry run that writes nothing, then the apply. The apply sends the file again (2.8). | The preview needs no server state, so a second core replica sees nothing to resume. | An upload session kept in core memory: state that one process holds. |
| D8 | Export needs a running profile. A stopped profile answers 409 `not_launched`, and the UI offers a start (2.9). | Only the engine can read the jar (D1). | Decrypt the SQLite in the core (D1). Queue an export: the person wants the file now. |
| D9 | The export file is plain text by design. A warning comes first, the core keeps no copy, the response is `no-store`, and no value enters a log or a stored report (2.10). | Other tools must read the file. The protection is the warning, the local-only route and no stray copy. | Encrypt the export: no other tool reads it. |
| D10 | Every surface calls one core service: HTTP routes, two MCP tools `import_cookies` and `export_cookies`, two Python `Client` methods, and the UI (2.11, 2.12). | One parser and one report for all callers. | Only `set_cookies` with a parsed array: each caller parses Netscape itself, and a stopped profile is out of reach. |
| D11 | Import has two modes: `merge` (default) and `replace`. Replace deletes every cookie of the profile first, after a confirmation (2.8). | Replace is how a person swaps one account's session for another. | Merge only: an old session cookie stays beside the new one. |
| D12 | The cookie routes answer only a request whose `Host` is `127.0.0.1`, `localhost` or `[::1]` with the core port (2.10). | A DNS-rebinding page can reach a local port under its own host name. Session tokens are the prize. | No check: the core has none today. |

### 2.2 Import formats (D3)

The core finds the format from the content. A caller can name it with `format=json` or
`format=netscape`. A file that is neither answers 400 `invalid_cookie_file` with the position of
the first error.

| Input | How the core knows it |
|---|---|
| JSON array of cookie objects | The first non-space character is `[`. |
| JSON object with a `cookies` array (Playwright `storageState`) | The first non-space character is `{`. Other keys, such as `origins`, are ignored and named in the report. |
| Netscape `cookies.txt` | Anything else. Each data line has 7 tab-separated fields. |

A UTF-8 byte order mark is dropped. JSON entries map field by field:

| Field in the file | Accepted values | Becomes |
|---|---|---|
| `name`, `value` | strings | `name`, `value`. Both are required. |
| `domain` | string | `domain`. |
| `hostOnly` | boolean | `true` strips a leading dot (host cookie). `false` adds one (domain cookie). Absent, the leading dot decides. |
| `path` | string | `path`. Absent is `/`. |
| `expirationDate` | seconds, a float | `expires`. |
| `expires` | seconds; `-1` is a session cookie | `expires`. |
| `session` | boolean | `true` makes a session cookie, whatever the expiry says. |
| `secure`, `httpOnly` | booleans | the same fields. |
| `sameSite` | `no_restriction`, `lax`, `strict`, `unspecified`, or `None`, `Lax`, `Strict`, `Unspecified`, any case | `None`, `Lax`, `Strict`, `Unspecified`. |
| `partitionKey` | a string top-level site, or `{ topLevelSite, hasCrossSiteAncestor }` | `partitionKey` (2.4). |
| `url` | string | `url`. Domain, path and scheme come from it when absent. |
| `storeId`, `id`, `priority`, `sameParty`, `sourceScheme`, `sourcePort`, others | anything | Ignored, and named once in the report. |

An expiry above 10^11 is milliseconds, because 10^11 seconds is the year 5138. The core divides it
by 1,000 and notes it in the report.

A Netscape data line is `domain`, `includeSubdomains`, `path`, `secure`, `expiry`, `name`,
`value`, split on tabs. A line that starts with `#HttpOnly_` is an `httpOnly` cookie, and the
prefix is dropped from the domain. Other lines that start with `#` and empty lines are comments.
Expiry `0` is a session cookie. `TRUE` in `includeSubdomains` makes a domain cookie. Netscape keeps
no SameSite, so each cookie gets `Unspecified`. CRLF and LF line ends both work. A line with the
wrong field count is `skipped` with reason `malformed_line` and its line number. The other lines
still import.

### 2.3 Export formats (D3)

JSON export writes one array, two-space indented. Each entry:

| Field | Value |
|---|---|
| `name`, `value`, `domain`, `path` | As the engine stores them. A domain cookie keeps its leading dot. |
| `hostOnly` | `true` when the domain has no leading dot. |
| `secure`, `httpOnly` | Booleans. |
| `sameSite` | `no_restriction`, `lax`, `strict` or `unspecified`. |
| `session` | `true` for a session cookie. |
| `expirationDate` | Seconds since the Unix epoch. Absent for a session cookie. |
| `partitionKey` | `{ topLevelSite, hasCrossSiteAncestor }`. Present only for a partitioned cookie. |

A JSON export imports back into an empty profile as the same jar.

Netscape export starts with the line `# Netscape HTTP Cookie File`. Each cookie is one line in the
field order of 2.2. An `httpOnly` cookie gets the `#HttpOnly_` prefix. A session cookie gets expiry
`0`. Three kinds of cookie stay out of a Netscape export, each counted in the export summary:

| Left out | Reason |
|---|---|
| A partitioned cookie | `partitioned`: the format has no partition field. |
| A name or value with a tab, CR or LF | `unrepresentable`: the line would split. |
| None, but SameSite is lost | The summary says how many cookies had a SameSite other than `Unspecified`. |

Both formats take an optional domain filter. A filter entry `example.com` keeps cookies of
`example.com` and its subdomains, the rule of `clearCookies`.

### 2.4 Partitioned cookies (D4)

`Cookie` gains `partitionKey?: { topLevelSite: string; hasCrossSiteAncestor: boolean }`.
`getCookies` sets it for a partitioned cookie and leaves it out for any other. `CookieInput`
gains the same optional field. `setCookies` builds the key from it and passes it to
`CreateSanitizedCookie` in place of `std::nullopt`. A key that Chromium refuses gives `ok: false`
with reason `INVALID_INPUT: partitionKey`.

The per-URL read of `getCookies` dedupes on name, domain, path and partition key. Two cookies
with one name in two partitions then come back as two cookies.

Chromium refuses a partitioned cookie that is not `Secure`. That refusal passes through as an
`EXCLUDE_*` reason. A Netscape import never makes a partitioned cookie. The `set_cookies` schema
gains `partitionKey`, so the agent path matches the file path.

### 2.5 The write path (D1, D2)

A running profile:

1. The core parses and checks the file (2.6).
2. With `replace`, it calls `clearCookies {}`.
3. It calls `setCookies` with the accepted cookies, in batches of 500.
4. It reads the jar back with `getCookies` and marks each written cookie that is not there as
   `evicted`.
5. It stores the report (2.8) and answers it.

A stopped profile:

1. The core parses and checks the file. The apply stores the accepted cookies as a pending import:
   the payload under the keychain key `cookie-import/<profileId>`, and a row in the new table
   `cookie_imports` with state `pending`, the mode, the format and the counts. The row holds no
   value.
2. A second import while one is pending replaces it. The UI says so before the apply.
3. At the next launch, the session manager claims the row: `pending` to `applying` in one
   transaction. A second replica finds no `pending` row and does nothing.
4. The core writes the payload to a file with mode 0600: in the private socket folder
   (`socketFolderPath`, mode 0700) on Linux and macOS, and in `os.tmpdir()` on Windows. It passes
   the path in the new engine switch `--antidetect-cookie-import=<path>`.
5. The engine reads the file, deletes it, applies `replace` and writes every cookie before the
   first tab of the session sends a request. The plan picks the startup hook. The requirement is
   that a restored tab's first request carries the imported cookie.
6. The engine keeps the results. `launch` answers them in `LaunchResult.cookieImport`, the same
   `SetCookieResult` list as `setCookies`.
7. The core deletes the file in a `finally` step, so a failed start leaves no copy. It reads the
   jar back, marks `evicted`, saves the report with state `applied`, and removes the keychain
   entry.
8. A launch that fails before the engine reads the file puts the row back to `pending`.

A person can cancel a pending import. The core removes the keychain entry and sets the row to
`cancelled`. Deleting a profile removes both (`profileRemoval.ts`).

An import into a profile that is launching answers 409 `launching`. A profile that stops during a
live write fails the call with 409 `not_launched`. Nothing is queued then, and the report lists
what the engine had written.

The fake engine implements the switch, the startup write and `cookieImport` the same way, so the
core tests run with no Chromium.

### 2.6 Checks, limits and the report (D5)

The core checks each entry in file order. The engine still has the last word: its `EXCLUDE_*`
reasons pass through as `refused`.

| Case | Status and reason |
|---|---|
| Missing `name` or `value`, or neither `domain` nor `url` | `skipped`, `invalid_entry` |
| Expiry at or before now | `skipped`, `expired` |
| Expiry more than 400 days ahead | Written. Warning `expiry_clamped`: Chromium cuts it to 400 days. |
| Name plus value over 4,096 bytes | `skipped`, `too_large` |
| `domain` or `path` over 1,024 bytes | `skipped`, `too_large` |
| Same name, domain, path and partition as a later entry | `skipped`, `duplicate`. The last entry wins. |
| A Netscape line with the wrong field count | `skipped`, `malformed_line` |
| Refused by the engine | `refused`, the `EXCLUDE_*` names, such as `EXCLUDE_INVALID_DOMAIN` |
| Written, then missing at the read-back | `evicted` |
| Written and present | `written` |

The 4,096 and 1,024 byte limits and the 400-day cap are the Chromium values that the engine
enforces. The plan confirms each one in `net/cookies` at `CHROMIUM_TAG` 141.0.7390.54. This
worktree holds no Chromium source, so this spec did not read them.

| Limit | Value | Over it |
|---|---|---|
| File size | 4 MiB (4,194,304 bytes) | 413 `cookie_file_too_large`. Nothing is written. |
| Entries per import | 3,300, the cookie store maximum of Chromium | 422 `too_many_cookies`. Nothing is written. |
| Cookies per site | 180 in Chromium | Written. The read-back marks the ones the store dropped as `evicted`. |

The report has one entry per input, in input order: `index` (JSON position or Netscape line
number), `name`, `domain`, `path`, `status` and `reason`. It never holds a value. Its summary
counts each status, and lists the warnings. One refused or skipped cookie never stops the others.

### 2.7 The country warning (D6)

The core takes the last proxy exit country of the profile (`ProfileSummary.exitCountry`, from the
last proxy check). It takes the country-code TLD of each accepted cookie domain: the last label
when it has two letters, with `uk` read as `GB`. Generic TLDs such as `.com` give no country.

When some cookies have a country other than the exit country, the report gets one warning per
country, for example: "41 cookies are for .de sites. The proxy last exited in US." With no proxy or
no check yet, the report says "No proxy exit country to compare." The warning never blocks the
apply.

### 2.8 The import flow (D7, D11)

`POST /api/profiles/:id/cookies/import?format=auto&mode=merge&dryRun=true` takes the file bytes as
the body, `application/octet-stream`, at most 4 MiB. The route has its own body limit. The rest of
the API keeps the default.

| Query | Values | Default |
|---|---|---|
| `format` | `auto`, `json`, `netscape` | `auto` |
| `mode` | `merge`, `replace` | `merge` |
| `dryRun` | `true`, `false` | `false` |

| State | Answer |
|---|---|
| Dry run | 200, report state `preview`, statuses `ready` or `skipped`. Nothing is written or stored. |
| Apply, running | 200, report state `written`. |
| Apply, stopped | 200, report state `pending`, statuses `ready` or `skipped`. |
| Profile launching | 409 `launching`. |
| No such profile | 404. |

`GET /api/profiles/:id/cookies` answers the editor's state with no value: `running`, and for a
running profile `count` and the top 10 `domains` with their counts. It always carries `pending`
(the pending row or `null`) and `lastImport` (the last applied report or `null`).
`DELETE /api/profiles/:id/cookies/import/pending` cancels a pending import and answers 204.

### 2.9 The export flow (D8)

`POST /api/profiles/:id/cookies/export` takes `{ "format": "json" | "netscape", "domains"?: string[] }`.

| State | Answer |
|---|---|
| Running | 200. The body is the file. `Content-Type` is `application/json` or `text/plain; charset=utf-8`. `Content-Disposition: attachment; filename="<profile name>-cookies-<YYYY-MM-DD>.json"` or `.txt`. `Cache-Control: no-store`. The header `X-Cookie-Export-Left-Out` gives the left-out counts as JSON. |
| Stopped | 409 `not_launched`, message "start the profile to export its cookies". |
| No cookie matches | 200 with an empty file, and a count of 0. |

The route is POST only, so a link or an image tag cannot start it.

### 2.10 Protection of the exported file (D9, D12)

| Measure | Behavior |
|---|---|
| Warning | The export dialog shows a danger banner before the button: the file holds sign-in sessions, and anyone with it can sign in as the profile. |
| No core copy | The core builds the file in memory and streams it. It writes no temp file. |
| No cache | `Cache-Control: no-store` on the export answer. |
| Local only | The cookie routes refuse a `Host` other than `127.0.0.1`, `localhost` or `[::1]` with the core port: 403 `forbidden_host`. |
| No value in logs | The core logs counts and reasons only. The stored report holds no value. A test checks the core stderr and the database for a test value. |
| Narrow export | The domain filter exports only the sites the person names. |
| Python file mode | `Client.export_cookies` writes the file with mode 0600 on Linux and macOS. |
| Pending payload | In the keychain store, never in the app database or the user-data-dir. The engine handoff file is 0600 and lives for one launch only (2.5). |

The UI saves through the browser download of the page, and a browser names only the file. The
desktop shell registers the Tauri 2 webview download handler (`on_download` in
`app/shell/src-tauri/src/downloads.rs`). The webview keeps its default place: the OS Downloads
folder, with a free name such as `name (1).json`. When the download ends, the shell sends the full
path to the page in the DOM event `antidetect-shell-download`. The page sees the shell through
`window.__ANTIDETECT_SHELL__` and says "Saved to <path>" (`app/ui/src/app/saveFile.ts`). A failed
save, or no answer in 30 seconds, shows an error. No save dialog is needed.

### 2.11 MCP, HTTP and Python surfaces (D10)

| Surface | Call | Profile state |
|---|---|---|
| HTTP | `POST /api/profiles/:id/cookies/import`, `POST /api/profiles/:id/cookies/export`, `GET /api/profiles/:id/cookies`, `DELETE /api/profiles/:id/cookies/import/pending` | Import: running or stopped. Export: running. |
| MCP | `import_cookies { text, format?, mode?, dryRun?, profile? }` answers the report. `export_cookies { format, domains?, profile? }` answers `{ text, count, leftOut }`. Both are in `profileWideTools`. | Running, as every MCP tool. |
| MCP, existing | `set_cookies` and `get_cookies` stay. Both gain `partitionKey`. | Running. |
| Python | `Client.import_cookies(profile_id, path, format="auto", mode="merge", dry_run=False) -> dict`, `Client.export_cookies(profile_id, path, format="json", domains=None) -> dict` | As HTTP. |
| Python, existing | `Session.add_cookies`, `get_cookies`, `clear_cookies` stay. | Running. |

The MCP tools take the file text, because an agent reads files itself. The Python client sends
the file bytes. The client version goes to 0.4.0, a new minor for two new methods. The fake
session of `antidetect_client.testing` gains both methods.

One codec module, `contracts/src/cookieFile.ts`, parses and writes both formats with no I/O. The
core service and the MCP tools call it.

### 2.12 UI (D10)

| Element | Component | New or reused |
|---|---|---|
| Tile menu items "Import cookies" and "Export cookies" | `MenuItem` in `ProfileTile.tsx` | Reused. Two items above Delete. |
| Editor group "Cookies" | A new `editor/CookiesGroup.tsx` in the sub-nav after Automation | New: no group shows cookies. Only for a saved profile. |
| Import dialog | `Dialog` (wide in the result step), `Banner`, `Button`, a file input | New `CookieImportDialog.tsx`: the three steps need their own state. |
| Export dialog | `Dialog`, `Banner`, `Button`, radio group, text field | New `CookieExportDialog.tsx`. |
| Report table | Plain table with the `chip` style of the tile | New in the import dialog. |

The import dialog has three steps:

1. **Pick.** A file input ("Cookie file"), the hint "JSON or Netscape cookies.txt, up to 4 MB.",
   and the mode: "Merge with the current cookies" or "Replace all cookies". "Check file" sends
   the dry run.
2. **Preview.** The counts ("214 ready", "6 expired", "2 too large"), the country warning, and
   for a stopped profile the note "The profile is stopped. The cookies go in at its next start,
   before any page loads." The button says "Import 214 cookies", or "Queue 214 cookies" when
   stopped. Replace asks once more inside the dialog.
3. **Result.** A banner with the counts, and the report table: status, name, domain, reason.
   "Show problems only" filters it. A queued import shows the pending state instead.

The export dialog shows the danger banner, the format choice, the optional domain filter and the
count. On a stopped profile it says "Start the profile to export its cookies." and offers "Start
hidden" where hidden display exists, else "Start".

The editor group shows, for a running profile, the cookie count, the top sites and the buttons
Import, Export and "Delete all cookies". For a stopped profile it says "Start the profile to see
its cookies.", shows a pending import with "Cancel queued import", and the last import summary.

Boards: the tile menu, the import flow, the export dialog and the editor group.

![Board: tile menu, Today and target](assets/2026-11-22-cookie-import-export/tile-menu.svg)

![Board: the import dialog, four states](assets/2026-11-22-cookie-import-export/import-flow.svg)

![Board: the export dialog, running and stopped](assets/2026-11-22-cookie-import-export/export-dialog.svg)

![Board: the editor Cookies group, Today and two target states](assets/2026-11-22-cookie-import-export/editor-cookies.svg)

The boards come from `docs/specs/assets/2026-11-22-cookie-import-export-boards.py`.

### 2.13 No new page-visible signal

Every write and read runs in the browser process through the cookie manager. No script runs in a
page, no DevTools session opens, no extension loads, and no request goes out for the import. The
startup import file is read by the browser process before any page exists. `readFingerprint`
answers the same config before and after an import. A page cannot tell an imported cookie from
one its server set: the creation time that differs is not readable from a page.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. `app/profiles/src/db.ts` adds `cookie_imports` with `CREATE TABLE IF NOT EXISTS`: `id`,
   `profile_id`, `created_at`, `format`, `mode`, `state` (`pending`, `applying`, `applied`,
   `cancelled`, `failed`), `counts_json`, `report_json`. The migration never touches another table.
2. The keychain store gains keys `cookie-import/<profileId>`. No new env key and no new config key.
3. The engine gains the switch `--antidetect-cookie-import`. The core passes it only for a launch
   with a pending import.
4. The engine build re-runs `engine/build/integrate.py` for the changed automation files.

### 3.2 Documentation

- `contracts/src/engine-ipc.md`: `partitionKey`, the per-URL dedupe, `LaunchResult.cookieImport`.
- `engine/channel.md`: the startup import switch and its timing.
- `docs/architecture.md`: the cookie routes, the pending import, and the codec.
- `packages/antidetect-client/README.md`: the two new methods; the "Cookie restore" section points
  at them.
- The UI help text of the export warning.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Codec fixtures | One fixture per JSON shape and one Netscape file, with `#HttpOnly_`, comments, CRLF and a bad line. The parsed `CookieInput` list matches the expected list. |
| Round trip | Fake engine: import JSON, export JSON, import into an empty profile, export again. Both exports are equal. |
| Netscape export | A partitioned cookie and a value with a tab are left out and counted. |
| Pending import | Fake engine: import into a stopped profile, then launch. `cookieImport` holds the results, the row is `applied`, the keychain entry is gone, and the handoff file is gone. |
| Failed launch | The engine fails to start. The row is `pending` again, and the handoff file is gone. |
| Limits | A 4 MiB plus 1 byte body answers 413. 3,301 entries answer 422. Neither writes. |
| Report | Each status of 2.6 appears for its case, in input order, with no value. |
| No value leak | A test value appears in no stderr line, no database row and no report. |
| Host check | `Host: evil.example:4765` answers 403 on every cookie route. |
| Real engine | `engine/build/verify_automation.py` gains a cookie-file case: a partitioned cookie round trip, and a pending import that a restored tab's first request carries, checked on a local probe server. |

Checks: the gate `bash tools/verify.sh`, `verify-automation.sh` on a host with the compiled engine for the
engine case, and `ah spec render docs/specs/2026-11-22-cookie-import-export.md` for this document. Every
browser check runs headless or on a private Xvfb display.

### 3.4 Live qualification

- **L1. Import into a stopped profile on the real engine.** On a Linux host, a test profile gets a
  Netscape file of three probe cookies while stopped. A launch on the hidden display loads the
  probe page. The probe server records all three in the first request.
- **L2. Export from the desktop shell.** On a Linux host and a Windows host, the built shell
  exports a JSON file from a running test profile. The file is in the Downloads folder, and the UI
  names it.

### 3.5 Risks

- **Startup hook timing.** The engine must hold the first tab until the cookie writes finish. A
  hook that runs too late lets a restored tab send the old jar. The real-engine case of 3.3 checks
  the first request.
- **Server-side session binding.** A site can bind a session to the IP, the user agent or the TLS
  fingerprint. An imported session can then fail or trigger a check. The country warning (D6)
  covers part of it. The rest is outside the app.
- **Tauri download.** If the webview drops the download, export does nothing in the shell. L2
  checks it, and the save dialog is the fallback.
- **Chromium limits move.** A new engine version can change a cookie limit. The engine refusal
  still passes through, so the report stays true.
- **Large keychain file.** A pending import of 4 MiB grows `secrets.json`. The payload leaves the
  store at the next launch or on cancel.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Should the Host check (D12) cover every core route, the tool route included? | Only the cookie routes. `get_cookies` on the tool route keeps today's exposure. |
| Q2 | Should a stopped-profile export start the profile hidden by itself? | No. The dialog offers "Start hidden" or "Start", and the person clicks it. |
| Q3 | Should the JSON export also offer the engine `expires` shape for Playwright users? | No. `get_cookies` gives that shape. |
| Q4 | Is 3,300 cookies per import enough? | Yes. It is the store maximum, so a larger file would evict. |


### Real-engine readings, 2026-11-23

Engine: a component build of Chromium 141.0.7390.54 from main plus the engine-lane fixes, built on a Linux host. Every run used a private Xvfb, a private `kwin_wayland --virtual` or new headless.

| Row | Check | Result |
|---|---|---|
| R3 | `verify-automation.sh` case `cookie_round_trip` | PASS in headless, `--headful` and `--hidden` |
| R5 | case `cookie_write` | PASS in all three modes |
| R6 | case `cookie_startup_import` | PASS in all three modes. Live case L1 on a Linux host is still open. |
| R10 | case `cookie_partitions` | PASS in all three modes |
| R24 | case `cookie_no_signal`, and the fingerprint compare in `cookie_startup_import` | PASS in all three modes |

The full suite gave 67 PASS and 3 SKIP headless, 70 PASS `--headful`, and 64 PASS and 6 SKIP
`--hidden` (the X11-only checks).

Shell, 2026-11-23 (R25, Linux half of L2): a release build of `app/shell` ran on WebKitGTK 2.52.6 on a private Xvfb, with a private session bus and HOME, over a core with
the fake engine. Export of 3 cookies wrote `~/Downloads/Shell-L2-cookies-2026-11-23.json`, and the
dialog said "Saved to" with that full path. A second export wrote `... (1).json` and named it. The
headless Chrome UI still says "as a browser download".

Shell, 2026-11-23 (R25, Windows half of L2, A2): a release build of `app/shell` from main, built on the
Windows build host with tauri 2.12.7 and wry 0.57.3. It ran on WebView2. The core ran in WSL on the same host, with the fake
engine on 127.0.0.1:5364, and the shell reached it over the shared loopback. The test profile ran
with 3 imported cookies. The window opened on a private desktop object of the signed-in session, so
it never showed on the visible desktop. Export of 3 cookies wrote
`%USERPROFILE%\Downloads\Shell-L2-Windows-cookies-2026-11-23.json` (711 bytes, 3 cookies). The
dialog said "Saved to" with that full path. A session 0 start over SSH fails with WebView2
"Invalid window handle", so a Windows check needs a signed-in desktop session.

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: every open question of section 3 takes its default as the answer, and the build starts. |
| A2 | The owner decided: the Windows half of L2 and R25 runs on a Windows host. |
| A3 | An agent change from a QA pass replaces the A1 answer to Q1. The owner decided: keep the wider host check. QA found that `GET /api/profiles` answers `Host: evil.example` with 200, so a DNS-rebinding page reads the profile list. On a loopback bind, the default, every route of the core HTTP server now refuses a `Host` name other than `127.0.0.1`, `localhost` or `[::1]`: 403 `forbidden_host`. The served UI and the tool route are included. This check reads the name only, because an SSH forward and the UI dev proxy reach the core under another port. A core bound beyond loopback (`ANTIDETECT_HOST`, such as the server container on `0.0.0.0`) skips this check, because its workers name it by service name. The cookie routes keep the D12 check with the core port on every bind. A4 adds the same check to the MCP port. |
| A4 | An agent change under the A3 decision. The MCP port (`app/mcp/src/listen.ts`) is a separate HTTP server, and it also answered a foreign `Host`. On a loopback bind, the default `127.0.0.1`, it now refuses a `Host` name other than `127.0.0.1`, `localhost` or `[::1]` with 403 `forbidden_host`, before the agent token check. The check reads the name only, so a loopback MCP client keeps working. An MCP address beyond loopback skips the check, as the core does. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| R1 | Import reads a JSON array in the extension shape, a JSON array in the engine shape, and an object with a `cookies` array, with the field mapping of 2.2. | Codec fixture tests. | merged |
| R2 | Import reads a Netscape file with `#HttpOnly_` lines, comments, CRLF and expiry 0. A bad line is skipped with its line number, and the rest import. | Codec fixture tests. | merged |
| R3 | A JSON export uses the shape of 2.3 and imports back as the same jar. | Round-trip test on the fake engine; the real-engine case of 3.3. | merged |
| R4 | A Netscape export starts with the header line, marks `httpOnly` cookies, and leaves out and counts partitioned and unrepresentable cookies. | Codec tests. | merged |
| R5 | An import into a running profile writes through the engine, and the next request carries an imported `httpOnly` cookie. | Core test on the fake engine; `verify-automation.sh` cookie-file case. | merged |
| R6 | An import into a stopped profile is queued, and at the next launch the first request of a restored tab carries the imported cookie. | Core test on the fake engine; the real-engine case of 3.3; L1. | merged |
| R7 | A pending import is applied once. A failed launch keeps it pending. Cancel and profile delete remove it. | Core tests, one per case. | merged |
| R8 | The pending payload is never in the app database or the user-data-dir, and the engine handoff file is gone after the launch, success or failure. | Core test that scans the data dir and the socket folder after each case. | merged |
| R9 | `replace` deletes every cookie of the profile before the write, on the live path and the pending path. | Core tests. | merged |
| R10 | `getCookies` returns `partitionKey` for a partitioned cookie, `setCookies` writes a cookie in the named partition, and the per-URL read keeps one name in two partitions as two cookies. | Fake engine tests; `verify-automation.sh` partition case. | merged |
| R11 | An expired cookie is skipped as `expired`. An expiry past 400 days is written with the `expiry_clamped` warning. | Core tests. | merged |
| R12 | A file over 4 MiB answers 413 and one over 3,300 entries answers 422, with nothing written. A cookie over the size limits is skipped as `too_large`. | HTTP tests. | merged |
| R13 | The report has one entry per input in input order, with the statuses and reasons of 2.6. Engine `EXCLUDE_*` reasons pass through, and the read-back marks `evicted`. | Core tests with a refused cookie and an evicted cookie. | merged |
| R14 | No cookie value appears in a core log line, a stored report or an answered report. | Test that searches stderr, the database and the report for a test value. | merged |
| R15 | A cookie domain whose country-code TLD differs from the exit country gives a warning, and the import still applies. No warning for a generic TLD. | Core tests with `.de` cookies on a US exit, and `.com` cookies. | merged |
| R16 | A dry run writes nothing and stores nothing. | Core test that reads the jar and the table after a dry run. | merged |
| R17 | Export of a running profile answers the file with `no-store` and an attachment name. Export of a stopped profile answers 409 `not_launched`. | HTTP tests. | merged |
| R18 | Every cookie route answers 403 `forbidden_host` to a `Host` that is not local. Export accepts POST only. | HTTP tests. | merged |
| R19 | MCP `import_cookies` and `export_cookies` give the same report and file text as HTTP, and `set_cookies` accepts `partitionKey`. | MCP contract and parity tests. | merged |
| R20 | `Client.import_cookies` and `Client.export_cookies` work on a running and a stopped profile, and the export file has mode 0600. The fake session has both methods. | Python client tests. | merged |
| R21 | The tile menu has "Import cookies" and "Export cookies", and the editor has the Cookies group with its running and stopped states, as the boards show. | UI tests. | merged |
| R22 | The import dialog runs pick, preview and result, and says "Queue" for a stopped profile. | UI tests on the fake client. | merged |
| R23 | The export dialog shows the danger banner before the button, and offers a start on a stopped profile. | UI tests on the fake client. | merged |
| R24 | An import and an export run no page script, open no DevTools session, and leave `readFingerprint` unchanged. | `verify-automation.sh` probe page records no script run; a fingerprint compare. | merged |
| R25 | In the desktop shell on Linux and Windows, Export saves a file, and the UI names where. | L2 evidence. | merged |
| R26 | An import into a launching profile answers 409 `launching`. | Core test. | merged |
| R27 | `engine-ipc.md`, `channel.md`, `architecture.md` and the client README describe the new behavior. | Review of the four files. | merged |
