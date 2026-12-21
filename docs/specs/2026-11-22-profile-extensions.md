# Per-profile extensions

Date: 2026-11-22
Status: approved

Status note, 2026-12-09: [Extensions marketplace](2026-12-09-extensions-marketplace.md) changes D4.
An extension that enters the launch set of a running profile loads at once, through the engine
method `loadExtensions`. An extension that leaves the set still leaves at the next launch.

Status note, 2026-12-14: [Agent automation of extensions](2026-12-14-extension-automation.md) changes Q3 and D13 for a profile with its extension switch on.

Status note, 2026-12-21: amendment A2 changes D7 and Q5. The `proxy` permission is a risk that a
person accepts, and no longer a refusal.

A user cannot add a Chrome extension to a profile through the app today. A wallet such as MetaMask,
a password manager or an ad blocker must be installed by hand inside each browser window, with no
control per group and no app-side update. This spec adds a shared extension library and turns each
extension on per group or per profile.

1. **Extension library.** The user adds an extension once, from a Chrome Web Store link or id, a
   `.crx` file or an unpacked folder. The app verifies the package and accepts Manifest V3 only.
2. **Enable per group or profile.** A group turns an extension on for all its profiles. A profile
   follows its group, or sets the extension on or off for itself.
3. **Updates and removal.** The app checks the Web Store for new versions, holds an update that asks
   for more permissions until the user accepts it, and keeps one version for rollback. Removal can
   keep or delete the extension data of each profile.
4. **Data that survives restarts.** Each extension keeps one stable Chrome id, so its data in the
   profile stays across restarts, updates and an off-then-on cycle.
5. **Detection safety.** The existing Hide extensions toggle covers every user extension. The app
   warns when many profiles share one sites-visible set, and when a phone profile runs an
   extension. No extension reaches the automation socket.

## 1. Scope and current behavior

### 1.1 What the user asked

The agent offered a ranked list of common antidetect features that the app lacks. The owner
approved features 1 to 8, 10 and 11, declined 9 and deferred 12. Each approved feature gets its
own spec.

This spec covers row 4 of the approved table:

| # | Feature | What it is |
|---|---|---|
| 4 | Per-profile extensions | Install your own extensions, such as a wallet or a password manager, in chosen profiles |

### 1.2 Acting accounts

The local core service acts for the one desktop user. A Web Store download calls Google's public
update service with no account. The live cases in 3.4 download public extensions and create no
wallet, no password vault and no account. A live case is not permission to use a real account.

### 1.3 Current implementation (local `main`)

| Area | Implemented | Gap |
|---|---|---|
| Engine extension loading | Stock Chromium 141.0.7390.54. `--load-extension` works in this build: `DisableLoadExtensionCommandLineSwitch` is on only with `GOOGLE_CHROME_BRANDING` (`extensions/common/extension_features.cc`, read 2026-11-22). `engine/build/verify-hide-extensions.sh` loads its probe extension that way. | `buildRealEngineCommand` in `app/engine-host/src/engineCommand.ts` passes no extension. |
| Enhanced Safe Browsing gate | `ExtensionService::LoadExtensionsFromCommandLineFlag` ignores `--load-extension` when the profile turns on Enhanced Safe Browsing (`chrome/browser/extensions/extension_service.cc`). | A user who turns it on inside the browser loses every app extension with no message. |
| Command-line extensions at restart | `InstalledLoader::LoadAllExtensions` skips `kCommandLine` extensions from the prefs, so each start loads only the switch list (`chrome/browser/extensions/installed_loader.cc`). | None. The switch list is the whole truth of each launch. |
| Developer mode | `ExtensionDisableUnsupportedDeveloper` (default on) disables `kUnpacked` extensions while developer mode is off. It does not touch `kCommandLine` (`ExtensionManagement::IsAllowedByUnpackedDeveloperModePolicy`). The 141 tree has no developer-mode warning bubble: `chrome/browser/ui/extensions/` holds no `DevModeBubble` or message-bubble source (read 2026-11-22). | No engine change. The live case L2 confirms no bubble. |
| Manifest V2 | Chromium 141 is in stage `kUnsupported` (`manifest_v2_experiment_manager.cc`): MV2 extensions stay disabled, unless the `AllowLegacyMV2Extensions` feature is on. | The app has no MV2 check of its own. |
| Hide extensions (app spec D30) | A per-profile toggle, default on, adds `--antidetect-hide-extensions`. `integrate_hide_extensions` in `engine/build/integrate.py` makes every web-accessible resource act as `use_dynamic_url`. `externally_connectable` keeps stock behavior (app spec A34). It applies to every loaded extension. | None. User extensions get it with no change. |
| Engine's own extensions | The engine and the app ship no extension of their own: `git ls-files engine app` holds no extension `manifest.json`. Chromium's component extensions, such as the PDF viewer, stay stock. | None. The task brief assumed internal extensions; there are none. |
| Native messaging | On Linux and macOS, Chromium reads user-level host manifests from `<user-data-dir>/NativeMessagingHosts` (`chrome::DIR_USER_NATIVE_MESSAGING` in `chrome/common/chrome_paths.cc`). | A desktop app that registers its host for Google Chrome is not found by a profile. See Exclusions. |
| Automation socket | The engine serves the engine IPC on `--antidetect-ipc-socket` in the per-user socket folder of mode 0700. It answers a second client with `busy` (`app/engine-host/src/engineHost.ts`, `waitForSocket.ts`). The automation `evaluate` world sits below the extension world ids (`ISOLATED_WORLD_ID_ANTIDETECT_AUTOMATION`). | No rule yet for `chrome-extension://` tabs in the automation tab list. |
| Storage | `app/profiles/src/db.ts` applies `contracts/db/app-schema.sql`. Tables `groups`, `profiles` and `profile_options` (with `hide_extensions`) exist. Each profile has `<dataRoot>/user-data/<id>`. | No extension table and no library folder. |
| Core API | `app/core/src/httpApi.ts` has profile, group, device, proxy, script and settings routes. `settings.chromiumBaseVersion` is `141.0.7390.54` (`app/core/src/config.ts`). | No extension routes. |
| UI | `app/ui/src/app/TopBar.tsx` has the places Profiles, Devices, Proxy scripts and Settings. `ProfileEditor.tsx` has the sections Identity, Device & platform, Proxy, Automation and Self-test. The Privacy block of `IdentityGroup.tsx` holds the Hide extensions switch. | No library screen and no editor section. |
| Profile export | `app/profiles/src/exportFile.ts` collects every file of the user-data-dir. | The extension data rides along, but no record of the library entries does. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| [App spec](2026-11-19-antidetect-app.md) D30 | No change. The toggle already covers every loaded extension, so it covers user extensions. |
| App spec risk "Extension hiding limits" | Still true. An extension that builds a URL from its fixed id fails on a page while hiding is on. |
| App spec D24 and D32 (Google services off) | No change. The browser still makes no call to Google. The core makes the Web Store download (D6). |
| [Agent control](2026-11-20-agent-control-real-engine.md) section 2.13 (tabs) | The automation tab list leaves out `chrome-extension://` tabs (D13, Q3). |
| [Hidden display](2026-11-21-hidden-display.md) | No change. A hidden launch gets the same extension list. |

Sibling specs of 2026-11-22 that this spec depends on, each the owner of its part:

| Sibling | What this spec needs from it |
|---|---|
| [Profile backup and transfer](2026-11-22-profile-backup-transfer.md) | The archive carries the extension data and the list from `GET /api/profiles/:id/extensions`. It owns the format and the restore. |
| [Bulk actions](2026-11-22-bulk-actions.md) | Turning one extension on or off in many selected profiles. |
| [Engine version updates](2026-11-22-engine-version-updates.md) | The per-profile engine version. D6 and D7 read the Chrome version of the engine that a profile launches. |
| [Team features](2026-11-22-team-sharing.md) | A library shared across machines. |
| [Automation port](2026-11-22-automation-port.md) | Any CDP access. This spec adds none. |

### 1.5 Exclusions

- Manifest V2 extensions, and the `AllowLegacyMV2Extensions` feature.
- Chrome Apps and themes. A manifest with an `app` key or a `theme` key is refused. A theme would
  fight the frame tint of app spec D40.
- Native messaging set-up. The app writes no host manifest into `NativeMessagingHosts`, so a desktop
  link such as a password manager's desktop unlock does not work in v1.
- Extensions that the user installs inside the browser window. The app neither lists nor manages
  them (Q4).
- Enterprise policy installs (`ExtensionInstallForcelist`).
- Add-ons from other stores, such as the Microsoft Edge Add-ons site.
- Chrome sync of extensions, and editing an extension's own settings from the app. Options pages
  stay in the browser.
- MCP tools that manage extensions.
- Bulk changes over many profiles (bulk-actions sibling) and a library shared across machines
  (team-sharing sibling).

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | The engine loads the profile's extensions with `--load-extension=<folder>,<folder>`, one library version folder each (2.2). An integrate step removes the Enhanced Safe Browsing gate on that switch. | Per launch and per profile, no root, no policy file. `kCommandLine` extensions are not persisted, so the list is exact each launch. The developer-mode check skips them. | `ExtensionInstallForcelist` policy: machine-wide, root on Linux, "Managed by your organization", and Chrome's own updater, which background networking off stops. Copying into the profile `Extensions` folder: `Secure Preferences` MACs reset hand-written entries, and the format changes between versions. |
| D2 | Each library entry keeps one Chrome id from a public key. The core writes that key as the manifest `key` of its unpacked copy (2.3). | Chromium derives an unpacked id from the folder path otherwise. A new version folder would then get a new id and lose the data. | Path-derived ids. |
| D3 | The library lives in `<dataDir>/extensions/<id>/<version>/` and in the tables `extensions`, `group_extensions` and `profile_extensions` (2.4). | One copy on disk for every profile. The tables hold the shared state. | One copy per profile, which multiplies disk use and update work. |
| D4 | The launch set is the group's extensions plus the profile's `on` rows, minus its `off` rows. A change applies at the next launch (2.5). | The user asked for per-profile control, and groups save work. A running Chromium cannot change its switch list. | Profile-only lists. Hot loading into a running browser through an engine method. |
| D5 | Three sources: a Web Store link or id, a `.crx` file, an unpacked folder. Each add is two steps: stage and verify, then commit after the user reads the preview (2.6). | The user sees the permissions and what sites can see before anything is stored. | A one-step add with no preview. |
| D6 | The core downloads Web Store packages from Google's update service, with `prodversion` set to the engine's Chrome version, over the machine's direct connection (2.7). | A library entry is shared, so no profile proxy applies. The download shows Google one extension id and the machine IP, the same as one stock Chrome install. | The profile proxy. Downloading inside the browser. |
| D7 | The library accepts Manifest V3 only, and refuses a minimum Chrome above the engine, a CRX2 file and a bad signature. The `proxy` permission needs an accepted risk (2.8, A2). | Stock Chrome 141 runs no MV2 extension, so one would show a Chrome that cannot exist. An extension proxy outranks `--proxy-server`, so a person must accept that (2.8). | `AllowLegacyMV2Extensions`. A hard refusal of the proxy permission, which blocked VPN extensions. |
| D8 | The core checks Web Store entries for updates on request and at most once per 24 hours. An update that adds permissions waits for the user. The previous version stays for one rollback (2.9). | The engine runs with background networking off, so Chromium does not update these extensions. The app owns the update. | Chrome's own extension updater. |
| D9 | Off keeps the data. "Remove data" clears it at the next launch through an engine switch. Removing a library entry asks whether to clear the data in every profile (2.10). | A wallet vault must survive an accidental off. Chromium spreads extension data over shared stores, so only the engine can clear it fully. | Deleting folders from the core, which misses the shared stores. |
| D10 | Extension data lives in the profile's user-data-dir under the stable id. A clone copies the extension rows and not the data (2.11). | The data then survives restarts and updates. A copied wallet vault in two profiles links them. | Copying extension data on clone. |
| D11 | User extensions follow D30 hiding. The app warns when 5 or more profiles share one sites-visible set of 2 or more extensions, and on a phone profile (2.12). | The set of extensions is part of the fingerprint. Chrome on Android runs no extension. | No warning. A fake extension list. |
| D12 | A new top-bar place, Extensions, holds the library. A new editor section, Extensions, holds the per-profile state (2.13). | The library is shared, and the per-profile state belongs with the profile. | Library rows inside Settings. |
| D13 | No extension reaches the automation socket, and the automation tab list leaves out `chrome-extension://` tabs (2.14). | The socket drives every page. An agent must not drive a wallet popup unless the user decides so (Q3). | Stock tab listing. |

### 2.2 Install path (D1)

`buildRealEngineCommand` takes a new parameter `extensions: string[]`, the absolute version folders
of the launch set, sorted by extension id. An empty list adds no switch, so a profile with no
extension launches with the same arguments as today. A list adds one `--load-extension=` with the
folders joined by commas.

The core refuses a launch when a folder path holds a comma, because the switch splits on commas.
The error names the path. On Windows the core also refuses a command line over 32767 characters and
names the extension count.

A new integrate step, `integrate_load_extension_gate`, removes the Enhanced Safe Browsing return in
`ExtensionService::LoadExtensionsFromCommandLineFlag`. The policy gate stays, because the engine
runs no policy. Without the step, a user who turns on Enhanced Safe Browsing inside a profile loses
every app extension with no message.

Chromium loads each folder as location `kCommandLine`. `chrome://extensions` lists it with its
path, and the user can still turn it off there for one session.

### 2.3 Extension ids (D2)

| Source | Where the key comes from | What the core does |
|---|---|---|
| Web Store | The developer key of the CRX3 header | Writes it as manifest `key`. The id equals the store id. |
| `.crx` file | The developer key of the CRX3 header | Writes it as manifest `key`. |
| Folder with `key` | The manifest | Keeps it. |
| Folder without `key` | None | Generates an RSA-2048 key pair once, writes the public key as `key`, and drops the private key. |

The id is the first 32 hex digits of the SHA-256 of the DER public key, with 0 to f mapped to a to
p. `verify-hide-extensions.sh` computes it the same way. A second add with an id that the library
already holds is refused, and the dialog offers the update path of 2.9.

A stable store id keeps a site that checks for MetaMask by id working while hiding is off. It also
keeps a native host allow-list valid for a later version.

### 2.4 Library storage (D3)

```
<dataDir>/extensions/
  <id>/<version>/          unpacked files, manifest with "key"
  .staging/<stageId>/      a staged add or update, removed after commit, cancel or 1 hour
```

New tables in `contracts/db/app-schema.sql`:

| Table | Columns |
|---|---|
| `extensions` | `id` (Chrome id, primary key), `name`, `source` (`store`, `crx`, `folder`), `version`, `previous_version`, `available_version`, `review_permissions` (JSON of the permissions an available version adds, or NULL), `manifest_version`, `minimum_chrome_version`, `permissions` (JSON), `host_permissions` (JSON), `content_script_matches` (JSON), `has_web_accessible_resources`, `icon_path`, `added_at`, `updated_at`, `last_checked_at` |
| `group_extensions` | `group_id` (FK `groups` ON DELETE CASCADE), `extension_id` (FK `extensions` ON DELETE CASCADE), primary key on both |
| `profile_extensions` | `profile_id` (FK `profiles` ON DELETE CASCADE), `extension_id` (FK `extensions` ON DELETE CASCADE), `state` (`on`, `off`), `purge_pending` (0 or 1), `data_removed_at`, primary key on both ids |

The `<version>` folder name is the manifest `version`, which the stage refuses unless Chrome
accepts it (2.8). Before each `rm` and `rename`, the core checks that the resolved folder is one
`<id>/<version>/` level inside the library.

The library folder is local disk, beside the user-data dirs that already live there. A library
shared by several machines belongs to the team-sharing sibling.

### 2.5 Enablement (D4)

For profile P in group G, the launch set is:

```
(extensions of G, from group_extensions)
  + (profile_extensions of P with state 'on')
  - (profile_extensions of P with state 'off')
```

The editor shows three states per extension. "From group" removes the profile row. "On" and "Off"
write the row. A profile with no group uses only its own rows.

A change to a running profile applies at its next launch. The editor and the library say so. The
editor's Restart action stops the profile and launches it again with the same display mode. A
profile on an engine older than an extension's `minimum_chrome_version` launches without that
extension, and the launch result carries a warning that names it.

### 2.6 Sources and the add flow (D5)

| Source | Input | Accepted forms |
|---|---|---|
| Web Store | A link or an id | `https://chromewebstore.google.com/detail/<slug>/<id>`, `https://chrome.google.com/webstore/detail/<slug>/<id>`, or a bare 32-letter id of a to p |
| `.crx` file | A file upload | CRX3 with a valid developer signature |
| Folder | An absolute path on the core's machine | A folder with `manifest.json` at its top |

The flow:

1. `POST /api/extensions/stage` takes `{"source":"store","ref":"<link or id>"}`, a multipart `.crx`,
   or `{"source":"folder","path":"/abs/path"}`.
2. The core downloads or reads the package into `.staging/<stageId>/`. It verifies the CRX3
   signature and the id, unpacks with the checks below, reads the manifest and runs the refusals of
   2.8.
3. The answer is `{stageId, id, name, version, manifestVersion, minimumChromeVersion, reach, warnings,
   refusal}`. `reach` lists what a site can see (2.12). A `refusal` blocks the commit.
4. `POST /api/extensions/stage/:stageId/commit` moves the folder to `<id>/<version>/` and writes the
   row. `DELETE /api/extensions/stage/:stageId` cancels.

The unpack refuses an entry with `..`, an absolute path or a symlink. It refuses a package over 256
MB or an unpacked size over 512 MB. A folder source is copied, so a later edit of the source folder
changes nothing until the user replaces the entry.

### 2.7 Web Store download (D6)

The download URL is:

```
https://clients2.google.com/service/update2/crx?response=redirect&prodversion=<chromiumBaseVersion>&acceptformat=crx3&x=id%3D<id>%26uc
```

`clients2.google.com/service/update2/crx` is Chromium's own Web Store update URL
(`extensions/common/extension_urls.cc`). `prodversion` comes from `settings.chromiumBaseVersion`,
`141.0.7390.54` today. The store then serves the newest version that runs on that Chrome. With the
engine-version-updates sibling, the core uses the newest installed engine version.

The core verifies the Google publisher proof of a store package. The proof key hash is
`kPublisherKeyHash` of `components/crx_file/crx_verifier.cc`. A `.crx` file needs only the
developer proof.

The core makes the request over the machine's direct connection (Q1). The add dialog says
"Downloads from Google's Chrome Web Store over this computer's connection." A failure names the
HTTP status and the id. The browser itself still makes no call to Google, as D24 and D32 require.

### 2.8 Manifest V3 and the refusals (D7)

| Case | Refusal text |
|---|---|
| `manifest_version` is not 3 | "This extension uses Manifest V2. Chrome 141 runs Manifest V3 extensions only." |
| `minimum_chrome_version` above the engine | "It needs Chrome <v> or later. This engine is Chrome <engine>." |
| CRX2, or no valid developer proof | "The file is not a signed CRX3 package." |
| Store package with no Google publisher proof | "The download is not signed by the Chrome Web Store." |
| `app` or `theme` key | "Apps and themes are not supported." |
| `version` is not one to four dot-separated integers from 0 to 65535, without a leading zero | "The manifest version "<v>" is not valid. Chrome takes one to four numbers from 0 to 65535, split by dots." |

The proxy risk comes from the pref store order. `EXTENSION_STORE` ranks above
`COMMAND_LINE_STORE` (`components/prefs/pref_value_store.h`), and `--proxy-server` reaches the
proxy pref as a command-line pref. An extension with `proxy` can replace the profile proxy, the
DNS guard and the exit check of the proxy-exit-gate spec (Q5).

A `proxy` permission is a risk that a person accepts (A2). The stage lists it in `risks` as
`{"code":"proxy_permission","message":"It can change the proxy, so the profile proxy would stop applying."}`.

| Step | Behavior |
|---|---|
| Add and Install dialogs | The risk shows as a red banner with the checkbox "I accept this risk". The commit button stays off until the box is ticked. |
| `POST /api/extensions/stage/:stageId/commit` | Takes `acceptRisks: ["proxy_permission"]`. Without each listed code it answers 422 with that code and changes nothing. |
| Agent `install_extension` | Refuses with code `proxy_permission`. Only a person accepts the risk, in the app. |
| Store update that adds `proxy` | Shows as an added permission under review, as every added permission does (2.9). |

These permissions add a warning and no refusal:

| Permission | Warning |
|---|---|
| `privacy` | "It can change the WebRTC IP policy of the profile." |
| `debugger` | "It can attach DevTools to tabs. Chrome then shows a debugging bar." |
| `nativeMessaging` | "Its desktop app link does not work in profiles." |

### 2.9 Updates (D8)

| Trigger | Behavior |
|---|---|
| "Check for updates" in the library | Checks every Web Store entry now. |
| The library opens, or the core starts | Checks the entries whose `last_checked_at` is older than 24 hours. |

The check claims each entry in the same transaction that sets `last_checked_at`:
`UPDATE extensions SET last_checked_at = ? WHERE id = ? AND (last_checked_at IS NULL OR last_checked_at < ?)`.
A second core process on the same database then skips an entry that the first one claimed.

The check calls the update service with `x=id%3D<id>%26v%3D<version>%26uc`. A newer version is
staged and verified as in 2.6. The id must stay the same. When the new manifest adds a permission,
a host permission or a content-script match, the entry shows "Needs review" and keeps the old
version until the user accepts. Otherwise the entry shows "Update <version>", and the user applies
it with one click.

Applying an update sets `version` to the new folder and `previous_version` to the old one. Each
profile loads the new folder at its next launch. A running profile keeps the folder it launched
with. The core deletes a version folder that is neither `version` nor `previous_version` once no
running session uses it.

"Roll back" swaps `version` and `previous_version`. The dialog says that an older version can fail
to read data that a newer version wrote. A `.crx` or folder entry updates through "Replace", which
stages a new file or folder with the same id.

### 2.10 Removal (D9)

| Action | Where | Result |
|---|---|---|
| Off | Editor | Writes `state = 'off'`. The data stays. "On" brings the extension back with its data. |
| Remove data | Editor row menu | Sets `purge_pending`. At the next launch the engine clears the data before it loads any extension. |
| Remove from library | Library row menu | A dialog lists the profiles and groups that use it. A checkbox, "Also remove its data in every profile", sets `purge_pending` on each profile. The rows and folders go once no running session uses them. |

A removed entry never blocks a new add of the same id. The add brings the row back as a new entry,
in no group and on in no profile. The pending purges stay, so each marked profile clears the old data
at its next launch, before the engine loads any extension. The re-added extension can write no data
in a profile before that launch, so the purge clears only the data that the user asked to remove.

The next launch adds `--antidetect-remove-extension-data=<id>,<id>` for the profiles with
`purge_pending`. Before the browser loads extensions, the engine clears every storage of origin
`chrome-extension://<id>` in the default storage partition. It also deletes the extension's
`Local Extension Settings`, `Sync Extension Settings` and `Managed Extension Settings` folders. The
engine answers `launch` only after the clear finishes, and lists the cleared ids in the new field
`LaunchResult.removedExtensionData`. The core then clears `purge_pending` and sets
`data_removed_at`.

The fake engine accepts the same switch and echoes the ids in `removedExtensionData`, so the core
path has a test without a compiled engine.

### 2.11 Data that survives restarts (D10)

Chromium keys extension data by the extension id inside the profile's user-data-dir. The id stays
the same for every version folder (D2), so the data stays across restarts, updates, rollbacks and an
off-then-on cycle. A `kCommandLine` extension that a launch does not pass is not uninstalled, so
its data stays on disk (R18 checks this).

`cloneProfile` copies the profile's `profile_extensions` rows with `purge_pending` 0, and copies no
extension data. Profile delete removes the rows through the foreign key, and the user-data-dir goes
with the profile as today.

`GET /api/profiles/:id/extensions` returns each extension of the launch set with `id`, `version`,
`source` and its origin (group or profile). The backup sibling stores that list in its archive.

### 2.12 Detection safety (D11)

| Signal | Behavior |
|---|---|
| Probe by fixed id | D30 hiding blocks it for every user extension while the toggle is on. |
| `externally_connectable` | Stock behavior (app spec A34): only a site that the extension lists can message it. Chrome refuses `<all_urls>` and top-level wildcards there, so a probe site cannot list itself. |
| Content-script changes | Stay visible, as in stock Chrome. MetaMask's `window.ethereum` is one. A real user with the same extension shows the same change. |
| The set of extensions | Can link profiles. The shared-set warning below covers it. |
| A phone profile | Chrome on Android runs no extension. The editor warns and asks before one turns on. |

The sites-visible set of a profile holds each extension of its launch set that a site can observe:

- an extension with a content script whose matches include `<all_urls>`, `*://*/*`, `http://*/*` or
  `https://*/*`;
- with Hide extensions off, also each extension with web-accessible resources.

When 5 or more profiles share one identical sites-visible set of 2 or more extensions, the library
shows a warning with the count, and each such profile shows it in its editor. "Show profiles" opens
the home filtered to them. A set of one extension never warns, because one common extension links
little. The thresholds are fixed in v1 (Q2).

A phone profile is one whose device config has `navigator.userAgentData.mobile` true. Its editor
section shows "Chrome on Android runs no extensions. A site that sees one here can tell this is not
a phone." Turning an extension on there needs a confirmation in the editor.

User extensions add no automation signal. The engine gets no DevTools port, and
`navigator.webdriver` stays false. The extension traffic uses the profile proxy and its DNS and
WebRTC guards, because the extensions run in the same browser network context.

### 2.13 Screens and API (D12)

Today the home has no Extensions place, and the editor has no Extensions section. The repository
keeps no capture of the shipped screens.

![Extensions library with four extensions and the empty state](assets/2026-11-22-profile-extensions/library.svg)

![Profile editor with the new Extensions section](assets/2026-11-22-profile-extensions/editor-extensions.svg)

The add and assign dialogs:

![Add from the Web Store, a refused add, and the group assignment](assets/2026-11-22-profile-extensions/dialogs.svg)

The built dialogs beside their board (D12). The core ran with the fake engine and a temporary data
dir, seeded with signed `.crx` fixtures and no network, and headless Chrome captured the page.

| Board | Built |
|---|---|
| ![Dialogs board](assets/2026-11-22-profile-extensions/dialogs.svg) | ![Built add preview, Manifest V2 refusal and assign dialog](assets/2026-11-22-profile-extensions/built-dialogs.png) |

Components:

| Element | Component | Note |
|---|---|---|
| Extensions place | `TopBar` `PLACES` entry | New icon `puzzle` in `ui/icons.tsx`, from lucide `puzzle`. |
| Library screen | New `screens/Extensions.tsx` with `PageHeader`, `Banner` and `Button` | New screen, because no list of library items exists. |
| Library row | New `ExtensionRow` | Icon, name, mono id, source chip, version and update chip, usage, Assign, menu. |
| Status chips | The kit chip of `ProfileTile` | Reused. |
| Add dialog | `ui/Dialog.tsx` with three source tabs | Reused dialog. The tabs are new and local to the dialog. |
| Assign dialog | `ui/Dialog.tsx` with checkbox rows | Reused. |
| Editor section | New `screens/editor/ExtensionsGroup.tsx` with `Section` and a `select` per row | Follows the other editor groups. |
| Warnings | `Banner` tones `warn` and `info` | Reused. |
| Extension icon | The manifest icon, served by `GET /api/extensions/:id/icon` | The boards draw an initial in its place, because store icons are third-party art. |

New core routes:

| Route | Purpose |
|---|---|
| `GET /api/extensions` | Library rows with usage counts, update state and the shared-set warnings |
| `POST /api/extensions/stage` | Stage an add from a store ref, a `.crx` upload or a folder path |
| `POST /api/extensions/stage/:stageId/commit`, `DELETE /api/extensions/stage/:stageId` | Commit or cancel a staged add or update |
| `POST /api/extensions/check-updates`, `POST /api/extensions/:id/check-update` | Check the Web Store |
| `POST /api/extensions/:id/update` | Apply the available version. Needs `{"acceptPermissions":true}` when it adds permissions. |
| `POST /api/extensions/:id/rollback` | Swap to the previous version |
| `POST /api/extensions/:id/replace` | Stage a new `.crx` or folder for the same id |
| `PUT /api/extensions/:id/groups` | `{"groupIds":[...]}` |
| `DELETE /api/extensions/:id?removeData=true` | Remove from the library |
| `GET /api/extensions/:id/icon` | The manifest icon |
| `GET /api/profiles/:id/extensions` | The launch set and every library entry with its state for this profile |
| `PUT /api/profiles/:id/extensions/:extensionId` | `{"state":"on"}`, `"off"` or `"inherit"` |
| `POST /api/profiles/:id/extensions/:extensionId/remove-data` | Set `purge_pending` |

Each route is a thin call into a new `extensionLibrary` service in `app/core/src/`. The download
client and the CRX3 reader sit in their own files.

### 2.14 The automation socket (D13)

| Path to the socket | Why it is closed |
|---|---|
| An extension API | Manifest V3 has no API that opens a unix socket or a named pipe. `chrome.sockets` belonged to Chrome Apps, which the library refuses. |
| Network APIs (`fetch`, WebSocket) | They reach TCP and HTTP origins, not a unix socket or a pipe. |
| The socket folder | Mode 0700, owned by the user. The engine serves one client, and the core holds it from launch to stop. A later client gets `busy`. |
| The `evaluate` world | `ISOLATED_WORLD_ID_ANTIDETECT_AUTOMATION` sits below the extension world ids, so no extension content script shares it. |
| Extension pages as tabs | The automation tab list and the tab methods leave out `chrome-extension://` tabs. An agent cannot drive a wallet popup or an options page (Q3). |
| A native messaging host | Runs as the user and could reach the folder. The app installs no host (Exclusions). The risk stays in 3.5. |

## 3. Delivery and validation

### 3.1 Migration and configuration

1. `contracts/db/app-schema.sql` gains the three tables with `CREATE TABLE IF NOT EXISTS`. An
   existing database gets them at the next core start. No row of any other table changes.
2. The core creates `<dataDir>/extensions/` at the first add.
3. A profile with no extension rows and a group with none launches with the same engine arguments
   as before.
4. A migration never deletes a user-data-dir or extension data.

No new env key and no new core config key.

### 3.2 Documentation

- `docs/architecture.md`: the library, its tables and the launch path.
- `contracts/src/engine-ipc.md` and `contracts/src/engineIpc.ts`: `LaunchResult.removedExtensionData`.
- `engine/channel.md`: `--load-extension` use, the Enhanced Safe Browsing gate removal and
  `--antidetect-remove-extension-data`.
- `engine/build/README.md`: the new check `verify-user-extensions.sh`.
- The library empty state and the dialog lines are the user help. No separate help page.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| CRX3 reader | A test builds a CRX3 with a test key. The reader returns the id from the key. A changed byte, a CRX2 header and a missing proof each fail with their refusal. |
| Publisher proof | A store package without the Google publisher proof is refused. A `.crx` source without it is accepted. |
| Unpack safety | An archive with `../x`, an absolute path or a symlink is refused, and nothing is written outside `.staging/`. |
| Id stability | A folder without `key` gets one. Two version folders of one entry give the same id. A second add with a known id is refused. |
| Refusals | MV2, a high `minimum_chrome_version`, `app` and `theme` each return their refusal text, and commit fails. `proxy` returns its risk, and commit needs `acceptRisks`. |
| Store link parsing | Both link forms and a bare id give the id. Any other text is refused. |
| Download URL | A fake update server records `prodversion=141.0.7390.54` and `acceptformat=crx3`. |
| Launch set | Group plus profile `on` minus profile `off`, sorted by id, in a unit test of the service. |
| Engine command | An empty list adds no `--load-extension`. Two folders give one switch with both paths. A comma in a path fails the launch. |
| Update claim | Two calls for one stale entry: one checks, the other skips. |
| Needs review | An update that adds a host permission keeps the old version until `acceptPermissions`. |
| Purge path | With the fake engine, `purge_pending` adds the switch, `removedExtensionData` comes back, and the flag clears. |
| Shared-set warning | 5 profiles with one 2-extension visible set warn. 4 profiles, or a 1-extension set, do not. Hiding off adds web-accessible extensions to the set. |
| Mobile confirm | The editor asks before an extension turns on in a phone profile. |
| UI | Tests of the library, the add dialog, the assign dialog and the editor section, against the fake client. |
| Engine check | `engine/build/verify-user-extensions.sh <chrome>` on a compiled binary, in headless mode (R18 to R21). |

The gate is `ah config get harness.gateCommand`. This document renders with
`ah spec render docs/specs/2026-11-22-profile-extensions.md`.

### 3.4 Live qualification

- **L1. Store add and page check.** On a Linux host, with a temporary data dir and the real engine on
  a private `kwin_wayland --virtual`, add MetaMask by its store link. Record the id, the version and
  the manifest version. Turn it on in one profile and launch it hidden. On a test page, record
  `typeof window.ethereum` and the result of a load of a web-accessible resource by the fixed id,
  with hiding on and off. No wallet is created.
- **L2. No developer-mode bubble.** In the same run, take a screenshot of the hidden window after
  start, and record that no bubble or infobar names developer mode or command-line extensions.
- **L3. Update check.** Run "Check for updates" against the real service and record the answer for
  the installed version.

### 3.5 Risks

- **Store endpoint change.** Google can change the link forms or the update service. The add then
  fails with the HTTP status and the id. The `.crx` and folder sources still work.
- **An extension that changes the fingerprint.** A user-agent switcher or a canvas blocker can
  contradict the device config. The app cannot detect every such extension. The existing self-test
  shows the result.
- **Remove in `chrome://extensions`.** The user can remove a command-line extension inside the
  browser. Chromium then deletes its data, and the next launch loads it empty.
- **Rollback and data format.** An older version can fail to read data that a newer one wrote. The
  rollback dialog says so.
- **Native messaging host.** A host that some other software installs at system level runs as the
  user and could reach the socket folder between a stop and the next launch. The engine's
  one-client rule limits it while a session runs.
- **Wallet data in an export.** The profile archive carries extension data, such as a wallet vault.
  The backup sibling encrypts the archive.
- **Launch time.** Each extension adds load time at start. No measurement exists yet. L1 records
  the launch time with and without MetaMask.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Should Web Store downloads go through a chosen saved proxy instead of the direct connection? | Direct connection. |
| Q2 | Should the shared-set warning rate rarity by the store's user counts, and should its thresholds be settings? | No user counts. Fixed at 5 profiles and 2 extensions. |
| Q3 | Should an agent be allowed to drive extension pages, such as a wallet confirmation popup? | No. The automation tab list leaves out `chrome-extension://` tabs. |
| Q4 | Should the app block or list extensions that the user installs inside the browser window? | Neither. They stay under the browser's control. Whether in-browser store installs work in this engine is not checked. |
| Q5 | Should an extension with the `proxy` permission be allowed with a warning? | Answered by A2: allowed after a person accepts the risk. |
| Q6 | Should a phone profile refuse extensions instead of asking? | It warns and asks for a confirmation. |
| Q7 | Should a clone copy the extension data? | No. Only the rows. |


### Real-engine readings, 2026-11-23

Engine: a component build of Chromium 141.0.7390.54 from main plus the engine-lane fixes, built on a Linux host. Every run used a private Xvfb, a private `kwin_wayland --virtual` or new headless.

| Row | Check | Result |
|---|---|---|
| R2 | `verify-user-extensions.sh` `r2_enhanced_safe_browsing` | PASS |
| R12 | `r12_purge` | PASS |
| R18 | `r18_omitted_keeps_data` | PASS |
| R19 | `r19_screenshot` | PASS. The screenshot shows one window, tab "plain", no bubble, infobar or banner; the person's reading at L2 is still owed. |
| R20 | `r20_no_automation_signal` | PASS |
| R21 | `r21_extension_traffic_uses_proxy` | PASS |
| D9 | `d9_on_again_reads_data` | PASS |
| D10 | `d10_update_and_rollback` | PASS |
| D11 | `verify-hide-extensions.sh` | PASS: hidden gives a failed page load, a session guid host and no `chrome.runtime` |
| D13 | `d13_extension_tabs_hidden` | PASS |

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: every open question of section 3 takes its default as the answer, and the build starts. |
| A2 | 2026-12-21, the owner on the refused Proton VPN package: "why I can't install protonVPN ? fix it, instead of blocking: "I accept" checkbox". The `proxy` permission becomes an accepted risk (2.8), and D7 and Q5 change to match. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | A profile launch passes its launch set to the engine as one `--load-extension` switch of library version folders, and a profile with no extension gets no such switch. | Unit tests of `buildRealEngineCommand` and of the session launch. | merged |
| R1 | A launch fails with a message that names the path when a folder path holds a comma, and on Windows when the command line passes 32767 characters. | Unit tests. | merged |
| R2 | The engine loads `--load-extension` extensions also when Enhanced Safe Browsing is on in the profile. | `verify-user-extensions.sh` sets the pref and reads the extension's page change. | merged |
| D2 | Every library entry keeps one Chrome id: the store id for a store or `.crx` source, and a generated stable id for a folder without `key`. | CRX3 reader and id tests. L1 records the MetaMask id equal to its store id. | merged |
| R3 | A second add with an id that the library holds is refused, and the dialog offers the update path. | Service and UI tests. | merged |
| D3 | Library entries persist in `extensions`, `group_extensions` and `profile_extensions`, and their files in `<dataDir>/extensions/<id>/<version>/`. A core restart keeps the library. | Store tests on a temp database and data dir. | merged |
| D4 | The launch set equals the group's extensions plus the profile's on rows minus its off rows, and a change reaches a running profile only at its next launch. | Service tests. A UI test of the restart banner. | merged |
| R4 | A profile on an engine older than an extension's minimum Chrome launches without it and gets a warning that names it. | Service test with two engine versions. | merged |
| D5 | An add is staged, verified and shown with its permissions and reach before commit, from a store link or id, a `.crx` upload or a folder path. | API and UI tests of the three sources. | merged |
| R5 | The unpack refuses `..`, absolute paths, symlinks, a package over 256 MB and an unpacked size over 512 MB, and writes nothing outside `.staging/`. | Unit tests with crafted archives. | merged |
| R6 | A staged add that is not committed or cancelled is gone after 1 hour. | Unit test with a fake clock. | merged |
| D6 | A store add downloads from `clients2.google.com/service/update2/crx` with `prodversion` equal to the engine's Chrome version over the direct connection, and the dialog says so. | Fake update server test. L1 records a real download. | merged |
| R7 | A store package without the Google publisher proof is refused. | CRX3 reader test. | merged |
| D7 | The library refuses Manifest V2, a minimum Chrome above the engine, CRX2 or unsigned files, apps and themes, each with its own text. | Service tests per case. A UI test of the refused dialog. | merged |
| A2 | A package with the `proxy` permission stages with the risk `proxy_permission`. Commit without `acceptRisks` naming it answers 422 and adds nothing; with it the package enters the library. The Add and Install dialogs keep the commit button off until "I accept this risk" is ticked. `install_extension` refuses the package. | Service tests of stage, commit with and without the acceptance, and the agent refusal. UI tests of both dialogs. | merged |
| R8 | The `privacy`, `debugger` and `nativeMessaging` permissions show their warnings in the preview and do not block the add. | Service and UI tests. | merged |
| D8 | "Check for updates" and the 24-hour check find a newer store version, and each stale entry is checked by only one caller. | Fake update server test with two concurrent calls. L3 records a real answer. | merged |
| R9 | An update that adds a permission, a host permission or a content-script match waits for the user, and the old version stays in use until the user accepts. | Service and UI tests. | merged |
| R10 | Rollback swaps to the previous version, and the core keeps only the current and previous folders once no running session uses an older one. | Service tests with a running fake session. | merged |
| R11 | A `.crx` or folder entry takes a new version through Replace, which refuses another id. | Service test. | merged |
| D9 | Off keeps the extension data, and On brings it back with its data. | `verify-user-extensions.sh` writes data, launches without the extension, launches with it, and reads the data back. | merged |
| R12 | Remove data clears all storage of the extension at the next launch before extensions load, and the launch result lists the cleared id. | `verify-user-extensions.sh` checks storage is empty after the purge launch. Fake engine test of the core path. | merged |
| R13 | Remove from library lists the profiles and groups that use the entry, and with the data box checked it marks every such profile for purge. | API and UI tests. | merged |
| D10 | Extension data survives a restart, an update to a new version folder and a rollback. | `verify-user-extensions.sh` with two version folders of one key. | merged |
| R14 | A clone copies the extension rows and no extension data, and a profile delete removes its rows. | Store tests. | merged |
| R15 | `GET /api/profiles/:id/extensions` returns the launch set with id, version, source and origin. | API test. | merged |
| D11 | With Hide extensions on, a page cannot load a user extension's resource by its fixed id and gets no `chrome.runtime` from it. | `verify-hide-extensions.sh` stays green. L1 records both probes. | merged |
| R16 | 5 or more profiles with one identical sites-visible set of 2 or more extensions show the shared-set warning in the library and in each editor, and smaller cases do not. | Service and UI tests. | merged |
| R17 | A phone profile shows the Android warning, and an extension turns on there only after a confirmation. | UI test. | merged |
| D12 | The top bar has an Extensions place with the library, and the editor has an Extensions section, as the boards show. | UI tests. A built screenshot beside the dialogs board. | merged |
| D13 | The automation tab list and the tab methods leave out `chrome-extension://` tabs. | `verify-user-extensions.sh` opens an extension page and lists tabs over the IPC. | merged |
| R18 | A launch that omits an extension leaves its data on disk. | `verify-user-extensions.sh`. | merged |
| R19 | No developer-mode bubble or infobar appears for app extensions. | L2 screenshot. | merged |
| R20 | A user extension adds no DevTools port and leaves `navigator.webdriver` false. | `verify-user-extensions.sh` reads both with one extension loaded. | merged |
| R21 | Extension traffic leaves through the profile proxy. | `verify-user-extensions.sh` points the profile at a local recording proxy and sees the extension's request there. | merged |
| R22 | A profile with no extensions launches with the same engine arguments as before this change. | Unit test against a recorded argument list. | merged |
