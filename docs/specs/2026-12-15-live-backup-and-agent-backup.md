# Live backup and agent backup

Date: 2026-12-15
Status: implemented - 9 rows done, audited at main 00e6d45 on 2026-12-15; landed as `feat(core): back up running profiles live, add agent backup tools and group rename`; app-v0.1.0-aee9274 released.

Status note (2026-12-23): `2026-12-23-profile-transfer-agent.md` gives the live copy to export too,
so an export no longer keeps D9. A restore still keeps it. That spec also adds agent tools and
client methods for export and import.

A backup refuses a running profile with 409 `profile_running`, and a scheduled backup waits for
the profile to stop. A profile that runs all day never gets a scheduled backup: a host can run
many profiles for days without a stop. An agent also cannot back up a profile: no agent tool and no
client method exists, and the profile an agent drives always runs.

This spec delivers:

1. **Live backup.** A backup of a running profile copies its folder while the browser runs, checks
   each database copy, and reads the cookies from the running browser. No profile stops.
2. **Scheduled backups of running profiles.** The schedule backs up a running profile when it is
   due, the same as a stopped one.
3. **Agent and client backup.** Agent tools and Python and Node client methods back up a profile,
   list its backups and read a backup job.

## 1. Scope and current behavior

### 1.1 What the user asked

> "Backup 1. Can agent run backup right? it exposes method? 2. Can we make backup works with
> running antidetect (no need to close profiles) Analyze" (2026-12-15)

The analysis proposed option B: a checked live copy with no engine change, agent tools to back up,
list and read a job, and no agent restore. The user answered "Write a spec" and "/lw-goal-spec"
(2026-12-15).

### 1.2 Acting accounts

None. The checks run on test profiles of a local core and on the fake engine.

### 1.3 Current implementation (local `main` `fb8799c`)

| Area | Implemented | Gap |
|---|---|---|
| Hold | `holdForJob` in `app/core/src/transfer/exportService.ts` runs a backup inside `sessions.whileIdle`. A running session answers 409 `profile_running`. | No backup of a running profile. |
| Cookies | `readStoppedProfileCookies` (`transfer/cookieRead.ts`) copies the cookie files to a temp folder and runs a headless engine there. `cookieService.ts` reads a running jar with `session.automation.getCookies()`. | The backup never uses the running read. |
| Files | `ProfileStore.exportProfile` (`app/profiles/src/profileStore.ts`) archives `user_data_dir` in place, minus the rules of `archive/exclusions.ts`. | No source folder other than the live one. |
| Schedule | `backupScheduler.ts` skips a running profile with reason `running` and runs it at `onProfileStopped`. | A profile that never stops is never backed up. |
| UI | `BackupsDialog.tsx` shows Stop and back up after a 409 `profile_running`. | The stop is needed today. |
| Agents | `app/mcp/src` has no backup tool. The Python and Node clients have no backup method. | Spec 2026-11-22 1.5 left them out. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| `2026-11-22-profile-backup-transfer.md` D9 | A backup reads a running profile through a checked live copy (D1). An export and a restore keep D9. |
| `2026-11-22-profile-backup-transfer.md` 2.10 rows "Back up now on a running profile" and "Scheduled backup due while the profile runs" | Both back up at once (2.4, 2.5). |
| `2026-11-22-profile-backup-transfer.md` 1.5 "No MCP tool and no Python client method" | Backup gets agent tools and client methods. Export and restore keep the exclusion (D6). |

### 1.5 Exclusions

- No live export. An export moves a profile to another machine, and a person stops the profile
  before a move, so that two copies do not run at once.
- No live restore. A restore replaces files under the browser.
- No agent tool and no client method for restore, export or backup delete.
- No engine change. A flush of pending browser writes before the copy waits for a later spec.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | A backup of a running profile copies the kept files into a staging folder, checks the copy and archives the staging folder (2.2). | The archive then reads files that no process writes. | Archive the live folder: a torn database. Stop and relaunch: the pages and the agent work break. |
| D2 | Each SQLite copy passes `PRAGMA quick_check`. A failed check copies the folder again, 3 tries at most, then the backup fails with `live_copy_torn` (2.3). | A copy can catch a database in the middle of a write. A second copy almost always succeeds. | No check: a torn backup that fails only at restore. |
| D3 | The cookies of a live backup come from the running browser through `getCookies` (2.2). | The running read decrypts with the session's own key and is complete. | The headless read of a copy: it starts a second engine beside the running one. |
| D4 | A backup holds the profile against a restore, an export and another backup, and lets a launch, a stop and every page call continue (2.4). | The live copy needs no idle profile. | `whileIdle` for the live copy: it refuses a running profile. |
| D5 | The schedule backs up a due running profile at once, with `kind: "scheduled"` (2.5). | A profile that runs all day gets its backups. | Wait for the stop, which never comes. |
| D6 | Agent tools `backup_profile`, `list_backups` and `backup_job`, and the same three client methods, cover backup only (2.6, 2.7). | An agent keeps its own profile safe before a risky step. | Agent restore: it replaces the profile an agent may be driving. |
| D7 | A backup record and its manifest say whether the copy was live (2.8). | A person sees which backups came from a running browser. | No mark. |

### 2.2 The live copy (D1, D3)

A backup of a profile with a running session runs these steps:

1. List the kept files with `listKeptFiles(user_data_dir)`. The exclusion rules stay as they are.
2. Copy each kept file into a staging folder under the backup folder,
   `<backupFolder>/.staging/<job id>/`, with the same relative path. A file that vanishes during the
   copy is left out. Chrome deletes temporary files at any time.
3. Check the copy (2.3).
4. Read the cookies with `session.automation.getCookies()`.
5. Write the archive from the staging folder with the manifest, the cookies and the extension trees,
   as a stopped backup does. `ProfileStore.exportProfile` gains an optional source folder for this.
6. Delete the staging folder, also after a failure.

A profile with no running session backs up as today: in place, under `whileIdle`, with the headless
cookie read.

### 2.3 The check (D2)

| File in the copy | Check |
|---|---|
| A file that starts with the 16 bytes `SQLite format 3\0` | Open read-only with the `-wal` and `-journal` siblings beside it, run `PRAGMA quick_check`, and expect `ok`. |
| Any other file | None. A LevelDB folder recovers a torn log at its next open. |
| A cookie jar file (`Default/Cookies`, `Default/Network/Cookies` and their `-journal` and `-wal` siblings), or a file named `LOCK`, that the copy finds locked (`EBUSY`, `EPERM` or `EACCES`) | Left out. The archive takes the cookies from `getCookies`, and a LevelDB `LOCK` file is an empty lock. |
| Any other file that the copy finds locked | A failed try. On Windows a running Chrome holds some files open with a lock. |

A failed check deletes the staging folder and copies again after 500 ms. After 3 failed tries the
job ends `failed` with error `live_copy_torn`, which names the first failed file. The live profile is
never touched.

A locked file in all 3 tries ends the job `failed` with an error that starts
`live_copy_locked: <relative file>`.

### 2.4 The hold (D4)

| Call while a live backup runs | Answer |
|---|---|
| Page calls, agent tools, stop | Run as normal. A stop during the copy ends the session. The copy goes on, and its check catches a torn file. |
| Launch of the same profile | Runs. The profile is already running, so this case only follows a stop. |
| Restore, export or a second backup of the profile | 409 `profile_busy` with the operation `backup`. |

The `transfer_jobs` row in state `running` stays the durable mark, as in spec 2026-11-22 2.10.

### 2.5 Schedule (D5)

`backupScheduler.ts` no longer skips a running profile. A due running profile backs up live. The skip
reason `running` goes, and `unchanged` and `claimed` stay. A running profile whose last launch is
older than its newest backup still counts as changed, because a running browser changes its files.

### 2.6 Agent tools (D6)

| Tool | Arguments | Result |
|---|---|---|
| `backup_profile` | `profile` (id or exact name), optional. Absent means the profile of the call. | `{ job }`: the `TransferJob` of 2026-11-22 2.13, state `running`. |
| `list_backups` | `profile`, optional as above. | `{ backups }`: `id`, `profileId`, `profileName`, `kind`, `live`, `size`, `createdAt` per backup, newest first. No path and no key. |
| `backup_job` | `job` (the id). | The `TransferJob`. |

The error codes go to the agent as they are: `profile_busy`, `profile_ephemeral`,
`invalid_argument` (an unknown or ambiguous profile name), `live_copy_torn`, `live_copy_locked` and
`disk_full`.

### 2.7 Client methods (D6)

| Client | Methods |
|---|---|
| Python | `profile.backup(wait=True, timeout=600)`, `profile.list_backups()`, `client.backup_job(job_id)` |
| Node | `profile.backup({ wait, timeout })`, `profile.listBackups()`, `client.backupJob(jobId)` |

`backup` with `wait` polls `GET /api/transfer-jobs/:id` once a second until the job ends. A `failed`
job raises the client error of its code. Both clients call the routes of 2026-11-22 2.13.

### 2.8 The live mark (D7)

`ProfileBackupRecord` and the archive manifest gain `live: boolean`. The Backups dialog shows
"Live copy" beside the kind of a live backup. The Backups dialog drops Stop and back up: Back up now
works on a running profile. A backup from before this spec reads `live: false`.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. The backup store adds the column `live INTEGER NOT NULL DEFAULT 0` with `ALTER TABLE` when it is
   missing. No backup file changes.
2. No env key and no secret.

### 3.2 Documentation

- `docs/clients.md` and both client READMEs: the backup methods.
- `contracts/src/engine-ipc.md`: no change.
- Spec 2026-11-22: a status note that names this spec for D9 and 2.10.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Live backup | A core test runs a fake running session, writes to a SQLite file of the profile during the copy, and reads a backup with `live: true` and the jar cookies. |
| Torn copy | A test makes the first 2 copies fail the check and the 3rd pass. A test makes all 3 fail: `live_copy_torn` with the file name, and no staging folder left. |
| Stopped backup | A backup of a stopped profile still runs in place with the headless cookie read. |
| Hold | During a live backup, a restore answers 409 `profile_busy`, and a page call runs. |
| Schedule | A due running profile backs up at the tick. |
| Agent tools | MCP tests of the three tools on the fake engine, with and without `profile`. |
| Clients | Python and Node tests of the three methods against the fake daemon, `wait` included. |
| Restore round trip | A live backup restores to a profile with the same cookies and the same SQLite content. |
| UI | The Backups dialog backs up a running profile with no stop and shows "Live copy". |

The gate is `bash tools/verify.sh`. This document renders with
`ah spec render docs/specs/2026-12-15-live-backup-and-agent-backup.md`.

### 3.4 Live qualification

- **L1. A running real profile.** On the core of a Linux host with the release engine, back up a test profile
  that runs and has a page open. Restore the backup as Keep both. The restored profile opens the
  page logged in. Evidence: the job, the `live` mark and a screenshot.

Results of L1, 2026-12-15, on the core of a Linux host at `aee9274` with the release engine
`engine-v159.0.8154.58` (`fb8799c`). A test profile ran hidden with a local page that sets a cookie and
a `localStorage` value. Back up now ran while the profile ran, the profile stayed `running`, and the
restore made a copy (`onClash: "copy"`). The script deleted both profiles and both backups after the
runs.

| Run | Wait after the page load | Backup | Cookie in the copy | `localStorage` in the copy |
|---|---|---|---|---|
| 1 | under 1 s | `done`, `live: true`, 53 kB | kept | lost: Chrome had not written it yet |
| 2 | 30 s | `done`, `live: true`, 172 kB | kept | kept, the same value |

Run 1 shows the delay that 2.2 accepts: a live copy holds what Chrome has written to disk.
Cookies come from the running browser, so they never lag.

### 3.5 Risks

- **Disk space.** The staging copy doubles the space of one profile during the job. A full disk
  ends the job with `disk_full`, and the staging folder goes.
- **A database that is never quiet.** A site that writes all the time can fail 3 checks. The error
  names the file, and the next scheduled try runs at the next interval.
- **Windows.** The locked-file rule of 2.3 has unit tests only. No live backup ran on a Windows core.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Should the scheduled backups be on by default? | No change: off until a person turns them on. |

## 4. Amendments

| ID | Amendment (user, YYYY-MM-DD) |
|---|---|

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | Back up now on a running profile writes a backup without a stop, and the browser keeps running. | Core test "Live backup". L1. | merged |
| D2 | A torn SQLite copy is copied again up to 3 times, then fails with `live_copy_torn` or `live_copy_locked` that names the file, and no staging folder stays. | Core test "Torn copy". | merged |
| D3 | A live backup holds the cookies of the running browser. | Core test "Live backup" and "Restore round trip". | merged |
| D4 | During a live backup, page calls run, and a restore, an export or a second backup answers 409 `profile_busy`. | Core test "Hold". | merged |
| D5 | A due running profile gets its scheduled backup without a stop. | Core test "Schedule". | merged |
| D6 | `backup_profile`, `list_backups` and `backup_job` work for an agent, and the Python and Node clients have the three methods. | MCP and client tests. | merged |
| D7 | A live backup carries `live: true` in its record and manifest, and the Backups dialog shows "Live copy" and no Stop and back up. | Core and UI tests. | merged |
| R1 | A backup of a stopped profile works as before. | Core test "Stopped backup". | merged |
| R2 | The client docs name the new methods, and spec 2026-11-22 has a status note for D9. | A reviewer reads them. | merged |
