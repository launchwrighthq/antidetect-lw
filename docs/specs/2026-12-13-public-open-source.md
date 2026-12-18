# Public open-source release as Antidetect LW

Date: 2026-12-13
Status: approved

The repository is private under the previous owner account. No other project can install the
browser as a dependency, because the clients exist only as vendored files and the releases are
private. This spec delivers:

1. **A public repository.** `launchwrighthq/antidetect-lw` holds one root commit of a scrubbed tree
   under the MIT license. All later work happens there.
2. **One public name.** The app, packages, images and folders are "Antidetect LW". An existing
   install keeps its profiles.
3. **A dependency for other projects.** A project installs a client package, downloads the engine,
   the fonts and the core with one command, and starts them from code or as a container.

## 1. Scope and current behavior

### 1.1 What the user asked

The repository moves to the `launchwrighthq` organization as a public open-source repository. Its
first commit holds an audited tree with no personal data. Another project, for example a worker,
installs the browser as a dependency: it downloads the builds and the client.

The decisions of the user are amendments A1 to A11.

### 1.2 Acting accounts

| Account | Role |
|---|---|
| The owner account of `launchwrighthq` | Author of the root commit (2.2) and pusher of `launchwrighthq/antidetect-lw` (A9). |
| The previous owner account | Owner of the previous private repository until the switch. |
| PyPI and npm accounts of launchwrighthq | Publish the packages. They need registry setup by the user (Q1). |

### 1.3 Current implementation (before the release)

| Area | Implemented | Gap |
|---|---|---|
| Name | The app, 231 source files, the `tauri.conf.json` identifier and the data folder use the old names of the 2.3 table. | No public name. |
| License | None. | The code is not open source. |
| Google key | CI bakes it from the Actions secret `GOOGLE_API_KEY`. `engine/build/gn-gen.sh` reads the environment or a local key file. | The key is not in the repository (A5). |
| Fonts | The font store is pinned by `engine/fonts/STORE_COMMIT` and has no public copy. | No public download. |
| Clients | Python `antidetect-client-python` 0.7.0 and Node `antidetect-client-node` 0.2.0 exist as vendored files only. | Not on PyPI or npm. No engine download. No launch call. |
| Core | Runs from source with tsx, or inside the one-file installers. | No standalone core download. |
| Images | `antidetect-daemon` and `antidetect-team-server` in the GHCR namespace of the previous owner account, private. | Not public. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| `2026-12-06-one-file-installer.md` | The installers get the new name and the new data folder (D3). |
| `2026-11-22-engine-version-updates.md` D7 | Engine releases move to the public repository. The Google key comes from the committed config (D5). |
| `2026-12-05` client language specs | The clients publish to PyPI and npm under new names (D7). |

### 1.5 Exclusions

- The private repository's history is not published. It stays private and read-only after the switch.
- No code signing and no notarization.
- No change to fingerprint behavior.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | The public repository starts from one root commit of the scrubbed tree (2.2). | User decision A1. | A transfer or a filter-repo rewrite: either one carries the old identities and hits. |
| D2 | The public name is "Antidetect LW" in the app, packages, images, folders and docs (2.3). | User decision A2. | Keeping the old name. |
| D3 | The data folder is `~/.antidetect-lw`. On first start the core moves `~/.antidetect-vp` there when the new folder is absent (2.3). | Existing installs keep their profiles. | A clean start, which loses profiles. |
| D4 | The license is MIT. Chromium's BSD notice stays on the engine patches (A3). | User decision. | Apache-2.0, AGPL. |
| D5 | The Google API key is a committed config file that every build bakes (2.4). The Actions secret is deleted. | User decision A5. | Bring-your-own key. |
| D6 | The font store ships as release assets of the public repository, the same fonts as today (2.5). | User decision A4. Release assets keep clones small. | Fonts in the git tree. Open fonts only. |
| D7 | Packages: PyPI `antidetect-lw` (Python client) and `antidetect-lw-device-catalog`; npm `@launchwrighthq/antidetect-lw` (Node client) and `@launchwrighthq/antidetect-lw-device-catalog`; images `ghcr.io/launchwrighthq/antidetect-lw-daemon` and `antidetect-lw-team-server` (2.6). | The names are free on 2026-12-12. | The old names. |
| D8 | Each client has an `install` command and a `launch` call (2.7). | Other projects install the browser like Playwright (1.1). | A manual download. |
| D9 | Device readings from the operator's machines keep every value under neutral labels (2.8). | User decision A6. | Dropping them. |
| D10 | Specs, docs, the agent harness and agent rules stay in the tree, scrubbed (A7). | Work continues in the public repo (A8). | Leaving them out. |
| D11 | The repository is public only after a clean audit and the user's word in that turn (2.9). | The publish-audit rule. | Publishing on a green build. |
| D12 | The agent token prefix `avp_` stays. | Issued tokens and the team server wire format use it. A rename breaks every issued token. | A new prefix, which breaks existing tokens. |
| D13 | The owner accepts four kinds of reader findings, and the scrub leaves them as they are. They are the Google key file (D5), the device readings and hardware values of the operator machines under neutral labels with their raw captures and the host test fixture (D9), the vendor fonts (D6), and the old-name markers in the migration code (D3, D12). | User decision A10. | Removing them, which breaks the build, the catalog, the font store or the migration. |
| D14 | Time zones in samples, fixtures and readings are neutral (`UTC`). Languages stay as measured: navigator languages, `Accept-Language`, the default voice and the voice lists. | User decision A11. | Neutral languages, which change measured values. |

### 2.2 The export (D1)

1. The scrubbed tree is committed on `main` of this repository and passes the gate.
2. `git archive` exports it. `audit.py` exits 0 on the export, with the allow list of 2.9.
3. A fresh agent reads every file and answers SAFE.
4. A new folder gets one root commit, author the owner account of `launchwrighthq` with its GitHub noreply mail,
   `TZ=UTC`, no signature.
5. `launchwrighthq/antidetect-lw` is created private and receives that commit.

### 2.3 Name and data folder (D2, D3)

| Old | New |
|---|---|
| Antidetect VP | Antidetect LW |
| The previous `tauri.conf.json` identifier | `com.launchwright.antidetect` |
| `~/.antidetect-vp` | `~/.antidetect-lw` |
| `antidetect-vp-shell`, `antidetect-vp.service` | `antidetect-lw-shell`, `antidetect-lw.service` |
| `antidetect-client-python`, `antidetect-client-node` | `antidetect-lw`, `@launchwrighthq/antidetect-lw` |

The workspace packages keep the internal scope `@antidetect/*`. The folder move runs once, before
the databases open. It refuses to move when both folders exist, and logs which one it uses.

### 2.4 Google key (D5)

`engine/args/google-api-key` holds the key. `gn-gen.sh` reads it when the environment sets no key.
The engine-build workflow reads the same file. The publish audit and gitleaks allow this one file
by path and value.

### 2.5 Fonts (D6)

`tools/font-store.py` packs the store into parts under 2 GB. A release `fonts-<STORE_COMMIT>`
holds the parts and `SHA256SUMS`. The installers and the client `install` command download them.

### 2.6 Releases and packages (D7)

| Workflow | Output |
|---|---|
| engine-build | The engine release `engine-v<version>` per target, as today, in the public repo. |
| core-bundle | The release `core-v<version>` with `SHA256SUMS` and one `antidetect-lw-core-<version>-<platform>.tar.gz` per platform (`linux-x64`, `mac-arm64`, `windows-x64`). Each holds the core, the UI build and a pinned Node runtime. |
| clients-release | The two clients and the device catalog to PyPI and npm, by trusted publishing. |
| images | The daemon and team server images to GHCR, public. |

The workflows need these settings in the GitHub organization `launchwrighthq`.

| Setting | Used by |
|---|---|
| Self-hosted runners with the labels `antidetect-windows` and `antidetect-mac` | The Windows and Mac jobs of engine-build. |
| The Ubicloud GitHub app, installed on the organization | The `ubicloud-standard-2` and `ubicloud-standard-30` jobs of engine-build, engine-release-watch, engine-release-publish and app-build. |
| The GitHub environments `pypi` and `npm` | The publish jobs of clients-release, for trusted publishing. |
| GHCR package visibility, set to public after the first push | The images of the images workflow. A new GHCR package starts private. |

### 2.7 Client install and launch (D8)

| Call | Behavior |
|---|---|
| `antidetect-lw install` (Python and Node) | Downloads the engine, the font parts and the core bundle for the platform into a cache folder, checks SHA256SUMS, and prints the paths. A second run downloads nothing. |
| `launch()` | Starts the core from the cache with the cached engine on a free port, waits for health, and returns a connected client. Closing the client stops the core. |
| Sidecar | A worker runs the daemon image and connects with `Client(base_url)`. |

### 2.8 Device readings (D9)

Host and machine names in `packages/device-catalog` become labels of the form
`<os>-<form>-<gpu>`, for example `linux-laptop-arc`. File names and lock entries change with them.
Every measured value stays.

### 2.9 Audit and publication (D11)

The allow list holds the Google key file and the fake keys of test fixtures, each by path and
value. It also holds public version strings, SVG path numbers and RFC 5737 addresses, each by
exact value. Step order: export, script audit, fresh-agent read, private push, fresh clone, both
audits again, stamp, report, public on the user's word.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. The data folder move of 2.3 runs on the first start of the renamed core.
2. Installed services switch to the new unit name. The installer stops and removes the old unit.
3. The migration never deletes the old data folder of 2.3 when the move fails.

### 3.2 Documentation

README for users (install, client, worker example), LICENSE, CONTRIBUTING, and the scrubbed specs.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Gate | `bash tools/verify.sh` exits 0. |
| Script audit | `audit.py` exits 0 on the export and on the history of the new repo. |
| Agent read | A fresh agent answers SAFE on the export and on the fresh clone. |
| Folder move | A core started with only the old data folder of 2.3 ends with `~/.antidetect-lw` and the same profiles. |
| Install | A clean cache run of `install` downloads and verifies all parts. A second run downloads nothing. |
| Launch | `launch()` returns a client whose health is ok, and a profile starts and stops. |

### 3.4 Live qualification

- **L1. Fresh worker.** A new project installs the Python client from PyPI, runs `install`, and
  starts one profile with `launch()`.

### 3.5 Risks

- **Font takedown.** The Windows and Mac fonts carry vendor licenses. A takedown removes the
  release assets. The repo stays up because the fonts are not in git.
- **Key scanning.** GitHub scans public repos for Google keys and may report the key to Google.
- **Detection.** Public patches show anti-bot vendors what the engine changes.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Who sets up trusted publishing on PyPI and npm for launchwrighthq? | The workflows are built. Publishing waits. |

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: the public history is one new root commit. |
| A2 | The owner decided: the public name is "Antidetect LW". |
| A3 | The owner decided: the license is MIT. |
| A4 | The owner decided: the font store ships the same fonts as the private build. |
| A5 | The owner decided: the Google key is part of the repository. |
| A6 | The owner decided: device readings get neutral labels and keep every value. |
| A7 | The owner decided: specs, the harness and the agent rules stay in the tree, scrubbed. |
| A8 | The owner decided: all later work happens in the public repository. |
| A9 | The owner decided: the root commit and the pushes go under the owner account of `launchwrighthq`. |
| A10 | The owner decided: the four kinds of reader findings in D13 stay as they are. |
| A11 | The owner decided: time zones become neutral, and languages stay as measured. |
| A12 | The owner decided: the private repository is deleted, not archived. Work moves to a new checkout, cloned from the public repository. The private history never reaches the public repository. This supersedes the archive in R15. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| R1 | No source file, test, doc or spec names the operator's people, machines, hosts, private networks, accounts or private projects. | `audit.py` exits 0 on the export with only the 2.9 allow list, and a fresh agent answers SAFE. | merged |
| R2 | The app, packages, images, units and folders use the name Antidetect LW (2.3). | A search for the old names of the 2.3 table and for the previous owner account finds nothing outside the folder move code, its test, the markers of D12 and this spec. | merged |
| R3 | A core that finds only the old data folder of 2.3 moves it to `~/.antidetect-lw` and keeps every profile. | The folder move test passes in the gate. | merged |
| R4 | LICENSE holds the MIT text, and the engine patches keep Chromium's notice. | LICENSE exists, and the patch folder holds the Chromium notice. | merged |
| R5 | Every build bakes the committed Google key, and the Actions secret is gone. | gn-gen reads `engine/args/google-api-key`; `gh secret list` lacks `GOOGLE_API_KEY`. | merged |
| R6 | Device readings keep every value under neutral labels. | The catalog tests pass, and the value set equals the set before the rename. | merged |
| R7 | The clients expose `install` and `launch()` (2.7) in Python and Node. | Unit tests against a local fake release pass in the gate. | merged |
| R8 | Workflows build the engine, the core bundle, the fonts release, the packages and the images for the public repo (2.6). | Each workflow file exists and its dry run or test passes. | merged |
| R9 | README explains install, client use and a worker example; CONTRIBUTING exists. | The files exist and name only public things. | merged |
| R10 | `launchwrighthq/antidetect-lw` exists as a private repo with one root commit by the author of 2.2. | `git log` of a fresh clone shows one commit with that author and the noreply mail. | pushed |
| R11 | The fresh clone passes both audits and holds a stamp. | `audit.py` exits 0 with `--history`, a new agent answers SAFE, `stamp.py` writes the stamp. | pushed |
| R12 | The repository is public. | `gh repo view` shows PUBLIC, after the user's word in that turn. | deployed |
| R13 | The releases `engine-v<version>`, `fonts-<STORE_COMMIT>` and `core-v<version>` exist in the public repo. `core-v<version>` holds `antidetect-lw-core-<version>-<platform>.tar.gz` per platform (2.6). | `gh release list` and `gh release view` of the public repo show them with SHA256SUMS. | deployed |
| R14 | The packages are on PyPI and npm, and the images on GHCR, public. | The registry pages answer 200 for each name. | deployed |
| R15 | The working checkout's origin is the public repo, and the private repo is deleted (A12). | `git remote -v` in the working checkout, and `gh repo view` of the old repo fails. | deployed |
| R16 | A new project installs from PyPI and starts one profile (L1). | The run log of L1. | proven |
