# Profile backup and transfer

Date: 2026-11-22
Status: approved

Status note (2026-12-15): `2026-12-15-live-backup-and-agent-backup.md` changes the backup part of
D9 and the 2.10 rows "Back up now on a running profile" and "Scheduled backup due while the profile
runs". A backup of a running profile now makes a checked live copy, and the profile keeps running.
An export and a restore keep D9. That spec also gives backup, and only backup, agent tools and
client methods, in place of the 1.5 exclusion.

Status note (2026-12-23): `2026-12-23-profile-transfer-agent.md` changes D9 for export: an export
of a running profile makes a live copy, and the profile keeps running. It also gives export and
import agent tools and client methods, in place of the 1.5 exclusion. Tags and a status of the user
now travel by name.

A person cannot move a profile to another computer today, and cannot get a profile back after a
bad session or a disk fault. The export code writes a file that no route calls, that holds every
cache, and that cannot hold a large profile. The import route answers 501.

This spec delivers:

1. **Export.** One encrypted file holds a whole profile: the identity, the device record, the
   proxy with its secrets, the cookies and the site storage. A passphrase that the person types
   protects it.
2. **Restore on any machine.** The import dialog shows what the file holds and what this machine
   cannot back, then restores the profile with the same fingerprint and the same cookies.
3. **Scheduled backups.** The core backs up each profile on an interval into a local folder,
   keeps the newest N per profile, and restores one on request.

## 1. Scope and current behavior

### 1.1 What the user asked

The agent offered a ranked list of common antidetect features that the app lacks. The owner
approved features 1 to 8, 10 and 11, declined 9 and deferred 12. Each approved feature gets its
own spec.

The approved row of this spec:

| # | Feature | What it is |
|---|---|---|
| 2 | Profile backup and transfer | Export a whole profile (fingerprint, cookies, storage, proxy) to a file and restore it elsewhere |

The brief of this spec adds scheduled local backups with retention, and the restore of a backup.
Whole-profile export and scheduled backups are common in Multilogin, GoLogin, AdsPower, Dolphin
Anty and Octo Browser.

### 1.2 Acting accounts

The acting account is the local operator of the desktop app, through the UI or the core HTTP API
on 127.0.0.1. No outside service takes part. The live cases use a test profile signed in to a
test account that the user names. A live case never uses a real customer account.

### 1.3 Current implementation (local `main`)

| Area | Implemented | Gap |
|---|---|---|
| Export writer | `app/profiles/src/exportFile.ts` writes `EXPORT_VERSION` 1: one JSON object with the `BrowserProfile` row and every file of the user-data-dir as base64, encrypted in one piece. `SqliteProfileStore.exportProfile(id, destPath, passphrase)` calls it. | No HTTP route and no UI calls it. The file holds every cache. It holds no profile options, proxy, device config or secret. It reads the whole profile into memory (2.2). |
| Encryption | `app/profiles/src/crypto.ts`: AES-256-GCM over the whole buffer, key from `scryptSync` with the Node defaults (N 16384). | One buffer for the whole file. A KDF cost that a GPU guesses fast. |
| Import | `decryptExportFile` returns the parsed JSON. Nothing writes a profile from it. `POST /api/profiles/import` answers 501 "profile import is not implemented in v1; it needs the export passphrase from the keychain" (`app/core/src/httpApi.ts:114`). The multipart parser discards the body. | No restore. |
| Import UI | `app/ui/src/screens/ImportDialog.tsx` posts the file. Its copy says the core decrypts "with the export key stored on this computer". | No code creates an export key, so a file from another machine can never open. No passphrase field, no preview. |
| Secrets | `openFileKeychain` keeps `<dataDir>/secrets.json`, mode 0600 (`app/core/src/buildCore.ts`). Keys: `proxy/<id>/password`, `proxy-secret/<name>`, `proxy-lease/<id>/password`. | Nothing exports a secret. |
| Device record | `withCatalog` (`app/core/src/deviceCatalog.ts`) resolves a device id in `devices.db`, then in the shipped catalog. A catalog config renders at the engine Chrome major. `deviceConfigForPreset` (`app/core/src/hardwarePresets.ts`) returns null for an unknown preset id, and `boundDeviceConfig` (`app/core/src/launchDevice.ts`) then uses the bound device. | A profile from a machine with another catalog loses its device, or launches with a different one without a word. |
| Host fit | `deviceFit` (`app/core/src/deviceFit.ts`) lists each device claim that this host cannot back. `HostFitWarning.tsx` shows the list. | Nothing runs it for a profile that arrives from another machine. |
| Profile hold | `SessionManager.whileIdle` (`app/core/src/sessionManager.ts`) runs work while no session runs, and a launch then refuses with "profile ... is being deleted". | The refusal names a delete for every hold. |
| Cookie encryption | Linux launches use `--password-store=basic` (hidden-display spec D11). The engine IPC has `getCookies` and `setCookies` on a running engine (`contracts/src/engine-ipc.md`). | The core never opens the `Cookies` SQLite (cookie-import-export D1). That draft queues an import into a stopped profile for its next start (its D2), and exports cookies of a running profile only (its D8). |
| Backups | None. The `settings` table has no backup key. | The whole feature. |
| Tile menu | Edit, Clone, Check proxy, Self-test, Delete (`app/ui/src/screens/ProfileTile.tsx`). | No Export and no Backups item. |

A profile after several days of use holds most of its size in caches. The HTTP cache and Cache
Storage, the site storage of service workers, are the largest. The code cache, the GPU and shader
caches and the fontconfig cache follow. The rest of the profile is small.

### 1.4 Related specs

| Spec | Relation |
|---|---|
| [App spec](2026-11-19-antidetect-app.md) | Owns the tile home, the editor and Settings. This spec adds menu items, dialogs and a Settings section. |
| [Founding spec](2026-11-17-antidetect-browser.md) | Section 2.4 promises an encrypted export for transfer. Section 2.11 puts the export key in the keychain. |
| [Hardware leaks](2026-11-20-hardware-leaks.md) | Owns the host fit check (D9). A restore shows its result and never blocks on it. |
| [Hidden display](2026-11-21-hidden-display.md) | D11 sets one cookie key store for every Linux launch. |
| [Programmable proxy](2026-11-19-programmable-proxy.md) | Owns proxy sources, scripts, named secrets and leases. |
| `2026-11-22-cookie-import-export.md` (sibling draft) | Owns the cookie JSON format, the use of `getCookies` and `setCookies`, and the pending import of a stopped profile. This spec carries that JSON inside the archive, reads it with a headless run on a copy (2.6), and writes it as a pending import. |
| `2026-11-22-profile-extensions.md` (sibling draft) | Owns where user extensions live. The archive carries the files that spec names as the profile's own. |
| `2026-11-22-engine-version-updates.md` (sibling draft) | Owns several engine versions side by side. The engine check of 2.8 reads the profile's engine when that spec gives one. |
| `2026-11-22-team-sharing.md` (sibling draft) | Owns shared profiles across machines and the run lock. It may use this archive as its transport. |
| `2026-11-22-bulk-actions.md` (sibling draft) | Owns multi-select. A bulk export calls the export of this spec once per profile. |

| Earlier row | Change in this spec |
|---|---|
| Founding spec 2.11, "the export key [is] stored in the OS keychain" | A manual export uses a passphrase that the person types and the core never stores. Only the backup key lives in the keychain (D3). |
| App spec 2.2, "No profile, proxy credential or cookie leaves the machine" | They leave only inside an encrypted file that the person exports or a backup folder that the person picks. The app sends nothing anywhere. |
| `exportFile.ts` `EXPORT_VERSION` 1 | Replaced by archive format 2 (D1). A version 1 file never reached a user, so restore does not read it. |

### 1.5 Exclusions

- No upload to a cloud store and no sync between machines. `team-sharing` owns shared profiles.
- One profile per file. A multi-profile export is a loop over this one in `bulk-actions`.
- No incremental or deduplicated backups. Each backup is a whole archive.
- No restore of saved passwords between installs (D5, Q3).
- No transfer of a proxy lease. The target acquires its own lease.
- No font files in the archive. The operator font store of the target serves the device fonts.
- No MCP tool and no Python client method for export or restore in this spec.
- No read of a version 1 export file.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | The archive is an encrypted stream of a gzip pax tar. `manifest.json` comes first and `checksums.json` last (2.2). | A tar streams in both directions, so memory stays flat for any profile size. The manifest first gives a preview from the head of the file. | One JSON of base64: it cannot pass about 402 MB (2.2). A zip: its directory sits at the end, so a preview reads the whole file. |
| D2 | AES-256-GCM in chunks of 1 MiB plaintext. The nonce holds a random prefix, a chunk counter and a last-chunk flag. The plain header is the associated data of every chunk (2.3). | Each chunk is authentic before use, and a truncated, reordered or spliced file fails. node:crypto has every piece. | One GCM pass over the file: no output is safe to use until the end. The `age` format: Q2. |
| D3 | Two key kinds. A manual export takes a passphrase of 12 characters or more, stretched with scrypt (N 2^17, r 8, p 1). A backup takes the random 256-bit backup key from the keychain, shown once as a recovery key (2.4). | A file that moves needs a secret the person can carry. A schedule cannot prompt. | The keychain export key of founding 2.11: a file from another machine never opens. A stored passphrase for backups: it protects no more than the keychain key, and adds a KDF. |
| D4 | Caches, GPU caches, crash data, lock files and the app's per-launch font files stay out of every archive. Site storage, Cache Storage, history, bookmarks, sessions and extension data travel (2.5). | The left-out data rebuilds itself. It was 59 percent of the measured profile. | A copy of every file: the archive doubles for no state. Leaving out Cache Storage: a service worker then finds its cache gone. |
| D5 | A restore on the same install keeps the encrypted cookie and password files. A restore on another install drops them, queues the archive's plaintext cookie list as a cookie-import-export pending import, and reports the saved passwords that stay behind (2.6). | Windows DPAPI and the macOS keychain bind the cookie key to one machine and user. Plaintext cookies inside the encrypted archive work on every OS. | Copying the cookie key: it is not portable on Windows or macOS. An engine re-encryption pass at export: it needs the target key, which the source never has. |
| D6 | The archive carries the bound device config and the preset config. A target that holds the same id uses its own copy. A target that lacks it stores the archived copy in `transferred_devices`. A restore never moves a profile to another device (2.7). | The device database belongs to the data package, and catalogs differ between app versions. A silent device switch changes the fingerprint. | Writing into `devices.db`: the core only reads it. Refusing the restore: the user loses a working identity. |
| D7 | The preview runs the host fit check on the effective device and lists each shortfall. A shortfall never blocks. An archive from a newer engine major blocks with `engine_too_old` (2.8). | Hardware leaks D9: every complete device runs on every host. Chromium cannot open profile files from a newer version. | A block on a GPU or OS mismatch: it contradicts D9. |
| D8 | A restore keeps the seeds, the options and the profile id when the id is free. A taken id needs a choice: Replace, after a safety backup, or Keep both, with a new id (2.9). | A transfer moves one identity, so the fingerprint must not change. Replace is the rollback of a bad session. | Fresh seeds as in a clone: then the restore is a new identity, and the site sees a new device. |
| D9 | Export and backup read the files only while the profile is stopped, under a hold. A launch during the hold answers 409 `profile_busy`. The UI offers Stop and export. A backup due while the profile runs waits for its stop (2.10). | Chromium keeps SQLite and LevelDB files open. A copy of live files can be torn. | A copy of a running profile: torn databases. The SQLite backup API: it does not cover LevelDB. |
| D10 | The proxy row and its password travel. The named secrets that its source reads travel when Include proxy secrets is on. A target secret of the same name stays. A user script travels; a built-in script matches by id (2.11). | The user listed proxy settings and secrets. A target's own provider key is newer than the file's. | Leaving secrets out: a restored provider proxy cannot start. Overwriting target secrets: one import breaks every other profile on that provider. |
| D11 | A restore is atomic. It extracts into a staging folder, checks every checksum, writes the rows in one transaction, then renames the folder. Any failure leaves no row and no folder (2.12). | A half-restored profile launches with a broken identity. | Writing in place: a failure mid-way leaves a profile that looks whole. |
| D12 | Export and backup run as jobs in `transfer_jobs` with byte progress. Import is one multipart request, and a preview request sends only the first 8 MiB (2.13). | A 1 GiB export takes seconds to minutes and needs progress. A stateless import keeps no upload on disk between requests. | An upload staging folder with a token: state on disk between two requests. |
| D13 | Scheduled backups: on or off, an interval, a count to keep per profile and a folder. Each run is claimed in the database once per profile and slot. An unchanged profile is skipped (2.14). | The user asked for scheduled backups with retention. A claim in the database runs each slot once with any number of core processes. | A bare timer per process: a second core backs up twice. |
| D14 | A manual export goes to the export folder: the OS Downloads folder by default, changeable in Settings. The core writes `<name>.adprofile.partial` and renames it when complete (2.15). | The core runs on the same machine and writes to disk at disk speed. A browser download of 1 GiB holds the file in page memory. | A streamed HTTP download: memory in the UI page, and no progress in the Tauri shell. |
| D15 | Export and restore add no signal that a page can read, and change no fingerprint input (2.16). | The product hides automation and keeps the fingerprint consistent. | None. |

### 2.2 The archive (D1)

The current format cannot hold a large profile. V8 caps a string at 536,870,888 characters (V8 in
Node 22). Base64 adds a third, so `JSON.stringify` throws when the
user-data-dir passes about 402 MB. Below that limit the core still holds the raw files, the base64,
the JSON and the ciphertext in memory at once.

Format 2 is a stream. The plaintext is a pax tar, compressed with gzip level 1. Level 1 runs about twice as
fast as level 6, and its output is about 8 percent larger. The tar entries come in this order:

| Entry | Content |
|---|---|
| `manifest.json` | The format version, the app version, the engine Chromium version, the source OS, the source install id, the creation time, the key kind, the profile row, the profile options, the group name and color, the proxy (2.11), the device configs (2.7), the cookie count, the saved password count (the row count of the `logins` table of `Login Data`, read with no decryption), the total file size and the list of left-out rules applied. At most 4 MiB. |
| `secrets.json` | The proxy password and the named secrets (2.11). Present only when the profile has one. |
| `cookies.json` | Every cookie in the JSON format of the cookie-import-export spec, values in plaintext (2.6). |
| `user-data/<path>` | Each kept file of the user-data-dir (2.5), with its mtime. |
| `extensions/<id>/<version>/<path>` | Each file of the library version folder of a launch-set extension (profile-extensions 2.11). The manifest field `extensions` lists the launch set and the profile's own on and off rows. |
| `checksums.json` | The SHA-256 and size of each `user-data/` and `extensions/` entry, `cookies.json` and `secrets.json`. |

The file extension is `.adprofile` for an export and `.adbackup` for a backup. The two share
format 2 and differ in the key kind only.

### 2.3 Encryption (D2)

The file opens with a plain header:

| Field | Size | Value |
|---|---|---|
| Magic | 8 bytes | `ADVPPROF` |
| Format version | 2 bytes | 2 |
| Key kind | 1 byte | 1 passphrase, 2 backup key |
| scrypt log2 N, r, p | 3 bytes | 17, 8, 1 for a passphrase, zero for a backup key |
| Salt | 16 bytes | Random |
| Key id | 8 bytes | The first 8 bytes of SHA-256 of the backup key, zero for a passphrase |
| Nonce prefix | 7 bytes | Random |

After the header come the chunks. Each chunk is at most 1 MiB of plaintext, encrypted with
AES-256-GCM, with its 16-byte tag. The 12-byte nonce is the prefix, a 4-byte big-endian chunk
counter, and one byte that is 1 on the last chunk and 0 on every other. The whole header is the
associated data of each chunk.

A wrong passphrase or key fails the tag of chunk 0, and the restore answers 422
`wrong_passphrase`. A changed byte fails one chunk with 422 `archive_damaged`. A file that ends
before a chunk with the last flag also answers `archive_damaged`. AES-256-GCM in 1 MiB chunks runs
many times faster than gzip, so gzip sets the speed.

### 2.4 Passphrase and backup key (D3)

| Key kind | Source | Where it lives | Who types it |
|---|---|---|---|
| Passphrase | The person types it twice in the export dialog. 12 characters or more. | Nowhere. The core holds it in memory for the job only. No log line and no job row holds it. | The person, at export and at restore. |
| Backup key | 32 random bytes, made at the first backup. | The keychain, under `backup/key`. | Nobody for a backup on the same install. On another install, the person types the recovery key. |

scrypt with N 2^17, r 8, p 1 needs 128 MiB of memory and 8 times the work of the current N 16384. A forgotten passphrase cannot be recovered, and the
export dialog says so.

The recovery key is the backup key in Crockford base32, in groups of four characters. Settings
shows it on request (2.17). The person stores it away from the machine. A disk fault that takes
`secrets.json` and the backup folder together loses the backups too, and Settings says that next
to the folder field.

### 2.5 What travels and what stays out (D4)

| Data | In the archive | Note |
|---|---|---|
| Profile row | Yes | Name, color, notes, status, seeds, time zone and location overrides, created and last launched times. |
| Profile options | Yes | The whole `profile_options` row: locale, region source, hardware preset, Advanced overrides, Google services, TOR, automation flags, Hide extensions. |
| Group | Name and color | Matched by name on restore (2.9). |
| Device configs | Yes | 2.7. |
| Proxy and secrets | Yes | 2.11. |
| Cookies | Yes | As files, and as a plaintext list (2.6). |
| Local Storage, Session Storage, IndexedDB, Cache Storage, service worker registrations | Yes | Site storage. |
| History, bookmarks, Sessions, Preferences, Web Data, Local State | Yes | `Local State` loses its `os_crypt` key on another install (2.6). |
| Extensions and their storage | Yes | Whatever lives in the user-data-dir. `profile-extensions` names any extension file outside it, and the archive carries that file too. |
| `Default/Cache`, `Default/Code Cache` | No | The HTTP cache and the V8 code cache. |
| `GPUCache`, `ShaderCache`, `GrShaderCache`, `GraphiteDawnCache`, `DawnGraphiteCache`, `DawnWebGPUCache` | No | GPU caches, at the top level and under `Default/`. They are also host-specific. |
| `Crashpad`, `BrowserMetrics*` | No | Crash and metrics data. |
| `SingletonLock`, `SingletonSocket`, `SingletonCookie` | No | Process locks. |
| `Dictionaries` | No | Spell-check files that Chromium downloads again. |
| `antidetect-fonts`, `fonts.conf`, `antidetect-font-set.json`, `antidetect-fontconfig-cache` | No | `app/core/src/fontSet.ts` writes them at each launch. |
| Symbolic links and special files | No | The archive holds regular files and folders only. |
| Self-test history | Same install only | The score depends on the host. |

One list in `app/profiles` holds these rules. The manifest names the rules that the export
applied, so a later version can tell what an old archive left out. The export dialog shows the
estimated size: the kept files before compression.

### 2.6 Cookies and saved passwords across machines (D5)

Chromium encrypts cookie values and saved passwords with an OS key. On Windows the key in
`Local State` is wrapped with DPAPI, which binds it to one machine and user. On macOS the key is in
the user keychain. On Linux every launch uses the basic store (hidden-display D11). An encrypted
cookie file that moves to another Windows or macOS machine does not decrypt.

The manifest names the source install id. Each core makes that id once and keeps it in the
`settings` table. The restore compares it with its own:

| Case | Cookie files | Saved passwords | `os_crypt` in `Local State` |
|---|---|---|---|
| Same install id | Kept as files. | Kept. | Kept. |
| Another install id | The cookie jar and its journal are dropped: `Default/Cookies`, or `Default/Network/Cookies` on Windows. The restore queues every cookie of `cookies.json` as a pending import with mode `replace`. The engine writes them at the first start, before any tab sends a request, and encrypts them with this machine's key. | `Login Data`, `Login Data For Account` and their journals are dropped. The report shows the count from the manifest. | Removed, so the engine makes a new key at first launch. |

The core never opens the `Cookies` SQLite itself (cookie-import-export D1). The export reads the
plaintext cookies with a headless engine run on a copy:

1. While the profile is stopped and held (2.10), copy `Local State` and the cookie jar into a
   temporary folder with mode 0700. Chromium on Windows keeps the jar in `Default/Network/Cookies`,
   and Linux and macOS keep it in `Default/Cookies`. Each jar file, with its `-journal`, `-wal`
   and `-shm` files, goes to the same relative path. A profile with neither jar has no cookies,
   and no engine starts.
2. Start the engine with `--headless=new` on that folder, as the host probe already does
   (`app/core/src/hostProbe.ts`). The run gets no proxy and opens no page.
3. Read every cookie with the engine IPC `getCookies`, close the engine, and delete the folder.

The copy decrypts because it runs on the same machine and OS user as the profile. The real
user-data-dir stays untouched, so its sessions and preferences do not change. A cookie queue that
fails on restore fails the whole restore (2.12).

A backup carries the plaintext list too, so a backup restores on a new machine after a disk fault.

### 2.7 The device record (D6)

The manifest holds the bound device: its id, its row fields and its config. When the profile has a
hardware preset, the manifest also holds the preset id and the preset config. Each config is the
one the source resolved, before the seeds and the Advanced overrides apply.

| Target state for an id | Result |
|---|---|
| `devices.db` or the shipped catalog holds the id | The target's copy applies. A catalog device renders at the target engine's Chrome major, so the Chrome version can differ. The preview names both versions when they differ. |
| Neither holds it | The restore writes the archived config into the new app table `transferred_devices`. The device resolver reads it after `devices.db` and the catalog. The preset resolver reads it after the catalog. |

A transferred device resolves by id for launch, the editor and the self-test. It stays out of the
device list and the random pool, like a retired catalog device. The preview says "This device is
not on this machine. The file carries it."

With this spec, an unknown preset id with no transferred copy makes the launch fail with a message
that names the id. Today it falls back to the bound device without a word (1.3). The fallback
changes the fingerprint of a restored profile, so it goes.

### 2.8 Host fit and engine version (D7)

The preview resolves the effective device config on the target and runs `deviceFit` on it. Each
shortfall shows in the preview with the `HostFitWarning` component. The restore goes ahead with
shortfalls, as every launch does (hardware leaks D9). Device fonts that the target font store lacks
show as shortfalls too.

| Check | Result |
|---|---|
| Archive engine major newer than the target engine major | 422 `engine_too_old`. The message names both versions and says to update the app first. |
| Archive engine major older or equal | Restore. Chromium migrates the files at first launch. |
| Source OS differs from the target OS | Restore, with a note in the preview. Live case L2 checks a Linux to Windows move. |
| Device OS differs from the host OS | No note. Every complete device runs on every host. |

When `engine-version-updates` gives a profile its own engine version, the check compares with that
engine.

### 2.9 Identity and clashes (D8)

A restore never draws new seeds. The restored profile has the same canvas, audio, WebGL and rects
seeds, the same options and the same device as the source. A profile id is a random UUID, so a
clash happens only when the file comes back to an install that holds the same profile.

| Target state | Choice | Result |
|---|---|---|
| The id is free | None | The profile keeps its id and its name. |
| The id exists | Replace | Allowed only while the existing profile is stopped. The core first makes a backup of the existing profile with kind `before-restore`, then swaps it for the archive. Preselected for a backup restore. |
| The id exists | Keep both | The restored profile gets a new id and the name `<name> (restored)`. The dialog warns that both profiles share one fingerprint and one set of cookies, and that running both at once looks like one person in two places. Preselected for a file import. |

A request with a taken id and no choice answers 409 `profile_exists` with the preview. Profile
names are not unique in `app.db`. A restore with a free id keeps the name even when another profile
has it.

The group comes back by name. A target group with the same name takes the profile. With no such
group, the restore creates it with the archived color. On another install the restore clears
`lastSelfTestScore` and drops the self-test history. An ephemeral profile cannot be exported or
backed up: the core answers 422.

### 2.10 A running profile (D9)

Export and backup run inside `whileIdle`, which refuses a launch for the length of the job. The
job row in `transfer_jobs` with state `running` is the durable mark, so a second core process
refuses the launch too. The launch answers 409 with code `profile_busy` and the field `operation`
(`export`, `backup` or `restore`). A delete during a hold keeps its current message.

| Situation | Behavior |
|---|---|
| Manual export of a running profile | 409 `profile_running`. The export dialog shows "Stop and export". That button stops the profile (the engine closes cleanly and writes its cookies), then starts the export. |
| Back up now on a running profile | The same 409, and the same Stop and back up button. |
| Scheduled backup due while the profile runs | Skipped with reason `running`. When the profile stops, the core runs the backup if it is still due. |
| Restore with Replace on a running profile | 409 `profile_running`. |

The tile shows a neutral "Exporting" or "Backing up" chip while a job holds the profile, and the
Launch button is disabled.

### 2.11 Proxy and secrets (D10)

| Item | In the archive | On restore |
|---|---|---|
| Static proxy row | Type, host, port, username. | A new `proxies` row with a new id. Two profiles that shared a row on the source get one row each. |
| Static proxy password | In `secrets.json` when Include proxy secrets is on. | Written to `proxy/<new id>/password`. |
| Provider or script source | `source` and `source_json`. | Copied. |
| User proxy script | Its source and meta. | A target script with the same id and the same source is reused. A different source becomes a new script named `<name> (restored)`. |
| Built-in proxy script | The id and version only. | The target's built-in of that id applies. |
| Named secrets that the source reads | In `secrets.json` when Include proxy secrets is on. | Written only when the target has no value under that name. The report lists each name as written or kept. |
| Lease and its password | No. | The target acquires its own lease at launch. The exit gate checks it. |
| TOR flag and exit country | In the profile options. | Copied. |

Include proxy secrets is on by default in the export dialog. The preview lists which secrets the
file holds, by name only.

### 2.12 Atomic restore (D11)

1. Read and check the header and chunk 0. A wrong key stops here.
2. Read the manifest. Check the engine version (2.8). Check the clash choice (2.9).
3. Check the free disk space: the manifest's total file size plus 10 percent. Else 422 `disk_full`.
4. Extract into `<dataDir>/user-data/.restore-<random>/`. Reject a tar path that is absolute, holds
   `..` or names a link.
5. Check the SHA-256 and the size of every entry against `checksums.json`.
6. On another install, drop the files of 2.6 and remove the `os_crypt` key.
7. In one transaction: the profile row, the options row, the group, the proxy row, the script and
   the transferred devices. Then the secrets.
8. On another install, queue the cookies as a pending import of the new profile id.
9. Move the version folder of each archived extension that the library lacks into
   `<dataDir>/extensions/<id>/<version>/`. Rename the staging folder to `<dataDir>/user-data/<id>/`.
   For Replace, rename the old folder aside first and delete it after the rename succeeds.

Step 7 also adds a library row for each archived extension that the library lacks. A library entry
with the same id stays as it is. Step 7 writes the profile's own extension rows, and an on row for a
group extension that the target group lacks, so the launch set equals the source's.

A failure at any step deletes the staging folder and rolls back the transaction. For a Replace it
puts back the old profile row and every row that the foreign key cascade removed with it. It also removes
the secrets of step 7 and the pending import of step 8. A Replace that fails puts the old folder
back. The core removes a `.restore-*` folder that it finds at start.

### 2.13 API (D12)

| Route | Body | Answer |
|---|---|---|
| `POST /api/profiles/:id/export` | `{ "passphrase": "...", "includeSecrets": true }` | 202 `{ "job": TransferJob }`. 409 `profile_running`, 422 `passphrase_too_short`, 422 for an ephemeral profile. |
| `GET /api/profiles/:id/export-size` | | 200 `{ "totalFileSize": 150000000 }`: the kept files before compression, for the export dialog (2.5). |
| `GET /api/transfer-jobs/:id` | | `TransferJob`: `id`, `kind` (`export`, `backup`, `restore`), `profileId`, `state` (`running`, `done`, `failed`, `skipped`), `bytesDone`, `bytesTotal`, `path`, `size` (the written file, once done), `error`, `startedAt`, `finishedAt`. |
| `POST /api/profiles/import` | Multipart. Fields `passphrase` or `recoveryKey`, `preview`, `onClash` (`replace` or `copy`), then the `file` part. | `preview=true`: 200 `ImportPreview`. Else 201 `RestoreReport`. Errors: 409 `profile_exists`, 422 `wrong_passphrase`, `not_a_profile_file`, `archive_damaged`, `engine_too_old`, `disk_full`. |
| `POST /api/profiles/:id/backups` | | 202 `{ "job": TransferJob }`. Back up now. |
| `GET /api/backups?profileId=` | | The backups, newest first. A backup of a deleted profile lists under its old name. |
| `GET /api/backups/:id` | | The `ImportPreview` of the backup, from its stored manifest summary. |
| `POST /api/backups/:id/restore` | `{ "onClash": "replace" }` | 201 `RestoreReport`. |
| `DELETE /api/backups/:id` | | 204. Deletes the file and the row. |
| `POST /api/backups/recovery-key` | | 200 `{ "recoveryKey": "..." }`. Makes the backup key when none exists. |
| `PATCH /api/settings` | `backupsEnabled`, `backupIntervalHours`, `backupKeep`, `backupFolder`, `exportFolder` | The settings. |

`ImportPreview` holds the profile name, the device label, OS and Chrome version, the source OS, the
creation time, the total size, the cookie count, the saved password count, whether the install
differs, the proxy summary, the secret names, the clash state, the device state (2.7), the
shortfalls and the engine versions. `RestoreReport` adds the new profile summary, the cookies
queued, the secrets written and kept, and the passwords that stayed behind.

The import route parses multipart as a stream (`@fastify/multipart`). The fields come before the
file part, so the core knows the key before the first byte of the archive. The UI sends a preview
with `file.slice(0, 8 MiB)`. The 4 MiB manifest cap keeps the manifest inside that slice. Each
chunk in the slice is authentic, so the preview never shows forged data.

A core that stops during a job marks the job `failed` with error `interrupted` and deletes the
`.partial` file. A clean stop does this for the running jobs of its own process before it exits.
After an unclean stop, a running core finds the row once its heartbeat is older than 2 minutes.
It checks at start and then every 60 seconds. A live core refreshes the heartbeat of its own rows,
so no core marks the job of another live core. An ended row stays ended.

### 2.14 Scheduled backups (D13)

| Setting | Values | Default |
|---|---|---|
| Scheduled backups | On or off | Off (Q1) |
| Interval | 6, 12, 24 or 168 hours | 24 |
| Keep per profile | 1 to 50 | 7 |
| Backup folder | An absolute folder path | `<dataDir>/backups` |

Every core process runs a tick each 60 seconds. A tick lists the non-ephemeral profiles whose
newest backup is older than the interval. For each one it inserts a row in `backup_slots` keyed by
the profile id and the slot number (the epoch hour divided by the interval). The insert that wins
runs the backup, so each slot runs once with any number of core processes. One backup runs at a
time per core.

A profile with no launch since its newest backup is skipped with reason `unchanged`. After a
backup succeeds, the core deletes the oldest backups of that profile past Keep per profile. A
`before-restore` backup counts toward the limit. A manual Back up now counts too.

The file goes to `<backupFolder>/<profile id>/<UTC time>.adbackup`. A row in `profile_backups`
holds the id, the profile id, the profile name, the path, the size, the kind (`scheduled`,
`manual`, `before-restore`), the key id, the time and the manifest summary. Backups of a deleted
profile stay until the person deletes them (Q5).

### 2.15 Export destination (D14)

The export folder setting defaults to the OS Downloads folder: `XDG_DOWNLOAD_DIR` or `~/Downloads`
on Linux, the user Downloads folder on Windows and macOS. The file name is
`<profile name in lower case, spaces as hyphens>-<YYYY-MM-DD>.adprofile`. A taken name gets `-2`,
`-3` and so on. A full disk fails the job with `disk_full` and deletes the `.partial` file.

### 2.16 Detection safety (D15)

The export and the restore are core work on files. No page runs, and no extension or switch is
added. The cookie read is a headless run on a copy that loads no page. The cookie write is the
pending import of cookie-import-export, which the engine applies before the first request. A restored profile builds the same engine launch config as its source, except the
user-data-dir path, so every fingerprint surface reads the same values. The cookies keep their
creation and expiry times, so a site sees the same session.

### 2.17 UI

The tile menu gains Export, Back up now and Backups. The top-bar Import button opens the new import
dialog. Settings gains a Backups section.

| Today | Target |
|---|---|
| ![Today: the tile menu with Edit, Clone, Check proxy, Self-test and Delete](assets/2026-11-22-profile-backup-transfer/today-tile-menu.png) | ![Target: the tile menu with Export, Back up now and Backups](assets/2026-11-22-profile-backup-transfer/tile-menu.svg) |

![The export dialog: ready, a running profile, in progress and done](assets/2026-11-22-profile-backup-transfer/export-dialog.svg)

| Today | Target |
|---|---|
| ![Today: the import dialog with a file field only](assets/2026-11-22-profile-backup-transfer/today-import.png) | ![Target: the import dialog asks for the file and the passphrase](assets/2026-11-22-profile-backup-transfer/import-dialog.svg) |

![The import preview: a clash, a device the file carries, shortfalls, and the result](assets/2026-11-22-profile-backup-transfer/import-preview.svg)

![The backups dialog of one profile: the list, the empty state and a restore](assets/2026-11-22-profile-backup-transfer/backups-dialog.svg)

| Today | Target |
|---|---|
| ![Today: Settings ends with Background service and Data locations](assets/2026-11-22-profile-backup-transfer/today-settings.png) | ![Target: Settings with the Backups section and the recovery key](assets/2026-11-22-profile-backup-transfer/settings-backups.svg) |

The Today pictures come from the core with the fake engine and a temporary data folder, captured
in headless Chrome on 2026-11-22.

The repository keeps no capture of the built screens.

| Element | Component |
|---|---|
| Menu items | `MenuItem` of `ProfileTile.tsx`, reused. |
| Export, Import and Backups dialogs | `Dialog` of `app/ui/src/ui/Dialog.tsx`, reused. |
| Passphrase fields | Kit `input` with `type="password"`, reused. |
| Progress bar | New `ProgressBar` in `app/ui/src/ui/`: no kit piece shows progress. |
| Notes and errors | `Banner`, reused. |
| Shortfalls | `HostFitWarning`, reused. |
| Clash choice | Kit radio inputs, reused. |
| Busy chip | The kit `chip`, neutral tone, reused. |
| Settings rows | The `Section` and setting rows of `Settings.tsx`, reused. |
| Recovery key | Kit `mono` text in a sunken box, reused. |

## 3. Delivery and validation

### 3.1 Migration and configuration

1. Add the tables `transfer_jobs`, `profile_backups`, `backup_slots` and `transferred_devices` to
   `contracts/db/app-schema.sql` with `CREATE TABLE IF NOT EXISTS`. The loader adds them to an
   existing database. No existing table changes.
2. Add the settings keys `installId`, `backupsEnabled`, `backupIntervalHours`, `backupKeep`,
   `backupFolder` and `exportFolder`. The core writes `installId` at first start.
3. Add the keychain key `backup/key`, made at the first backup or the first recovery key request.
4. Replace `EXPORT_VERSION` 1 in `app/profiles/src/exportFile.ts` and the one-shot functions of
   `crypto.ts` with format 2. `ProfileStore.exportProfile` takes the new arguments.
5. Add `@fastify/multipart` to `app/core`.

A migration never touches `devices.db`, never moves a user-data-dir, and never deletes a backup.

### 3.2 Documentation

- `docs/architecture.md`: the archive, the key kinds, the transferred devices and the backup
  schedule.
- The app spec 2.2 sentence on data that leaves the machine, by an amendment row there.
- The founding spec 2.11 sentence on the export key, by an amendment row there.
- The Settings help text of the Backups section.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Round trip | Export a fake-engine profile with files, options, a proxy with a password and a group. Restore it into a second temp data dir. Every row field, every kept file and the secret match. |
| Left-out rules | A user-data-dir with each left-out folder exports without any of them, and the manifest lists the rules. |
| Large profile | A generated 1 GiB user-data-dir exports and restores with peak RSS under 300 MB. |
| Wrong key | A wrong passphrase answers 422 `wrong_passphrase` and writes no row and no folder. |
| Tampering | One changed byte in the middle answers `archive_damaged`. A file cut before the last chunk answers `archive_damaged`. |
| Path escape | An archive with `../x` or an absolute tar path answers `archive_damaged` and writes nothing outside the staging folder. |
| Another install | Restore with a different install id drops the cookie and password files, removes `os_crypt`, and queues a pending import that holds every cookie of `cookies.json`. |
| Device missing | A target without the device id stores it in `transferred_devices`, and the launch config uses it. |
| Preset missing | A target without the preset id launches with the archived preset config, never the bound device. |
| Engine too old | An archive from a newer engine major answers 422 `engine_too_old`. |
| Clash | A taken id with no choice answers 409. Replace makes a `before-restore` backup first. Keep both gets a new id and the suffix. |
| Busy | A launch during an export answers 409 `profile_busy` with `operation: "export"`. |
| Schedule | Two core instances on one database run one backup per profile and slot. Retention keeps the newest N. An unchanged profile is skipped. |
| Failure | A failure at each restore step leaves no row, no folder and no secret. |

The large profile check (`pnpm --filter @antidetect/profiles check:large`) ran on 2026-11-23. It made a 1073.7 MB profile in 1279 files, and the archive took 541.0 MB. The peak RSS
was 219.2 MB at export and 218.0 MB at extract. About 128 MiB of each peak is the scrypt run.

The gate is `bash tools/verify.sh` (`harness.gateCommand`). This document renders with
`python3 .claude/agent-harness/bin/ah spec render docs/specs/2026-11-22-profile-backup-transfer.md`.

### 3.4 Live qualification

- **L1. Linux to Linux.** Export a real-engine test profile, signed in to a test account that the
  user names, from a Linux host core. Restore it on a second Linux host. Record that the site still shows
  the account, and that the CreepJS fingerprint id is the same on both machines.
- **L2. Linux to Windows.** The same profile restored on a Windows host. Record the sign-in
  state, the fingerprint id, and whether Chromium reset its tracked preferences (Secure Preferences).
- **L3. Backup schedule.** Turn on scheduled backups on a Linux host core with a 6-hour interval for
  48 hours. Record the backup count per profile, the skips and the retention.
- **L4. Size and time.** Export the largest real profile on a Linux host. Record the size before and
  after, the time and the peak RSS, with the date.

A live case does not allow the use of a real customer account.

### 3.5 Risks

- **Tracked preferences on another machine.** Chromium protects some preferences with a MAC that
  can include a machine id. A move to another machine can reset the start pages, the search engine
  or the extension list. L2 measures it.
- **Encrypted card numbers.** `Web Data` keeps card numbers under the OS key. On another install
  they do not decrypt. The app has no card autofill flow today.
- **Two copies of one identity.** Keep both makes two profiles with one fingerprint. The dialog
  warns. `team-sharing` owns a run lock across machines.
- **Lost secrets.** A forgotten passphrase loses the file. A disk fault that takes the keychain
  file and the backup folder loses the backups. The dialogs say so.
- **scrypt memory.** 128 MiB for each derivation. One derivation runs at a time per core.
- **Disk use.** Seven daily backups of the measured profile take about seven times 60 MiB (142.5
  MiB kept, gzip ratio near 0.42 estimated). L4 records the real ratio.
- **Absolute paths in Preferences.** A download folder from another OS can point nowhere. Chromium
  falls back to its default folder.
- **The cookie write.** The restore across installs depends on the pending import of
  cookie-import-export. Until it lands, a restore on another install has no cookie write.
- **The headless cookie read.** On macOS the engine reads its cookie key from the keychain. A
  headless run must not raise a keychain prompt. A macOS run of the round trip confirms it (Q6).

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Are scheduled backups on by default? | Off. The person turns them on in Settings. |
| Q2 | Use the `age` file format, so a person can decrypt a file with the `age` tool? | No. Format 2 on node:crypto (D2). |
| Q3 | Move saved passwords between Linux installs as raw files, where the basic store key may match? | No. Passwords stay behind on every other install. |
| Q4 | Does each backup carry the plaintext cookie list, at the cost of one cookie read per backup? | Yes, so a backup restores on a new machine. |
| Q5 | How long do backups of a deleted profile stay? | Until the person deletes them. |
| Q6 | May export and backup start a headless engine on a temporary copy of the cookie files to read the cookies? | Yes. It opens no window and no page, and the profile folder stays untouched. |


### Real-engine readings, 2026-11-23

Engine: a component build of Chromium 141.0.7390.54 from main plus the engine-lane fixes, built on a Linux host. Every run used a private Xvfb, a private `kwin_wayland --virtual` or new headless.

| Row | Check | Result |
|---|---|---|
| D5, read | `verify_backup_cookies.py <chrome>`, headless and `--windowed` | `PASS seed`, `PASS cookie_set: 3 persistent cookies read back equal`, `PASS original_untouched: 136 files hash the same` |
| D5, restore | `verify-automation.sh` cases `cookie_round_trip`, `cookie_startup_import` | PASS |

### Live moves, 2026-11-23 (A2)

The test account is a local fixture, because the user named no account. A small server on the
source machine at `http://192.0.2.13:5363` takes a name in a form and sets the persistent HttpOnly
cookie `fixture_sid` (30 days). Its `/account` page shows "signed in as <name>" for a known session.

| Item | Value |
|---|---|
| Engine | One binary on both hosts: a component build of Chromium 141.0.7390.54 from main plus unmerged `integrate.py` hooks (a canvas noise trigger and consistency hooks). It was copied under the engine build lock, so no relink touched the runs. |
| Core | `app/core` of main, a temporary data folder, port 5361, `ANTIDETECT_ENGINE_ARGS=--no-sandbox --ozone-platform=x11 --password-store=basic`, and the Windows 11 font store. |
| Profile | Device `dell-xps-15-9530-win11`, no proxy, a visible launch on a private Xvfb 1920x1080 on each host. |
| Source | A Linux host with an Intel GPU. |
| Target | A second Linux host, Ubuntu on WSL2. The engine GPU process failed to start there, so WebGL ran in software. |

| Check | Source | Target |
|---|---|---|
| `/account` | "signed in as live-tester" in launch 1 and launch 2 | "signed in as live-tester" in the first launch after the restore |
| CreepJS FP ID | One FP ID in both launches | Another FP ID |
| Export and restore | 87,258-byte `.adprofile` in 1.0 s, passphrase key | Preview: another install, 17 host fit shortfalls, the first "WebGL is not available on the host". Report: 1 cookie queued, 0 passwords left behind. Core log: "applied at launch: 1 written, 0 refused, 0 evicted". |

The CreepJS sections Timezone, Intl, Headless, Resistance, Worker, Screen, Fonts, DOMRect,
SVGRect, Speech, Media, CSS Media Queries, Computed Style, Math, Error, Window and HTMLElement kept
their hashes. Five sections changed with the host:

| Section | Source | Target |
|---|---|---|
| WebGL | 63 extensions, image and pixel hashes of the Intel GPU | 58 extensions, software rendering |
| Canvas 2d | One hash | Another hash |
| Audio | One sum | A sum that differs in the fifth decimal |
| Navigator | has `bluetooth` | no `bluetooth` |
| Status | The storage quota of a large disk | A small storage quota (the target data folder is on a small volume) |

R4 is not met: the move keeps the sign-in, and the FP ID changes. The changed sections come from
the target hardware and disk, and the archive does not carry them. The preview named the WebGL gap.
No check names the audio, Bluetooth or storage quota differences.

#### R5 reading, 2026-11-23

The fixture of R4 served at `http://192.0.2.13:5483`.

| Item | Value |
|---|---|
| Source engine | The R4 binary. |
| Target engine | A component build of Chromium 141.0.7390.54 from main, `out\win-x64` on a Windows host. The rebuild job ran the series, `integrate.py`, `brand.py`, `gn gen` and `autoninja`. No compile error came from Windows. `chrome.dll` holds the `antidetect-cookie-import` switch. |
| Source core | `app/core` of main, a temporary data folder, port 5481, the R4 engine arguments, a private Xvfb 1920x1080. |
| Target core | `app/core` of main with the version fix below, a portable Node 22, a temporary data folder, port 5481, no engine arguments. It ran on a private desktop object (`CreateDesktop`), so no window showed on the Windows desktop. |
| Profile | Device `dell-xps-15-9530-win11`, no proxy, visible launches. |
| Source | A Linux host with an Intel GPU. |
| Target | A Windows 11 host. |

| Check | Source | Target |
|---|---|---|
| `/account` | "signed in as live-tester" in launch 1 and launch 2 | "signed in as live-tester" in the first launch after the restore |
| CreepJS FP ID | One FP ID in both launches | Another FP ID |
| Export and restore | 88,545-byte `.adprofile` in 1.0 s, passphrase key | Preview: another install, `linux` to `win32`, engine 141.0.7390.54 on both sides, one shortfall "the font store has no windows-11 fonts". Report: 1 cookie queued, 0 passwords left behind. Core log: "applied at launch: 1 written, 0 refused, 0 evicted". |

The source launch 1 set five tracked preferences through `chrome.settingsPrivate` on
`chrome://settings`. Both source launches read them back. The first Windows launch read the
Chromium defaults:

| Preference | Source, launch 1 and 2 | Target, launch 1 |
|---|---|---|
| `session.restore_on_startup` | 4 (open the start pages) | 5 (the default) |
| `session.startup_urls` | `["http://192.0.2.13:5483/account"]` | `[]` |
| `homepage` | `http://192.0.2.13:5483/home-page-marker` | empty |
| `homepage_is_newtabpage` | false | true |
| `browser.show_home_button` | true | false |

The restored `Preferences` held the five values and their MACs before the launch. After the stop,
the values were gone, and `Secure Preferences` held the MACs and `prefs.preference_reset_time`. The
engine writes that time when it resets a tracked preference whose MAC does not validate.

The sections Timezone, Intl, Resistance, Worker, Screen, Fonts, DOMRect, SVGRect, Speech, Media,
CSS Media Queries, Math, Error, Window and HTMLElement kept their hashes. These sections changed:

| Section | Source | Target |
|---|---|---|
| WebRTC | changes in each launch (host candidate) | another host candidate |
| Headless | platform hint fonts `Arial`, 31% like headless | `Arial,"Segoe UI"`, 25% like headless |
| WebGL | 63 extensions, Intel GPU hashes | 67 extensions, other image and pixel hashes |
| Canvas 2d | One hash | Another hash |
| Audio | One sum | A sum that differs in the fifth decimal |
| Computed Style | One system styles hash | Another system styles hash |
| Navigator | has `bluetooth` | no `bluetooth` |
| Status | One storage quota | Another storage quota |

R5 is met: the move to Windows keeps the sign-in, and the reading records that every tracked
preference of the test reset. The FP ID changes, as in R4.

The run found one Windows bug in the core. `readEngineVersion` ran `chrome.exe --version`, and
Chromium answers that switch only on POSIX. On Windows the core got no version and started the fake
engine. The core now reads the version from the `VS_FIXEDFILEINFO` block of the binary on Windows
(`app/core/src/peVersion.ts`, test `app/core/tests/peVersion.test.ts`).

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: every open question of section 3 takes its default as the answer, and the build starts. |
| A2 | The owner decided: the Linux target of L1 and R4 is a second Linux host that holds no user profile, and the target of L2 and R5 is a Windows host. |
| A3 | The owner decided: a follow-up spec spoofs the storage quota and Bluetooth so they match across machines. R4 is deferred until [Host signal consistency](2026-11-23-host-signal-consistency.md) is built. |
| A4 | A QA run found that a changed byte or a cut inside chunk 0 answered `wrong_passphrase`, which breaks D2. This amends the header of 2.3. A new archive has format version 3, and its header has a 16-byte key check after the nonce prefix, 61 bytes in all. The key check is the first 16 bytes of HMAC-SHA256 of the ASCII label `ADVPPROF key check`. The HMAC key is HKDF-SHA256 of the archive key, with the header salt and the info string `ADVPPROF key check key`. The restore compares the key check before chunk 0. A mismatch answers `wrong_passphrase`, and a failed tag of any chunk then answers `archive_damaged`. The header bytes with the key check are the associated data of every chunk. A format 2 file still opens, and its chunk 0 tag still decides `wrong_passphrase`. The tar, the manifest and its `formatVersion` 2 do not change. An app without A4 refuses a format 3 file with `not_a_profile_file`. A changed salt or key check byte answers `wrong_passphrase`. The owner accepted format 3. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | An export writes one `.adprofile` file whose content starts with `manifest.json` and ends with `checksums.json`. | A test reads the decrypted tar entry order. | merged |
| D2 | A changed byte, a cut file or a reordered chunk fails the restore with `archive_damaged`, and a wrong key fails with `wrong_passphrase`. | Tests for each case. | merged |
| D3 | An export needs a passphrase of 12 characters or more. A backup opens on the same install with no prompt, and on another install with the recovery key. No file, log line or row holds the passphrase. | API tests, and a search of the data dir and the job rows for the test passphrase. | merged |
| D4 | No archive holds a left-out path of 2.5. Site storage, Cache Storage, history, bookmarks and extension data restore. | The left-out rules test and the round trip test. | merged |
| D5 | An export reads every cookie of a stopped profile into the archive and leaves the profile folder unchanged. A restore on another install drops the cookie and password files, removes `os_crypt`, queues every archived cookie for the first start, and reports the passwords that stayed behind. A restore on the same install keeps the files. | The another-install test, a same-install test, a read of a `Default/Network/Cookies` jar, and a hash of the profile folder before and after the cookie read. | merged |
| D6 | A restored profile launches with its archived device and preset configs when the target lacks them, and never with another device. A transferred device stays out of the device list and the random pool. | The device missing and preset missing tests. | merged |
| D7 | The preview lists the host fit shortfalls and the restore goes ahead. An archive from a newer engine major answers 422 `engine_too_old`. | A test with a host profile that lacks a GPU limit, and the engine test. | merged |
| D8 | A restored profile keeps its seeds and options. A free id stays. A taken id needs Replace or Keep both, and Replace makes a `before-restore` backup first. | The clash tests. | merged |
| D9 | Export and backup refuse a running profile with 409 `profile_running`. A launch during a job answers 409 `profile_busy` with the operation. A scheduled backup due during a run runs after the stop. | API tests with the fake engine. | merged |
| D10 | A restore writes the proxy, its password and the missing named secrets, keeps the target's existing secrets, and reuses or adds the script by the rules of 2.11. No lease travels. | A round trip test with each proxy source kind. | merged |
| D11 | A failure at any restore step leaves no profile row, no user-data-dir and no secret, and a failed Replace keeps the old profile. | Fault injection at each step of 2.12. | merged |
| D12 | An export reports byte progress through `GET /api/transfer-jobs/:id`. A preview from the first 8 MiB of the file shows the manifest summary. A clean stop marks the running jobs of its process `interrupted`. After an unclean stop, a running core marks the row `interrupted` within 60 seconds of its heartbeat going stale. | API tests, a stop during an export, and the recovery timer test. | merged |
| D13 | With scheduled backups on, each profile gets one backup per slot with two core instances on one database, the newest N stay, and an unchanged profile is skipped. | The schedule test with a fake clock. | merged |
| D14 | A manual export lands in the export folder under the profile name and date, and no `.partial` file stays after a failure. | An API test with a temp export folder and a forced write failure. | merged |
| D15 | A restored profile builds the same engine launch config as its source, except the user-data-dir path, and the launch carries no added switch. | A test compares the two launch configs. | merged |
| R1 | A generated 1 GiB profile exports and restores with peak RSS under 300 MB. | The large profile check, with the measured RSS and its date. | merged |
| R2 | The tile menu shows Export, Back up now and Backups, and the tile shows the busy chip with Launch disabled during a job. | A UI test. | merged |
| R3 | The export dialog, the import dialog with its preview, the backups dialog and the Settings Backups section match the boards of 2.17 in each drawn state. | UI tests for each state. | merged |
| R4 | A real-engine profile moved from a Linux host to a second Linux host stays signed in to the test account and keeps its CreepJS fingerprint id. | L1, with the date and both readings. Waits on `2026-11-23-host-signal-consistency.md` (A3). | proven |
| R5 | A real-engine profile moved from Linux to a Windows host stays signed in, and the reading records any tracked preference reset. | L2, with the date. | proven |
