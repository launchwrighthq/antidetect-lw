# Language clients

A language client drives the core daemon over its HTTP API on `127.0.0.1:4765`. Each client gives
sessions, tabs, locators, waits and a `FakeSession` for unit tests. The daemon stays Node, so a new
language gets a new client package and no daemon change. The design is in
`docs/specs/2026-12-02-client-languages.md`.

## The clients

| Package | Language | Version | Import | README |
|---|---|---|---|---|
| `antidetect-lw` (PyPI) | Python 3.12 or later, sync | 0.9.0 | `antidetect_client_python` | `packages/antidetect-client-python/README.md` |
| `@launchwrighthq/antidetect-lw` (npm) | TypeScript on Node 22 or later, async, ESM | 0.4.0 | `@launchwrighthq/antidetect-lw` | `packages/antidetect-client-node/README.md` |

Each client has its own version. A fix in one client does not force a release of the other.

## Extension members

Python 0.9.0 and Node 0.4.0 have one member per extension tool of
`docs/specs/2026-12-14-extension-automation.md`. The tools need the switch "Let agents drive
extensions" of the profile, which is off by default. While it is off, each tool raises
`ExtensionAutomationOff`.

| Python | Node | Tool | Scope |
|---|---|---|---|
| `extensions()` | `extensions()` | `list_extensions` | profile |
| `install_extension(source)` | `installExtension(source)` | `install_extension` | profile |
| `set_extension_enabled(extension, enabled)` | `setExtensionEnabled(extension, enabled)` | `set_extension_enabled` | profile |
| `remove_extension_data(extension)` | `removeExtensionData(extension)` | `remove_extension_data` | profile |
| `click_extension_action(extension, window=None)` | `clickExtensionAction(extension, { window })` | `click_extension_action` | profile |
| `open_extension_page(extension, path=None, window=True)` | `openExtensionPage(extension, { path, window })` | `open_extension_page` | profile |
| `open_extension_side_panel(extension, window=None)` | `openExtensionSidePanel(extension, { window })` | `open_extension_side_panel` | profile |
| `wait_for_extension_surface(extension=None, kind=None, timeout_ms=30000)` | `waitForExtensionSurface({ extension, kind, timeoutMs })` | `wait_for_extension_surface` | profile |
| `evaluate_extension_background(extension, script, context="worker")` | `evaluateExtensionBackground(extension, script, { context })` | `evaluate_extension_background` | profile |
| `read_extension_prompts()` | `readExtensionPrompts()` | `read_extension_prompts` | profile |
| `answer_extension_prompt(id, accept)` | `answerExtensionPrompt(id, accept)` | `answer_extension_prompt` | profile |
| `set_extension_site_access(extension, access, url=None)` | `setExtensionSiteAccess(extension, access, { url })` | `set_extension_site_access` | profile |
| `run_extension_command(extension, command)` | `runExtensionCommand(extension, command)` | `run_extension_command` | tab |
| `extension_menu_items(x, y, frame=None)` | `extensionMenuItems(x, y, { frame })` | `list_extension_menu_items` | tab |
| `run_extension_menu_item(x, y, extension, item, frame=None)` | `runExtensionMenuItem(x, y, extension, item, { frame })` | `run_extension_menu_item` | tab |

A profile member is on `Session` and sends no tab. A tab member is on `Session` and `Tab`, and
sends the pinned tab or the id of the `Tab`. A member that opens a surface returns it as a `Tab`.
`Tab.kind` and `Tab.extension_id` (Node `extensionId`) name the surface. Each error code of spec
2.13 has a subclass of `ExtensionError` with the code in PascalCase, such as `NoSidePanel`. The
fakes script extensions with `extension_automation`, `add_extension`, `add_extension_prompt`,
`add_extension_menu_item` and `queue_extension_surface`, in camelCase in Node.

## Proxy members

Each client has one member per proxy tool of `docs/specs/2026-12-16-tab-and-domain-proxy.md` 2.9.
They are newer than Python 0.9.0 and Node 0.4.0, so they ship with the next version of each client.

| Python | Node | Tool | Scope |
|---|---|---|---|
| `Tab.set_proxy(proxy)` | `Tab.setProxy(proxy)` | `set_tab_proxy` | tab |
| `Tab.clear_proxy()` | `Tab.clearProxy()` | `clear_tab_proxy` | tab |
| `Session.new_tab(url, window, proxy)` | `Session.newTab({ url, window, proxy })` | `new_tab` | profile |
| `Session.set_domain_proxy(domains, proxy)` | `Session.setDomainProxy(domains, proxy)` | `set_domain_proxy` | profile |
| `Session.clear_domain_proxy(domains)` | `Session.clearDomainProxy(domains)` | `clear_domain_proxy` | profile |
| `Session.list_proxies()` | `Session.listProxies()` | `list_proxies` | profile |

`proxy` is a proxy line or a `Proxy`, a `ProviderProxy` or a `ScriptProxy`. `Tab.proxy` is the label
of the tab proxy, and `None` (Node `null`) with no tab proxy. Each new error code of spec 2.9 has a
subclass of `ProxyRuleError` with the code in PascalCase, such as `ProxyUnreachable`. A call that
sets a proxy waits for 130 seconds at least, because the core takes the lease, runs the exit gate and
checks the proxy before it answers. No client member changes the profile proxy or renews a lease.

The contract daemon has no proxy check service, so it refuses each set on a running profile with
`proxy_unreachable`. The shared contract suite covers the refusals and a domain rule that the core
saved for a stopped profile. The unit tests of each client cover the answer of an accepted set.

## A unique, pinned address

An integration that needs one address per profile, kept across launches and outages, sets it on
the Webshare account. The core then assigns the addresses, so the integration keeps no table.

1. Set the account to unique assignment. Use Proxy, Config, or
   `PATCH /api/proxy-accounts/:id` with `{ "assignment": "unique" }`. `maxProfilesPerAddress`
   (default 1) caps the profiles on one address. `onFault` then defaults to `"same"`.
2. Create the profile with a provider proxy that names only the provider, the account and the
   country. Send no policy, so the account and core settings apply.

```python
from antidetect_client_python import ProviderProxy

profile_id = client.create_profile(
    device_id, proxy=ProviderProxy(provider="webshare", account="team-b", country="US"))
```

```ts
import { ProviderProxy } from "@launchwrighthq/antidetect-lw";

const profileId = await client.createProfile(deviceId, {
  proxy: new ProviderProxy({ provider: "webshare", account: "team-b", country: "US" }),
});
```

When the pool has no free address in the country, the launch fails with HTTP 502 and the message
`webshare <account label>: no free address in <cc>; <n> leases hold <m> addresses at <k> per address`.
The client raises it as `AntidetectError` with `status` 502. Buy more addresses, or raise
`maxProfilesPerAddress`.

A launch during an outage still opens a profile that has a pinned address. When every check of
the stored address fails on a timeout, a failed connect, a busy proxy or the host network, the
launch answers 200 with:

```json
{ "proxy": { "state": "recovering", "recoveringSince": "2026-12-20T18:14:02.000Z", "nextAttemptAt": "2026-12-20T18:14:32.000Z" } }
```

The browser opens with all traffic blocked, and the core retries the address until it works. Wait
for `GET /api/profiles/:id/proxy/lease` to read `recovering: false` before the integration loads a
page. A first launch, a rejected login, a wrong country, a full pool or an address that the
provider no longer lists still fails at once with 502. The core setting `leaseLaunchRecovery`,
the account field `launchRecovery` and the profile policy field `launchRecovery` turn it off.

## The device of a new profile

`POST /api/profiles` with no `deviceProfileId` gives the profile a random complete device. The
core setting `newProfileDevice` picks the pool: `random` takes any device, `random-desktop` a
desktop device and `random-mobile` a mobile device. The device rule `random` of a CSV row and of
Create several takes the same pool. With no complete device of that form factor, the create
answers 422 `no_device_for_setting`. A device id or a device filter does not follow the setting.

## Backup members

Each client has three backup members of `docs/specs/2026-12-15-live-backup-and-agent-backup.md`
2.7. They call the backup routes of the core, not the tool route, so they also work on a stopped
profile. A running profile backs up live and keeps running.

| Python | Node | Route |
|---|---|---|
| `Session.backup(wait=True, timeout=600)` | `Session.backup({ wait, timeout })` | `POST /api/profiles/{id}/backups`, then `GET /api/transfer-jobs/{id}` once a second |
| `Session.list_backups()` | `Session.listBackups()` | `GET /api/backups?profileId=` |
| `Client.backup_job(job_id)` | `Client.backupJob(jobId)` | `GET /api/transfer-jobs/{id}` |

Python `timeout` is in seconds and Node `timeout` is in milliseconds, each 10 minutes by default.
A `failed` job raises the subclass of `BackupError` of its code, such as `LiveCopyTorn` or
`DiskFull`. `excluded-tools.json` of each client names the agent tools `backup_profile`,
`list_backups` and `backup_job`, because the members call the routes. No client member restores
or deletes a backup.

## Export and import members

Each client exports one profile to an encrypted `.adprofile` file and imports such a file. Another
install opens the file with the export passphrase. A running profile exports live and keeps
running.

| Python | Node | Route |
|---|---|---|
| `Session.export(passphrase, include_secrets=True, wait=True, timeout=600, download_to=None)` | `Session.export({ passphrase, includeSecrets, wait, timeout, downloadTo })` | `POST /api/profiles/{id}/export`, then `GET /api/transfer-jobs/{id}` once a second |
| `download_to` of `Session.export` | `downloadTo` of `Session.export` | `GET /api/transfer-jobs/{id}/file` after a `done` job |
| `Client.import_profile(path, passphrase=None, recovery_key=None, on_clash=None, preview=False)` | `Client.importProfile(path, { passphrase, recoveryKey, onClash, preview })` | `POST /api/profiles/import`, multipart |

The export writes its file to the export folder of the core machine, and the done job names that
`path`. A client on another machine sets `download_to` (`downloadTo`). The client then streams the
file to that local path, with mode 0600 on Linux and macOS. `download_to` needs `wait`. A failed
download deletes the part it wrote. `Client.backup_job` reads an export job too.

The import reads a file on the client machine and sends the key field, `preview` and `onClash`
before the file part. Send `passphrase` for an export file, or `recovery_key` (`recoveryKey`) for
a backup file of another install. `preview` answers what the file holds and writes nothing. A
profile with the archived id needs `on_clash` `"replace"` or `"copy"`. The import answers the
restore report with `restoredId`.

A refused export or import raises a subclass of `TransferError`: `PassphraseTooShort`,
`WrongPassphrase`, `NotAProfileFile`, `ArchiveDamaged`, `ProfileExists` or `ExportFileMissing`.
`engine_too_old` raises `EngineTooOld`. A failed export job raises the error of its code, as a
backup job does. `excluded-tools.json` of each client names the agent tools `export_profile` and
`import_profile`, because the members call the routes. The agent tool reads a path on the core
machine, and the client member sends a local file.

## One window mode

In One window mode, the person can close the window of a profile that a client drives. A close of
the profile's only window stops that profile, with the ordinary stop and its cookie flush. The
next call of the client then fails with `not_launched`, as after a stop from the app. The design is
in `docs/specs/2026-12-20-bar-windows-and-table-columns.md`.

`new_tab` with `window` true opens a second window of the profile. Once the engine holds the
change of that spec, a close of the second window closes only that window, and the profile keeps
running. An older engine keeps every window open on a close and takes every profile of the group
off the desktop. No profile stops then.

The bar page moves a tab with `POST /api/profile-bar/tabs/{id}/move` and the body
`{ "index": <0-based place> }`. The answer is the bar state of `GET /api/profile-bar`. An index past
the end puts the tab last. An unknown id answers 404 `no_such_tab`, and an index that is not a
whole number from 0 answers 422 `invalid_index`. A move changes no active tab and moves no window.
`Ctrl+Alt+1` to `9`, next and previous follow the new order. No client member calls the profile
bar routes.

## The naming scheme

Every client folder is `antidetect-client-<language>`. The language is the lowercase name of the
runtime, such as `python`, `node` or `go`. The published names are `antidetect-lw` on PyPI and
`@launchwrighthq/antidetect-lw` on npm.

| Item | Pattern |
|---|---|
| Folder | `packages/antidetect-client-<language>` |
| Distribution or package name | `antidetect-lw` on PyPI, `@launchwrighthq/antidetect-lw` on npm |
| Release tag | `antidetect-client-<language>-v<version>` |
| Build script | `tools/build-antidetect-client-<language>-<artifact>.sh` |
| Build output | `packages/antidetect-client-<language>/dist/antidetect-client-<language>/<version>/` |
| Consumer vendor folder | `vendor/antidetect-client-<language>/<version>/` |

A language with its own rules for a module name uses the closest legal form. Python imports
`antidetect_client_python`, because a Python module name has no hyphen.

## The client API document

`contracts/openapi/client-api.json` is an OpenAPI 3.1 document of every route that the clients
call. It has one `POST /api/profiles/{id}/tools/{tool}` path per tool, the profile routes, the
cookie routes, the backup, export, import and transfer job routes and `GET /api/health`. Every error answer uses one `Error` schema with `code` and
`message`. The document has no result bodies yet.

Do not edit the file by hand. Regenerate it after a change to a tool definition in
`contracts/src/mcp*Tools.ts` or to a route in `contracts/src/clientRoutes.ts`:

```sh
pnpm --filter @antidetect/contracts gen:client-api
```

`contracts/tests/clientApiDocument.test.ts` fails when the checked-in file differs from the
generator output by one byte. It also checks the OpenAPI 3.1 rules that a client generator needs.

Each client has a tool coverage test that reads the document:

| Client | Test | Exclusions |
|---|---|---|
| Python | `packages/antidetect-client-python/tests/test_tool_coverage.py` | `packages/antidetect-client-python/tests/excluded-tools.json` |
| Node | `packages/antidetect-client-node/tests/coverage.test.ts` | `packages/antidetect-client-node/tests/excluded-tools.json` |

Each tool in the document maps to a client method, or has an exclusion row `{ "tool", "reason" }`.
A new daemon tool fails the coverage test of each client until the client covers it or excludes
it.

## The conformance list

`contracts/conformance/scenarios.json` lists every contract scenario as `{ "id", "title" }`. An
ID is `<group>.<name>`, for example `tab.popup_returns_new_tab`. Each client has exactly one
contract test per ID.

| Client | How a test names its ID |
|---|---|
| Python | `@pytest.mark.scenario("<id>")` on the test function |
| Node | The test name starts with `[<id>]`, for example `it("[core.navigate_returns_the_url] ...")` |

The check reads both suites. It fails on a missing ID, an unknown ID and an ID that one client
uses twice. A skipped Node test does not count.

```sh
node tools/check-client-conformance.mjs --client all
```

Each contract suite runs twice: once on the client's `FakeSession`, and once on a daemon with the
fake engine in a temporary data folder. The fake engine builds the same pages for every client.

A new scenario enters `scenarios.json` first. Then each client adds its test in the same change.

## The gate

`bash tools/verify.sh` runs these client steps:

| Step | Python | Node |
|---|---|---|
| Lint or typecheck | `uv run ruff check .` | `pnpm -r typecheck`, which includes the result type test |
| Unit tests, coverage, contract suite on the fake | `uv run pytest` | `pnpm -r test`, which includes the parity test |
| Artifact install in a clean place | `uv run pytest -m wheel` | `pnpm --filter @launchwrighthq/antidetect-lw test:tarball` |
| Contract suite on the fake-engine daemon | `uv run pytest -m daemon` | `pnpm --filter @launchwrighthq/antidetect-lw test:daemon` |
| Conformance | `node tools/check-client-conformance.mjs --client all` | the same step |

The contracts tests in `pnpm -r test` check that the API document is fresh.

## Releases

A build script refuses a dirty tree and a HEAD without the release tag. It writes the artifact and
`SHA256SUMS` into the build output folder, and prints the path and the sha256. It never creates
or pushes a tag.

| Client | Build |
|---|---|
| Python | `bash tools/build-antidetect-client-python-wheel.sh` |
| Node | `bash tools/build-antidetect-client-node-tarball.sh` |

The manual workflow `.github/workflows/clients-release.yml` publishes a client to PyPI or npm by
trusted publishing. It also publishes the device catalog as `antidetect-lw-device-catalog` on PyPI
and `@launchwrighthq/antidetect-lw-device-catalog` on npm. A release needs the user's go. A
consumer installs from the registry, or vendors the artifact under
`vendor/antidetect-client-<language>/<version>/` with `SHA256SUMS` beside it.

## Add a language

1. Pick the language name and make `packages/antidetect-client-<language>`. A Node-based
   language joins the pnpm workspace through `packages/*`.
2. Read `contracts/openapi/client-api.json` for the routes and the tool arguments. Read the Python
   client for the classes, the method names and the waits.
3. Build the client with the public surface of the Python client. Use the naming style of the
   language, such as camelCase methods in Node.
4. Map each daemon error code to an error class with the name of the Python class. The table is
   in "Errors" of `packages/antidetect-client-python/README.md`.
5. Build a `FakeSession` and a `FakeClient` with the signatures of the real classes.
6. Add the tool coverage test and its `excluded-tools.json`, with a reason on each row.
7. Port the contract suite. Tag each test with its scenario ID, and run it on the fake and on the
   fake-engine daemon. Remove `DISPLAY`, `WAYLAND_DISPLAY` and `DBUS_SESSION_BUS_ADDRESS` from the
   daemon environment.
8. Add the language to `CLIENTS` in `tools/check-client-conformance.mjs`, with its test folder and
   its tag pattern.
9. Add a build script `tools/build-antidetect-client-<language>-<artifact>.sh` with the refusals
   above, and a test that installs the artifact in an empty project.
10. Add the gate steps to `tools/verify.sh`, and a row to the tables of this document and of the
    root `README.md`.
11. Write `packages/antidetect-client-<language>/README.md`: the install line from the registry,
    the API, the error codes, the testing entry point, and a table from Python to the language.
