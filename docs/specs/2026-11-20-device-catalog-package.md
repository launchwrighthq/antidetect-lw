# Device catalog package

Date: 2026-11-20
Status: in-progress - build started 2026-11-20; amendment A1 built after it

The device catalog is the set of real devices that the app ships: 55 JSON files in
`app/core/devices/`, 26 Android phones and 29 desktops and laptops. Each file holds a full
`DeviceConfig` that claims Chrome 141. Only the app core can read the catalog today. A direct
HTTP client, such as curl_cffi 0.17.0, needs the same devices, but curl_cffi has no Chrome 141
target. A Chrome bump of the engine also means an edit of all 55
files by hand.

This spec delivers:

1. **One device catalog package in this repository.** It holds the device files once and gives a
   TypeScript reader for the app core and a Python reader for other projects.
2. **Devices separate from Chrome releases.** A device file holds only the facts of the machine. A
   release file holds the facts of one Chrome major. A render step joins one device and one major
   into a full `DeviceConfig`.
3. **Browser headers for a direct HTTP client.** The Python reader gives the user agent, the
   `sec-ch-ua` headers and the matching curl_cffi target for one device and one Chrome major.
4. **A versioned wheel.** A build script writes one pure-Python wheel at a release tag. A client project
   vendors that wheel.

## 1. Scope and current behavior

### 1.1 What the owner asked

The device list is readable by other projects, such as a web client. The catalog stays in this
repository and ships as a versioned package that another project includes (option B).

### 1.2 Acting accounts

No live account. The build reads committed device files and writes files in this repository. A project
that uses the wheel copies it into its own tree (Q1).

### 1.3 Current implementation (local `main`)

| Area | Implemented | Gap |
|---|---|---|
| Device files | `app/core/devices/<id>.json`, 55 files, each `{id, label, class, platform, source, deviceConfig}`. Provenance in `app/core/devices/README.md`. | Every file repeats the Chrome 141 fields. No reader outside the core. |
| Core reader | `app/core/src/deviceCatalog.ts` loads and validates each file at start. `hardwarePresets.ts` turns the catalog into presets. `withCatalog` merges the catalog under the device database. | Reads a folder of the core package. Has no notion of a Chrome major. |
| Contract | `contracts/src/deviceConfig.ts` (`DeviceConfig`, `validateDeviceConfig`) and `contracts/device-config.schema.json`. | The contract covers the full config only. No contract for a device without its release fields. |
| Engine version | `DEFAULT_CHROMIUM_BASE_VERSION = "141.0.7390.54"` in `app/core/src/config.ts`. | Nothing links this value to the catalog files. |
| Engine check script | `engine/build/verify-mobile-viewport.sh` reads two files of `app/core/devices/` with `python3 -I`. | Reads a path that this spec moves. |
| Gate | `tools/verify.sh`: TypeScript typecheck, package tests, `ruff` and `pytest` in `data/`. | No Python step for a second Python project. |
| Consumer inclusion | A uv project installs a vendored wheel from `vendor/` through a `[tool.uv.sources]` path entry. | No device data. |

A survey of the 55 files on 2026-11-20 found eight fields that depend on the Chrome release, and
each one follows one rule per platform:

| Field | Value in every file | Rule |
|---|---|---|
| `chromeVersion` | `141.0.7390.54` | The full version of the release. |
| `navigator.userAgent` | One reduced string per platform, `Chrome/141.0.0.0` | The release template of the platform. |
| `navigator.appVersion` | The user agent without the `Mozilla/` prefix | Same rule in all 55 files. |
| `navigator.userAgentData.brands` | `Google Chrome` 141, `Not?A_Brand` 8, `Chromium` 141 | The release brand list. |
| `navigator.userAgentData.fullVersionList` | The same brands with `141.0.7390.54` and `8.0.0.0` | The release full version list. |
| `plugins`, `mimeTypes` | 5 PDF plugins and 2 MIME types on desktop, empty on Android | The release list of the device class. |
| `tls.templateId` | `chrome-141-<os>-<arch>` | `<os>` is `win`, `mac`, `linux` or `android`. `<arch>` is `arm64` on Android, else `arm64` for architecture `arm` and `x64` for `x86`. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| `2026-11-19-antidetect-app.md` D33 (one JSON file per real device, loaded by the core) | The files move to the package and lose their release fields. The core renders them at the engine major. The device list that an operator sees does not change. |
| A direct HTTP client that claims a real browser | The package can give that client a consistent device header set. |

### 1.5 Exclusions

- No change in a project that uses the wheel. The copy of the wheel and its `pyproject.toml` line
  belong to that project (Q1).
- No package registry and no publish to origin. The wheel is a local build output.
- No change to the Python `data` package: its generator, collector and `version.py` keep their own
  Chrome 141 values.
- No new device and no new measurement, except the Chrome 152 release values that the 2026-11-19
  BrowserStack run already recorded.
- No `Accept-Language` or locale header. The locale belongs to the profile, not to the device.
- The BrowserStack collector script stays outside the repository, as the current README says.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | One package at `packages/device-catalog/` with a TypeScript part (`@antidetect/device-catalog`, a workspace package, published on npm as `@launchwrighthq/antidetect-lw-device-catalog`) and a Python part (distribution `antidetect-lw-device-catalog`, module `antidetect_device_catalog`). Both read the same JSON files (2.2). | The schema, the engine and the real-site checks that prove a device live here. One commit changes the data and its readers together. | A separate repository: each schema change and each Chrome bump needs two coordinated changes. A daemon API only: a worker or CI job would need a running app for a data lookup. |
| D2 | A device file holds the machine facts only. The eight release fields of 1.3 are absent from it (2.3). | A device does not change when Chrome changes. Each consumer then claims the Chrome major that its browser or HTTP client really sends. | Keep a full `DeviceConfig` per file: the consumer would claim Chrome 141 over a TLS fingerprint of another major. |
| D3 | A release file `releases/chrome-<major>.json` holds the release facts. The package ships Chrome 141 (the engine), Chrome 152 (the newest curl_cffi 0.17.0 target) and, by A1, Chrome 131 (the one curl_cffi Android target, D11) (2.4). | The engine runs 141. curl_cffi 0.17.0 has no 141 target, and its default is `chrome152`. | Compute brands from the major at run time: the stored list is the measured value and a reviewer can read it. |
| D4 | `render(device, major)` returns a full `DeviceConfig` by the rules of 1.3. An unknown major is an error that names the majors the package has. Render never falls back to another major (2.5). | A fallback sends a version that the browser does not have, the tell that the 2026-11-19 brand-list fix removed. | Fall back to the nearest major. |
| D5 | The Python part gives `headers(device, major)`: the user agent, `sec-ch-ua`, `sec-ch-ua-mobile`, `sec-ch-ua-platform` and the curl_cffi target name. A platform with no curl_cffi target for that major is an error (2.6). D14 revises the error text and adds three client hints. | The headers and the TLS fingerprint must claim the same browser. | Return a desktop target for an Android device: the TLS fingerprint then disagrees with the mobile headers. |
| D6 | A device id keeps its values forever. A lock file holds a hash per id, and a test fails when a hash changes or an id disappears. A correction ships as a new id, and the old file gets `"retired": true` (2.7). | A client project and the app store a device id per account or profile. A changed id changes a live fingerprint. | Let a release edit a device in place. |
| D7 | The core reads the catalog through the TypeScript part and renders each device at the major of `DEFAULT_CHROMIUM_BASE_VERSION`. The rendered configs equal the current files. `app/core/devices/` is removed (2.8). | One copy of the data. The engine sees no change. | Keep the old folder as a second copy. |
| D8 | The Python part uses the standard library only, needs Python 3.12 or newer, and has a command line: `python -m antidetect_device_catalog list`, `render <id> --chrome <major>` and `headers <id> --chrome <major>` (2.6). | A consumer installs it with no dependency conflict. The command line also serves the engine check script. | Depend on `pydantic` or `jsonschema`: a vendored wheel then pulls packages into the consumer. |
| D9 | `tools/build-device-catalog-wheel.sh` writes `antidetect_lw_device_catalog-<version>-py3-none-any.whl`. Since A1 the wheel and a `SHA256SUMS` go to `packages/device-catalog/dist/antidetect-lw-device-catalog/<version>/` (2.9). It refuses a dirty tree, a version mismatch between `package.json` and `pyproject.toml`, and a HEAD without the tag `device-catalog-v<version>`. The first version is `0.1.0` (2.9). | A vendored wheel must come from one known commit. | Build from any tree: two wheels with one version could hold different data. |
| D11 | The package ships `releases/chrome-131.json`. Its `impersonate.Android` is `chrome131_android`, the one Android target of curl_cffi 0.17.1 that is newer than Chrome 99 (2.11). | An Android device then has one release where the headers and the TLS fingerprint claim the same browser. | Map Android at 152 to `chrome152`: no measurement shows that the desktop target equals Chrome on Android, and the target sends desktop headers by default. |
| D12 | Each release file holds `stableDate`: the first day that the Android stable channel served that major (2.11). | The date decides which phones can run that major. | Compute the date from the major at run time: Chrome moved its schedule more than once. |
| D13 | `data/launch-dates.json` holds one launch date per phone, with the announcement date and the source of both. No device file changes (2.12). | A locked device file never changes (D6). A launch date is a fact of the model, not a measured browser value. | Add a field to each device file: all 26 lock lines change, or the hash needs a second exempt field. |
| D14 | `render` and `headers` refuse a device whose launch date is later than the `stableDate` of the release. The error names the device, both dates and the major. `headers` also names the device when the platform has no target, and gives `sec_ch_ua_model`, `sec_ch_ua_platform_version` and `sec_ch_ua_full_version_list` (2.12, 2.13). | A phone cannot ship a Chrome major that left the stable channel before the phone existed. A server that sends `Accept-CH` reads the model. | Offer every phone at every major: a Pixel 10 with Chrome 131 is a combination that no real phone sends. |
| D15 | `list --chrome <major>` and `load_devices(chrome=<major>)` give the devices that the release offers. Each `list` row then holds its `impersonate` value or `null` (2.13). | A consumer picks a phone for its HTTP client with one call. | Let each consumer repeat the date rule. |
| D16 | The Python client and the Node client get `devices()`, the device summaries of `GET /api/devices`. `formFactor` is `mobile` for a phone (2.14). | Before A1 a client had no call that lists a device id. The contract test fixture read the route by hand and kept desktops only. | A client-side copy of the catalog: the daemon already holds the list that it launches from. |
| D10 | A client project includes the wheel as a vendored file and one `[tool.uv.sources]` path line. The package README documents the steps (2.10). | A vendored wheel installs with no GitHub credentials, for example on a remote test host. | A git dependency: it needs GitHub credentials on every environment of the client project. |

### 2.2 Package layout (D1)

```
packages/device-catalog/
  package.json              @antidetect/device-catalog, version 0.1.0
  pyproject.toml            antidetect-lw-device-catalog, version 0.1.0, no dependencies
  README.md                 provenance (moved from app/core/devices/README.md) and inclusion steps
  data/
    devices/<id>.json       device part, one file per device
    releases/chrome-141.json
    releases/chrome-152.json
    devices.lock.json       id -> sha256 of the device file
    device.schema.json      JSON schema of a device file
  src/                      TypeScript reader and render
  python/antidetect_device_catalog/   Python reader, render, headers, command line
  tests/                    TypeScript tests
  python/tests/             Python tests
  tests/fixtures/rendered-141/  three rendered configs: one phone, one Windows, one macOS device
```

The JSON exists once in the repository, under `data/`. The wheel carries a copy of `data/` inside
the Python module. `pnpm-workspace.yaml` adds `packages/*`.

### 2.3 Device file (D2)

A device file keeps the current top fields `id`, `label`, `class`, `platform` and `source`. It adds
an optional `retired` boolean. Its `device` object holds every `DeviceConfig` field except the eight
release fields. `navigator` keeps `platform`, `vendor`, `hardwareConcurrency`, `deviceMemory`,
`languages`, `maxTouchPoints` and `userAgentData` without `brands` and `fullVersionList`.

The reader refuses a device file that holds a release field, a missing required field, an unknown
`platform` or a file name that differs from `<id>.json`. The error names the file.

### 2.4 Release file (D3)

| Field | Content |
|---|---|
| `major` | The Chrome major, a number. |
| `fullVersion` | For example `141.0.7390.54`. |
| `stableDate` | The first day of that major on the Android stable channel, `YYYY-MM-DD` (D12). |
| `brands`, `fullVersionList` | The ordered brand lists, as `navigator.userAgentData` reports them. |
| `userAgent` | One reduced user agent per platform (`Windows`, `macOS`, `Linux`, `Android`). |
| `plugins`, `mimeTypes` | One list per device class (`desktop`, `mobile`). |
| `impersonate` | The curl_cffi 0.17.1 target per platform, or `null` when curl_cffi has none. |
| `source` | Where each value comes from, measured or inferred, with its date. |

Chrome 141 takes the values that the 55 files hold now. Chrome 152 takes the values that the
BrowserStack phones reported on 2026-11-19: full version `152.0.7977.54`, brands `Chromium` 152,
`Not?A_Brand` 24, `Google Chrome` 152 in that order. The GREASE entry of the full list reads
`24.0.0.0`.
The desktop full version and the desktop plugin list of Chrome 152 are inferred from the phone
build and from Chrome 141. The `source` field says so.

| Platform | `impersonate` for 131 | `impersonate` for 141 | `impersonate` for 152 |
|---|---|---|---|
| Windows | `null` | `null` | `chrome152` |
| Linux | `null` | `null` | `chrome152` |
| macOS | `chrome131` | `null` | `chrome152_macos` |
| Android | `chrome131_android` | `null` | `null` |

The 131 column and `stableDate` come from A1 (2.11).

### 2.5 Render (D4)

`render(device, major)` copies the device part and adds the eight release fields by the rules of
1.3. TypeScript and Python give the same object for the same input. The rendered config passes
`validateDeviceConfig`. A major with no release file is an error such as
`no Chrome release 150 in the device catalog; available: 131, 141, 152`. Render also refuses a phone
that is newer than the release (2.12).

### 2.6 Headers and command line (D5, D8)

`headers(device, major)` returns these values. The example is a Windows device at Chrome 152.

| Key | Example |
|---|---|
| `user_agent` | `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36` |
| `sec_ch_ua` | `"Chromium";v="152", "Not?A_Brand";v="24", "Google Chrome";v="152"` |
| `sec_ch_ua_mobile` | `?0` |
| `sec_ch_ua_platform` | `"Windows"` |
| `impersonate` | `chrome152` |

A device whose release `impersonate` entry is `null` makes `headers` raise an error that names the
device, the platform and the major (2.13). The command line prints JSON: `list` prints the ids, labels, classes and
platforms of devices that are not retired; `render` prints the config; `headers` prints the
headers. A failure prints the error on stderr and exits 1.

### 2.7 Stable ids (D6)

`devices.lock.json` maps each id to the sha256 of its device file in a canonical form: keys sorted,
no spaces, UTF-8. A test computes each hash and fails when a locked hash changes or a locked id has
no file. A new device adds its line to the lock file. Setting `retired` is the one allowed edit: the
hash leaves out the `retired` field.

A retired device stays readable by id, so a bound profile still launches. `list` and the core device
list leave it out, and a new profile never draws it as its random device.

### 2.8 Core reader (D7)

`app/core/src/deviceCatalog.ts` keeps its exports and reads the devices through the TypeScript part.
It renders each one at the major of `DEFAULT_CHROMIUM_BASE_VERSION`. The core refuses to start when
the package has no release for that major. `app/core/devices/` is removed, and its README moves to
the package. `engine/build/verify-mobile-viewport.sh` gets its two configs from the command line of
the Python part.

### 2.9 Wheel build (D9)

1. The script checks that `git status --porcelain` is empty.
2. It checks that `package.json` and `pyproject.toml` hold the same version.
3. It checks that the tag `device-catalog-v<version>` points at HEAD.
4. It builds the wheel with `uv build --wheel` into
   `packages/device-catalog/dist/antidetect-lw-device-catalog/<version>/`, and writes `SHA256SUMS` in
   `sha256sum` format beside it (A1). A consumer copies that folder as it is into
   `vendor/antidetect-lw-device-catalog/<version>/`, the layout of the client wheels.
5. It prints the wheel path and its sha256.

A refusal names the check that failed and exits 1. The script never creates or pushes a tag.

### 2.10 Inclusion in a client project (D10)

The package README gives these steps for a project that uses the wheel:

1. Copy the folder `dist/antidetect-lw-device-catalog/<version>/` as it is to
   `vendor/antidetect-lw-device-catalog/<version>/`, and run `sha256sum -c SHA256SUMS` in it (A1).
2. Add one line to `[tool.uv.sources]` in the root `pyproject.toml`:
   `antidetect-lw-device-catalog = { path = "vendor/antidetect-lw-device-catalog/<version>/antidetect_lw_device_catalog-<version>-py3-none-any.whl" }`.
3. Add `antidetect-lw-device-catalog` to the dependencies of the workspace member that picks a device.
4. Run `uv lock`, and commit the wheel, `SHA256SUMS`, the line and the lock file.
5. Store the device id that the caller picked. An upgrade changes the version in the path and
   runs `uv lock` again.

### 2.11 Why Android was absent, and the Chrome 131 release (A1, D11, D12)

The state on local `main`, read on 2026-12-11:

| Layer | State | Effect |
|---|---|---|
| Device files | 26 phones, each with an OS and a GPU profile. `list` prints them. | No exclusion here. |
| Render | Every phone renders at 141 and at 152. | The browser path already serves Android. |
| `headers` | `impersonate.Android` is `null` in `chrome-141.json` and in `chrome-152.json`, so `headers` raises for all 26 phones at both majors. | A consumer that needs `headers` keeps desktops only. |
| curl_cffi | Version 0.17.1 is the newest on PyPI, pre-releases included. Its Android targets are `chrome99_android` and `chrome131_android`. | An Android target exists at Chrome 131 only, and the package has no 131 release. |
| Launch dates | No file holds the launch date of a phone. | A 131 release would offer Chrome 131 on a phone that launched after Chrome 131 left the stable channel. |
| Browser clients | `Client` has no device list call. The contract test fixture `desktop_device` reads `GET /api/devices` by hand and keeps `formFactor == "desktop"`. | A client user gets no device id from the client. |

The missing parts are the 131 release, the launch dates and a device list call.

`releases/chrome-131.json` takes these values:

| Field | Value | Source |
|---|---|---|
| `fullVersion` | `131.0.6778.39` | Chrome VersionHistory API, platform `android`, channel `stable`: the first 131 version served. Read 2026-12-11. |
| `stableDate` | `2024-11-06` | The same API: the first `serving.startTime` of that version. |
| `brands` | `Google Chrome` 131, `Chromium` 131, `Not_A Brand` 24 | The `sec-ch-ua` header that curl_cffi 0.17.1 sends for `chrome131_android` and for `chrome131`, read from a local echo server on 2026-12-11. |
| `fullVersionList` | The same brands with `131.0.6778.39` and `24.0.0.0` | Inferred from the brands, by the rule of the 141 and 152 files. |
| `userAgent.Android` | `Mozilla/5.0 (Linux; Android 10; K) ... Chrome/131.0.0.0 Mobile Safari/537.36` | The same curl_cffi reading. It equals the 141 template with the major 131. |
| `userAgent.macOS` | The 141 template with the major 131 | The curl_cffi `chrome131` reading gives the same string. |
| `userAgent.Windows`, `userAgent.Linux`, `plugins`, `mimeTypes` | The 141 values with the major 131 | Inferred. |

`stableDate` of the two older files comes from the same API: `2025-09-24` for 141 and `2026-08-12`
for 152. `engine/build/release_draft.py` writes the day of reading A as `stableDate`, because real
stable Chrome of that major ran on that day.

curl_cffi `chrome131` sends a macOS user agent, so only macOS gets that target at 131. Windows and
Linux stay `null` at 131.

### 2.12 Launch dates and the offer rule (D13, D14)

`data/launch-dates.json` maps a device id to an object:

| Field | Content |
|---|---|
| `launched` | The first retail day of the model in its first market, `YYYY-MM-DD`. The rule uses this field. |
| `announced` | The day of the vendor announcement. |
| `source` | The name of the page that states the dates: the vendor page, or a named second source. |
| `url` | The address of that page. |

Both readers refuse a launch-date file with an id that has no device file, a date that is not
`YYYY-MM-DD`, or `announced` later than `launched`. A test fails when a phone has no entry. A
desktop has no entry, and the rule does not apply to it.

A release offers a device when the device has no entry, or when `launched` is not later than the
`stableDate` of the release. The rule is strict on purpose. A phone that launched while a major
was still the stable one is refused at that major, because the file does not hold the last day of
a major.

`render` and `headers` refuse a device that the release does not offer, in both languages:

```
google-pixel-10-android16 launched 2025-08-28, after Chrome 131 reached stable (2024-11-06); offered at: 141, 152
```

The core renders every device at the major of an installed engine. The oldest published engine
major is 141, and every catalog phone launched before its `stableDate`. So no launch changes.

### 2.13 Headers for a phone (D14, D15)

`headers(device, major)` gains three fields. A real browser sends them only after the server asks
with `Accept-CH`, so a consumer sends them only then.

| Key | Example for `google-pixel-9-android15` at 131 |
|---|---|
| `sec_ch_ua_model` | `"Pixel 9"` |
| `sec_ch_ua_platform_version` | `"15.0.0"` |
| `sec_ch_ua_full_version_list` | `"Google Chrome";v="131.0.6778.39", "Chromium";v="131.0.6778.39", "Not_A Brand";v="24.0.0.0"` |

A desktop gives `sec_ch_ua_model` `""`, as Chrome does.

When the release has no target for the platform, the error names the device and the majors that
have one:

```
no curl_cffi target for google-pixel-9-android15 (Android) at Chrome 152; Android has a target at: 131
```

`headers` never gives a target of another platform or of another major. The curl_cffi target
`chrome131_android` sends `sec-ch-ua-mobile: ?0` by default, which is wrong for a phone. A consumer
sends every low-entropy header of `headers` itself, so the request holds `?1`.

`list --chrome <major>` prints the devices that the release offers. Each row then has
`impersonate`: the target name, or `null`. `load_devices(chrome=<major>)` gives the same devices.
The TypeScript part gives `isOffered(device, release, launchDates)`.

The limit of the HTTP-client path: a phone has a target at Chrome 131 only. Chrome 131 left the
stable channel in January 2025. At 141 and at 152 a phone works in the browser path only.

### 2.14 Device list in the clients (D16)

| Client | Call | Result |
|---|---|---|
| Python `antidetect-lw` 0.8.0 | `Client.devices()` | The list of `GET /api/devices`: one object per device with `id`, `os`, `deviceClass`, `formFactor`, `chromeVersion`, `complete` and `shortfalls`. |
| Node `@launchwrighthq/antidetect-lw` 0.3.0 | `client.devices()` | The same list. |

The client changes no value of a row. `FakeClient.devices()` gives the answer that a test sets, or
else an empty list. `contracts/src/clientRoutes.ts` gains the route, so the coverage test of each
client names it. The contract test of each client opens one `formFactor: "mobile"` device on a
daemon with the fake engine.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. A one-time script splits each of the 55 files into a device file and checks the release values
   against Chrome 141. It renders each device at 141 and compares the result with the old
   `deviceConfig`, key by key. It stops on the first difference.
2. The commit message records the result of that comparison for all 55 devices.
3. The migration never changes a hardware value, an id or a label.

No env key, database migration or infrastructure changes.

### 3.2 Documentation

- `packages/device-catalog/README.md`: the provenance tables of the old README, the file formats,
  how to add a device, how to add a Chrome release, the build and the consumer steps.
- No change to the env examples.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Render parity with the old files | The migration comparison finds no difference in 55 of 55 devices. |
| Golden fixtures | TypeScript and Python each render the three fixture devices at 141 and get the fixture JSON exactly. |
| Release fields absent | A test finds none of the eight release fields in any device file. |
| Unknown major | Render at 150 fails in both languages with the list `131, 141, 152`. |
| Headers | A Windows device at 152 gives the values of 2.6. A macOS device gives `chrome152_macos`. An Android device at 152 and any device at 141 fail. |
| Android headers (A1) | `google-pixel-9-android15` at 131 gives `chrome131_android`, the mobile user agent, `?1`, `"Android"`, the model `"Pixel 9"` and the 131 brand list. The same device at 152 fails with the text of 2.13. |
| Offer rule (A1) | A phone that launched after 2024-11-06 fails `render` and `headers` at 131 in both languages with the text of 2.12, and renders at 141 and 152. `list --chrome 131` leaves it out. |
| Launch dates (A1) | Every phone has an entry. An entry for an unknown id, a bad date, or `announced` after `launched` fails the load. |
| Client device list (A1) | In each client, `devices()` on a stub returns the rows, and a body that is not a list raises `bad_response`. On a daemon with the fake engine, a `mobile` device from `devices()` opens as an ephemeral profile. |
| Stable ids | Changing one hardware value in a copy of the data fails the lock test. Setting `retired` passes it. |
| Retired device | A fixture device with `retired: true` is absent from `list` and from the core device list, and loads by id. |
| Wheel | The build refuses a dirty tree and an untagged HEAD. In a tagged temporary clone it writes the wheel. A fresh venv with only that wheel renders all devices with no repository on disk. |
| Core | The core device list holds the same 55 ids as before, and its configs claim `141.0.7390.54`. |

The gate is `bash tools/verify.sh`. It gains `ruff` and `pytest` for the Python part. This document
renders with `ah spec render docs/specs/2026-11-20-device-catalog-package.md`.

### 3.4 Live qualification

- **L1. A project reads headers from the vendored wheel.** A project that uses the wheel installs
  it and prints `headers` for one desktop device at 152. It records the output. This check is not
  part of this build.

### 3.5 Risks

- **Chrome 152 desktop values are inferred.** The full version and the plugin list come from the
  phone build and from Chrome 141. `sec-ch-ua` uses majors only, so the low-entropy headers do not
  depend on that inference. The `source` field marks it.
- **curl_cffi targets change between versions.** The `impersonate` names are those of curl_cffi
  0.17.0. A consumer on another curl_cffi version checks the name exists.
- **Chrome 131 is old.** On 2026-12-11 the stable channel serves a major above 152. A phone at Chrome
  131 claims a browser that stopped its updates in January 2025. The headers and the TLS
  fingerprint agree, but a site can still score the age.
- **The 131 full version list is inferred.** curl_cffi gives the brands only. The GREASE full
  version follows the rule of the 141 and 152 files.
- **`chrome131_android` is trusted, not measured.** No run here compares its TLS fingerprint with a
  real phone.
- **The Android version of a phone has no date.** The offer rule reads the launch of the model,
  not the day that its Android version reached it. On 2026-12-11 every phone offered at 131 runs an
  Android version that its vendor shipped before 2024-11-06. A new device file checks this by hand.
- **Launch dates of a region.** A date is the first retail day in the first market. A later
  regional model, such as an `SM-...B` variant, can be newer than its entry.
- **Shared noise seeds.** Each device file keeps its `noiseSeeds`. The core replaces them per
  profile at launch. A consumer that uses the rendered config directly gets the same seeds for every
  account on that device.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Who copies the wheel into a project and edits its `pyproject.toml`? | That project does it with the README steps. This build only writes the wheel. |
| Q2 | Do you want the tag `device-catalog-v0.1.0` created after the landing? | No tag is created. The build check uses a temporary clone. |

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: the Python client offers Android devices too. No Android release existed, so the client offered desktops only. Sections 2.11 to 2.14 and D11 to D16 deliver it. It revises D3 (a third release), D5 and 2.6 (the error text and three more headers), 2.4 (`stableDate`, the 131 column) and D9 and 2.9 (the wheel folder and `SHA256SUMS`). |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | One device catalog package serves both a TypeScript reader and a Python reader from one copy of the JSON files. | The repository holds the device JSON in one folder only. A TypeScript test and a Python test each load 55 devices from it. | merged |
| D2 | No device file carries a Chrome release field. | A test scans every device file for the eight release fields and finds none. | merged |
| D3 | The package ships the Chrome 131, 141 and 152 releases with the values of 2.4. | A test loads the releases and checks the 152 full version, brand order and GREASE value. | merged for 141 and 152, built for 131 |
| D4 | Rendering a device at a major gives a valid full device config, and an unknown major fails with the list of known majors. | Golden fixture tests in both languages, the validator on all 55 rendered configs, and an unknown-major test in both languages. | merged |
| D5 | The Python reader gives the header set of 2.6 and refuses a platform with no curl_cffi target. | Tests for a Windows, a macOS and an Android device at 152, and for a device at 141. | merged, the A1 error text built |
| D6 | A device id cannot change its values, and a retired device stays loadable but leaves the lists. | The lock test fails on a changed value and passes on `retired`. A retired fixture is absent from `list` and the core device list and loads by id. | merged |
| D7 | The core lists the same 55 devices with configs equal to the pre-migration files, read from the package. | The migration comparison result in the commit message, the golden fixtures, and a core test of the 55 ids at `141.0.7390.54`. The old core folder is gone. | merged |
| D8 | The Python part runs with the standard library only, and its command line prints `list`, `render` and `headers` as JSON. | A fresh venv with only the wheel runs the three commands. A failure exits 1 with the error on stderr. | merged |
| D9 | The wheel build refuses a dirty tree, a version mismatch and an untagged HEAD, and writes the wheel from a tagged clean tree. | A test runs the script in temporary clones for each refusal and for one success, and checks the wheel holds every device and release file. Since A1 the success test also reads the wheel in `dist/antidetect-lw-device-catalog/<version>/` and checks `SHA256SUMS`. | merged, the A1 folder built |
| D10 | The package README tells a project that uses the wheel how to vendor the wheel and pin it. | The README holds the five steps of 2.10 with the exact `[tool.uv.sources]` line. | merged |
| R1 | The gate checks the Python part. | `bash tools/verify.sh` runs `ruff` and `pytest` for the package and exits 0. | merged |
| R2 | The engine viewport check reads its device configs from the package. | `engine/build/verify-mobile-viewport.sh` names no `app/core/devices` path and gets both configs from the command line. | merged |
| D11 | A phone has a curl_cffi target at Chrome 131, and at no other major. | A test reads `chrome131_android` for a phone at 131 and the refusal of 2.13 at 141 and 152. | built |
| D12 | Each release file holds its `stableDate`, and a file without it fails the load in both languages. | A test reads the three dates. A fixture without the field fails. The engine draft test finds the field. | built |
| D13 | Every phone has a launch date with a source, and no device file or lock line changed. | A test finds an entry per phone. `git diff main -- packages/device-catalog/data/devices packages/device-catalog/data/devices.lock.json` is empty. | built |
| D14 | A release never renders or gives headers for a phone that launched after it, and `headers` gives the model, the platform version and the full version list. | Tests in both languages for the refusal text of 2.12, and a Python test for the three headers. | built |
| D15 | One call lists the devices that a release offers, each with its curl_cffi target. | `list --chrome 131` prints the phones that launched by 2024-11-06 with `chrome131_android`, and no later phone. | built |
| D16 | Each client lists the devices of the daemon, and a listed phone opens. | The unit test, the coverage test and the daemon contract test of each client. | built |
