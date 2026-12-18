# Team server

The team server lets several users and machines share browser profiles. It holds users, roles,
machines, wrapped group keys, run locks, revisions and the activity log. It cannot read profile
data. The design is in `docs/specs/2026-11-22-team-sharing.md`, and the architecture section
"Team sharing" of `docs/architecture.md` explains the run lock, the keys and the sync path.

The host and the host name are open (Q1). The owner deferred them (amendment A2), so the deploy
rows R110 and R111 wait for that answer. Until then, every phase builds and tests
against a local Compose stack.

## What runs

`app/team-server/deploy/compose.yaml` starts four services.

| Service | Image | Note |
|---|---|---|
| `server` | `ghcr.io/launchwrighthq/antidetect-lw-team-server:<version>`, 2 replicas | Applies the schema migrations at start under an advisory lock. |
| `postgres` | `postgres:16` | Data on a named volume. |
| `minio` | MinIO | The bucket `antidetect-profiles`, versioning off, data on a named volume. |
| `caddy` | Caddy 2 | HTTPS for the server and the object store, one host name each. |

The server keeps no state in process memory, so the two replicas give the same answers. Scheduled
jobs run on one replica at a time under a PostgreSQL advisory lock.

## Configuration

The server reads seven variables. The root `.env.example` lists them in the block `# Team server`.
Put the values in the host's secret store, never in git.

| Variable | Value |
|---|---|
| `DATABASE_URL` | The PostgreSQL 16 connection string. |
| `S3_ENDPOINT` | The object store address, the MinIO service in the Compose stack. |
| `S3_BUCKET` | `antidetect-profiles`. |
| `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | The object store credentials of the server. |
| `PUBLIC_URL` | The HTTPS address that the cores reach the server at. |
| `TEAM_SETUP_TOKEN` | A one-time token that creates the owner. |

## Self-hosting

1. Create the DNS records for the server host name and the object store host name first. A resolver
   can cache a negative answer, so a lookup before the record exists can block the name for a
   while.
2. Make a setup token with `openssl rand -base64 32` and store it as `TEAM_SETUP_TOKEN`.
3. Start the stack: `docker compose -f app/team-server/deploy/compose.yaml up -d`.
4. Check both replicas. `curl https://<host>/v1/health` answers `{"status":"ok","replicaId":...}`.
   Several calls show two different `replicaId` values.

## Create the owner

The first start of a server with no user accepts one call of `POST /v1/setup`. The server
compares the token in constant time.

```bash
curl -X POST https://<host>/v1/setup -H 'content-type: application/json' \
  --data '{"setupToken":"<token>","email":"<owner e-mail>","password":"<password>"}'
```

The answer is 201 with the new `userId`. Every later call answers 410 `setup_done`. Remove
`TEAM_SETUP_TOKEN` from the secret store after this step.

The owner then signs in from the Team section of Settings in their core. That core makes the
default group key and the recovery key pair, and shows the recovery code once.

## The recovery code

The recovery code has 26 characters. It unseals the recovery private key, and every group key is
also wrapped to that key. The owner types the last 4 characters to confirm that they saved it.

- Keep the code offline, away from every enrolled machine.
- On a new machine, the owner enters the code in the Team section of Settings. The core unseals
  the recovery key and unwraps every group key.
- The server cannot reset the code and cannot read the data without it. If every machine and the
  code are lost, the profile data cannot be read.

## Machines and members

An admin creates an invite with a role. The new user enters the server address, the invite code,
an e-mail and a password in their core. A code works once and for 7 days.

A new machine waits in `pending_approval`. An admin, or the same user on an approved machine,
approves it in the Team section. Compare the 6-group key fingerprint on both screens before you
approve. A different fingerprint means a swapped machine key: revoke the machine.

## Backups

The host takes two backups every night, from cron on the host and outside the server replicas.
Both hold only ciphertext for profile data.

| Backup | Command | Kept |
|---|---|---|
| Database | `pg_dump --format=custom "$DATABASE_URL" > /srv/backups/db/team-$(date +%F).dump` | 14 days |
| Object store | `mc mirror --overwrite team/antidetect-profiles /srv/backups/objects/$(date +%F)/` | 14 days |

`mc mirror` copies the bucket from the running MinIO. A file copy of a live MinIO volume can catch
a half-written object. Delete copies older than 14 days with
`find /srv/backups -mindepth 2 -maxdepth 2 -mtime +14 -exec rm -rf {} +`.

## Restore

1. Stop the server replicas: `docker compose -f app/team-server/deploy/compose.yaml stop server`.
2. Restore the database: `pg_restore --clean --if-exists --dbname "$DATABASE_URL" <dump file>`.
3. Restore the objects: `mc mirror --overwrite /srv/backups/objects/<date>/ team/antidetect-profiles`.
4. Start the replicas: `docker compose -f app/team-server/deploy/compose.yaml start server`.

A restore takes the head revisions back to the backup. A core keeps the highest head revision it
has seen and refuses a lower one (R216). So a core that synced after the backup refuses the
restored head and keeps its local folder.

## Upgrades

The server schema changes only through numbered SQL files in `app/team-server/migrations/`, such
as `001_accounts.sql` and `002_profiles.sql`. Each replica applies the missing files at start,
in number order, under a PostgreSQL advisory lock. So two replicas never run one migration
twice. A migration never drops `activity_events` or `profile_revisions`.

1. Take both backups.
2. Set the new image tag in the Compose file.
3. Run `docker compose -f app/team-server/deploy/compose.yaml up -d`.
4. Check `GET /v1/health` for the new `version` on both replicas.

A migration runs forward only. To go back to an earlier version, restore the backup from before
the upgrade, then start the earlier image.
