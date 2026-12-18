# Stop all profiles and restore the running set

Date: 2026-12-15
Status: implemented - 19 rows done, audited at main 2668fdbe3; the core holds `restoreSetService.ts` and the home head holds `RunningActions.tsx`.

A user with many running profiles has no single control that stops them all. The selection bar
stops the selected profiles, so the user filters to Running, selects all and clicks Stop. After a
core stop, such as an update, a logout or a reboot, the app forgets which profiles ran. The user
then finds and launches each one again by hand.

A browser solves the same two problems for tabs: "close all" and "restore the last session". This
spec treats a profile as a tab of the app. It delivers:

1. **Stop all.** One small button in the home head stops every running profile in one batch.
2. **The restore set.** The core keeps a record of the running profiles. Stop all and a core stop
   save that record as the restore set.
3. **Restore.** One small button in the home head launches the restore set again, each profile
   with its own display mode (visible or hidden). Each engine reopens its own tabs.

## 1. Scope and current behavior

### 1.1 What the user asked

> ## Stop all profiles
> - Add button stop all profiles and resume , can be small button in the header
>
> ## Resuming running state
> - Store what profiles were running and restore them with button restore running profiles
>
> Basically copy browser feature into antidetect profiles where profile is bascially like "browser tab"
>
> Analyze, write as spec

The user, 2026-12-15.

### 1.2 Acting accounts

The local user of the app on one machine. No live case needs a site account. The live checks
launch local test profiles with no proxy against the local probe pages.

### 1.3 Current implementation (local `main` `fb8799c`)

| Area | Implemented | Gap |
|---|---|---|
| Stop one profile | `POST /api/profiles/:id/stop` calls `CoreApi.stopProfile`. It ends a warm-up plan, calls `sessions.stop(id)` with reason `user`, and deletes an ephemeral profile. | None. |
| Stop many profiles | The selection bar starts a `stop` batch (`POST /api/batches`, bulk-actions D1). Stops run 8 at a time (bulk-actions D4). | No control stops every running profile. The user must open the Running filter, select all, then stop. |
| Running list | The sidebar has a Running filter with a live count (`facets.running`). The tray reads `GET /api/profiles?running=true` and lists the running profiles. | None. |
| Session state | `sessionManager.ts` keeps the sessions in a process map. `tileStatus` reads `running` or `idle` from that map. | Nothing outside the process knows which profiles ran. |
| Core stop | `service.stop()` calls `sessions.stopAll()`, which closes every engine. SIGINT and SIGTERM call it (`main.ts`). | The running set is lost at each core stop. A crash or a power loss loses it too. |
| Shell quit | The tray Quit exits the shell only. The core keeps the profiles running (app spec R22). | None. |
| Engine tabs | `engineCommand.ts` starts every engine with `--restore-last-session` and `--hide-crash-restore-bubble`. A profile reopens its last tabs at each launch. | None. Profile restore gets tab restore for free. |
| Launch batch | `batchActions.ts` `launchPlan` takes one `display` for every item and calls `CoreApi.launchProfile(id, display)`, which opens the start pages. | A restore needs one display per profile and no start pages. |
| Batch restart | A core start marks the open items of an unfinished batch `interrupted` and resumes nothing (bulk-actions D2). | None. Restore stays a user action. |
| Home head | `ProfileList.tsx` `list-head`: the title, the count, Import and New profile. | No Stop all, no Restore. |

### 1.4 Related specs

- [Bulk actions](2026-11-22-bulk-actions.md): the batch API, the launch limits and the memory
  guard that the restore batch uses.
- [Home layout](2026-12-14-home-layout.md): the head, the toast service and the batch toast.
- [Hidden display](2026-11-21-hidden-display.md): the two display modes that the restore set
  records.

| Earlier row | Change in this spec |
|---|---|
| Bulk actions D2 | Unchanged. A core start resumes no batch and launches no profile. It only saves the restore set (D4). |
| Bulk actions D19 | Extended. Stop all cancels each active `launch` and `restore` batch before its stop items run (D2). |
| Home layout N7 | Extended. A Stop all toast offers Restore at its end (D9). |

### 1.5 Exclusions

- No automatic restore at core start or at login (A2).
- No restore of single tabs inside a profile. Each engine restores its own tabs already.
- No history of earlier restore sets. The core keeps one set, as a browser keeps one last session.
- No new MCP tool and no new method in the Python or Node clients. The HTTP routes of 2.2 serve
  any client.
- No tray menu entry (A3).
- No keyboard shortcut.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | The home head gets a small "Stop all" button with the running count. It shows while at least one profile runs or launches (2.5). | The user asked for a small button in the header. The count says how much one click stops. | A button in the selection bar: it shows only after a selection. |
| D2 | Stop all is one core route. The core takes the running and launching profiles from the session manager, cancels each active `launch` and `restore` batch, and starts a `stop` batch (2.2). | The core sees every session, also one that started after the last UI poll. A launch batch that keeps running would start profiles again. | The UI sends the ids of its last poll: a profile launched in the last 2.5 s keeps running. |
| D3 | The core mirrors the live sessions in the table `running_profiles`, one row per profile with its display. A launch adds the row. A stop by the user, a takeover, a self stop and an engine exit delete it. A core stop keeps it (2.3). | The record survives a crash and a power loss, as the browser's current-session file does. | Write the set only in `service.stop()`: a crash or a SIGKILL skips that code. |
| D4 | The restore set is one saved copy of the running record. Stop all saves it before the first stop. A core start saves it from the rows that the last core left, then empties `running_profiles` (2.3). | One record answers both causes. The user restores the last state, whatever ended it. | Two separate features: two tables and two buttons for one idea. |
| D5 | A new set replaces the old one. A Stop all with no running profile is refused and keeps the old set (2.3). | A browser keeps one last session. An empty set would erase a useful one. | A list of sets: a history screen for a rare need. |
| D6 | Restore starts one `restore` batch. Each item launches one profile with its recorded display and opens no start page. Profiles that run already are `skipped` (2.4). | The engine reopens the last tabs, so start pages would add tabs at each restore. Each profile keeps the mode it had. | The `launch` batch: it has one display for every item and opens the start pages. |
| D7 | The restore batch uses the bulk limits: `bulkLaunchConcurrency`, the 1.5 GiB memory guard and the early stop on a host failure (bulk-actions D4 to D6) (2.4). | A set of 40 profiles must not start 40 engines at once. | A fast path with no limit: one click could exhaust the memory. |
| D8 | The core deletes the restore set in the same transaction that creates the restore batch. Retry failed in the batch toast relaunches the failed items with their displays (2.4). | The button then never offers profiles that already run. The batch keeps the failed items, so nothing is lost. | Keep the set until each profile runs: the button offers a set that is half running. |
| D9 | The home head shows "Restore N" while a set exists, with a menu that holds Discard. A Stop all toast ends with a Restore action. A set from a core stop gives one info toast with Restore at the next home load (2.5). | The toast action acts as Undo for Stop all, so Stop all needs no confirm dialog. The toast after a restart takes the place of the browser's "Restore pages?" bubble. | A confirm dialog on Stop all: one more click, and Restore undoes the stop anyway. |
| D10 | The record holds only profiles that a person launched in the app: a tile or row Launch, a launch batch from the selection bar, Show, and a restore. A launch from MCP, an agent token, the local API with no UI origin, or a warm-up writes no row. An ephemeral profile writes no row (A1, 2.6). | The user asked for human launches only. An agent or a script starts its own profiles again when it needs them. A stop deletes an ephemeral profile, so no profile is left to restore. | Record every session: a restore then starts profiles that no agent drives. |
| D13 | An engine exit deletes its row only after a grace of 3 s, and keeps it when the core stop began in that time (2.3). | The user service runs with the default `KillMode=control-group`, so a logout, a reboot or an update restart sends SIGTERM to the core and the engines at once. An engine can exit before the core starts its stop. | Delete at once: the restore set after a logout misses each engine that exited first. Read the exit code: Chrome exits with 0 on SIGTERM too, so the code cannot tell a close from a system stop. |
| D12 | The core reads the launch origin from the `x-antidetect-via: ui` header that the UI client sends on every request. The launch route, the batch route and the restore route pass it to the session manager as `origin: "ui"`. A batch keeps it in its params for its items (2.6). | The header exists already and the activity log trusts it. The core then needs no new client change. | A separate flag in each request body: every UI call site changes, and a script can send it just as easily. |
| D11 | Stop all and Restore act on every profile, whatever the filter or group of the home view. The button labels give the count (2.5). | The user asked to stop all profiles. The selection bar already stops a filtered subset. | Act on the shown profiles: the same button then does different things in each view. |

### 2.2 The routes (D2, D5, D6, D8)

| Route | Body | Reply |
|---|---|---|
| `POST /api/running/stop` | none | `202 {batchId, saved}`. `saved` is the profile count of the new restore set. `409 nothing_running` when no profile runs or launches. |
| `GET /api/restore-set` | none | `200 {savedAt, cause, profiles: [{id, name, display}]}`, or `200 null` when no set exists. `cause` is `stop_all` or `core_stop`. |
| `POST /api/restore-set/launch` | none | `202 {batchId}`. `409 no_restore_set` when no set exists. |
| `DELETE /api/restore-set` | none | `204`. A missing set is no error. |

`GET /api/restore-set` drops a profile that is deleted or in the trash since the save. A set that
holds no live profile reads `null`.

The stop route runs these steps in order:

1. Read the profile ids from `sessions.listActive()` and from the launches in flight.
2. In one transaction, replace the restore set with the rows of `running_profiles`, with cause
   `stop_all`. When the record holds no row, such as when only agent sessions run, the old set
   stays and `saved` is 0 (D5).
3. Cancel each active batch with action `launch` or `restore` (bulk-actions D7).
4. Start a `stop` batch on the ids of step 1. A stop item of a launching profile waits for the
   launch to end, then stops it.

### 2.3 The record and the restore set (D3, D4, D5, D10, D13)

`contracts/db/app-schema.sql` gains two tables. The loader adds them with
`CREATE TABLE IF NOT EXISTS` and drops nothing.

| Table | Columns |
|---|---|
| `running_profiles` | `profile_id` (primary key, cascade delete), `display`, `launched_at` |
| `restore_set` | `profile_id` (primary key, cascade delete), `display`, `launched_at`, `cause`, `saved_at` |

| Event | `running_profiles` | `restore_set` |
|---|---|---|
| Launch ends with a running engine | Upsert the row with the display and the time. | No change. |
| Show of a hidden profile relaunches it visible (hidden-display D6) | Update the display to `visible`. | No change. |
| Stop with reason `user`, `takeover` or `self_stop` | Delete the row. | No change. |
| Engine exit (the user closed the window, or the engine died) | Delete the row after a grace of 3 s, unless the core stop began in that time (D13). | No change. |
| `sessions.stopAll()` in `service.stop()` | Keep every row. | No change. |
| Core start with rows left | Delete every row. | Replace the set with those rows, cause `core_stop`. |
| Core start with no row left | No change. | No change. The set of an earlier Stop all stays. |
| Stop all | The stop batch deletes the rows one by one. | Replace the set before the first stop, cause `stop_all`. |
| Restore | The launches add rows again. | Delete the set in the batch transaction. |
| Discard | No change. | Delete the set. |
| Profile delete | The cascade deletes the row. | The cascade deletes the row. |

Only a launch with the origin `ui` writes a row (D10, 2.6). An ephemeral profile writes no row,
whatever its origin. A stop deletes the row whatever its origin, so an agent that stops a
profile that a person launched removes it from the record.

The core is one local service per machine, and it owns its engine processes (bulk-actions 2.3).
Both tables live in the app database of that machine, so a second UI window reads the same set.

### 2.4 The restore batch (D6, D7, D8)

`BATCH_ACTIONS` gains `restore`. Its params hold one display per profile, in the order of
`launched_at`. No params value is a secret.

| Item case | Result |
|---|---|
| The profile launches with its display | `done`. |
| The profile runs or launches already | `skipped`, code `already_running`. |
| The profile was deleted or moved to the trash | `skipped`, code `not_found`. |
| A stale engine still holds the folder (after a crash of the core) | `failed` with the existing `folder_held` message, which names the pid. |
| A team profile is in use on another machine | `failed` with the message of the team launch gate. |
| Low memory or no display | The bulk early stop: `failed`, and the rest `skipped` with the same code. |

Each launch calls `CoreApi.launchProfile(id, display, false)`, so no start page opens. Retry
failed and Cancel work as for a `launch` batch. Stop launched shows after a restore batch too.

### 2.5 The home head and the toasts (D1, D9, D11)

![Home head with Stop all and Restore, and the three toasts](assets/2026-12-15-stop-all-restore-running/head-states.svg)

The two buttons sit in `list-actions` before Import. Each is a secondary button with an icon
(`stop`, `restore`) and a count, as the sidebar items show their counts. New profile stays the only
primary button.

| State | Head |
|---|---|
| No profile runs, no set | Import, New profile. |
| 3 profiles run, no set | Stop all 3, Import, New profile. |
| No profile runs, a set of 5 | Restore 5 with a menu arrow, Import, New profile. |
| 2 profiles run, a set of 5 | Stop all 2, Restore 5, Import, New profile. |
| A Stop all or a restore batch runs | The button of that batch is disabled with a spinner. |

The tooltip of Restore lists the profile names, at most 10, then "and N more". The menu arrow
holds one item, Discard, which deletes the set with no confirm.

The home reads `GET /api/restore-set` on the same 2500 ms timer as the profile list. The
running count comes from `facets.running`, plus the profiles that launch.

| Event | Tone | Text | Action |
|---|---|---|---|
| Stop all runs | info | Stopping 3 profiles, then Stopped 3 profiles | Restore, at the end |
| Restore runs | info | Restoring 5 profiles, then Restored 5 profiles, or Restored 4 of 5 profiles | Retry failed, Stop launched (home layout N7) |
| Home load with a `core_stop` set | info | 5 profiles ran before the app stopped. | Restore |
| Discard | ok | Discarded the restore set | none |

The Stop all and Restore toasts are batch toasts (home layout N5). The core-stop toast shows once
per set in each window. The window keeps the `savedAt` of the last shown set in `localStorage`.

At the narrow widths of home layout M2, Stop all and Restore move into one More menu of the head
before Import does.

The board comes from `assets/2026-12-15-stop-all-restore-running-boards.py`, which reuses the
pieces of the home layout boards.

| Element | Component |
|---|---|
| Stop all, Restore | The kit `Button`, secondary, with the `Count` component that the sidebar items of `ProfileFilters.tsx` use. |
| Restore menu arrow | The menu button of `NewProfileButton`, with one item. |
| Stop all and Restore toasts | `BatchToast` through `useBatchToasts`. New titles in `batchToastText.ts`. |
| Core-stop toast | `useToasts().show` with the set `savedAt` as the key. |
| Restore set reader | A new `useRestoreSet` hook beside `useBatch.ts`, on the list timer. |

### 2.6 The launch origin (D10, D12)

`app/ui/src/api/client.ts` sends `x-antidetect-via: ui` on every request. Today only the team
auth hook reads it, for the activity log. This spec reads it on three routes, with or without the
team service.

| Path | Origin source | Row |
|---|---|---|
| `POST /api/profiles/:id/launch` | The header of the request. | Written with the header. |
| `POST /api/profiles/:id/show`, which relaunches a hidden profile visible | The header of the request. | Updated with the header. |
| `POST /api/batches` with action `launch` | The header of the request, kept as `origin` in the batch params. | Written for each launched item with the header. |
| `POST /api/restore-set/launch` | Always `ui`. Only the home calls it. | Written for each launched item. |
| MCP tools, agent tokens, the Python and Node clients, the warm-up runner | No header, or a bearer token. | None. |

`LaunchRequest` of `sessionManager.ts` gains `origin?: "ui"`. The session manager writes the row
only when the launch ends with a running engine and `origin` is `ui`.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. The schema loader adds `running_profiles` and `restore_set`. It changes no existing table.
2. The first core start after the update finds no row, so no restore set appears from old data.
3. No setting and no environment key.

### 3.2 Documentation

- The tooltips of Stop all and Restore carry the help: what Stop all does, and when Restore shows.
  The home has no help panel.
- `docs/` of the HTTP API lists the four routes of 2.2 and the `restore` batch action.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Stop all | Three fake sessions, one hidden. The route returns `saved: 3`. After the batch, no session runs and the set holds 3 rows with their displays. |
| Stop all during a launch batch | A launch batch of 5 runs with 2 started. After Stop all, the launch batch reads `cancelled` and no session runs. |
| Stop all during a launch | A slow fake launch. The stop item waits, then stops it. No session runs at the end. |
| Nothing running | `POST /api/running/stop` returns `409 nothing_running`. An earlier set stays. |
| Core stop | A core with 2 sessions stops through `service.stop()`. The next core start finds a set of 2 with cause `core_stop` and an empty `running_profiles`. |
| Core crash | Rows written, then the core process ends with no stop. The next start makes a set of them. |
| Engine exit | The user closes one engine window. Its row is gone, and a later core stop leaves it out of the set. |
| Origin | A launch with `x-antidetect-via: ui` writes a row. A launch with no header, over MCP, with an agent token, or from a warm-up writes no row. A launch batch started with the header records each launched item. |
| Ephemeral | A UI launch of an ephemeral profile writes no row. |
| Stop all with agent sessions | 2 UI sessions and 1 MCP session. The route returns `saved: 2`, and the stop batch stops all 3. |
| Restore | A set of 3 (2 visible, 1 hidden). The batch launches each with its display and `startPages` false. The set is gone after the batch starts. |
| Restore skips | One profile of the set runs already, one is in the trash. They read `already_running` and `not_found`. |
| Restore limits | With `bulkLaunchConcurrency` 2, no more than 2 launches run at once. Below 1.5 GiB the items stop with `low_memory`. |
| Retry failed | A failed hidden item relaunches hidden. |
| Discard | `DELETE /api/restore-set` empties the set. `GET` reads `null`. |
| Head states | A UI test renders the four head states of 2.5. |
| Toast Restore | The Stop all toast ends with Restore, and a click starts a restore batch. |
| Core-stop toast | The toast shows once per `savedAt`, also after a reload. |

The gate (`ah config get harness.gateCommand`) runs these checks. `ah spec render` checks this
document.

### 3.4 Live qualification

- **L1. Stop all and restore on Linux.** Start 3 local test profiles, 1 hidden, on a private
  session bus with a decoy compositor, as the home layout L1 run does. Click Stop all, then
  Restore. Record that the same 3 profiles run again in their modes and that each engine reopened
  its last tab. No window opens on the user desktop.
- **L2. Restore after a core restart.** Same setup. Restart the core service with 2 profiles
  running. Record the core-stop toast and a restore of both profiles.

#### Live readings, 2026-12-15

The run drove the HTTP routes with the UI header, as the home does. It did not click the UI and
did not read the toasts: the UI tests cover those. The core ran from branch `stop-all-restore` at
`3cfe5b8` with the real engine of an installed release, on port 4795 with a
private data folder. Visible engines drew on a private Xvfb with a private session bus. The hidden
engine used the core's own private compositor. The core ran in a systemd user scope, so the L2
restart sent SIGTERM to the core and the engines at the same time, as a logout does.

| Step | Reading |
|---|---|
| Setup | 4 profiles: `live-a` and `live-b` visible, `live-c` hidden, launched with the UI header. `live-agent` hidden, with no header. Each UI profile loaded its own local page. |
| L1 Stop all | `saved: 3`, the batch finished in 0.51 s, and no profile ran after it. `live-agent` stopped too and stayed out of the set. |
| L1 restore set | Cause `stop_all`, 3 profiles, `live-c` with `hidden`. |
| L1 Restore | 3 items `done` in 1.01 s. The 3 profiles ran again, and each engine had its last page in its tab list. The set read `null` after. |
| L2 core stop | `systemctl --user stop` of the scope with 4 profiles running took 0.09 s. |
| L2 restore set | Cause `core_stop`, the 3 UI profiles with their displays, and no `live-agent`. |
| L2 Restore | 3 items `done`. The 3 profiles ran again with their last pages. |

The script is a one-off `live_restore.py` outside the repository. It stops every process it
started and deletes the data folder.

### 3.5 Risks

- **A restore after a crash meets a stale engine.** The old engine still holds the folder. The item
  fails with the pid in the message, and Retry failed works once the old engine ends.
- **A large set strains the machine.** The bulk limits and the memory guard bound it (D7).
- **A script sends the UI header.** The header labels the origin and proves no identity. A script
  that sends it gets its launches recorded, and the cost is one more profile in a restore. The
  activity log already trusts the same header.
- **Stop all stops a profile on another member's request path.** A team takeover already stops a
  session today. Stop all adds no new case.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| none | Q1 to Q4 are answered as A1 to A4. | Not applicable. |

## 4. Amendments

| ID | Amendment (user, YYYY-MM-DD) |
|---|---|
| A1 | The record holds only profiles that a person launched. A launch by an agent, MCP, a script or a warm-up is not restored (answer to Q1, D10, D12). |
| A2 | No setting restores the set at core start. Restore is a click only (answer to Q2). |
| A3 | No tray menu entry for Stop all or Restore (answer to Q3). |
| A4 | Stop all has no confirm dialog. The Restore action of its toast undoes it (answer to Q4, D9). |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | The home head shows "Stop all N" while N profiles run or launch, and hides it at 0. | The head-states UI test. | merged |
| D2 | Stop all stops every running and launching profile and cancels each active launch and restore batch. No session runs when its batch ends. | The "Stop all", "during a launch batch" and "during a launch" checks. | merged |
| D3 | The running record survives a core stop and a crash, and loses a profile when the user stops it or closes its engine. | The "Core stop", "Core crash" and "Engine exit" checks. | merged |
| D4 | Stop all and a core start with leftover rows each save the restore set with their cause. | The "Stop all" and "Core stop" checks read `cause`. | merged |
| D5 | A Stop all with nothing running returns `409 nothing_running` and keeps the old set. | The "Nothing running" check. | merged |
| D6 | Restore launches each profile of the set with its recorded display, opens no start page, and skips a profile that runs. | The "Restore" and "Restore skips" checks. | merged |
| D7 | A restore batch keeps the launch concurrency limit and the memory guard. | The "Restore limits" check. | merged |
| D8 | The set is gone once its restore batch starts, and Retry failed relaunches a failed item with its display. | The "Restore" and "Retry failed" checks. | merged |
| D9 | Restore shows in the head with Discard, the Stop all toast ends with Restore, and a core-stop set gives one toast per window. | The "Head states", "Toast Restore" and "Core-stop toast" checks. | merged |
| D10 | Only a launch that a person started in the app enters the record. An agent, MCP, script or warm-up launch and an ephemeral profile never do. Stop all still stops every session. | The "Origin", "Ephemeral" and "Stop all with agent sessions" checks. | merged |
| D12 | A launch through the launch route, a batch or a restore with the UI header carries the `ui` origin to the record. | The "Origin" check, with and without the header. | merged |
| D11 | Stop all and Restore act on every profile in every home view. | A UI test clicks Stop all in a group view and the batch holds a running profile of another group. | merged |
| D13 | An engine that exits up to 3 s before the core stop keeps its row, and one that exits while the core runs on loses it after 3 s. | A fake-timer test of both cases. | merged |
| R1 | The four routes of 2.2 answer as the table says. | Route tests for each reply and each refusal. | merged |
| R2 | Stop all and restore work end to end on Linux with the real engine, also after a core restart. | L1 and L2 records on the merged build. | merged |
