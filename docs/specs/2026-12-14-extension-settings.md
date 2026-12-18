# Managed settings per extension

Date: 2026-12-14
Status: approved

Each new profile with the Authenticator extension opens `https://authenticator.cc/docs/en/chrome-issues`
on its first launch. The extension opens that page from `chrome.runtime.onInstalled` unless the
managed storage key `disableInstallHelp` is `true`. Managed storage comes only from administrator
policy, and the engine reads no policy today. The user asked for a general mechanism, with this
value as a shipped default and no special case in code.

This spec delivers:

1. **Engine support.** A per-launch switch and an automation method feed managed storage values
   to the extensions of one engine process. No machine-wide policy file and no root.
2. **A settings table in the library.** Each extension of the library has managed settings: the
   shipped defaults, then the user's values on top.
3. **Shipped defaults.** One defaults file in the core. Authenticator gets `disableInstallHelp: true`.
4. **A settings form.** The extension library shows a form built from the extension's own
   `storage.managed_schema`. A change reaches running profiles at once.

## 1. Scope and current behavior

### 1.1 What the user asked

> why fucking new profile with Authenticator installed always OPEN THIS FUCKING URL

> can you make it like not hardcode but I don't know some extensions config and this is the default

The user, 2026-12-14. The analysis offered two delivery paths: engine support (A) or machine policy
files (B). The user answered "Option A send agents to build".

### 1.2 Current behavior

- The core loads the launch set with `--load-extension=<folders>` (profile-extensions spec 2.2),
  and live loads with the automation method `load_extensions` (extensions-marketplace spec 2.7).
- Chromium reads `chrome.storage.managed` from `ManagedValueStoreCache`, which reads the policy
  service namespace `POLICY_DOMAIN_EXTENSIONS/<extension id>`. The schema registry drops every
  value that the extension's `storage.managed_schema` does not declare.
- Chromium's `--policy` switch works only in a non-official build. A test on engine
  159.0.8154.58 with `--policy='{"3rdparty":...}'` still opened the help page.
- Authenticator 8.0.1 (`bhghoamapcdpbohphigoooaddinpkbai`) declares `storage.managed_schema` as
  `schema.json`, with `disableInstallHelp` as a boolean.

### 1.3 Related specs

| Spec | Relation |
|---|---|
| `2026-11-22-profile-extensions.md` | The library tables, the launch set, the install path. 2.2 says "the engine runs no policy". This spec adds the extension policy domain only. |
| `2026-12-09-extensions-marketplace.md` | Live load into a running profile (2.7). |
| `2026-12-14-extension-automation.md` | The automation methods for extensions. The new method sits beside them. |

### 1.4 Exclusions

- Chrome policy (the `POLICY_DOMAIN_CHROME` namespace). The engine still runs no browser policy.
- Settings per profile or per group. Settings live on the library entry and apply to every profile.
- Team sharing of settings. The library stays local (profile-extensions 2.4).
- The Python and Node clients. The HTTP route serves scripts.
- An extension without `storage.managed_schema`. Chromium gives it no managed storage.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | The engine adds a policy provider for the extension domain only. | Managed storage reads the policy service. A provider is the supported entry. | Machine policy files (path B): root on Linux, every profile gets the same values. |
| D2 | The switch `--antidetect-extension-policy=<file>` names a JSON file. | A file keeps quotes out of the command line on Windows. | Inline JSON on the switch. |
| D3 | The automation method `set_extension_policy` replaces the provider's values in a running engine. | Live load and an edit in the library reach a running profile without a restart. | Restart to apply. |
| D4 | Settings are library-wide: the defaults file, then the user's values per key. | The user asked for "some extensions config and this is the default". | Per-profile settings (exclusion). |
| D5 | The form comes from the extension's `storage.managed_schema`. | Each extension documents its own keys. No list to keep in the core. | A raw JSON field only. |
| D6 | The engine hides the managed state from the user. | A "Managed by your organization" line is a visible change of a stock Chrome. | Accept the line. |

### 2.2 Engine provider (D1, D2, D6)

New files `chrome/browser/antidetect/extension_policy_provider.{h,cc}` under `engine/overrides/`.
The class is a `policy::ConfigurationPolicyProvider`. A new integrate step registers it in
`ChromeBrowserPolicyConnector` beside the platform provider, and adds the files to the build.

The file format:

```json
{ "<extension id>": { "<key>": <JSON value> } }
```

- The provider reads the file once, before the first extension loads. Each id becomes the
  namespace `POLICY_DOMAIN_EXTENSIONS/<id>` at level mandatory, scope user.
- An id that is not 32 letters `a` to `p` is skipped, with one log line that names it.
- A file that does not parse, or a path that does not exist, gives one error log line and an
  empty bundle. The browser starts.
- No switch: the provider holds an empty bundle and reports its first load complete.
- Early reads. Chromium queues every `chrome.storage.managed` read until the policy service is
  ready, about 3.4 seconds after a fresh start. Authenticator gives the read 10 ms. A read for an
  extension that the provider holds values for is answered at once from a locked snapshot
  (`extension_policy_snapshot.{h,cc}`). Other extensions keep the queue. This early answer is not
  filtered by the schema. The later policy update writes the filtered values.
- `chrome://management`, the app menu and `chrome://settings` show no "managed" text with
  extension values only. The builder confirms which status provider in 159 reads the policy, and
  keeps the extension domain out of it.

### 2.3 Automation method (D3)

`set_extension_policy` takes `{ "policy": { "<extension id>": { ... } } }`. It replaces the whole
bundle of the provider and calls `UpdatePolicy`. The method answers after the policy service has
the new bundle. An extension sees the change through `chrome.storage.onChanged` on area
`managed`. The method follows the access rules of the other extension methods (2026-12-14
extension-automation spec).

### 2.4 Defaults file (D4)

`app/core/src/extensionSettingsDefaults.json` holds the shipped defaults, keyed by extension id:

```json
{
  "bhghoamapcdpbohphigoooaddinpkbai": { "disableInstallHelp": true }
}
```

Each entry has a comment line in the spec of the change that adds it, never in the file. A test
checks that each id is a valid extension id and each value is a JSON object.

### 2.5 Library storage (D4)

A new nullable column `managed_settings` (JSON object) on `extensions` in
`contracts/db/app-schema.sql`, with its migration. It holds the user's values only.

The effective settings of an extension are the defaults entry, then each key of
`managed_settings` on top. A user value replaces the default value of the same key. A user value
of `null` removes that key from the effective settings. "Reset" writes `NULL` to the column.

### 2.6 Validation

A write checks each key against the top-level `properties` of the extension's managed schema.
It refuses with 422 an unknown key or a value of the wrong JSON type (`boolean`, `string`,
`number`, `integer`, `array`, `object`). The message names the key and the expected type. The
core does not check nested schemas: Chromium's schema registry filters them.

An extension with no `storage.managed_schema` refuses every write with 422. Its defaults entry is
ignored.

### 2.7 Launch and live paths

- At launch, the core writes the effective settings of the launch set to
  `extension-policy.json` beside the other per-launch files of the session. It passes the switch
  only when at least one extension of the set has effective settings.
- Before `load_extensions` of a live load, the core calls `set_extension_policy` with the
  effective settings of the extensions that the running session then holds.
- After a write of `managed_settings`, the core calls `set_extension_policy` on each running
  session that holds the extension.
- An engine without the method gets the settings at its next launch. The result carries the
  warning text of the other "needs restart" cases.

### 2.8 API

| Route | Body | Answer |
|---|---|---|
| `GET /api/extensions/:id/managed-settings` | none | `{ schema, defaults, user, effective }`. `schema` is `null` with no managed schema. |
| `PUT /api/extensions/:id/managed-settings` | `{ "settings": { ... } }` or `{ "settings": null }` | The same object after the write, plus `liveApply` per running session. |

The MCP tool list gets no new tool.

### 2.9 Screen (D5)

The library row of an extension with a managed schema gets a "Settings" action. It opens a dialog
with one field per top-level property of the schema:

| Schema type | Field |
|---|---|
| `boolean` | A switch with three states: default, on, off. |
| `string`, `number`, `integer` | An input. Empty means default. |
| `array`, `object` | A JSON text field. Empty means default. |

Each field shows the schema `title`, the `description` as help text, and the default value from
the defaults file. "Reset to defaults" clears the user's values. "Save" writes them and shows the
live apply result as a toast.

## 3. Delivery and validation

### 3.1 Engine release

The engine change ships in a new release of the same Chromium version, 159.0.8154.58. Linux x64
builds on Ubicloud CI. Mac arm64 and Windows x64 build on their build machines. The core works
with an older engine: the switch is unknown there, and Chromium ignores it.

### 3.2 Checks

- Unit tests of the provider file parser where the tree allows them, else a real-engine probe.
- Core tests: merge, validation, file write at launch, the switch, the live calls, the routes.
- UI tests: the form from a schema, the three-state switch, reset and save.
- The fake engine accepts the switch and the method, and records both for the tests.

### 3.3 Risks

| Risk | Answer |
|---|---|
| The extension reads managed storage before the policy service is ready. | Measured on the Mac build: the first read took 3.4 s, and Authenticator waits 10 ms. The early-read answer of 2.2 brings it to 2.2 ms. R6 checks a fresh profile. |
| A live update races the extension's `onInstalled`. | The core awaits the method answer before `load_extensions`. R7 checks it. |
| A status provider reads the new provider and shows "managed". | D6, R8. |

### 3.4 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Should a profile or a group override the library settings? | No. Library-wide only. |

## 4. Amendments

None yet.

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| R1 | The engine provider reads `--antidetect-extension-policy` into the extension domain. | Override files, the integrate step and its anchor test exist on main. | merged |
| R2 | A bad file or a bad id logs and starts the browser with no extension values. | Code path and a probe or unit test. | merged |
| R3 | `set_extension_policy` replaces the bundle in a running engine. | Method file, registration, and a probe. | merged |
| R4 | The defaults file ships Authenticator `disableInstallHelp: true`, and a test checks the file. | File and test on main. | merged |
| R5 | `managed_settings` column, merge rules of 2.5, validation of 2.6, routes of 2.8. | Core tests on main. | merged |
| R6 | A fresh profile with Authenticator on a built engine opens no help page. | Real-engine run: the tab list holds no `authenticator.cc` URL. | deployed |
| R7 | A live load of Authenticator into a running profile opens no help page. | Real-engine run of the live load path. | deployed |
| R8 | No "managed" text appears with extension values only. | Real-engine read of `chrome://management` and the app menu. | deployed |
| R9 | The launch writes `extension-policy.json` and passes the switch only when settings exist. | Core tests with the fake engine. | merged |
| R10 | A settings write reaches each running session that holds the extension. | Core test, and a real-engine read of `chrome.storage.managed`. | merged |
| R11 | The Settings dialog of 2.9 works for every schema type. | UI tests on main. | merged |
| R12 | Engine release for Linux x64, Mac arm64 and Windows x64 with the change. | Release assets on the public repo. | pushed |
