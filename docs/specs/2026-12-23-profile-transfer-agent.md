# Profile export and import for agents and clients

Date: 2026-12-23
Status: approved

An agent and a language client cannot export or import a profile today. A person can, in the app.
This spec gives the export and the import of one profile to the agent tools, to the Python and
Node clients and to the client API document. It also closes three gaps of the archive: a running
profile, tags and a status of the user.

## 1. Scope and current behavior

### 1.1 What the user asked

> ## Profile export/import
> - - The core has no profile export/import, so there is no portable antidetect profile to hand
>   over. Another operator cannot import this core's browser profile (it is bound to this device
>   fingerprint and the pinned IP).
>
> - Add feature to import/export single profile with all its config in interface + for agent
>
> go ahead commit merge push release install

The quoted note came from an agent that reads the client API only. The core and the app have
single-profile export and import since `2026-11-22-profile-backup-transfer.md`. The agent and the
clients have no way to reach them.

### 1.2 Acting accounts

The acting account is the local operator: the app, the core HTTP API on 127.0.0.1, an MCP agent
of the core, or a Python or Node client. No outside service takes part.

### 1.3 Current implementation (local `main` `8fbc8ee`)

| Area | Implemented | Gap |
|---|---|---|
| Export route | `POST /api/profiles/:id/export` writes one encrypted `.adprofile` file to the export folder (`app/core/src/transfer/exportService.ts`). | A running profile answers 409 `profile_running`. |
| Import route | `POST /api/profiles/import`, multipart, with preview and clash choice (`app/core/src/transferRoutes.ts`). | None for the app. |
| App | The profile menu has Export (`ProfileMenu.tsx`). "Import profiles" opens `ImportDialog.tsx`. | The export dialog of a running profile offers Stop and export only. |
| Agent tools | `backup_profile`, `list_backups`, `backup_job` (`contracts/src/mcpBackupTools.ts`). | No export tool and no import tool (transfer spec 1.5). |
| Clients | `profile.backup`, `profile.list_backups`, `client.backup_job` in Python and Node. | No export method and no import method. |
| Client API document | `contracts/src/clientRoutes.ts` lists the backup routes. | No export route and no import route. |
| Archive file | The export writes the file on the core machine. | A client on another machine cannot fetch the file. |
| Tags | The manifest profile holds `tags` (id, name, colour), because the store sets them. | The restore writes no `profile_tags` row. The tags are lost. |
| Status | The manifest profile holds the `profile_statuses` id. | A status of the user has a fresh id per install. On another install the id names no status. |
| Live copy | Back up now copies a running profile (`app/core/src/transfer/liveBackup.ts`). | Export does not use it. |

### 1.4 Related specs

| Spec | Relation |
|---|---|
| `2026-11-22-profile-backup-transfer.md` | Owns the archive, the export and import routes, the dialogs and D9. This spec reverses its 1.5 exclusion of agent tools and client methods for export and import. |
| `2026-12-15-live-backup-and-agent-backup.md` | Owns the live copy and the backup tools. This spec gives the live copy to export, and its tools pattern to export and import. |
| `2026-12-02-client-languages.md` | Owns the client API document and the two clients. |
| `2026-11-22-profile-organisation.md` | Owns tags and statuses. |

| Earlier row | Change in this spec |
|---|---|
| Transfer spec D9, "an export of a running profile answers 409 `profile_running`" | An export of a running profile makes a live copy, and the profile keeps running (D4). |
| Live-backup spec status note, "An export and a restore keep D9" | The export no longer keeps D9. A restore keeps it. |
| Transfer spec 1.5, "No MCP tool and no Python client method for export or restore" | Export and import get agent tools and client methods (D1 to D3, D6). Restore of a backup stays out. |

### 1.5 Exclusions

- No agent tool or client method restores or deletes a backup.
- No export of several profiles in one file. A loop over the single export does that.
- No new archive format version. The manifest gains optional fields only.
- No transfer of a proxy lease or a pinned address to another install. The import keeps the
  rules of the transfer spec 2.11.
- No upload to a cloud store.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | A new agent tool `export_profile` starts an export of one profile. | An agent hands a profile to another operator. | Back up as a transfer: a backup uses the backup key of this install, which another install cannot open. |
| D2 | A new agent tool `import_profile` imports one `.adprofile` file from an absolute path on the core machine. | The MCP server runs in the core, so a path is the plain input. | Base64 file content in the call: a profile is 50 MB or more. |
| D3 | `backup_job` also reads an export job. | One job reader for one job table. | A separate `export_job` tool with the same answer. |
| D4 | An export of a running profile makes a live copy, as Back up now does. The profile keeps running. | The agent works inside a running profile. A stop ends its session. | Keep 409 `profile_running`: the agent must stop its own browser. |
| D5 | Tags and a status of the user travel by name. The import finds each one by name, and creates a missing one with the archived colour. | Ids differ per install. Names are what the person sees. | Copy the ids: they name nothing on another install. |
| D6 | The Python and Node clients get an export method and an import method. | The clients are the API of scripts and other agents. | Agent tools only. |
| D7 | `GET /api/transfer-jobs/:id/file` streams the file of a finished export. | A client on another machine, or in a container, cannot read the core's export folder. | Return the file in the export answer: the job runs for minutes. |
| D8 | The client API document lists the export, import and file routes and the two new tools. | The clients and their tests read the document. | Hand-written client code only. |

### 2.2 Agent tool `export_profile` (D1, D4)

| Argument | Type | Rule |
|---|---|---|
| `profile` | string, optional | A profile id or exact name, running or stopped. Absent means the profile of the call. |
| `passphrase` | string, required | 12 characters or more. The core never stores it, and no log line holds it. |
| `includeSecrets` | boolean, optional | Default `true`. The proxy password and the named secrets the proxy reads. |

The tool answers `{ job }` at once: the `TransferJob` of transfer spec 2.13, kind `export`, state
`running`. The agent reads it with `backup_job` until the state is `done` or `failed`. A `done` job
holds `path` and `size`. The file goes to the export folder of the core, under the name of transfer
spec 2.15.

| Error | When |
|---|---|
| `passphrase_too_short` | Fewer than 12 characters. |
| `profile_busy` | Another export, backup or restore holds the profile. |
| `profile_ephemeral` | The profile is ephemeral. |
| `invalid_argument` | No profile matches, or two or more share the name. |
| `agents_not_allowed` | The profile does not allow agents. |

### 2.3 Agent tool `import_profile` (D2)

| Argument | Type | Rule |
|---|---|---|
| `path` | string, required | An absolute path to a regular file on the core machine. |
| `passphrase` | string | The export passphrase. Send this or `recoveryKey`, not both. |
| `recoveryKey` | string | The backup recovery key, for a backup file of another install. |
| `preview` | boolean, optional | Default `false`. `true` answers the `ImportPreview` and writes nothing. |
| `onClash` | `"replace"` or `"copy"`, optional | Needed when a profile with the archived id exists. |

Without `preview`, the tool answers the `RestoreReport` of transfer spec 2.13, with `restoredId`.
The import runs the restore of the import route: the same checks, staging and undo.

| Error | When |
|---|---|
| `invalid_paths` | The path is not absolute. |
| `not_a_file` | The path is missing, or not a regular file. |
| `invalid_argument` | Both or neither of `passphrase` and `recoveryKey`, or a wrong `onClash`. |
| `profile_exists` | The archived id exists and `onClash` is absent. |
| `agents_not_allowed` | `onClash` is `replace` and the existing profile does not allow agents. |
| `wrong_passphrase`, `not_a_profile_file`, `archive_damaged`, `engine_too_old`, `disk_full` | As the import route answers. |

### 2.4 `backup_job` (D3)

The tool reads a job of kind `backup` or `export`. Its description names both. The agent guard
applies to the profile of the job, as today.

### 2.5 Export of a running profile (D4)

`POST /api/profiles/:id/export` on a running profile starts a live job. The job copies the kept
files to a staging folder with the check of live-backup spec 2.3, and takes the cookies from the
running browser. The manifest carries `live: true`. A torn copy fails the job with
`live_copy_torn` or `live_copy_locked`. The staging folder goes after a success and after a
failure.

The live job row holds the profile against another export, backup or restore. It does not stop a
launch, a page call or a stop.

The export dialog of a running profile shows Export, not Stop and export. A banner reads:
"{name} keeps running. The export copies what the browser has saved to disk." The banner has the info tone. The progress text
for a live export reads "Closing this dialog keeps the export running."

![The export dialog of a running profile, today and target](assets/2026-12-23-profile-transfer-agent/export-running.svg)

| Element | Component |
|---|---|
| Banner | `Banner` of `ui/layout.tsx`, tone `info`, reused. `kit.css` gives the info tone its sunken background outside a toast too. |
| Export button | `Button` variant `primary`, reused. |

### 2.6 Tags and status (D5)

The manifest gains `tags: [{ name, color }]` and `statusLabel: { name, color }`. `statusLabel` is
absent for a seeded status (`new`, `warming`, `active`, `flagged`, `retired`), whose id is the same
on every install.

| Import case | Result |
|---|---|
| A tag name exists, in any case | The profile gets that tag. |
| A tag name is missing | The import creates the tag with the archived colour. |
| More tags than `MAX_TAGS_PER_PROFILE` | The first `MAX_TAGS_PER_PROFILE` by archived order. |
| A seeded status id | The profile keeps it. |
| A status of the user, the name exists | The profile gets the status of that name. |
| A status of the user, the name is missing | The import creates the status at the end of the list. |
| An older archive with no `tags` field | The profile gets the tags of `profile.tags` by name, as above. |
| An older archive with no `statusLabel` and an unknown status id | The profile gets `new`. |

The undo of a failed import deletes each tag and status the import created.

### 2.7 Client methods (D6, D7)

| Client | Methods |
|---|---|
| Python | `profile.export(passphrase, include_secrets=True, wait=True, timeout=600, download_to=None)`, `client.import_profile(path, passphrase=None, recovery_key=None, on_clash=None, preview=False)` |
| Node | `profile.export({ passphrase, includeSecrets, wait, timeout, downloadTo })`, `client.importProfile(path, { passphrase, recoveryKey, onClash, preview })` |

`export` with `wait` polls `GET /api/transfer-jobs/:id` once a second until the job ends. A
`failed` job raises the client error of its code. With `download_to`, the client fetches
`GET /api/transfer-jobs/:id/file` into that path after the job ends. The import reads the local
file and sends it to `POST /api/profiles/import` as multipart, so the file may live on the client
machine.

`GET /api/transfer-jobs/:id/file` answers the file of a `done` export job as
`application/octet-stream` with a `Content-Disposition` file name. A job of another kind, a job
that has not ended and a missing file answer 404 `export_file_missing`.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. No schema change. The manifest fields are optional, and an older core ignores them.
2. No env key and no secret.

### 3.2 Documentation

- `docs/clients.md` and both client READMEs: the export and import methods and the file route.
- The tool descriptions in `contracts/src/mcpBackupTools.ts` and the generated
  `contracts/openapi/client-api.json`.
- Spec 2026-11-22 and spec 2026-12-15: a status note that names this spec for D9 and 1.5.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Agent export | An MCP test exports a stopped profile and a running one, and reads `done` with `backup_job`. |
| Agent import | An MCP test previews and imports the exported file, with `copy` and with `replace`. |
| Agent refusals | Tests for each error of 2.2 and 2.3. |
| Live export | A core test exports a running profile on the fake engine. The profile keeps running, and the manifest has `live: true`. |
| Tags and status | A restore test on a second data folder gets the tags and the status of the user by name, created when missing. An undo removes them. |
| File route | A core test downloads a done export, and gets 404 for a running job and a backup job. |
| Clients | Python and Node tests of export, download and import against the fake daemon. |
| UI | The export dialog of a running profile shows Export and the banner, and starts no stop. |

The gate is `bash tools/verify.sh`.

### 3.4 Live qualification

- **L1. A round trip on the laptop core.** Export a running test profile through the agent tool,
  import the file as a copy, and launch the copy. The copy holds the tags, the status and a
  signed-in cookie of the source.

### 3.5 Risks

- **Passphrase in the agent context.** The agent sees the passphrase it sends. The core stores and
  logs none of it.
- **A path on the core machine.** `import_profile` reads any regular file the core user can read.
  The archive decrypts only with the passphrase, so a wrong file answers `not_a_profile_file`.
- **Disk space.** A live export doubles the space of one profile during the job.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Should `export_profile` take a destination folder? | No. The file goes to the export folder of Settings. |

## 4. Amendments

| ID | Amendment (user, YYYY-MM-DD) |
|---|---|

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | `export_profile` exports a stopped or a running profile and answers the job, with the errors of 2.2. | MCP tests "Agent export" and "Agent refusals". | merged |
| D2 | `import_profile` previews and imports a file by path, with the errors of 2.3. | MCP tests "Agent import" and "Agent refusals". | merged |
| D3 | `backup_job` reads an export job. | MCP test "Agent export". | merged |
| D4 | An export of a running profile writes a live archive, the profile keeps running, and the export dialog offers Export with the banner of 2.5. | Core test "Live export" and the UI test. | merged |
| D5 | Tags and a status of the user arrive by name on an import, created when missing, and an undo removes the created ones. | Restore test "Tags and status". | merged |
| D6 | The Python and Node clients export, wait, download and import. | Client tests. | merged |
| D7 | `GET /api/transfer-jobs/:id/file` streams a done export file and answers 404 `export_file_missing` otherwise. | Core test "File route". | merged |
| D8 | The client API document lists the export, import and file routes and the two new tools. | The generated document and its check in the gate. | merged |
| R1 | The client docs name the new methods, and specs 2026-11-22 and 2026-12-15 have a status note. | A reviewer reads them. | merged |
| R2 | The release and the laptop install hold this work. | The release assets and the laptop core version. | deployed |
