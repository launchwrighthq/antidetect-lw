# Engine version updates

Date: 2026-11-22
Status: approved

The engine runs Chromium 141.0.7390.54. Chrome 141 reached stable on 2025-09-30. On 2026-11-22
the Chrome stable channel serves 158.0.8127.36, so every profile claims a Chrome that is 17
majors old. An old major is a signal by itself (engine spec D5 risk "The rebase burden"). The
rebase today is a manual list of steps in `engine/README.md`, and one host runs one engine
binary.

This spec delivers:

1. **A release routine.** A scheduled job sees a new Chrome stable version, syncs the tag,
   applies the patch series and the `integrate.py` hooks, and reports every conflict in one
   issue. After an agent or a person resolves the conflicts, CI builds, runs the checks and
   publishes the engine.
2. **Engines side by side.** One machine holds several engine versions in an engine store. The
   app lists them, and removes one only when no profile needs it.
3. **A Chrome version per profile.** A profile follows the latest engine or pins one major.
   Profile data moves forward only, with a snapshot to go back.
4. **One version per launch.** The user agent, the client hints and every other version field of
   a launch come from the engine that runs it, and a check proves the brand list against the
   real build.

## 1. Scope and current behavior

### 1.1 What the user asked

The agent offered a ranked list of common antidetect features that the app lacks. The owner
approved features 1 to 8, 10 and 11, declined 9 and deferred 12. Each approved feature gets its
own spec.

The approved row of this spec:

| # | Feature | What it is |
|---|---|---|
| 5 | Browser version updates | A routine to rebuild on each new Chrome release, plus several engine versions side by side |

Item 12 (signed installers, macOS app) is deferred. This spec publishes unsigned engine builds
and adds no signing step.

### 1.2 Acting accounts

| Actor | Use | Authorization |
|---|---|---|
| GitHub Actions in `launchwrighthq/antidetect-lw` | The watch job, the apply check, the Linux builds, the CI checks and the GitHub release. | The repository token of the workflow. The Ubicloud runner `ubicloud-standard-30` is already in use. |
| Google version services | `versionhistory.googleapis.com` and `chromiumdash.appspot.com`, read only, with no account. | None. The watch job sends no repository data. |
| Google Chrome stable package | The real Chrome for the brand measurement, installed on the CI runner from Google's Linux package. | None. |
| A Windows host and a macOS host | The Windows x64 and macOS arm64 builds as self-hosted GitHub runners. | The owner registers each runner (Q3). Until then, those targets build by hand. |
| A Linux host with the operator font store | The hardware check of each release. | The owner's go for each run (Q4). |
| Conflict resolver | An agent session or a person who edits `integrate.py` and `engine/overrides/` on the routine branch. | Normal repository write. The landing follows `lw-land`. |

### 1.3 Current implementation (local `main`)

| Area | Implemented | Gap |
|---|---|---|
| Pinned tag | `engine/build/CHROMIUM_TAG` holds `141.0.7390.54`. `engine/build/lib.sh` `ad_chromium_tag` reads it for every script. | One tag for the whole tree. Nothing watches Chrome releases. |
| Sync | `sync-chromium.sh` clones or fetches the tag and runs `gclient sync`. `SHALLOW=1` clones only the tag. | None for this spec. |
| Patch series | `apply-series.sh` applies the 16 patches of `engine/patches/series` with `git apply --index`. Each patch adds new files under `components/antidetect/`, so it applies onto any tag. | The patches rarely conflict. The real call-site edits are in `integrate.py`. |
| Call-site hooks | `engine/build/integrate.py` (4292 lines) edits Chromium files by text anchors (`insert_after`, `replace_once`). A missing or repeated anchor calls `fail()` and exits at once. | One run reports only the first broken anchor. A rebase across many majors needs one run per anchor. |
| CI build | `.github/workflows/engine-build.yml`, manual `workflow_dispatch`, targets `linux-x64`, `linux-arm64` and `android-arm64` on `ubicloud-standard-30`. It uploads `chrome-<target>.tar.gz` as a 7-day artifact. `verify-spoof.sh` runs on `linux-x64`. | No Windows or macOS job. No schedule. No release. Only one check runs in CI. |
| Windows and macOS builds | By hand on a Windows host and a macOS host. | Not in any workflow. |
| Engine checks | `verify-spoof.sh`, `verify-hide-extensions.sh`, `verify-mobile-viewport.sh`, `verify-geolocation.sh`, `verify-automation.sh` (private Xvfb or `--hidden`), `verify-hardware.sh` (47 catalog devices, needs the font store). | Run by hand. No check compares the brand list with real Google Chrome. |
| Engine selection | `ANTIDETECT_ENGINE_PATH` (`app/core/src/main.ts`) sets `CoreConfig.enginePath`. `createEngineHost` (`app/engine-host/src/engineHost.ts`) takes one `enginePath` for the life of the core. Unset runs the fake engine. | One engine per core. No version per profile. |
| Version constant | `DEFAULT_CHROMIUM_BASE_VERSION = "141.0.7390.54"` in `app/core/src/config.ts`. `ENGINE_CHROME_MAJOR` in `app/core/src/deviceCatalog.ts` derives from it. | A constant in code, not a fact read from the engine. |
| Device versions | `loadDeviceCatalog` renders every catalog device once at core start at `ENGINE_CHROME_MAJOR`. `boundDeviceConfig` (`app/core/src/launchDevice.ts`) launches the stored config of a device database row as it is. | A row of `devices.db` keeps the Chrome version it was generated with. A second engine major would get the wrong brands. |
| Release data | `packages/device-catalog/data/releases/chrome-141.json` (measured on BrowserStack and a local probe) and `chrome-152.json` (measured on phones 2026-11-19, desktop inferred). `data/src/antidetect_data/generator.py` computes the GREASE brand from the major. | No release file for 158. The 152 desktop values are inferred. |
| Host fit | `host_capabilities` keys a probe by engine path, mtime and size (hardware-leaks D9). | Already one probe per binary. Only one binary exists. |
| Settings | `GET /api/settings` returns `engineVersion` (`"0.0.0"`), `chromiumBaseVersion` and `updateChannel` (`stable` or `beta`). `app/ui/src/screens/Settings.tsx` shows them; the help says "Beta gets engine builds first." | No beta build exists. The channel setting has no effect. |
| Profile data version | Chromium writes the version that last opened a user-data-dir into the `Last Version` file at its root (`chrome/browser/downgrade/downgrade_manager.cc`). A profile that last ran on 141 holds `141.0.7390.54`. | The core never reads it. |

### 1.4 Related specs

This spec continues `docs/specs/2026-11-17-antidetect-browser.md` section 2.9 step 4 and D11.

| Earlier row | Change in this spec |
|---|---|
| Engine spec 2.3, "the database marks older-range profiles as needing a version bump, and the app offers the bump on next launch" | The release fields of every launch follow the engine (D14). No bump step exists. |
| Engine spec 2.9 step 4, "a scheduled rebase" | The release routine of D4 to D10. |
| Engine spec 2.10, "The app and the engine update together on a channel the user picks (stable or beta)" | The engine ships on its own, stable only (D1). The app keeps several engines (D11). The channel setting goes (D17). |
| Engine spec 2.9 step 5, "both signed" | Unsigned until item 12. |
| Device catalog spec D3, "ships Chrome 141 and Chrome 152" | Each published engine major adds its release file (D9). |
| Device catalog spec D7, render "at the major of `DEFAULT_CHROMIUM_BASE_VERSION`" | Render per launch at the major of the launch engine (D14). |
| Hardware-leaks spec D9 | Unchanged. Each installed engine gets its own probe (R2). |
| App spec D22, the Device and platform group | Gains the Chrome version row (D12). |

Sibling specs of 2026-11-22 that touch this one:

- `docs/specs/2026-11-22-profile-backup-transfer.md` owns the archive. A restore onto a machine
  whose engines are all older than the archived `Last Version` must refuse, by the rule of D13.
- `docs/specs/2026-11-22-team-sharing.md` owns profiles on several machines. A shared profile
  needs its engine major installed on each machine.
- `docs/specs/2026-11-22-automation-port.md` owns CDP access. `Browser.getVersion` then reports
  the real engine version, which D14 keeps equal to the claim.
- `docs/specs/2026-11-22-profile-extensions.md` owns user extensions. An extension stays in the
  user-data-dir and moves forward with it.

### 1.5 Exclusions

- The extended stable, beta, dev and canary channels.
- A pin to a point version. A profile pins a major, and the newest installed point of that major
  runs it.
- A downgrade of profile data to an older major. Only a snapshot restore goes back.
- Signed engine builds and notarization (item 12, deferred).
- An update check or a download from inside the app. The core makes no new network call.
- Installing an engine on any machine without the user's go.
- A change to the machine facts of a device file.
- The Android engine on a phone. `android-arm64` builds stay as they are.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | Track Chrome stable only (2.2). | Stable is the population that the catalog devices claim. Extended stable exists only on Windows and macOS, and runs an older major. | Stable plus extended stable: twice the rebases for a small population, and an odd major for a Linux or Android claim. |
| D2 | Build each new stable major within 7 days of its stable date. Build one point respin per major. Skip a major that a newer one replaces before its build (2.2). | Majors ship every 14 days. Real Chrome moves to a new major within days, so an older major soon reads as stale. | Every point release: about 3 builds per major for a change a page rarely reads. Majors only: the full version falls behind and security fixes wait. |
| D3 | The watch picks the newest version of a qualifying major that both the Linux and the Windows stable channels list (2.2). | The engine builds on Linux, and most desktop claims are Windows. A version on both channels is a real stable version for both. | The Linux channel alone: misses the Windows point. The Windows channel alone: lists early stable builds at 0.5 % rollout. |
| D4 | A scheduled workflow `engine-release-watch.yml` runs daily. It opens a branch and an issue per version, and runs the apply check (2.3). | One run per day finds a new major on its first day. The check costs about 20 minutes of runner time. | A person reading release notes: the step that slipped to 17 majors. |
| D5 | `integrate.py --report <file>` runs every edit and writes every failure as JSON (2.3). | A rebase across many majors breaks many anchors. One report lists them all for one resolve pass. | Keep the first-failure exit: one CI run per broken anchor. |
| D6 | An agent or a person resolves the conflicts on the routine branch. The routine never merges (2.3). | A broken anchor needs judgment about the new Chromium code. A wrong hook leaks a real value silently. | Auto-fuzzy anchors: a hook in the wrong function compiles and lies. |
| D7 | CI builds `linux-x64` and `linux-arm64` per version. `windows-x64` and `mac-arm64` build on self-hosted runners. `linux-x64` gates the release (2.4). | Hosted CI runners build Linux and run its checks. Chromium cannot build macOS on Linux. A Windows cross build needs a packaged Windows SDK. | Wait for every target: one slow host holds every machine on the old major. Hosted macOS runners: too little disk for a Chromium tree. |
| D8 | Publish needs every gating check green: the CI checks, the release check of D9 and the 47-device hardware check (2.4). | A new major can break a hook that still compiles. The checks are the only proof. | Publish after the compile: a broken spoof reaches profiles. |
| D9 | A release check compares three readings: real Google Chrome of the same major, the built engine with a rendered config, and the built engine with no config (2.5). | The brand list must match what the engine sends and what real Chrome sends. | Trust the formula of `generator.py`: Chromium can change the brand code in any major. |
| D10 | The build writes a draft GitHub release `engine-v<full version>`. Publish turns the draft final only when the built commit is on `origin/main` (2.6). | A published engine must come from reviewed code. | Publish from the branch: an unlanded hook edit ships. |
| D11 | Each machine keeps engines in `<dataDir>/engines/<full version>/` with an `engine.json` manifest. `tools/engine-install.sh` installs one. `ANTIDETECT_ENGINE_PATH` stays as one more engine (2.7). | Several majors on one machine, with no change to a working install. | One engine per core (today). Engines inside the app package: every app update would carry every major. |
| D12 | `profile_options.engine_major` is null for Latest or a major for a pin. Latest resolves at launch to the newest installed major (2.8). | The user asked for a per-profile version. Most profiles want the newest Chrome, and some must stay. | A pin to a full version: a point respin would then strand profiles. |
| D13 | A launch refuses an engine older than the profile's `Last Version`. The first launch on a newer major takes a snapshot of the user-data-dir first. A restore puts it back (2.9). | Chrome migrates profile data forward only. A downgrade on a desktop without enterprise policy is "Unsupported" and runs on data from a newer schema. | Let Chrome handle it: databases from a newer schema fail in ways a page can notice. No snapshot: a broken new engine strands the profile. |
| D14 | The release fields of a launch config come from the release file of the engine major. `chromeVersion` and every `fullVersionList` version come from the engine's own full version. An engine major with no release file is unusable (2.10). | A profile must never claim a Chrome version other than the engine that runs it. | Keep each stored config's version: a `devices.db` row would claim 141 on a 158 engine. |
| D15 | An engine stays while it is Latest, pinned, running, or the newest point of the previous major. Any other engine is removable, and only the user removes it (2.11). | A fallback major covers a broken new engine. The core deletes nothing by itself. | Remove engines automatically: a pin could lose its engine. Keep all: 376 MB per engine and 26 majors a year. |
| D16 | `engine.json` carries the stable date of the next major. An engine is behind stable 14 days after that date. The tile, the Settings list and the machine check show it (2.11). | The warning works offline. | Ask Google from the core: a new network call from the user's machine. |
| D17 | Settings lists the installed engines in place of the version rows and the update channel (2.12). | The channel has no effect, and one version row cannot describe several engines. | Keep the channel row: a setting that does nothing. |

### 2.2 Channel, cadence and cost (D1, D2, D3)

Chrome ships a major every 14 days, with longer gaps at the year end. The chromiumdash schedule
read on 2026-11-22 lists these stable dates:

| Major | Stable date |
|---|---|
| 153 | 2026-09-08 |
| 154 | 2026-09-22 |
| 155 | 2026-10-06 |
| 156 | 2026-10-20 |
| 157 | 2026-11-03 |
| 158 | 2026-11-17 |
| 159 | 2026-12-08 |
| 160 | 2027-01-05 |
| 161 | 2027-01-19 |

The older figure of a major about every 4 weeks no longer holds. The routine plans for about 26
majors a year.

Point releases follow inside a major. Linux stable listed 157.0.8103.38 on 2026-11-03,
157.0.8103.50 on 2026-11-09 and 157.0.8103.78 on 2026-11-11 (versionhistory API, read
2026-11-22). On 2026-11-19 the Windows stable releases list a serving fraction of 0.495 for
157.0.8103.79 and 0.2475 for 158.0.8127.36. Both majors were in wide use two days after the 158
stable date.

On 2026-11-22 the channels list these versions:

| Channel | Newest version |
|---|---|
| Linux stable | 158.0.8127.36 |
| Windows stable | 159.0.8154.13 (early stable, fraction 0.005), then 158.0.8127.37, 158.0.8127.36 |
| macOS stable | 159.0.8154.13, then 158.0.8127.37 |
| Android stable | 159.0.8154.18, then 158.0.8127.43 |
| Windows extended stable | 156.0.8078.108 |

The watch applies these rules:

1. A major qualifies when its chromiumdash `stable_date` has passed, and both the Linux and the
   Windows stable channels list a version of it.
2. The tag is the newest version of that major on both channels. On 2026-11-22 that gives
   158.0.8127.36.
3. A major build starts on the first day the major qualifies. The target is a published engine
   within 7 days of the stable date (Q1).
4. One point respin runs when the major is 7 days past its stable date and a newer common point
   exists. The respin uses the same branch steps. It usually has no conflict.
5. When a newer major qualifies before the older one publishes, the routine closes the older run
   as superseded and rebases to the newer one.

Build cost, measured on `ubicloud-standard-30` (30 vCPU, 120 GB RAM, 400 GB disk). The price is
$0.01875 a minute on the Ubicloud pricing page, read 2026-11-22.

| Target | Run | Date | Sync | Compile | Whole job | Cost |
|---|---|---|---|---|---|---|
| `linux-x64` release | one CI run | 2026-11-21 | 16 min 16 s | 1 h 14 min 29 s | 1 h 36 min | about $1.80 |
| `linux-arm64` | one CI run | 2026-11-21 | 27 min 36 s | 2 h 14 min 44 s | 2 h 44 min 39 s | about $3.09 |
| Apply check (sync, apply, `integrate.py --report`, `gn gen`) | estimate from the rows above | 2026-11-21 | 16 to 28 min | none | about 20 to 30 min | about $0.40 to $0.55 |

One version on both Linux targets costs about 4 h 21 min of runner time, about $4.90. Two builds
per major (D2) at 26 majors a year give about 52 versions, about $255 a year in runner time.
Failed runs and the Windows and macOS hosts are extra. Each CI build runs on a fresh runner with
no compile cache, so a point respin costs the same as a major.

### 2.3 The release routine (D4, D5, D6)

`.github/workflows/engine-release-watch.yml` runs at 06:00 UTC every day and on
`workflow_dispatch`. One concurrency group `engine-release-watch` holds one run at a time.

| Step | What happens | Output |
|---|---|---|
| 1. Detect | `engine/build/release_watch.py plan` reads the two version services and the git state. It prints a plan as JSON: `none`, `major <version>`, `respin <version>` or `supersede <old> <new>`. | The plan, in the job summary. |
| 2. Branch | For a new version, create the branch `engine-release/<version>` from `origin/main` with `engine/build/CHROMIUM_TAG` set to the version. An existing branch is reused. | One branch per version. |
| 3. Apply check | Shallow sync of the tag, `apply-series.sh`, `integrate.py --report`, `brand.py --check`, `gn-gen.sh linux-x64`. No compile. | `rebase-report.json`. |
| 4. Report | Open or update one issue titled `Engine release <version>`, label `engine-release`. The body holds the report table and the next step. | One issue per version. |
| 5. Build | When the branch head passes the apply check, dispatch `engine-build.yml` for each target at that commit (2.4). | Artifacts and check results. |

The planner reads only public endpoints:
`https://versionhistory.googleapis.com/v1/chrome/platforms/{linux,win}/channels/stable/versions`
and `https://chromiumdash.appspot.com/fetch_milestone_schedule`. A failed or malformed answer
fails the run with the endpoint named. It never falls back to a guess.

A second run on the same version finds the branch and the issue by name and updates them. It
opens no second branch, issue or build. A build already running for the same commit is not
dispatched again.

`integrate.py --report <file>` runs every edit. Each failure becomes one entry:

```json
{"file": "content/browser/renderer_host/render_process_host_impl.cc",
 "edit": "insert_after", "marker": "antidetect-device-config",
 "reason": "anchor not found", "anchor": "static const char* const kSwitchNames[] = {\n"}
```

The run exits 1 when any entry exists. Without `--report`, `integrate.py` keeps its first-failure
exit. `apply-series.sh` failures (a patch that `git apply` refuses) go in the same report under
`"edit": "patch"`.

The issue body holds:

- the version, its stable date and the previous engine version;
- one table row per report entry: file, edit, marker and reason;
- the compile error excerpt when step 5 failed;
- the brief for the resolver: sync the tag on a host with a Chromium tree, fix each anchor in
  `integrate.py` or the override in `engine/overrides/`, rerun `integrate.py --report` until it
  is empty, and push to the branch.

A push to the branch reruns steps 3 to 5 for that branch. The resolver lands the branch with
`lw-land` once the build and the checks pass (2.4). The routine never merges, never pushes to
`main` and never closes an issue that still has a failure.

The first run jumps from 141 to the newest major. Its report size is unknown until that run.
Later runs move one major at a time.

### 2.4 Builds and checks (D7, D8)

`engine-build.yml` gains a `version` input, a `windows-x64` and a `mac-arm64` job, and the check
jobs. A dispatch from the watch builds the release profile.

| Target | Runner | Gates the release |
|---|---|---|
| `linux-x64` | `ubicloud-standard-30` | yes |
| `linux-arm64` | `ubicloud-standard-30` | no, attaches when green |
| `windows-x64` | self-hosted label `antidetect-windows` | no, attaches when green |
| `mac-arm64` | self-hosted label `antidetect-mac` | no, attaches when green |
| `android-arm64` | `ubicloud-standard-30`, manual only | no |

A self-hosted job without a registered runner stays queued. The release then publishes without
that target, and the target attaches to the same release when its job turns green. A machine of
that OS keeps its older engine until then.

The checks of `linux-x64` run on the build runner after the compile. Each writes one line to
`checks.json` beside the artifact.

| Check | Runs on | Gating |
|---|---|---|
| `verify-spoof.sh` | CI runner, headless | yes |
| `verify-hide-extensions.sh` | CI runner | yes |
| `verify-mobile-viewport.sh` | CI runner | yes |
| `verify-geolocation.sh` | CI runner | yes |
| `verify-automation.sh` | CI runner, private Xvfb with openbox and a private session bus | yes |
| `verify-release.sh` (D9) | CI runner | yes |
| `verify-hardware.sh` with the 47 catalog ids | a host with the operator font store (Q4) | yes |

The hardware check runs on a staged copy of the candidate in a private display. It starts no
user profile and touches no user data. Its result file goes to
`engine/build/hardware-probe/results/<date>-<host>-<version>.txt` on the branch.

No check opens a window on a user desktop.

### 2.5 Brand and version validation (D9)

`engine/build/verify-release.sh <chrome> <major>` takes three readings on a local HTTP server
that echoes request headers.

| Reading | Source | What it records |
|---|---|---|
| A. Real Chrome | `google-chrome-stable` from Google's Linux package, installed on the CI runner the same day. Its major must equal `<major>`, or the check fails with both majors named. | `navigator.userAgent`, `userAgentData` low and high entropy values, `Sec-CH-UA`, `Sec-CH-UA-Full-Version-List`, the PDF plugin list. |
| B. Engine with a config | The built engine with the Linux catalog device rendered at `<major>` and the engine's full version. | The same fields, in the page, a dedicated worker, a service worker and the headers. |
| C. Engine with no config | The built engine with no `--antidetect-device-config`. | The stock brand list of the unbranded build. |

The check fails when any of these differ:

- the brand names, order and GREASE entry of A against the release file;
- every field of B against the release file and the engine's full version;
- the GREASE entry and its position in C against the release file;
- the major of `chrome --version` against `<major>`.

A release file for a new major comes from reading A. `release_watch.py draft-release <major>`
writes `packages/device-catalog/data/releases/chrome-<major>.json` on the branch. The Linux
values are measured. The Windows, macOS and Android user agent strings use the templates of the
previous release file with the new major, and the `source` field says so. The plugin lists copy
the previous release, also marked inferred. A resolver may replace inferred values with a
BrowserStack measurement. The `impersonate` field is `null` until curl_cffi names a target for
that major.

Reading A runs on the day the routine runs. On a later day the package may already be the next
major, and the check then fails by name. The resolver then reruns the measurement from a pinned
`google-chrome-stable` package of the right version.

### 2.6 Publish (D10)

The build job writes a draft GitHub release `engine-v<full version>` at the built commit. Each
green target adds:

- `antidetect-engine-<version>-<target>.tar.gz`, the output without `obj`, `gen` and `thinlto-cache`;
- one line in `SHA256SUMS`, in `sha256sum` format;
- `engine.json`, the manifest of 2.7.

`release_watch.py publish <version>` turns the draft final. It refuses when:

- the built commit is not an ancestor of `origin/main` (after `git fetch`);
- `checks.json` of `linux-x64` lacks a gating check or holds a failure;
- a `SHA256SUMS` line does not match its tarball.

Each refusal names the missing item. Publish runs on `workflow_dispatch` after the landing, or on
a schedule that tries each draft once a day. The release stays unsigned. `sign.sh` is not in the
path.

### 2.7 Engine store and install (D11)

The store is `<dataDir>/engines/`, or `ANTIDETECT_ENGINE_DIR` when set. Each engine sits in a
folder named by its full version.

`engine.json`:

| Field | Example | Meaning |
|---|---|---|
| `version` | `"158.0.8127.36"` | The Chromium tag. |
| `major` | `158` | The major. |
| `target` | `"linux-x64"` | The build target. |
| `binary` | `"chrome"` | The path of the binary inside the folder. |
| `sha256` | `"<64 hex characters>"` | The hash of the binary. |
| `commit` | `"<sha>"` | The repository commit of the build. |
| `stableDate` | `"2026-11-17"` | The stable date of this major. |
| `nextStableDate` | `"2026-12-08"` | The stable date of the next major (D16). |
| `checks` | `{"verify-spoof": "pass"}`, one key per gating check | The gating check results. |

`tools/engine-install.sh <version|latest> [--target <target>] [--data-dir <dir>]`:

1. Runs `gh release download engine-v<version>` into a temporary folder.
2. Checks the tarball against `SHA256SUMS`. A mismatch stops the install with both hashes.
3. Unpacks into `<store>/<version>.partial/`, then renames it to `<store>/<version>/`.
4. Calls `POST /api/engines/rescan` when a core answers on the given port.

The core scans the store at start and on rescan. A folder without a valid `engine.json`, or whose
binary hash differs, is listed as broken and never launched. `ANTIDETECT_ENGINE_PATH`, when set,
adds one engine with `source: "env"`. Its version comes from `<binary> --version`.

Within one major, only the newest point runs. An older point of the same major is listed as
replaced and becomes removable once no session runs on it.

The fake engine registers as engines of every major that has a release file (141 and 152 today)
when no real engine is installed. Tests then cover two majors with no Chromium build.

### 2.8 Per-profile engine version (D12)

`profile_options.engine_major INTEGER` is null for Latest, or a major for a pin.

| Mode | Launch resolves to | When the newest installed major changes |
|---|---|---|
| Latest | The newest installed major, at the newest point. | The next launch uses it. A running session keeps its engine. |
| Pinned 156 | The newest installed point of 156. | No change. |
| Pinned to a major that is not installed | Refused: HTTP 422 `engine_not_installed` names the major and the install command. | The pin holds until the user changes it. |

`PATCH /api/profiles/:id` takes `engineMajor: number | null`. It refuses a major that is not
installed (422) and a major older than the profile's `Last Version` (409 `engine_downgrade`). A
new profile and an ephemeral profile start on Latest.

The editor's Device and platform group gains a Chrome version row under the bound-device note.
The select holds Latest and each installed major. A major older than the profile's data is
disabled with the reason. Board: `editor-engine.svg`.

### 2.9 User data moves forward only (D13)

Chromium writes its version into `<user-data-dir>/Last Version` on each start. When the running
version is lower and no enterprise policy is set, `DowngradeManager` marks the start
"Unsupported" and runs on the newer data (`downgrade_manager.cc`, read 2026-11-22 in the local
tree at 141). The core therefore guards the downgrade itself.

At launch, the core reads `Last Version`:

| Case | Behavior |
|---|---|
| No file (never launched) | Any engine. |
| Engine version equal or higher in the same major | Launch. |
| Engine major higher | Take a snapshot, then launch. |
| Engine version lower | Refuse with HTTP 409 `engine_downgrade`, naming both versions. The user-data-dir is untouched. |

The snapshot copies the user-data-dir to `<dataDir>/engine-snapshots/<profile id>/<old version>/`.
It leaves out the cache folders `Cache`, `Code Cache`, `GPUCache`, `ShaderCache`,
`GrShaderCache`, `GraphiteDawnCache` and `DawnWebGPUCache`, at any depth. The copy finishes before
the engine starts, and a failed copy fails the launch with the path and the error. One snapshot
per profile exists. A newer snapshot replaces the older one. The core deletes a snapshot 30 days
after it was taken, at core start (Q2). Ephemeral profiles take no snapshot.

`POST /api/profiles/:id/engine-snapshot/restore` stops nothing by itself. It refuses while the
profile runs. It moves the current user-data-dir to the snapshot folder name with the suffix
`.replaced`, moves the snapshot in, and pins the profile to the snapshot's major. The response
names both paths. The `.replaced` copy follows the same 30-day rule.

The snapshot sits beside the user-data-dir on the same disk, with the same file modes. It is not
an export, so the export encryption of `app/profiles/src/crypto.ts` does not apply.

### 2.10 One version per launch (D14)

`boundDeviceConfig` gains the launch engine. After the preset or the device row and before the
Advanced overrides, it applies the release of the engine:

| Field | Value |
|---|---|
| `chromeVersion` | The engine's full version. |
| `navigator.userAgent` | The release file's `userAgent` for the device platform. |
| `navigator.appVersion` | That user agent without `Mozilla/`. |
| `navigator.userAgentData.brands` | The release file's `brands`. |
| `navigator.userAgentData.fullVersionList` | The release file's list, with each Chrome and Chromium entry set to the engine's full version. The GREASE entry stays as the file has it. |
| `plugins`, `mimeTypes` | The release file's lists for the device class. |
| `tls.templateId` | `chrome-<major>-<os>-<arch>`, by the catalog rule. |

The rule holds for catalog devices, hardware presets and every `devices.db` row. The catalog
render of device catalog D4 stays the same. The core renders at launch, not at start. The device
list shows the major of the newest installed engine.

The core refuses to register an engine whose major has no release file. Settings lists it as
"No device data for Chrome <major>". No profile launches on it.

`probeIdentityReader` (the proxy check identity) resolves the same engine, so the proxy check
sends the same user agent as the launch.

### 2.11 Retention and staleness (D15, D16)

An engine is kept while any of these holds:

- it is the newest installed major (Latest);
- a profile pins its major;
- a session runs on it;
- it is the newest point of the major just below Latest.

Any other engine is removable. `DELETE /api/engines/:version` removes the folder. It refuses with
409 `engine_in_use` while a rule above holds, and names the rule. The core never removes an
engine by itself. One `linux-x64` release engine took 376 MB on 2026-11-22. Two installs per major without removal would add about
19.6 GB a year.

An engine is behind stable when today is more than 14 days after its `nextStableDate`. The
engine machine check (`GET /api/machine-checks`, id `engine`) reports it for the Latest engine. The
tile shows a `behind stable` chip when the engine of the next launch is behind. Settings shows the
chip on each engine row.

### 2.12 Screens (D17, R1)

| Today | Target |
|---|---|
| Settings today: engine version 0.0.0, Chromium base, update channel. | ![Settings target: the installed engines list](assets/2026-11-22-engine-version-updates/settings-engines.svg) |

| Today | Target |
|---|---|
| Editor today: Device and platform without a version row. | ![Editor target: Chrome version row, open list, pin moved up, snapshot](assets/2026-11-22-engine-version-updates/editor-engine.svg) |

| Today | Target |
|---|---|
| Home today: three idle tiles on Chrome 141. | ![Tile target: pinned and behind stable, and the refused launch](assets/2026-11-22-engine-version-updates/tile-engine.svg) |

The repository keeps no capture of the shipped or the built screens. The boards come from
`docs/specs/assets/2026-11-22-engine-version-updates-boards.py`.

| Element | Component |
|---|---|
| Engine list rows | `SettingRow` in `SettingList` (`app/ui/src/ui/layout.tsx`). |
| `latest`, `pinned`, `behind stable` | The kit `.chip` with tones `ok`, `neutral` and `warn`. |
| Remove, Restore | `Button` size `sm`. |
| Chrome version select | A native `select` in a `SettingRow`, as the update channel row uses today. A disabled `option` carries the reason in its label. |
| Forward-only note | The kit `.banner` (warn tone). |
| Refused launch | The existing `Toasts` with the danger banner. |
| Tile subtitle | The existing subtitle of `ProfileTile.tsx`, which already prints `Chrome {chromeVersion}`. |

No new component is needed.

### 2.13 API and data changes

| Surface | Change |
|---|---|
| `GET /api/engines` | New. Each engine: `version`, `major`, `target`, `source` (`store` or `env`), `state` (`latest`, `pinned`, `fallback`, `replaced`, `removable`, `broken`, `no-device-data`), `profilesPinned`, `profilesOnLatest`, `running`, `behindStable`, `installedAt`. |
| `POST /api/engines/rescan` | New. Rescans the store. |
| `DELETE /api/engines/:version` | New. 409 `engine_in_use` with the rule. |
| `PATCH /api/profiles/:id` | Takes `engineMajor`. 422 `engine_not_installed`, 409 `engine_downgrade`. |
| `POST /api/profiles/:id/launch` | 409 `engine_downgrade`, 422 `engine_not_installed`. The session gains `engineVersion`. |
| `POST /api/profiles/:id/engine-snapshot/restore` | New. |
| `GET /api/profiles`, `GET /api/profiles/:id` | `device.chromeVersion` is the major of the next launch. New `engine`: `mode` (`latest` or `pinned`), `major`, `behindStable`, `dataVersion` (from `Last Version`), `snapshot` (`version`, `takenAt`) or null. |
| `GET /api/settings` | `chromiumBaseVersion` is the Latest engine version. `updateChannel` goes, and `PATCH` ignores it. |
| `profile_options` | New column `engine_major INTEGER`, null by default. `addMissingColumns` adds it. |
| `app/engine-host` | `EngineLaunchOptions` gains `enginePath`. `createEngineHost` no longer takes one path for its life. |
| `app/core/src/config.ts` | `DEFAULT_CHROMIUM_BASE_VERSION` goes. The core reads versions from the store. |

### 2.14 Detection safety

The feature changes which binary runs. It adds no switch, no extension, no DevTools port and no
`navigator.webdriver` change. `buildRealEngineCommand` gets the same switch list for every engine
(R3).

The version claim now always equals the engine version, so a page that tests a feature added in
a newer major reads the same answer as the claimed Chrome. Before this spec, a `devices.db` row
could claim a version the engine was not.

A pinned old major stays detectable as old. The `behind stable` chip tells the user, and the
choice stays with the user.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. `addMissingColumns` adds `profile_options.engine_major`. Every existing profile starts on
   Latest. The migration drops nothing.
2. A core with `ANTIDETECT_ENGINE_PATH` and an empty store behaves as today. That engine is
   Latest, and every profile launches on it.
3. `ANTIDETECT_ENGINE_DIR` is new and optional. The README env table names it.
4. Installing a newer engine moves every Latest profile forward at its next launch, with a
   snapshot. A user who wants a profile to stay pins it first. The install never runs
   without the user's go.
5. The migration never moves, copies or deletes a user-data-dir, and never deletes an engine.

### 3.2 Documentation

- `engine/README.md` section "Rebase cadence (D11)" describes the routine, the report and the
  resolve steps.
- `engine/build/README.md` lists `release_watch.py`, `verify-release.sh` and
  `integrate.py --report`.
- `README.md` env table: `ANTIDETECT_ENGINE_DIR`, and `ANTIDETECT_ENGINE_PATH` as one more engine.
- `docs/architecture.md`: the engine store and the per-launch engine.
- `packages/device-catalog/README.md`: a release file per published major, with its source rule.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Planner, new major | Recorded answers of 2026-11-22 give `major 158.0.8127.36`. |
| Planner, early stable | A version listed on Windows only (159.0.8154.13) is not picked. |
| Planner, superseded | 158 unpublished and 159 qualifying gives `supersede`. |
| Planner, respin | 7 days after the stable date with a newer common point gives `respin`. |
| Planner, endpoint down | A 500 answer fails the run and names the endpoint. |
| Watch idempotent | A second dry run on the same version reports the existing branch and issue, and plans no new build. |
| Report mode | A fixture tree with two anchors removed gives two entries and exit 1. A clean fixture gives exit 0. |
| Publish refusals | A temporary repository with an unlanded commit, a missing check and a bad checksum gives three named refusals. |
| Store scan | A temporary store with engines 141 and 152 (fake) and a broken folder lists two usable engines and one broken. |
| Install checksum | A tarball with a wrong `SHA256SUMS` line stops the install and leaves no folder. |
| Latest and pin | With 141 and 152, a Latest profile launches on 152, and a profile pinned to 141 on 141. `readFingerprint` shows the brands of each release file. |
| Downgrade guard | `Last Version` 152.0.7977.54 and a 141 pin give 409 `engine_downgrade`. The folder is unchanged. |
| Snapshot | A first launch from 141 data on 152 leaves a snapshot without the cache folders, then launches. |
| Restore | Restore swaps the folders and pins 141. It refuses while the profile runs. |
| Remove | `DELETE` of a pinned engine gives 409 with the rule. A removable engine is deleted. |
| Behind stable | A clock 15 days after `nextStableDate` sets the chip and the machine check. 13 days does not. |
| No release file | An engine of major 150 (no file) is listed `no-device-data` and never launches. |
| Same switches | `buildRealEngineCommand` for two engine paths gives equal switch lists. |
| UI | Settings renders the engine list and no update channel. The editor select disables an older major. The tile prints the major and `pinned`. |

The gate `bash tools/verify.sh` runs these. `python3 .claude/agent-harness/bin/ah spec render
docs/specs/2026-11-22-engine-version-updates.md` checks this document.

### 3.4 Live qualification

- **L1. First routine release.** The watch runs on the newest stable major, the resolver clears
  the report, `linux-x64` builds and passes every gating check, and the release publishes. The
  evidence is the run ids, `checks.json` and the release page. The hardware check needs the owner's go.
- **L2. A profile on the new engine.** With the owner's go, the engine installs on a test host.
  One new test profile launches on Latest. A header echo page and
  `navigator.userAgentData.getHighEntropyValues` read the release file brands and the engine's
  full version. A snapshot of its 141 data exists.
- **L3. Second major.** The next major after L1 publishes within 7 days of its stable date, with
  the dates in the issue.

A live case is not permission to use a real account or to touch a user profile.

### 3.5 Risks

- **The first rebase is 17 majors.** Many anchors and override units will break at once. The
  report lists them all, and a resolver can spread the work over several pushes. Later runs move
  one major.
- **Resolver capacity.** Two runs a month need a resolver each time. A missed run leaves the
  engine behind, and the chip and the machine check make that visible.
- **A hook in the wrong place.** A resolved anchor can compile in the wrong function. The gating
  checks read each surface from a page, which catches a hook that does nothing.
- **Real Chrome drift on the runner.** Reading A needs Chrome of the same major. The check fails
  by name when the package has moved on (2.5).
- **Self-hosted runners on shared hosts.** A Windows or macOS runner host can run other work. A Chromium
  build there takes hours and much disk. Windows and macOS do not gate the release.
- **Snapshot disk use.** A snapshot can be large for a long-lived profile. Caches are left out,
  and the 30-day rule removes it.
- **Security of a pinned major.** A pinned old major keeps its known security bugs. The chip shows
  the age, and Latest is the default.
- **Point gap on other platforms.** The tag is a Linux and Windows version. macOS and Android
  points can differ by a few builds. The reduced user agent shows only the major, and only the
  high entropy full version shows the point.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Is 7 days after the stable date the right target for a published major? | 7 days. |
| Q2 | How long does a snapshot stay? | 30 days, one per profile. |
| Q3 | May the routine register self-hosted GitHub runners on a Windows host and a macOS host? | No. Windows and macOS build by hand and attach to the release. |
| Q4 | May the routine run the hardware check on the font store host for each release without asking? | No. Each run asks the owner. |
| Q5 | Should existing profiles start on Latest, or pinned to 141? | Latest, so the first install moves them forward with a snapshot. |
| Q6 | Should the watch also open the respin build for a point release that Google marks as a security fix, sooner than 7 days? | No. One respin per major at day 7. |


### Real-engine readings, 2026-11-23

Engine: a component build of Chromium 141.0.7390.54 from main plus the engine-lane fixes, built on a Linux host. Every run used a private Xvfb, a private `kwin_wayland --virtual` or new headless.

`verify-release.sh <chrome> 141` against Google Chrome 149.0.7827.196: readings B (engine with
the Linux device) and C (no device config) match `data/releases/chrome-141.json` in the page, both
workers and the `User-Agent`, `Sec-CH-UA` and `Sec-CH-UA-Full-Version-List` headers. Reading A
gives 4 mismatches, all from the installed Chrome being major 149, which 2.5 names as a failure by
design. D7 needs a CI run of the build workflow on a branch and waits for the user with L1.

### Real-engine readings, 2026-12-11

Engine: Chromium 159.0.8154.58, the newest 159 point on both the Linux and the Windows stable
channels that day. The release profile of `linux-x64` built on `ubicloud-standard-30` from the branch of this
spec, after the merge of `main` with the Google services switch and the host signal hooks. The compile took 58 min 30 s. The
build attached to the draft release `engine-v159.0.8154.58`, and its `checks.json` holds 6 passes.

The checks ran on a Linux host, headless or in a private Xvfb. The hardware, CDP port, WebRTC and
user extension rows read that draft binary. The other rows read an earlier CI build of the same
branch, and the same 6 checks pass in CI on the draft binary.

| Check | Result |
|---|---|
| `verify-release.sh <chrome> 159` against Google Chrome 159.0.8154.58 | A, B and C match `chrome-159.json` |
| `verify-hardware.sh`, 48 catalog devices headless, 5 spec devices headful | 48 of 48 PASS, 8 with accepted rows (the 159 result file under `engine/build/hardware-probe/results/`) |
| `verify-automation.sh` | 79 PASS, 4 SKIP (they need `--headful` or `--hidden`) |
| `verify-cdp-port.sh` | 15 of 15 PASS |
| `verify-spoof.sh`, `verify-hide-extensions.sh`, `verify-mobile-viewport.sh`, `verify-geolocation.sh`, `verify-webrtc-policy.sh`, `verify-user-extensions.sh` | PASS |

The `mac-arm64` and `windows-x64` builds ran on a macOS host and a Windows host:

| Target | Build | Checks |
|---|---|---|
| `mac-arm64` | A macOS host, `mac_deployment_target` 13.0 | Every hardware row passes headless. `verify_automation_mac.py` passes headless. |
| `windows-x64` | A Windows host | Every hardware row passes headless, and a `speak()` row can need a rerun. `verify_automation_win.py` passes, with `touch_profile` passing only alone. |

Chromium 159 routes Windows font lookups through FontDataService, which skips the claimed font set
of the DirectWrite proxy. The Windows hooks turn FontDataService off and start the proxy in a
sandboxed renderer, as 141 did.

Chromium 159 turns on `kStaticStorageQuota`. On a volume of 10 GiB or more, every quota API then
reports usage plus 10 GiB, so a claimed volume no longer shows in the quota. The hardware check
follows that rule from major 159 on.

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: every open question of section 3 takes its default as the answer, and the build starts. |
| A2 | The owner decided: no daily job runs in GitHub until a switch turns it on, and a release starts from a manual command. A scheduled run of `engine-release-watch.yml` and `engine-release-publish.yml` does no work while the repository variable `ENGINE_RELEASE_SCHEDULE` is not `on`. The variable stays unset. A manual `workflow_dispatch` run and a push to an `engine-release/` branch still run. This narrows D4: the daily trigger exists but is off. |
| A3 | The owner decided: the L1 hardware check and the L2 engine install run on a test host that holds no user profile. The first real release of L1 starts from a manual command (A2). |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | The watch considers stable channel versions only. | A planner test with extended stable and early stable answers picks neither. | merged |
| D2 | The watch plans a major build on the first day a major qualifies, one respin per major, and a supersede when a newer major qualifies first. | Planner tests for the major, respin and supersede cases with recorded answers. | merged |
| D3 | The picked tag is the newest version of the major listed on both the Linux and the Windows stable channels. | The planner on the recorded answers of 2026-11-22 picks 158.0.8127.36. | merged |
| D4 | The watch opens one branch and one issue per version, and a rerun updates them with no second branch, issue or build. | A dry-run test twice on the same version. The workflow holds the schedule, gated by A2, and one concurrency group. | merged |
| A2 | A scheduled run of the watch or the publish workflow does no work while `ENGINE_RELEASE_SCHEDULE` is not `on`. A manual run still works. | `engine/build/tests/test_workflow_rules.py` `ScheduleSwitchTest` finds the gate on the first job of both workflows. The repository has no `ENGINE_RELEASE_SCHEDULE` variable. | merged |
| D5 | `integrate.py --report` lists every failing edit of one run as JSON and exits 1, and exits 0 on a clean tree. | The fixture test with two removed anchors and a clean fixture. | merged |
| D6 | The issue body holds every report entry and the resolve brief, and no workflow step merges or pushes to `main`. | A test renders the body from a fixture report. A review of the workflow files finds no merge or push to `main`. | merged |
| D7 | One dispatch builds every target at the branch commit, and a green `linux-x64` is enough to publish. | The workflow on a branch run shows the target jobs. The publish test passes with only `linux-x64` present. | merged |
| D8 | Publish refuses a release whose `linux-x64` checks lack a gating check or hold a failure. | The publish test with a missing hardware result and with one failure. | merged |
| D9 | The release check fails on a brand, order, GREASE or version mismatch between real Chrome, the engine and the release file. | A comparator test with recorded readings: equal passes, each altered field fails by name. | merged |
| D10 | A release stays a draft until its commit is on `origin/main` and every tarball matches `SHA256SUMS`. | The publish test in a temporary repository. | merged |
| D11 | The core lists every engine of the store and the env engine, and the install script refuses a wrong checksum. | The store scan test and the install checksum test. | merged |
| D12 | A Latest profile launches on the newest installed major, a pinned profile on its major, and a running session keeps its engine. | Core tests with fake engines 141 and 152. | merged |
| D13 | A launch on an engine older than `Last Version` is refused with both versions and no change to the data; the first launch on a newer major takes a snapshot without caches; restore swaps back and pins the old major. | The downgrade, snapshot and restore core tests. | merged |
| D14 | Every launch config carries the release fields of the engine major and the engine's full version, for catalog devices, presets and `devices.db` rows, and an engine major with no release file never launches. | Core tests read `readFingerprint` on fake engines 141 and 152 for each device source, and the no-release-file test. | merged |
| D15 | An engine that is Latest, pinned, running or the fallback cannot be removed, and a removable one can. | The remove API tests. | merged |
| D16 | The behind-stable chip and machine check appear 14 days after the manifest's next stable date, with no network call. | The clock test at 13 and 15 days. | merged |
| D17 | Settings lists the installed engines with their states and has no update channel. | A UI test. | merged |
| R1 | The tile subtitle names the Chrome major of the next launch and says when the profile pins it. | A UI test. | merged |
| R2 | Each installed engine gets its own host capability probe. | A core test with two engine paths records two probes. | merged |
| R3 | Every engine launches with the same switch list apart from the binary path. | The same-switches test. | merged |
| R4 | The documents of 3.2 describe the routine, the store and the new env key. | A review finds each named section. | merged |
| R5 | A core with only `ANTIDETECT_ENGINE_PATH` and an existing database launches every profile as before. | A core test on a database copied from the current schema. | merged |
| R6 | The gate passes. | `bash tools/verify.sh` exits 0. | merged |
| L1 | The routine publishes a release for the newest stable major with every `linux-x64` gating check green. | The run ids, `checks.json` and the release page. | deployed |
| L2 | A test profile on the test host of A3 on the new engine sends the release file brands and the engine's full version. | The header echo reading and the high entropy values, with the date. | proven |
| L3 | The major after L1 publishes within 7 days of its stable date. | The stable date and the release date in the issue. | deployed |
