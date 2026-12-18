# Team sharing: users, roles, shared profiles, the run lock and the activity log

Date: 2026-11-22
Status: approved

Today each machine runs its own core with its own data folder. Each machine keeps
`~/.antidetect-lw`, and a profile exists on one machine only. Nothing stops two people, or
two machines, from running copies of one identity at the same time. Two browsers with the same
cookies on two IP paths at once is a classic ban trigger. Nothing records who did what. This spec
delivers, in four phases:

1. **Team server and accounts (phase 1).** A self-hosted team server holds users, roles, per-group
   permissions, enrolled machines and the encryption keys, wrapped so that the server cannot read
   them. A core joins a team with a server address, an e-mail and a password.
2. **Shared profiles with a run lock (phase 2).** A team profile runs on one machine at a time.
   Its data goes to the server, end-to-end encrypted, after each session, and comes down to the
   next machine before its launch. A crashed holder loses the lock within 150 s.
3. **Activity log (phase 3).** The log records who launched, stopped, edited, exported or deleted
   which profile, when, and from which machine. Admins read and filter it.
4. **Offline checkout (phase 4).** A user checks a team profile out to one machine for travel. It
   runs there with no server connection until it is checked in.

A core with no team keeps working as today. Every local profile stays local until a user shares
it.

## 1. Scope and current behavior

### 1.1 What the user asked

The agent offered a ranked list of common antidetect features that the app lacks. The owner
approved features 1 to 8, 10 and 11, declined 9 and deferred 12. Each approved feature gets its
own spec.

The approved row of the feature table:

| # | Feature | What it is |
|---|---|---|
| 7 | Team features | Users, roles, shared profiles, a lock so a profile runs in only one place, an activity log |

The scope also covers roles owner, admin, member and viewer with
per-group permissions; profiles shared between users and between machines; a run lock; profile
data sync after a session ends; an activity log with the machine. This spec decides the
server part, auth, end-to-end encryption, the lock lease and takeover, conflict rules and offline
work, and keeps the server deploy in rows of its own.

### 1.2 Acting accounts

- **Machines.** Machine A and machine B, two Linux machines that each run a core as a user
  service. Both run the engine with `--password-store=basic`.
- **Users.** The owner first. Later admins, members and viewers that the owner invites.
- **Server host.** Not chosen yet (Q1). Every phase builds and tests against a local stack of
  the server, PostgreSQL and MinIO. The deploy rows wait for the host.
- **Live cases** use test profiles and a test cookie page only, never a real account.

### 1.3 Current implementation (before this spec)

| Area | Implemented | Gap |
|---|---|---|
| Core listen | `app/core/src/config.ts` binds HTTP to `127.0.0.1:4765` (`DEFAULT_HTTP_PORT`). `app/core/src/main.ts` reads `ANTIDETECT_DATA_DIR`, default `~/.antidetect-lw`. | One machine, one data folder. No outbound link to anything shared. |
| Auth | `app/core/src/httpApi.ts` serves every `/api` route with no authentication. The MCP server (`app/mcp/src/listen.ts`) is off by default and has no auth either. | No users, no sessions, no tokens. An MCP address other than loopback is open to the network. |
| Profiles | `app/profiles/src/profileStore.ts` over `contracts/db/app-schema.sql` table `profiles`. The user-data-dir is `<dataRoot>/profiles/<id>` or a custom path. | No owner, no sharing, no revision. |
| Groups | `app/profiles/src/groups.ts`: `groups(id, name, color)`. `GET/POST /api/groups`. | No permission per group. |
| Launch | `sessionManager.ts` refuses a second launch of a running profile in this core (409 `already_running`). | Another core can run the same identity at the same time. |
| Engine exit | `onEngineExit` runs when an engine exits with no stop call. A browser runs in its own systemd scope, so a core stop leaves it running. | Nothing reaps an orphan engine at core start. |
| Export | `exportFile.ts` writes one profile and its whole user-data-dir as base64 JSON, AES-256-GCM with a scrypt passphrase (`crypto.ts`). `POST /api/profiles/import` answers 501. | The sibling `profile-backup-transfer` spec replaces this format. |
| Secrets | `openFileKeychain` keeps secrets in `<dataRoot>/secrets.json`, mode 0600 (`buildCore.ts`). | No place for a team session or a machine key yet. |
| Activity | `proxy_lease_events` records proxy lease changes only. | No log of user actions. |
| UI | Top bar places Profiles, Devices, Proxy scripts, Settings (`app/ui/src/app/TopBar.tsx`). Settings has Engine, Device database, Automation, Background service. | No Team section, no Activity place, no lock or sync state on a tile. |

The term "lease" already names a proxy lease (`proxyLeases.ts`, `leaseStore.ts`). This spec says
"run lock" for the new lock and "lock lease" only for its expiry time.

### 1.4 Related specs

| Spec | Relation |
|---|---|
| `docs/specs/2026-11-19-antidetect-app.md` section 2.4 (profiles and groups) | A profile gains a team binding. A team group maps to a local group. |
| `docs/specs/2026-11-19-antidetect-app.md` section 2.11 (export file) | Sync reuses the archive of `profile-backup-transfer`, which replaces this export file. |
| `docs/specs/2026-11-21-hidden-display.md` D11 | Linux launches share the basic cookie key store. A download to another install still rewrites the cookies (D12). |
| `docs/specs/2026-11-20-hardware-leaks.md` (host fit) | A team profile on a second machine shows the existing host fit warning when that machine cannot run the device. |
| `docs/specs/2026-11-22-profile-backup-transfer.md` (sibling) | Owns the archive format, the pack, the restore and the cross-install cookie rule. Sync uses them with the group key (2.8). |
| `docs/specs/2026-11-22-profile-organisation.md` (sibling) | Owns tags, status labels, notes and the trash. Their values travel in the encrypted profile record. |
| `docs/specs/2026-11-22-bulk-actions.md` (sibling) | A bulk launch takes one run lock per profile and reports each refusal. |
| `docs/specs/2026-11-22-cookie-import-export.md` (sibling) | A cookie import into a team profile runs under the run lock. A cookie export is a logged export. |
| `docs/specs/2026-11-22-engine-version-updates.md` (sibling) | A team profile pinned to an engine version launches only on a machine that has that version. |
| `docs/specs/2026-11-22-profile-warmup.md`, `docs/specs/2026-11-22-window-synchronizer.md` (siblings) | A warm-up run and each follower profile take the run lock like any launch. |

### 1.5 Exclusions

- No peer-to-peer link between cores. Every core talks only to the team server (D1).
- No hosted service run by the product. The team self-hosts the server.
- No several teams on one server. One deployment serves one team.
- No single sign-on, no OAuth provider and no two-factor login in this spec (Q11).
- No merge of browser data from two machines. A data conflict keeps one side (2.9).
- No real-time co-browsing. The window synchronizer is a sibling spec.
- No file-level dedupe or delta upload. Each revision is one whole archive (Q4).
- No sync of saved browser passwords. They stay on the machine that saved them (D12, Q5).
- No change to the engine, its switches or its patches.
- No billing, seat limits or licence checks.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | A self-hosted team server (`app/team-server`) holds users, locks, revisions and the log in PostgreSQL. Profile archives go to S3-compatible object storage (2.2). | A lock needs one authority that sees every machine. Cores sit behind NAT and go offline. | Peer-to-peer between cores: a crashed peer cannot release a lock, and two offline peers cannot agree. SQLite on the server: two replicas cannot share one file. |
| D2 | The local core stays bound to `127.0.0.1`. Only the core talks to the server, over HTTPS. The UI and agents still talk to the local core (2.3). | No new open port on a machine. The UI keeps one client. | The UI talks to the server directly: two clients, and the core then cannot enforce the lock on launch. |
| D3 | Accounts are an e-mail and a password, hashed with scrypt from `node:crypto`. A login gives an opaque session token per machine (2.4). | No new native module. scrypt is in Node. | argon2: it adds a native build that `pnpm-workspace.yaml` must approve. Passwordless e-mail links: the server would need outbound mail. |
| D4 | Roles are owner, admin, member and viewer. Owner and admin cover every group. A member or viewer acts only in the groups granted to them, at the granted level (2.5). | Matches the roles the brief names, plus a scope per group. | One flat role per user: no way to keep a contractor to one group. |
| D5 | Agent tokens are server-issued, bound to a user, capped at a role and a group list. Loopback requests may omit a token and act as the signed-in user (2.4). | An agent gets its own name in the log. Loopback trust equals today's trust. | A token on every loopback call: it breaks every current agent and consumer. |
| D6 | Profile data, profile records and group names are end-to-end encrypted with a key per group. The server stores ids, sizes, times and lock state in clear (2.6). | The server cannot read cookies, proxies or names. A grant to one group gives no key of another. | One team key: a member of group A could decrypt group B. Server-side encryption: the server holds the key. |
| D7 | A group key reaches a machine wrapped to that machine's X25519 key. An admin machine that holds the key wraps it. A recovery code wraps every group key for the owner (2.6). | No machine sends a plain key. Losing every machine does not lose the data. | Keys derived from the password: a password reset would lose the data. |
| D8 | The run lock is a row in PostgreSQL with a lock lease of 150 s, a heartbeat every 30 s and a fence number. A holder that misses 120 s of heartbeats stops its own engine (2.7). | The fence blocks a stale upload. The self-stop ends a session before the lease can pass to another machine. | A lock with no expiry: a crash locks the profile forever. A longer lease: a crashed holder blocks others longer. |
| D9 | A lock covers the session and its upload. The core takes it before the download and releases it after the upload commits (2.7, 2.8). | The next machine never starts from data older than the last session. | Release on stop: the next machine could download before the upload ends. |
| D10 | Takeover asks the holder to stop and upload. After the lease expires, an admin or the same user may take a stale lock with no upload (2.7). | A live holder keeps its data. A dead holder blocks for 150 s at most. | Instant force takeover of a live lock: two browsers could run for up to 30 s. |
| D11 | Revisions form one chain per profile. An upload whose parent is not the head is refused as a conflict. The user keeps the server copy or keeps theirs; no merge (2.9). | Browser data has no safe merge. Cookies of two sessions disagree. | Merge cookie databases: the merged set matches no real browser history. |
| D12 | Every download restores through the `profile-backup-transfer` restore and its cross-install rule (its D5): cookies come back from the plaintext list inside the encrypted archive. Saved passwords stay behind (2.8). | Chromium binds the cookie key to the OS store: DPAPI on Windows, the keychain on macOS. The sibling already solves this. | Copying the cookie files as they are: they decrypt only on a Linux core with `--password-store=basic`, and every login is lost elsewhere. |
| D13 | Settings edits of a team profile need the server. Offline, a team profile is read-only and cannot launch, unless it is checked out (2.10, 2.12). | No offline edit means no settings conflict. The lock stays the only way to run. | Offline launch with a later merge: that is the two-machine run the lock exists to stop. |
| D14 | Every action writes an event to a local outbox first. The core sends the outbox to the server, which keeps an append-only log (2.11). | No event is lost offline. Offline events keep their own time. | Events only on the server: an offline action would leave no trace. |
| D15 | Server scheduled work (revision pruning, upload cleanup, log retention, purge of deleted profiles) runs on one replica at a time under a PostgreSQL advisory lock (2.2). | Instance-agnostic rule. Lock expiry needs no job: a read compares `expires_at` with `now()`. | A timer on every replica: each one would delete the same objects. |
| D16 | The team server ships as a Docker image and a Compose file with PostgreSQL 16, MinIO and Caddy, two server replicas by default (2.13). | One command to self-host. Two replicas prove that no state sits in a process. | A single binary with an embedded database: it cannot run two replicas. |
| D17 | A team profile keeps its local profile id as its team id on every machine (2.8). | An agent or a script uses one id on every machine. | A separate team id: every client would need a mapping. |

### 2.2 The team server (D1, D15, D16)

The server is a new workspace package `app/team-server`: Node 22, TypeScript, Fastify, as the
core. Its contract types live in `contracts/src/teamApi.ts`, which the core and the server both
import. It holds no state in process memory. Every request reads and writes PostgreSQL, and
archive bytes go straight between the core and the object store through presigned URLs.

PostgreSQL tables:

| Table | Holds |
|---|---|
| `users` | `id`, `email` (unique), `password_hash` (scrypt, N 2^15, r 8, p 1, 16-byte salt), `role` (`owner`, `admin`, `member`, `viewer`), `disabled_at`, `created_at`. |
| `sessions` | `token_sha256`, `user_id`, `machine_id`, `created_at`, `last_used_at`, `expires_at` (30 days, sliding). |
| `invites` | `code_sha256`, `role`, `created_by`, `expires_at` (7 days), `used_by`. |
| `login_attempts` | `email`, `at`, `ok`. Ten failures per e-mail in 15 minutes block the next login for 15 minutes. |
| `machines` | `id`, `user_id`, `name`, `public_key` (X25519), `os`, `approved_by`, `approved_at`, `revoked_at`, `last_seen_at`. |
| `groups` | `id`, `name_ct` (group name, encrypted), `created_at`. Exactly one group carries `is_default`. |
| `group_grants` | `group_id`, `user_id`, `level` (`admin`, `member`, `viewer`). |
| `group_keys` | `group_id`, `version`, `created_at`, `rotation_due`. |
| `key_wraps` | `group_id`, `version`, `machine_id` or `recovery`, `wrapped`. |
| `recovery` | The recovery public key and the recovery private key encrypted with the code (2.6). |
| `profiles` | `id`, `group_id`, `record_ct`, `record_version`, `key_version`, `head_rev`, `fence_seq`, `created_by`, `deleted_at`. |
| `profile_revisions` | `profile_id`, `rev`, `parent_rev`, `object_key`, `size_bytes`, `sha256`, `key_version`, `machine_id`, `user_id`, `state` (`pending`, `committed`), `created_at`. |
| `run_locks` | `profile_id` (primary key), `kind` (`run`, `checkout`), `machine_id`, `user_id`, `fence`, `acquired_at`, `renewed_at`, `expires_at`, `stop_requested_by`. |
| `agent_tokens` | `id`, `name`, `token_sha256`, `user_id`, `role_cap`, `group_ids`, `expires_at`, `revoked_at`, `last_used_at`. |
| `activity_events` | 2.11. |

Scheduled work: each replica wakes every 10 minutes and calls
`pg_try_advisory_lock(<team-server scheduler key>)`. Only the replica that gets the lock runs the
jobs below, then releases it.

| Job | Rule |
|---|---|
| Revision pruning | Keep the newest 10 committed revisions per profile (Q4). Delete older rows and their objects. |
| Upload cleanup | Delete `pending` revisions older than 24 hours and their objects. |
| Log retention | Delete events older than 365 days (Q3). |
| Profile purge | Delete profiles with `deleted_at` older than 30 days, with their revisions and objects. |

### 2.3 The core in a team (D2, D13)

A core has one of five team states, which `GET /api/team` returns:

| State | Meaning |
|---|---|
| `off` | No team configured. The core behaves as today. |
| `signed_out` | A server address is set, no user is signed in. Team profiles show from the cache, read-only. |
| `pending_approval` | Signed in, but this machine has no group key yet (2.6). Team profiles cannot launch. |
| `online` | Signed in, approved, and the last server call succeeded within 60 s. |
| `offline` | Signed in, but the server did not answer. Local profiles work. Team profiles follow 2.10. |

The core polls `GET /v1/profiles?since=<cursor>` every 10 s while online. The answer carries the
team profile list, each lock state and each head revision. The core caches it in its own
database for offline display. A launch, a stop, an edit and a takeover also call the server
directly, so no action waits for a poll.

New local core routes:

| Route | Body | Result |
|---|---|---|
| `GET /api/team` | | `{state, serverUrl, user, role, machine, lastContactAt}` |
| `POST /api/team/connect` | `{serverUrl}` | Checks `GET /v1/health` and stores the address. |
| `POST /api/team/sign-in` | `{email, password, machineName}` | Signs in and enrolls this machine (2.6). |
| `POST /api/team/sign-out` | | Ends the session. Team profiles stay cached, read-only. |
| `GET /api/team/members`, `PATCH`, `DELETE` | role changes | Passes through to the server with the user's session. |
| `POST /api/team/invites` | `{role}` | Returns a one-time invite code to send to the new user out of band. |
| `GET /api/team/machines`, `POST /api/team/machines/:id/approve`, `/revoke` | | Machine list and approval (2.6). |
| `GET /api/team/tokens`, `POST`, `DELETE` | `{name, roleCap, groupIds, expiresInDays}` | Agent tokens (2.4). The secret shows once. |
| `POST /api/profiles/:id/share` | `{groupId}` | Makes a local profile a team profile (2.8). |
| `POST /api/profiles/:id/takeover` | `{force?: true}` | 2.7. |
| `POST /api/profiles/:id/sync/resolve` | `{keep: "server" \| "mine"}` | 2.9. |
| `GET /api/profiles/:id/revisions`, `POST .../revisions/:rev/restore` | | Revision list and restore (2.9). |
| `POST /api/profiles/:id/checkout`, `/checkin` | `{days}` | Phase 4 (2.12). |
| `GET /api/activity` | filters | Phase 3 (2.11). |

`ProfileSummary` gains `team`: `null` for a local profile, else
`{groupId, lock: {state, machineName, userName, since}, sync: {state, localRev, headRev}}`. The
lock state is `free`, `mine`, `other`, `stopping` or `stale`. The sync state is `synced`,
`downloading`, `uploading`, `upload_pending`, `conflict`, `waiting_key`, `not_on_machine` or
`offline`.

### 2.4 Auth and agent tokens (D3, D5)

1. **Team bootstrap.** The first start of a server with no user reads `TEAM_SETUP_TOKEN` from its
   environment. `POST /v1/setup` with that token, an e-mail and a password creates the owner. The
   server compares the token in constant time (`safeEqual`). After the first user exists, the
   route answers 410.
2. **Invite.** An admin creates an invite with a role. The new user enters the server address,
   the invite code, an e-mail and a password in their core. The code works once and for 7 days.
3. **Login.** `POST /v1/auth/login` returns a session token for one machine. The core stores it
   in its keychain (`secrets.json` today) under `team/session`, never in `app.db`.
4. **Session end.** Sign-out, a disabled user, a revoked machine or 30 days without use ends a
   session. A server answer of 401 moves the core to `signed_out`.
5. **Agent tokens.** A user creates a token named for the agent, for example `worker-agent`. The
   token is `avp_<id>_<secret>`; the server keeps the sha256 of the secret. Its role is at most
   the creator's role and its groups are a subset of the creator's groups.
6. **Token use.** A request to the local core with `Authorization: Bearer avp_...` acts as that
   token. The core checks it with `POST /v1/tokens/introspect` and caches the answer for
   10 minutes, and for 24 hours while offline.
7. **No token on loopback.** A request with no token on `127.0.0.1` acts as the signed-in user,
   logged with `via: "local-api"`. A request on any other address with no valid token gets 401.
   This covers the MCP listen address in Settings as well.

### 2.5 Roles and permissions (D4)

The team role sets what a user may do across the team. For a member or a viewer, a group grant
sets the level in that group. A member or viewer with no grant to a group does not see its
profiles. A grant never lifts a user above their team role.

| Action | Owner | Admin | Member (granted group) | Viewer (granted group) |
|---|---|---|---|---|
| See profiles, lock state, sync state | all | all | yes | yes |
| Launch, stop, show (takes the run lock) | all | all | yes | no (Q6) |
| Edit settings, proxy, options | all | all | yes | no |
| Create or share a profile into a group | all | all | yes | no |
| Export a backup or cookies | all | all | no (Q2) | no |
| Delete a profile | all | all | no | no |
| Restore an older revision | all | all | yes | no |
| Take over a live lock (ask the holder to stop) | all | all | own locks only | no |
| Take a stale lock with no upload | all | all | own locks only | no |
| Read the activity log | all | all | own groups | own groups |
| Invite, change roles, grants, groups | all | yes, except the owner | no | no |
| Approve or revoke a machine | all | yes | own machines only | own machines only |
| Create an agent token | yes | yes | yes, capped | yes, capped |
| Transfer ownership, delete the team data | yes | no | no | no |

The server enforces every row. The core checks the same table first, so the UI greys out an
action it cannot do. A refusal is 403 `forbidden_role` with the action and the role.

### 2.6 End-to-end encryption and keys (D6, D7)

| Item | Encryption |
|---|---|
| Machine key | An X25519 key pair, made at enrollment. The private key stays in the core keychain under `team/machine-key`. |
| Group key | 256 random bits per group and version. |
| Key wrap | Ephemeral X25519 to the machine public key, HKDF-SHA256, AES-256-GCM. AAD: group id, version, machine id. |
| Profile record | AES-256-GCM with the group key. It holds name, notes, colour, options, proxy with credentials, device config id, seeds, the status and the tags. Tags and the status travel by name and colour, because their ids are local to an install (2.6.1). AAD: profile id and `record_version`. |
| Archive | AES-256-GCM with the group key, in 4 MiB chunks. AAD: profile id, revision and chunk index. |
| Group name, profile name in an event | AES-256-GCM with the group key. |
| Recovery | A recovery key pair. Its private key is encrypted with a key derived by scrypt from a 26-character recovery code that the owner sees once. Every group key is also wrapped to the recovery public key. Owner and admin cores read the public key alone with `GET /v1/recovery/public-key`. The sealed private key and the recovery wraps stay owner-only (`GET /v1/recovery`, `GET /v1/recovery/wraps`). |

#### 2.6.1 Tags and the status in the record

- `tags` lists `{name, color}` per tag. `statusLabel` is `{name, color}`. `status` keeps the local id for older cores.
- A core that applies a record matches each name to a local tag or status, case-insensitively.
- A local match keeps its own colour. A name with no match becomes a new local tag or status with the record's colour.
- The profile then holds exactly the tags of the record.
- A record from an older core has no `tags`: the local tags stay. With no `statusLabel`, `status` applies when this install has that id, and the local status stays otherwise.
- A change to the tags or the status of a team profile is an edit (2.5, 2.10): the bulk tags action, and a rename or delete of a tag or status that a team profile holds. It needs the edit role and the server, and bumps the record.

Flows:

1. **Team creation.** The owner's core makes the default group key and the recovery key pair. It
   shows the recovery code once, with a step that asks the owner to type its last 4 characters.
2. **New machine.** Sign-in enrolls the machine with its public key. The machine waits in
   `pending_approval`. An admin, or the same user on an approved machine, approves it. The
   approval dialog shows a 6-group fingerprint of the new key, and the new machine shows the same
   fingerprint. The approving core then wraps each group key that the user may read.
3. **Grant change.** When a user gains a group, an online admin core wraps that group key to each
   of the user's machines. The server keeps a list of missing wraps; every admin core processes
   it on each poll. Until then, the profile shows `waiting_key`.
4. **Removal.** Revoking a machine or removing a user deletes their sessions and wraps at once.
   The server marks each affected group `rotation_due`. The next online owner or admin core makes
   key version N+1 and wraps it to the remaining machines and to the recovery public key. The
   owner core need not be online. New records and revisions use N+1. Old revisions keep version N.
5. **Recovery.** On a new machine, the owner enters the recovery code. The core decrypts the
   recovery private key and unwraps every group key.

The server sees: user e-mails, roles, machine names, group ids, profile ids, sizes, times, lock
state and event actions. It never sees: cookies, storage, history, proxy hosts or credentials,
device configs, seeds, profile names, group names or notes.

A core keeps the highest `head_rev` and `record_version` that it has seen for each profile. It
refuses a lower value from the server, so a server cannot roll a profile back without notice.

### 2.7 The run lock (D8, D9, D10)

| Constant | Value |
|---|---|
| Lock lease | 150 s from the last heartbeat that the server processed |
| Heartbeat interval | 30 s |
| Holder self-stop | 120 s after the last heartbeat answer that the core received |
| Server call timeout | 10 s |

The self-stop deadline is safe: the core receives a heartbeat answer after the server renews
the lease. With a timeout of 10 s, the core's 120 s ends at least 20 s before the server's 150 s.

Acquire runs in one transaction on any replica:

```sql
UPDATE profiles SET fence_seq = fence_seq + 1 WHERE id = $1 RETURNING fence_seq;
INSERT INTO run_locks (profile_id, kind, machine_id, user_id, fence, acquired_at, renewed_at, expires_at)
VALUES ($1, 'run', $2, $3, $fence, now(), now(), now() + interval '150 seconds')
ON CONFLICT (profile_id) DO UPDATE SET machine_id = excluded.machine_id, user_id = excluded.user_id,
  fence = excluded.fence, acquired_at = now(), renewed_at = now(), expires_at = excluded.expires_at,
  stop_requested_by = NULL
WHERE run_locks.expires_at < now() OR run_locks.machine_id = excluded.machine_id;
```

No row returned means another machine holds a live lock. The transaction then rolls back and the
launch gets 409 `locked_elsewhere` with `machineName`, `userName` and `since`.

| Situation | Behavior |
|---|---|
| Launch, lock free | Acquire, download if the local revision is behind (2.8), launch, start the heartbeat. |
| Launch, lock held by another machine | 409 `locked_elsewhere`. The tile shows who and where. |
| Launch, lock held by this machine (a crash recovery) | The acquire succeeds with a new fence, so an upload from the crashed session cannot commit. |
| Heartbeat answer has `stopRequested` | The core stops the engine through its `close` method, uploads, releases. |
| No heartbeat answer for 120 s | The core stops the engine, keeps the data as `upload_pending`, and shows a toast that names the server. |
| Lease expired (`expires_at < now()`) | The tile shows `stale` with the last holder. The next acquire wins. |
| Takeover of a live lock | Sets `stop_requested_by`. The holder stops within 30 s. The requester's launch waits for the release, 180 s at most. |
| Force takeover of a stale lock | Allowed only after the lease expired. The new holder starts from the head revision. A later upload from the old holder is a conflict (2.9). |
| Core start | The core reads `team_sessions` and closes every engine of a team profile that still runs from an earlier core process, before it serves `/api`. |

Every launch path takes the lock: the UI, `POST /api/profiles/:id/launch`, the show route, bulk
launch, warm-up runs and synchronizer followers. A local profile takes no lock.

### 2.8 Sharing, download and upload (D9, D12, D17)

**Share.** `POST /api/profiles/:id/share {groupId}` needs member level in that group and the
`online` state. The core:

1. refuses a running profile with 409 `stop_first`;
2. encrypts the profile record and creates the team profile with the same id;
3. packs the user-data-dir with the `profile-backup-transfer` pack, encrypts it with the group
   key, uploads it as revision 1 and commits it;
4. records `team_profiles(profile_id, team_group_id, local_rev = 1, record_version = 1)`.

A profile with a custom `user_data_dir` keeps that path on its first machine. Every other machine
uses `<dataRoot>/profiles/<id>`.

**Download.** Before a launch, when `local_rev < head_rev`, the core downloads the head archive
through a presigned GET URL, checks its sha256, decrypts it and restores it with the
`profile-backup-transfer` restore into a new folder. It swaps the folder in only after the
restore succeeds. A profile that does not exist on this machine yet appears in the list as
`not_on_machine` and downloads at its first launch. The restore also writes the device config
into `devices.db` when the machine lacks it.

**Upload.** After the engine exits, the core packs, encrypts and calls
`POST /v1/profiles/:id/revisions {parentRev, fence}`. It puts the archive to the presigned URL
and commits. The server accepts a commit only when:

- `parentRev` equals `head_rev`, and
- the live lock is this machine's with this fence, or no live lock exists.

The core releases the lock after the commit. A failed upload keeps `upload_pending` and retries
every 60 s. The local folder stays as it is until a commit succeeds.

**Dependency on the sibling.** This spec uses from `profile-backup-transfer`: the pack and the
restore with a random 256-bit key (its D3 backup key kind; here the group key), the left-out list
of its D4 (caches, GPU caches, `SingletonLock`, `SingletonCookie`, `SingletonSocket`, the per-launch
font files), and the device config and the proxy inside the archive. The sibling owns the format
and the include list. Phase 2 starts after its pack and restore rows are merged.

**Portable cookies (D12).** A download to another install drops the encrypted cookie and password
files and writes the cookies from the archive's plaintext list, as the sibling's D5 says. So a team
profile keeps its logins on a Linux, Windows or macOS core. Saved browser passwords stay on the
machine that saved them, and the restore reports them, as the sibling does.

### 2.9 Revisions and conflicts (D11)

A conflict happens only when a holder could not upload before another machine committed. The two
causes are a self-stop after a server loss, and a force takeover of a stale lock.

| Case | Rule |
|---|---|
| Upload with `parentRev` below `head_rev` | The server answers 409 `stale_parent`. The core sets the profile to `conflict` and keeps its folder. |
| Launch while in `conflict` | 409 `sync_conflict`. The user resolves first. |
| Resolve, keep server | The core moves its folder to `<dataRoot>/conflicts/<id>-<rev>` and restores the head. The moved folder is deleted after 30 days. |
| Resolve, keep mine | The core uploads its folder as a new head on top of the current head. The previous head stays in the revision list. |
| Settings edit while offline | Refused with 409 `team_offline` (D13). No settings conflict exists. |
| Settings edit, two online users at once | Each edit sends its `record_version`. The second gets 409 `record_changed`, and the core reloads and shows the new values. |
| Restore an older revision | Needs the run lock. The core restores that revision and commits it as a new head. |

The conflict dialog names both sides: the machine, the user, the time and the size of each.

### 2.10 Offline behavior (D13)

| Item | Offline behavior |
|---|---|
| Local profiles | Work as today. |
| Team profile list | Shows from the cache with an `offline` chip and the time of the last contact. |
| Team profile launch | 409 `team_offline`, unless the profile is checked out to this machine (2.12). |
| Team profile running when the server goes away | Keeps running for 120 s, then self-stops (2.7). |
| Team profile settings edit | 409 `team_offline`. |
| Events | Go to the outbox and leave when the core is online (2.11). |
| Agent tokens | Work from the 24-hour cache. |

### 2.11 The activity log (D14)

Each event has: `id` (UUID made by the core, so a resend is idempotent), `at` (core time),
`received_at` (server time), `actor_user_id`, `actor_token_id` or null, `via` (`ui`,
`local-api`, `mcp`, `agent-token`, `warmup`, `bulk`, `server`), `machine_id`, `action`,
`profile_id`, `group_id`, `name_ct` (the profile name encrypted with the group key), and
`detail` (no secret values). The server has no route that updates or deletes an event; only the
retention job deletes.

| Action | Detail |
|---|---|
| `profile.shared` | group |
| `profile.launched` | display (`visible`, `hidden`), revision downloaded |
| `profile.stopped` | reason (`user`, `takeover`, `self_stop`, `engine_exit`), revision uploaded, size |
| `profile.edited` | changed field names, never values |
| `profile.exported` | kind (`backup`, `cookies`) |
| `profile.deleted`, `profile.restored` | revision |
| `lock.takeover_requested`, `lock.taken_stale` | previous holder |
| `sync.conflict`, `sync.resolved` | kept side |
| `member.invited`, `member.joined`, `member.role_changed`, `member.removed`, `group.grant_changed` | target user, old and new role |
| `machine.enrolled`, `machine.approved`, `machine.revoked` | machine |
| `token.created`, `token.revoked` | token name |
| `auth.signed_in`, `auth.sign_in_failed` | machine |

A team profile comes to exist only through share (2.8), so `profile.shared` is its create event. A
profile created on a core stays local until a share, and the log has no `profile.created` action.

The core writes each event to `activity_outbox` in `app.db` in the same transaction as the local
change it records, and sends batches to `POST /v1/events`. An event with `received_at - at` over
120 s shows both times in the UI. A user reads the log through `GET /api/activity` with filters
`profile`, `user`, `machine`, `action`, `from`, `to` and a cursor. An admin can download the
filtered log as CSV; the core decrypts the names before it writes the file.

### 2.12 Offline checkout (phase 4)

`POST /api/profiles/:id/checkout {days}` takes a lock of kind `checkout` for 1 to 7 days (Q9).
The core downloads the head first. While checked out, the profile launches on that machine with
no server call and no heartbeat, and every other machine sees it locked with the end date.
`checkin` uploads the data and releases the lock. An admin can cancel a checkout. The server then
refuses the holder's later upload as a conflict.

### 2.13 Deployment (D16)

The release is the image `ghcr.io/launchwrighthq/antidetect-lw-team-server:<version>` from the
workflow `.github/workflows/images.yml`. A tag `team-server-v<version>` or a manual run with the
image `team-server` or `both` and a version builds and pushes it. A branch push starts nothing. `app/team-server/deploy/compose.yaml` runs:

| Service | Image | Note |
|---|---|---|
| `server` | the team server, 2 replicas | Runs schema migrations under an advisory lock at start. |
| `postgres` | `postgres:16` | Data on a named volume. |
| `minio` | MinIO | The bucket `antidetect-profiles`, versioning off, data on a named volume. |
| `caddy` | Caddy 2 | HTTPS for the server and the object store, one host name each. |

The host and the host name come from Q1. The DNS record is created before any lookup, because
a resolver can cache a negative answer. Backups: a nightly `pg_dump` and a
copy of the MinIO volume, both kept for 14 days. Both copies hold only ciphertext for profile
data.

### 2.14 Detection safety

The feature changes no engine code, adds no switch, port, extension or page script. Sync runs
only while the engine is stopped, so a page sees nothing of it. The archive moves the same
user-data-dir, device config and noise seeds, so the fingerprint on the second machine is the
same as on the first. The GPU of the second machine can differ; the existing host fit check of
the hardware-leaks spec warns before such a launch. The run lock removes the main team risk:
two browsers with one identity at once.

### 2.15 Boards

Today the home tiles show no team state, and Settings has no Team section.

![Target: tiles with the run lock and sync states](assets/2026-11-22-team-sharing/home-tiles.svg)

![Target: the Team section of Settings](assets/2026-11-22-team-sharing/settings-team.svg)

![Target: the Activity screen](assets/2026-11-22-team-sharing/activity.svg)

![Target: the takeover, conflict and machine approval dialogs](assets/2026-11-22-team-sharing/dialogs.svg)

![Target: the sign-in form, a refused sign-in and the recovery code step](assets/2026-11-22-team-sharing/dialogs-join.svg)

![Target: a profile in offline checkout, on its machine and on another machine](assets/2026-11-22-team-sharing/tile-checkout.svg)

| Element | Component | Note |
|---|---|---|
| Lock, sync and offline chips on a tile | the existing tile chip of `ProfileTile.tsx` | New words only. |
| Take over and Resolve buttons | the existing tile `Button` | Replace Launch in those states. |
| Team section | the existing Settings row layout | New section above Engine. |
| Members table | new `MembersTable` | No table component exists in the UI kit. |
| Activity place | new screen `Activity.tsx` with the existing filter select and search field of `ProfileList.tsx` | New top bar place, shown only in a team. |
| Dialogs | the existing `Dialog` of `App.tsx` | Takeover, conflict, machine approval, sign-in and the recovery code step. |
| Form fields of the sign-in dialog | the existing Settings input | Server, e-mail, password, invite code, machine name. |
| Checkout chips and the Check in and Cancel checkout buttons | the existing tile chip and `Button` | Phase 4 states of the tile. |
| Activity place icon | new `history` entry in `app/ui/src/ui/icons.tsx` | The icon set has no clock. |

## 3. Delivery and validation

### 3.1 Migration and configuration

1. `contracts/db/app-schema.sql` gains `team_profiles`, `team_sessions`, `team_cache` and
   `activity_outbox`. They are new tables, so the existing loader adds them and drops nothing.
2. The core keychain gains `team/session` and `team/machine-key`. No secret goes to `app.db`.
3. A core with no team setting starts in `off` and changes nothing for local profiles.
4. The server applies its own numbered SQL migrations at start under an advisory lock, so two
   replicas never run one migration twice. A migration never drops `activity_events` or
   `profile_revisions`.
5. A root `.env.example` gains a `# Team server` block: `DATABASE_URL`, `S3_ENDPOINT`,
   `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `PUBLIC_URL`, `TEAM_SETUP_TOKEN`.
   The values go to the host's secret store, never into git.
6. The core needs no new env variable. The server address lives in Settings.

### 3.2 Documentation

- `docs/architecture.md`: the team server, the run lock, the key model and the sync path.
- `docs/team-server.md`: self-hosting, setup token, backups, restore, recovery code, upgrades.
- `app/core` help text in Settings: what the server can and cannot read.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Two replicas, one lock | Two server processes on one database; 50 parallel acquires of one profile give exactly one winner. |
| Fence | An upload with an old fence after another machine acquired is refused. |
| Self-stop | A core with a fake clock and a server that stops answering closes its engine at 120 s and shows `upload_pending`. |
| Takeover | The holder core stops and uploads within one heartbeat; the requester then launches with the new head. |
| Stale takeover | After 150 s with no heartbeat, a force takeover succeeds and the old holder's later upload is `stale_parent`. |
| Two cores, fake engine | Core A launches, core B gets `locked_elsewhere`; A stops; B launches and its user-data-dir file hashes equal A's. |
| End-to-end | The object store and the database of a test run hold no plaintext test cookie value, proxy password or profile name. |
| Key wrap | A member granted group A cannot unwrap the key of group B; the server refuses its download of a group B archive. |
| Roles | Each row of the 2.5 table, per role, against the server and the core. |
| Outbox | Events made offline reach the server once each, with their own `at`, after the core comes back. |
| Portable cookies | A test cookie set on core A is present on core B after a download; core B reports the saved password that stayed behind. |
| Orphan reaping | A core killed with SIGKILL while a team profile runs leaves no engine of that profile after its next start. |
| Scheduler | Two replicas run the pruning job; each job runs once per interval. |
| Gate | `bash tools/verify.sh` passes; `ah spec render docs/specs/2026-11-22-team-sharing.md` passes. |

The server tests run against PostgreSQL 16 and MinIO in containers, in CI and locally. A test
never opens a window: the two-core tests use the fake engine.

### 3.4 Live qualification

- **L1. Server deployed.** `GET https://<host>/v1/health` answers 200 with two replica ids over
  several calls. Evidence: the response bodies and the image digest.
- **L2. Two machines, one profile.** Machine A and machine B join the team. A test profile
  runs hidden on machine A; machine B shows it locked by machine A. After the stop,
  machine B launches it and a cookie set on a test page on machine A is present. Evidence:
  the cookie value hash on both machines and the two log events.
- **L3. Crash recovery.** Machine A loses its network while the profile runs. Its engine stops
  within 120 s; machine B can launch within 150 s. Evidence: times from both cores and the
  server log.
- **L4. Server cannot read.** On the deployed host, a search of the database dump and the bucket
  for the test cookie value and the profile name finds nothing.

A live case is not permission to use a real account or to deploy. Each deploy waits for the
user's go.

### 3.5 Risks

- **Lost keys.** If every machine and the recovery code are lost, the data cannot be read. The
  recovery step asks the owner to confirm the code at creation.
- **Orphan engine while the core is down.** A browser runs in its own systemd scope, so a dead
  core leaves it running and stops its heartbeat. After 150 s another machine can launch. The
  core start reaps orphans, but the window while the core is down stays (Q8).
- **Network blips stop sessions.** A server loss of 120 s stops a running team profile. The lease
  and heartbeat values trade this against the wait after a real crash (Q7).
- **Large archives.** A whole archive per session makes a stop slow on a slow link. In a used
  profile, the left-out list of the backup spec removes most of the HTTP cache and the code cache.
  Cache Storage stays and travels. The tile shows upload progress; Q4
  covers dedupe later.
- **A hostile server.** It cannot read data, but it can refuse service or withhold the newest
  revision. The highest-seen revision check catches a rollback. The fingerprint check at machine
  approval catches a swapped machine key.
- **Clock skew.** Lease times use the server clock only. Event `at` uses the core clock, and the
  UI shows both times when they differ by more than 120 s.
- **Host fit across machines.** A device that one machine runs well can fail host fit on another.
  The existing warning shows; the lock does not decide host fit.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Where does the team server run, and under which host name? | Phases 1 to 4 build and test against a local Compose stack. The deploy rows (R110, R111, R213, R214) wait. |
| Q2 | May a member export a backup or cookies? | No. Admins and the owner only. |
| Q3 | How long does the server keep activity events? | 365 days. |
| Q4 | How many revisions per profile, and is file-level dedupe wanted later? | 10 revisions. No dedupe. |
| Q5 | Should saved browser passwords travel with a team profile? | No. They stay on the machine that saved them. |
| Q6 | May a viewer launch a profile? | No. A viewer only reads. |
| Q7 | Are lease 150 s, heartbeat 30 s and self-stop 120 s right? | Yes, as fixed constants. |
| Q8 | Should a team profile's engine stop when its core stops? | No. The core reaps orphans at its next start. |
| Q9 | What is the longest offline checkout? | 7 days. |
| Q10 | Who approves a new machine? | An admin, or the same user on an approved machine. |
| Q11 | Is two-factor login wanted? | No, not in this spec. |

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: every open question of section 3 takes its default as the answer, and the build starts. |
| A2 | The owner decided: Q1, the host and name of the team server, is deferred. The server deploy rows R110 and R111 and the two-machine runs R213 and R214 wait for that answer. Build and test against the local stack. |

## 5. Done means

IDs R1xx belong to phase 1, R2xx to phase 2, R3xx to phase 3 and R4xx to phase 4. A phase starts
only after the rows of the phase before it are merged.

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| R101 | (P1) The server creates the owner once through `POST /v1/setup` with the setup token, and answers 410 after that. | Server test. | merged |
| R102 | (P1) A login with a right password returns a session; ten wrong passwords in 15 minutes block the e-mail for 15 minutes on every replica. | Server test with two replicas. | merged |
| R103 | (P1) An invite code makes one user with its role, once, within 7 days. | Server test. | merged |
| R104 | (P1) The server enforces each row of the 2.5 table and answers 403 `forbidden_role` otherwise. | Role matrix test. | merged |
| R105 | (P1) A new machine stays `pending_approval` until approved; the approval shows the same key fingerprint on both cores; the approver's core then wraps the group keys. | Two-core test. | merged |
| R106 | (P1) The server database holds no group key, profile name or group name in plaintext; a machine without a wrap cannot decrypt a group's data. | Test that scans the database after a run. | merged |
| R107 | (P1) Revoking a machine or removing a user ends their sessions and wraps at once, and the next online admin core rotates the affected group keys. | Server, core and two-core test, also with the owner core offline. | merged |
| R108 | (P1) The owner recovers every group key on a new machine with the recovery code. | Core test. | merged |
| R109 | (P1) A core in a team shows the Team section of Settings with server, user, role, machine and state, and the members and machines lists. | UI test against the board. | merged |
| R112 | (P1) An agent token acts with at most its role and groups; a request with no token on a non-loopback address gets 401; a loopback request with no token acts as the signed-in user. | Core route test. | merged |
| R113 | (P1) A core with no team behaves as today: every existing core and UI test passes unchanged. | `bash tools/verify.sh`. | merged |
| R110 | (P1) The team server runs on the chosen host with two replicas behind HTTPS and answers `/v1/health`. | L1 evidence. | deployed |
| R111 | (P1) The deployed server takes a nightly database dump and object store copy, kept 14 days. | The backup listing on the host. | deployed |
| R201 | (P2) Share turns a local profile into a team profile with the same id and revision 1. | Two-core test. | merged |
| R202 | (P2) A second machine gets 409 `locked_elsewhere` with machine and user while the first runs the profile. | Two-core test with the fake engine. | merged |
| R203 | (P2) Exactly one of 50 parallel acquires on two replicas wins. | Server test. | merged |
| R204 | (P2) After a stop, the next machine's launch downloads the new head, and its profile files hash equal to the first machine's. | Two-core test. | merged |
| R205 | (P2) A holder with no heartbeat answer for 120 s stops its engine and shows `upload_pending`; the lock expires 150 s after the last heartbeat. | Core test with a fake clock. | merged |
| R206 | (P2) A takeover of a live lock stops the holder, which uploads, then the requester launches. | Two-core test. | merged |
| R207 | (P2) A force takeover works only on a stale lock, and the old holder's later upload is refused as `stale_parent`. | Two-core test. | merged |
| R208 | (P2) A conflict blocks launch until resolved; keep server restores the head and moves the local folder aside; keep mine uploads a new head. | Core test. | merged |
| R209 | (P2) Offline, a team profile cannot launch or change settings and shows `offline`; local profiles work. | Core test. | merged |
| R210 | (P2) A team profile downloaded on another install keeps its cookies; saved passwords stay behind and the restore reports them. | Two-core test with a test cookie and a saved password. | merged |
| R211 | (P2) A core start closes any engine of a team profile left by an earlier core process before it serves `/api`. | Core lifecycle test. | merged |
| R212 | (P2) The tile shows the lock holder, takeover, sync progress, conflict and offline states of the board. | UI test against the board. | merged |
| R215 | (P2) The database and bucket after a sync run hold no plaintext cookie value, proxy password or profile name. | Scan test. | merged |
| R216 | (P2) A core refuses a head revision or record version lower than the highest it has seen. | Core test with a stubbed server. | merged |
| R217 | (P2) A tag or status set on a team profile on one core shows on the other core after the next poll, matched by name; a record without `tags` leaves the local tags (2.6.1). | Two-core test and core test. | merged |
| R218 | (P2) The bulk tags action and a rename or delete of a held tag or status refuse a team profile offline with 409 `team_offline` and without the edit role with 403 `forbidden_role`. | Core test. | merged |
| R213 | (P2) On the deployed server, a profile runs on machine A, is locked on machine B, then runs on machine B with machine A's test cookie. | L2 evidence. | proven |
| R214 | (P2) On the deployed server, a network loss on machine A stops its engine within 120 s and machine B launches within 150 s. | L3 and L4 evidence. | proven |
| R301 | (P3) Every action of the 2.11 table writes one event with user, token, via, machine and time. | Core and server tests per action. | merged |
| R302 | (P3) Offline events reach the server once each with their own time after reconnect. | Outbox test. | merged |
| R303 | (P3) The server has no route that changes or deletes an event, and the retention job deletes events older than 365 days on one replica only. | Server test with two replicas. | merged |
| R304 | (P3) The Activity screen lists and filters events by profile, user, machine, action and date, shows names decrypted, and gives admins a CSV. | UI test against the board. | merged |
| R305 | (P3) A member or viewer reads only events of their groups. | Role test. | merged |
| R306 | (P3) The deployed server shows the L2 events with the right machines. | Reading of the Activity screen on machine A. | proven |
| R401 | (P4) A checked-out profile launches offline on its machine and is locked with an end date elsewhere. | Two-core test. | merged |
| R402 | (P4) Check-in uploads and releases; an admin cancel makes the holder's later upload a conflict. | Two-core test. | merged |
| R403 | (P4) A checkout longer than 7 days is refused. | Core test. | merged |
| R501 | `docs/architecture.md` and `docs/team-server.md` describe the server, the run lock, the keys, sync and self-hosting. | Doc review. | merged |
