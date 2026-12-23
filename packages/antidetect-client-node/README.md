# @launchwrighthq/antidetect-lw (Node client)

`@launchwrighthq/antidetect-lw` is an async TypeScript client for the Antidetect LW core daemon.
It manages profiles, opens one, drives it over the daemon HTTP API on `127.0.0.1:4765`, and stops
it. It uses no CDP and no DevTools agent. It has the public surface of the Python client
`antidetect-lw` 0.9.0, with camelCase names. The specs are
`docs/specs/2026-12-02-client-languages.md`, `docs/specs/2026-12-13-public-open-source.md`
section 2.7 and `docs/specs/2026-12-14-extension-automation.md` (0.4.0), and `docs/clients.md`
lists every language client.

The package is ESM only and needs Node 22 or later. Node 22.12 and later also load it through
`require`. It has no runtime dependency: the transport is the built-in `fetch`. It ships compiled
JavaScript and `.d.ts` files. The client and the daemon run on the same host, or the daemon runs
in a container beside the worker.

## Install

```sh
npm install @launchwrighthq/antidetect-lw     # or: pnpm add @launchwrighthq/antidetect-lw
npx antidetect-lw install                     # the engine, the fonts and the core, into the cache
```

`antidetect-lw install` prints the path of the engine binary, the font store and the core bundle.
A second run finds every part in the cache and downloads nothing. The same call from code is
`await install()`. It unpacks with the system `tar`.

The releases, the cache layout, the targets and the checks are those of the Python client. The
section "Install" of `packages/antidetect-client-python/README.md` lists them. The environment
keys are the same: `ANTIDETECT_LW_CACHE` sets the cache folder (default `~/.cache/antidetect-lw`),
and `ANTIDETECT_LW_RELEASE_URL` replaces the base URL
`https://github.com/launchwrighthq/antidetect-lw/releases/download`. The options of `install` are
`{ cacheDir, target, engineVersion, fontsCommit, coreVersion }`, and the command takes them as
`--cache`, `--target`, `--engine-version`, `--fonts-commit` and `--core-version`.

## Launch from code

```ts
import { launch } from "@launchwrighthq/antidetect-lw";

await using client = await launch({ dataDir: "./antidetect-data" });
console.log(await client.health());
await using page = await client.openEphemeral({ deviceId: "asus-rog-strix-g16-g614jv-win11" });
await page.navigate("https://example.com/");
```

`launch({ installation, dataDir, env, timeoutMs })` runs `install()` when it gets no
installation. It starts the core of the bundle on a free port of `127.0.0.1`, with
`ANTIDETECT_ENGINE_PATH` and `ANTIDETECT_FONT_STORE` set to the cached files, and returns a
`LaunchedClient` once `GET /api/health` answers `ok`. `close()`, or the end of an `await using`
block, stops the core. The core writes its output to `<cache>/core/logs/core-<port>.log`. A core
that exits first throws `core_exited`, and a core that is not healthy in `timeoutMs` (default
60000) throws `core_unhealthy`. Both messages end with the last lines of the log.

## Worker example

A worker starts the core itself:

```ts
import { install, launch } from "@launchwrighthq/antidetect-lw";

const installation = await install();          // downloads nothing when the cache is full
await using client = await launch({ installation, dataDir: "/var/lib/worker/antidetect" });
for (const job of await jobs()) {
  await using page = await client.openEphemeral({ deviceId: job.deviceId });
  await page.navigate(job.url);
  await job.done(await page.content());
}
```

A worker can also run the daemon image `ghcr.io/launchwrighthq/antidetect-lw-daemon:<version>` as
a sidecar and connect with `new Client({ baseUrl })`. The image holds the engine and the fonts, so
the worker needs no `install`. The section "Worker example" of
`packages/antidetect-client-python/README.md` has the Compose file.

```ts
import { Client } from "@launchwrighthq/antidetect-lw";

const client = new Client({ baseUrl: process.env.ANTIDETECT_URL ?? "http://antidetect:4765" });
console.log(await client.health());
```

## Quick start

```ts
import { Client, NoSuchRef } from "@launchwrighthq/antidetect-lw";

const client = new Client({ baseUrl: "http://127.0.0.1:4765", timeoutMs: 60_000 });
await using session = await client.openEphemeral({ deviceId: "asus-rog-strix-g16-g614jv-win11" });
await session.navigate("https://example.com/login");
await session.locator('role=textbox[name="Search"]').fill("shoes");
const popup = await session.expectPopup(() => session.locator("text=Docs").click());
const response = await session.expectResponse("**/api/search", () => session.keyboard.press("Enter"));
console.log(popup.id, response.status, await session.url());
```

`await using` calls `close()` when the block ends. `close()` stops the profile, and the daemon
deletes an ephemeral profile. A second `close()` does nothing. A session from `open` or
`openEphemeral` dismisses dialogs after a human delay, so an `alert` never blocks a flow.
`setDialogPolicy` changes that.

## From Python to Node

| Python | Node |
|---|---|
| `snake_case` methods and keyword arguments | `camelCase` methods and one options object for optional arguments |
| `with session:` closes on exit | `await using session` closes on exit, and `close()` stays |
| `with page.expect_popup() as wait: action()` then `wait.value` | `await page.expectPopup(async () => action())` returns the value |
| `bytes` from `screenshot` | `Buffer` |
| `AntidetectError(code, message, status)` and its subclasses | `AntidetectError` with `code`, `message`, `status`, and a subclass of the same name per code |
| `antidetect_client_python.testing.FakeSession` | `FakeSession` from `@launchwrighthq/antidetect-lw/testing` |
| `timeout_ms=5000` | `{ timeoutMs: 5000 }` |
| `page.url` (a property that reads the page) | `await page.url()` |
| `Client(base_url=..., timeout_s=60.0)` | `new Client({ baseUrl, timeoutMs: 60000 })` |

`expectPopup`, `expectNavigation` and `expectResponse` take the action as a function. They arm
the wait, run the action, and return the value of the wait. Every method that calls the daemon
returns a `Promise`.

## API

The members and their behavior are those of the Python client. The section "Session" of
`packages/antidetect-client-python/README.md` describes each one. The table names the Node
members.

| Class | Members |
|---|---|
| `Client` | `health()`, `open(profileId)`, `openEphemeral({ deviceId, proxy, name })`, `createProfile(deviceId, { proxy, name })`, `deleteProfile(profileId)`, `profiles()`, `devices()`, `importCookies(profileId, path, options)`, `exportCookies(profileId, path, options)`, `backupJob(jobId)`, `importProfile(path, { passphrase, recoveryKey, onClash, preview })`, `close()` |
| `Session` and `Tab`, page state | `navigate(url, { wait })`, `url()`, `title()`, `content()`, `snapshot()`, `screenshot()`, `goBack()`, `goForward()`, `reload()`, `loadState()`, `waitForLoadState()`, `waitForUrl(glob)`, `waitForFunction(expression, arg)`, `evaluate(script, arg)`, `innerText()`, `readConsole()`, `readNetwork()` |
| `Session` and `Tab`, input | `click(ref)`, `doubleClick(ref)`, `hover(ref)`, `type(ref, text)`, `pressKey(ref, key)`, `scroll(dx, dy)`, `clickAt(x, y)`, `mouseMove(x, y)`, `setInputFiles(ref, files)`, `dropFiles(ref, paths)`, `keyboard`, `mouse`, `touch` |
| `Session` and `Tab`, locators | `locator(selector)`, `getByRole(role, { name })`, `getByText(text)`, `getByLabel(text)`, `getByPlaceholder(text)` |
| `Session` and `Tab`, frames | `frames()`, `frame({ url, name })`, `frameEvents()` |
| `Session` and `Tab`, network | `expectResponse(url, action)`, `capture(options)` which returns a `Capture`, `downloads()` which returns a `Downloads` |
| `Session` and `Tab`, dialogs, captchas, popups | `setDialogPolicy()`, `dialogs()`, `captchaState()`, `solveCaptcha()`, `expectNavigation(action)`, `expectPopup(action)` |
| `Session` and `Tab`, extensions | `runExtensionCommand(extension, command)`, `extensionMenuItems(x, y, { frame })`, `runExtensionMenuItem(x, y, extension, item, { frame })` |
| `Session` only, the whole profile | `getCookies()`, `addCookies(cookies)`, `clearCookies()`, `tabs()`, `newTab({ url, window, proxy })`, `tab(id)`, `tabId`, `close()` |
| `Session` only, proxies | `setDomainProxy(domains, proxy)`, `clearDomainProxy(domains)`, `listProxies()` |
| `Session` only, backups and export | `backup({ wait, timeout })`, `listBackups()`, `export({ passphrase, includeSecrets, wait, timeout, downloadTo })` |
| `Session` only, the desktop | `show()`, `hide()` |
| `Session` only, extensions | `extensions()`, `installExtension(source)`, `setExtensionEnabled(extension, enabled)`, `removeExtensionData(extension)`, `clickExtensionAction(extension, { window })`, `openExtensionPage(extension, { path, window })`, `openExtensionSidePanel(extension, { window })`, `waitForExtensionSurface({ extension, kind, timeoutMs })`, `evaluateExtensionBackground(extension, script, { context })`, `readExtensionPrompts()`, `answerExtensionPrompt(id, accept)`, `setExtensionSiteAccess(extension, access, { url })` |
| `Tab` | `id`, `windowId`, `active`, `default`, `kind`, `extensionId`, `pinned`, `index`, `proxy`, `close()`, `pin()`, `unpin()`, `move({ index, window })`, `setProxy(proxy)`, `clearProxy()` |
| `Locator` | `nth()`, `first`, `last`, `filter()`, `count()`, `isVisible()`, `isChecked()`, `boundingBox()`, `text()`, `innerText()`, `inputValue()`, `getAttribute()`, `evaluate()`, `waitFor()`, `click()`, `doubleClick()`, `hold()`, `hover()`, `fill()`, `type()`, `press()`, `focus()`, `blur()`, `check()`, `uncheck()`, `selectOption()`, `setInputFiles()`, `dragTo()`, `dragBy()`, `screenshot()`, `scrollIntoView()` |
| `Capture` | `requests()`, `body()`, `stop()`, and `await using` stops it |
| `Downloads` | `setPolicy(policy, options)`, `start(url, options)`, `list(options)`, `body(downloadId)`, `waitFor(options)`, `cancel(downloadId)` |
| `Request`, `Response` | `postData()`, `postDataJson()`, `postDataForm()`, `response`; `ok`, `body()`, `text()`, `json()` |
| `Proxy` | `new Proxy({ type, host, port, username, password })`. `type` is `HTTP`, `HTTPS` or `SOCKS5`. `toString()` hides the password. |
| `ProviderProxy`, `ScriptProxy` | `new ProviderProxy({ provider, country, account, lifetimeMinutes })`, `new ScriptProxy({ scriptId, country, params })`, for a tab or a domain |

`snapshot()` gives each tree node and element `checked`, `pressed`, `disabled`, `expanded` and
`selected` where the state applies. A field is absent where the state does not apply.

The section "Tabs and popups" of `packages/antidetect-client-python/README.md` describes
`pin()`, `unpin()` and `move()`. Each returns a new `Tab` with the state after the change.
`Tab.index` is `null` on a toolbar popup or a side panel. `move({})` with neither `index` nor
`window` throws `TypeError` before any call.

```ts
const pinned = await tab.pin();
const moved = await pinned.move({ window: "new" });
console.log(moved.windowId, moved.index, moved.pinned);
```

The section "Proxies of a tab and of a domain" of `packages/antidetect-client-python/README.md`
describes the proxy members. `proxy` is a proxy line, a `Proxy`, a `ProviderProxy` or a
`ScriptProxy`. `setProxy` returns `{ tab, rule, exitIp, exitCountry, warnings }`, where `tab` is a new
`Tab`. `Tab.proxy` is the label of the tab proxy, or `null`.

```ts
await session.setDomainProxy(["example.com"], new ProviderProxy({ provider: "iproyal", country: "DE" }));
const tab = await session.newTab({ url: "https://example.org/", proxy: "socks5://user:pass@203.0.113.7:1080" });
console.log(tab.proxy, (await session.listProxies()).domainRules[0]?.exitIp);
await tab.clearProxy();
```

The section "Show and hide" of `packages/antidetect-client-python/README.md` describes `show()`
and `hide()`. `show()` returns `{ id, display, restarted }`, and `hide()` returns
`{ id, display }`. After a show with `restarted` true, the session pins the new default tab and
sets the dialog policy `dismiss`.

```ts
await session.hide();
const shown = await session.show();
console.log(shown.display, shown.restarted);
```

The extension members need the switch "Let agents drive extensions" of the profile, which is off
by default. The section "Extensions" of `packages/antidetect-client-python/README.md` describes
the switch, the surfaces and each member. `clickExtensionAction` returns the popup `Tab`, or
`null` when the extension got `action.onClicked`. `Tab.kind` is `tab` or an extension surface
kind, and `Tab.extensionId` is `null` on a web tab.

```ts
const popup = await session.clickExtensionAction(walletId);
await popup?.getByRole("button", { name: "Connect" }).click();
const confirm = await session.waitForExtensionSurface({ extension: walletId, kind: "extension_window" });
await confirm.getByRole("button", { name: "Confirm" }).click();
```

The section "Backups" of `packages/antidetect-client-python/README.md` describes the backup
members. `backup()` waits by default. `timeout` is in milliseconds, default 600000, and the poll
reads the job once a second. `backup({ wait: false })` returns the running job, and
`client.backupJob(job.id)` reads it later. A running profile backs up live and keeps running.

```ts
const job = await session.backup();
const [newest] = await session.listBackups();
console.log(job.size, newest?.live);
```

The section "Export and import" of `packages/antidetect-client-python/README.md` describes the
export and import members. `export()` waits by default, and `timeout` is in milliseconds, default
600000. The export file lands in the export folder of the core machine, at the `path` of the done
job. `downloadTo` fetches it to a local path over `GET /api/transfer-jobs/{id}/file`, with mode
0600 on Linux and macOS, and needs `wait`. `client.importProfile(path, options)` streams a local
file, so the file may live on the client machine. With `preview: true` it returns the
`ImportPreview`, else the `RestoreReport` with `restoredId`.

```ts
await session.export({ passphrase: "a long passphrase", downloadTo: "Daily.adprofile" });
const report = await otherClient.importProfile("Daily.adprofile", { passphrase: "a long passphrase", onClash: "copy" });
console.log(report.restoredId);
```

The section "Downloads" of `packages/antidetect-client-python/README.md` describes the download
members. `session.downloads()` returns a `Downloads`, and a `Tab` has `downloads()` too. The handle
mirrors `capture()`: `setPolicy(policy, options)` arms the `memory`, `save` or `default` policy,
`start(url, options)` starts a download and returns its record, `list(options)` returns the records,
`body(downloadId)` reads the full bytes, `waitFor(options)` waits for the next download, and
`cancel(downloadId)` stops one. With no policy and no `folder` the bytes go to memory, up to 64 MiB;
with `folder` the engine saves the file there. A download keeps the tab's session cookies and proxy
route, so a file behind a login arrives signed in.

```ts
await session.navigate("https://app.example.com/dashboard");
const downloads = session.downloads();
const record = await downloads.start("https://app.example.com/reports/april.csv");
const bytes = await downloads.body(record.downloadId);
console.log(record.suggestedFilename, bytes.length);
```

For a file too large to hold in memory, set the save policy first:

```ts
await downloads.setPolicy("save", { folder: "/var/lib/worker/out" });
const saved = await downloads.start("https://app.example.com/exports/full.zip");
console.log(saved.savedPath);
```

The result types, such as `Snapshot`, `Cookie` and `TabInfo`, are exported as TypeScript types.
They are copies of the `@antidetect/contracts` types, and the gate checks that each copy and its
source accept each other.

## Errors

Every failure throws `AntidetectError` or a subclass, with `code`, `message` and `status`.
`status` is the HTTP status, or `null` when the failure is in the client. Catch a subclass with
`instanceof`.

| Class | Code | When |
|---|---|---|
| `TimeoutError` | `timeout` | A wait ran out (HTTP 408), or the client HTTP timeout ran out. |
| `NotLaunched` | `not_launched` | The profile is not running, or the session is closed. |
| `NoSuchRef` | `no_such_ref` | The ref does not resolve in the page. Take a new snapshot. |
| `NoSuchFrame` | `no_such_frame` | The frame is gone, or no frame matches `frame()`. |
| `NoSuchTab` | `no_such_tab` | The tab is closed, or no open tab has the id. |
| `Busy` | `busy` | The engine refuses a second client. |
| `OutOfViewport` | `out_of_viewport` | A point or a clip lies outside the viewport. |
| `FileChooserNotOpened` | `file_chooser_not_opened` | The page opened no file chooser in time. |
| `NavigationFailed` | `navigation_failed` | The navigation did not commit. The message names the net error. |
| `EvaluateError` | `evaluate_error` | The page script threw. |
| `DaemonUnreachable` | `daemon_unreachable` | No daemon answers at the base URL. The message names the URL. |
| `SyncActive` | `sync_active` | A window sync drives the profile, so an input tool is refused (HTTP 409). |
| `NoHistory` | `no_history` | `goBack` or `goForward` has no entry in that direction. |
| `ButtonHeld`, `ButtonNotHeld` | `button_held`, `button_not_held` | `mouse.down` of a held button, or `mouse.up` of a button that is not held. |
| `KeyHeld`, `KeyNotHeld` | `key_held`, `key_not_held` | `keyboard.down` of a held key, or `keyboard.up` of a key that is not held. |
| `TextInputUnavailable` | `text_input_unavailable` | `keyboard.insertText` found no focused editable element. |
| `TouchUnavailable` | `touch_unavailable` | `touch.pinch` or `touch.rotate` on a profile with no touch screen. |
| `ExtensionAutomationOff` | `extension_automation_off` | The extension switch of the profile is off. |
| `EngineWithoutExtensionAutomation` | `engine_without_extension_automation` | The engine of the profile has no extension automation. Update the engine. |
| `ProfileBusy`, `ProfileEphemeral` | `profile_busy`, `profile_ephemeral` | `backup()` while another transfer of the profile runs, or on an ephemeral profile. |
| `LiveCopyTorn`, `LiveCopyLocked`, `DiskFull` | `live_copy_torn`, `live_copy_locked`, `disk_full` | A backup job failed: a database of the running profile failed 3 checked copies, a file of it stayed locked in 3 copies, or the backup folder is full. |
| `ProxyUnreachable` | `proxy_unreachable` | The check or the lease of a new tab or domain proxy failed. Nothing changed. |
| `InvalidProxy`, `InvalidDomain` | `invalid_proxy`, `invalid_domain` | The proxy or a domain does not parse. The message never repeats a proxy line. |
| `DomainTaken`, `TooManyRules` | `domain_taken`, `too_many_rules` | Another rule holds the domain, or the profile holds 50 rules of that kind. |
| `EngineLacksProxyRules` | `engine_lacks_proxy_rules` | The engine of the profile cannot route rules. `open` of a profile with rules throws it too. Update the engine. |
| `PassphraseTooShort` | `passphrase_too_short` | `export()` got a passphrase of fewer than 12 characters. |
| `WrongPassphrase`, `NotAProfileFile`, `ArchiveDamaged` | `wrong_passphrase`, `not_a_profile_file`, `archive_damaged` | `importProfile()`: the key does not open the file, the file is not a profile file, or it is cut short or changed. |
| `ProfileExists` | `profile_exists` | `importProfile()` without `onClash`, and a profile with the archived id exists. |
| `ExportFileMissing` | `export_file_missing` | `downloadTo` of a job that is not a done export, or whose file is gone. |
| `EngineTooOld` | `engine_too_old` | The engine is older than the engine of an import file, or `hide`/`show` needs a newer engine. The message names the versions. |
| Another subclass of `ExtensionError` | each other code of extension-automation spec 2.13 | The class name is the code in PascalCase, for example `NoSidePanel` for `no_side_panel`. |
| `AntidetectError` | any other code | For example `last_tab`, `not_normal_window`, `no_such_window`, `display_unavailable`, `capture_not_started`, `no_such_request`, `invalid_argument`, `unknown_tool`, `internal`. |

`TimeoutError` of this package is not the global `DOMException` timeout. Import it from
`@launchwrighthq/antidetect-lw`. Catch `ExtensionError` for any failure of an extension member,
`BackupError` for any failure of `backup()`, and `TransferError` for a refused export or import.
Catch `ProxyRuleError` for a refused tab or domain
proxy. A failed job with a code the client does not know
throws `AntidetectError` with code `backup_failed`, or `export_failed` for an export job.

## Unit tests in a consumer

`@launchwrighthq/antidetect-lw/testing` exports `FakeSession`, `FakeTab` and `FakeClient`, with the
signatures of `Session`, `Tab` and `Client`. They need no daemon.

```ts
import { FakeClient, FakeSession } from "@launchwrighthq/antidetect-lw/testing";

const fake = new FakeSession();
fake.addElement("label=Email", { value: "" });
fake.addElement('role=button[name="Register"]');
fake.addResponse("https://x.test/api/register", { method: "POST", body: { ok: true } });
const client = new FakeClient(fake);
// run the code under test with client, then read fake.calls
```

The scripting members are those of the Python fake, in camelCase: `addElement`, `addResponse`,
`addFrame`, `addNavigation`, `addDialog`, `addCaptcha`, `page`, `answer` and `openPopup`. The
extension members run on `extensionAutomation`, `addExtension(id, name, script)`,
`addExtensionPrompt`, `addExtensionMenuItem` and `queueExtensionSurface`. `FakeSession.backup()`
and `FakeSession.export()` end at once with a `done` job, and `FakeClient.backupJob(jobId)` reads
it. `downloadTo` of the fake export gets a fake file that `FakeClient.importProfile` reads back.
`FakeSession.show()`
and `hide()` set `display`, which starts at `visible`. The proxy members work on rules in the
fake, and `answer("set_tab_proxy", error)` scripts a refusal. The
section "Unit tests in a consumer" of `packages/antidetect-client-python/README.md` describes
each one. `calls` lists each call as `[name, args]`, and the name is the snake_case name of the
Python client or the daemon tool. An unscripted value throws `AssertionError` with the name. An
`Error` given to `answer` is thrown.

## Build the tarball

```sh
git tag antidetect-client-node-v0.4.0
bash tools/build-antidetect-client-node-tarball.sh
```

The script refuses a dirty tree and a HEAD without the tag `antidetect-client-node-v<version>`.
Each refusal names the failed check and exits 1. It compiles with `tsc`, runs `pnpm pack`, and
checks that the tarball holds only `build/`, `package.json` and `README.md`, no source map and no
dependency. It writes the tarball `launchwrighthq-antidetect-lw-<version>.tgz` and `SHA256SUMS`
into `packages/antidetect-client-node/dist/antidetect-client-node/<version>/`, and prints the path
and its sha256. It never creates or pushes a tag. The workflow
`.github/workflows/clients-release.yml` publishes the package to npm.

## Tests

```sh
pnpm --filter ./packages/antidetect-client-node typecheck     # includes the result type test
pnpm --filter ./packages/antidetect-client-node test          # unit, parity, coverage, contract suite on FakeSession
pnpm --filter ./packages/antidetect-client-node test:tarball  # packs and installs the tarball in an empty project
pnpm --filter ./packages/antidetect-client-node test:daemon   # contract suite on a daemon with the fake engine
node tools/check-client-conformance.mjs --client node
```
