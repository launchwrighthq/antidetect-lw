# Device catalog

The device catalog holds the real devices that the app ships: 55 devices, 26 Android phones and 29
desktops and laptops. A device file holds the facts of the machine only. A release file holds the
facts of one Chrome major. An OS profile holds the voices, emoji font and generic font families of
one OS version. A GPU profile holds the WebGL1, WebGL2 and WebGPU values of one GPU. The render step
joins one device, one major and the two profiles of the device into a full `DeviceConfig`. A launch
date file says which Chrome majors a phone can claim. The specs
are `docs/specs/2026-11-20-device-catalog-package.md` and `docs/specs/2026-11-20-hardware-leaks.md`
(D12).

The package has two readers of the same JSON files. The TypeScript part is the workspace package
`@antidetect/device-catalog` in `src/`. The app core uses it and applies the release file of the
launch engine's major to each launch config. Its npm name is
`@launchwrighthq/antidetect-lw-device-catalog` (see "Pack the npm package"). The Python part is the
distribution `antidetect-lw-device-catalog`, module `antidetect_device_catalog`, in `python/`. It
uses the standard library only and needs Python 3.12 or newer.

## Layout

| Path | Content |
|---|---|
| `data/devices/<id>.json` | One device file per device. |
| `data/releases/chrome-<major>.json` | One release file per Chrome major: 131 (the one curl_cffi Android target), 141, 152 (a curl_cffi desktop target), and one per published engine major. |
| `data/launch-dates.json` | The launch date of each phone, with its source. |
| `data/devices.lock.json` | The hash of each device file. |
| `data/device.schema.json` | The JSON schema of a device file. |
| `data/os/<os-key>.json` | One OS profile per OS key. |
| `data/gpu/<gpu-key>.json` | One GPU profile per catalog GPU that a measured run covers, on that GPU or on one of its family. |
| `data/os-keys.json` | The rules that map a device platform and platform version to an OS key. |
| `data/host-signals.json` | The disk sizes and the Bluetooth state of each device, keyed by device id. |
| `data/refresh-rates.json` | The refresh rate of each device with its source, keyed by device id. |
| `data/profiles.lock.json` | The hash of each OS and GPU profile file and of each host signal entry. |
| `research/` | The raw collector output that the profiles come from. It is not in the wheel. |
| `src/`, `tests/` | The TypeScript reader, render and tests. |
| `tests/fixtures/rendered-141/` | Four complete devices rendered at Chrome 141: the Pixel 9, the XPS 15 and the M3 MacBook Pro (inferred GPU profiles) and the M4 MacBook Pro (measured). |
| `python/antidetect_device_catalog/` | The Python reader, render, headers and command line. |
| `python/tests/` | The Python tests. |

## Device file

A device file has the top fields `id`, `label`, `class` (`desktop` or `mobile`), `platform`
(`Windows`, `macOS`, `Linux` or `Android`) and `source`. The optional `retired` field is a boolean.
The `device` object holds every `DeviceConfig` field except the eight release fields:

- `chromeVersion`
- `navigator.userAgent` and `navigator.appVersion`
- `navigator.userAgentData.brands` and `navigator.userAgentData.fullVersionList`
- `plugins` and `mimeTypes`
- `tls`

Both readers refuse a device file that holds a release field, misses a required field, names an
unknown platform, or has a file name other than `<id>.json`. The error names the file.

## Release file

| Field | Content |
|---|---|
| `major` | The Chrome major, a number. It equals the major in the file name. |
| `fullVersion` | The full version, for example `141.0.7390.54`. |
| `stableDate` | The first day of that major on the Android stable channel, `YYYY-MM-DD`. |
| `brands`, `fullVersionList` | The ordered brand lists, as `navigator.userAgentData` reports them. |
| `userAgent` | One reduced user agent per platform: `Windows`, `macOS`, `Linux` and `Android`. |
| `plugins`, `mimeTypes` | One list per device class: `desktop` and `mobile`. |
| `impersonate` | The curl_cffi 0.17.1 target per platform, or `null` when curl_cffi has none. |
| `source` | Where each value comes from, measured or inferred, with its date. |

Render sets the release fields by these rules:

- `chromeVersion` is `fullVersion`.
- `navigator.userAgent` is the `userAgent` entry of the platform.
- `navigator.appVersion` is that user agent without the `Mozilla/` prefix.
- `brands` and `fullVersionList` are the release lists.
- `plugins` and `mimeTypes` are the release lists of the device class.
- `tls.templateId` is `chrome-<major>-<os>-<arch>`. The `<os>` value is `win`, `mac`, `linux` or
  `android`. The `<arch>` value is `arm64` on Android. On other platforms, it is `arm64` for the
  architecture `arm` and `x64` for `x86`.

A major with no release file is an error that lists the known majors, for example
`no Chrome release 150 in the device catalog; available: 131, 141, 152, 159`. Render never uses another
major.

## Launch dates

`data/launch-dates.json` maps the id of each phone to an object:

| Field | Content |
|---|---|
| `launched` | The first retail day of the model in its first market, `YYYY-MM-DD`. |
| `announced` | The day of the vendor announcement. |
| `source`, `url` | The page that states the dates: the vendor page, or a named second source. |
| `note` | Optional. What the page does not state, or where a second date comes from. |

A release offers a device when the device has no entry, or when `launched` is not later than the
`stableDate` of the release. A desktop has no entry. `render` and `headers` refuse a device that
the release does not offer, in both languages:

```
google-pixel-10-android16 launched 2025-08-28, after Chrome 131 reached stable (2024-11-06); offered at: 141, 152, 159
```

Chrome 131 offers 20 of the 26 phones. It refuses the three Pixel 10 phones, the OnePlus 13R, the
Galaxy S25 and the Galaxy S25 Ultra. Chrome 141, Chrome 152 and Chrome 159 offer all 26.

The rule is strict. A phone that launched while a major was still the stable one is refused at
that major, because a release file does not hold the last day of its major. A test fails when a
phone has no entry. Both readers refuse an entry for an unknown id, a date that is not
`YYYY-MM-DD`, and `announced` later than `launched`. A data folder without the file has no launch
dates.

Python gives `load_launch_dates()`, `is_offered(device, release, dates)` and
`load_devices(chrome=<major>)`. TypeScript gives `loadLaunchDates()` and
`isOffered(device, release, launchDates)`.

## OS and GPU profiles

The OS key of a device comes from `data/os-keys.json`. The first rule wins whose `platform` equals
the device `platform`, whose `minMajor` and `maxMajor` hold the major of
`userAgentData.platformVersion`, and whose optional `modelPrefix` starts `userAgentData.model`. A
rule without bounds matches every version.

| OS key | Rule |
|---|---|
| `windows-10` | Windows, major 1 to 10. |
| `windows-11` | Windows, major 13 and later. |
| `macos-12` to `macos-15` | macOS, the major of the version. |
| `ubuntu-24.04` | Linux, every version. Every Linux catalog device is an Ubuntu 24.04 desktop. |
| `android-11-samsung` to `android-15-samsung` | Android 11 to 15, model prefix `SM-`. |
| `android-13-oneplus` to `android-15-oneplus` | Android 13 to 15, model prefix `CPH`. |
| `android-11` to `android-16` | Android, the major of the version, every other phone. |

An Android vendor has its own key where the BrowserStack runs gave other voices or another emoji
face than the other phones of that Android version. `research/browserstack/README.md` lists the
runs. A OnePlus 11R gives the voices and the emoji face of the Pixel 7. It still gets
`android-13-oneplus`, so the hardware check compares it with its own run, which holds the OnePlus
Sans family `sys-sans-en`.

The gpu key of a device is the slug of `webgl.unmaskedRenderer`: lowercase, each run of characters
other than `a-z` and `0-9` replaced by `-`, and no `-` at either end. The Apple M4 renderer gives
`angle-apple-angle-metal-renderer-apple-m4-unspecified-version`. Chrome on Android with the
passthrough command decoder reports `ANGLE (<vendor>, <renderer>, OpenGL ES <version>)`, and the
slug then uses `<renderer>` alone. So `Mali-G78` and `ANGLE (ARM, Mali-G78, OpenGL ES 3.2)` both
give `mali-g78`.

An OS profile has these fields:

| Field | Content |
|---|---|
| `osKey`, `label` | The OS key, which equals the file name, and a readable name. |
| `voices` | The `speechSynthesis` voices in their measured order: `name`, `lang`, `localService`, `default`, `voiceURI`. |
| `firstCallVoiceCount` | The length of the first `getVoices()` result after a page load. |
| `voiceTiming` | `charsPerSecond` of `speak()` with the default voice. |
| `speakEvents` | Optional. The utterance event types that `speak()` fires: `start`, `boundary` and `end` on a desktop, `start` and `end` on Android. `DeviceConfig` has no field for it, so render leaves it out. |
| `emojiFamily` | The emoji font family. |
| `genericFonts` | The family of `sansSerif`, `serif`, `monospace`, `systemUi`, `cursive` and `fantasy`. |
| `check` | Reference values for the hardware check: the emoji shape hash and the research file with the font widths. |
| `sources` | One source per value field: `source`, `host`, `chromeVersion`, `date`, `method`, `file`, `inferred` and an optional `note`. |

A GPU profile has `gpuKey`, `unmaskedVendor`, `unmaskedRenderer`, `webgl` and `webgl2` (each with
`parameters`, `extensions` and `shaderPrecision`), an optional `webgpu` (`info`, `features`,
`limits`), `check` (the measured limit errors), an optional `osOverrides` and `source`. The
parameter keys are WebGL constant names. The two unmasked renderer and vendor parameters stay out,
because the device file holds them. `webgpu.info.architecture` is `""` when the Dawn table of
Chrome 141 has no entry for the GPU.

`osOverrides` maps an OS key to the values that differ on that OS. An entry holds any of `webgl`,
`webgl2`, `webgpu` and `check`, and always a `source`. For a device of that OS key, each field of
the entry replaces the top-level field, and the entry `source` replaces `source`. A field that the
entry leaves out keeps the top-level value. `gpuProfileFor` (TypeScript) and `gpu_profile_for`
(Python) give the profile that one OS key sees.

In an OS profile, `inferred` is `true` when a value does not come from one run on the claimed OS
version. The `note` says what differs.

A desktop GPU profile comes from a Chrome 141 run in `research/chrome141/` or
`research/browserstack/`. A catalog GPU with no run takes the run of a GPU with the same vendor,
Dawn architecture and graphics backend. `research/public/family-rule.md` checks that rule against
the Chromium 141 source, field by field. Such a profile has `source.inferred` true and a
`source.measuredOn` object: the measured GPU, its renderer, the run file, the Chrome version and
the date. Its `webgpu.info` vendor and architecture are those of the claimed GPU, from
`research/public/<gpu-key>.json`. A GPU with no measured GPU of its family gets no file.

A phone GPU profile comes from the BrowserStack run of a catalog phone with that GPU. The phone ran
its installed Chrome (152, 149 or 114), so `source.chromeVersion` names that version and
`source.inferred` is true. Only the WebGL extensions and the WebGPU features and limits that Chrome
141 exposes stay. Each OS key takes the run with the newest Chrome among its phones. When two OS
keys give other values, the second one is an `osOverrides` entry. Section 8 of
`research/public/family-rule.md` gives the rule and its risks.

A device database row of a core can hold a renderer that no catalog device has (hardware-leaks
spec 2.8, amendment A9). A renderer that no browser reports gets no profile. The generated rows
write `Mali-G720 MC12`, and the real GPU of a Galaxy Tab S10 Plus reports
`Mali-G720-Immortalis MC12`. Section 9 of `research/public/family-rule.md` lists each renderer
of the generated rows.

A public browser report is a source only when it meets the bar of spec 2.8.
`research/public/public-reports.md` lists the sources read on 2026-12-11. None meets the bar.

`research/tools/gpu_profiles.py` writes every GPU profile from the runs, and
`research/tools/os_profiles.py` writes every OS profile except `ubuntu-24.04`. `--check` exits 1
when a file differs, and `python/tests/test_generators.py` runs both checks. After a change, update
`data/profiles.lock.json` with `profile_hashes()`.

### The join

Render adds these fields to the config when the profile exists:

- From the OS profile: `voices`, `voiceTiming`, `emojiFamily` and `genericFonts`.
- From the OS profile `extraFonts` list: each family that the device `fonts` list lacks, appended
  in the order of the profile. Each entry has a `family` and a `source`. The macOS profiles list
  the OS version marker families of `research/public/version-fonts.md`. The `ubuntu-24.04` profile
  lists the package families that the Pixelscan Linux font check asks for and the devices lack.
- From the GPU profile, after the `osOverrides` entry of the device OS key: `webgl2` and, when the
  profile has it, `webgpu`. Without `webgpu`, the engine returns `null` from `requestAdapter()`.
- In `webgl`, the GPU profile parameters fill the keys that the device file does not hold. The
  device file `extensions` list wins when it is not empty, and its `shaderPrecision` wins when it
  exists.

### The random pool

A device is complete when it has both an OS profile and a GPU profile. Only a complete device that
is not retired is in the random pool. The TypeScript `loadDevices()` gives each device a `complete`
field, and the core reads it. Python `load_devices(complete_only=True)` and the `list` command give
the complete devices only. `list --all` gives every device that is not retired, each row with its
`complete` field. A data folder without `os-keys.json`, `os/` or `gpu/` has no profiles of that
kind, so none of its devices is complete.

On 2026-11-20, 47 devices are complete:

- 11 Windows devices: 9 `windows-11` and 2 `windows-10`.
- 10 macOS devices: 5 `macos-15`, 3 `macos-14`, 1 `macos-13` and 1 `macos-12`.
- All 26 Android phones.

On 2026-12-11 the `lenovo-thinkpad-x1-carbon-gen11-ubuntu2404` desktop joins them, so 48 devices
are complete.

`joinProfiles` (TypeScript) joins the profiles to a config that has no device file. The core
uses it for each device database row, so a row is complete when its OS key and its gpu key both
have a profile. For a generated row the GPU profile `webgl` block replaces the WebGL1 values of
the row.

These 7 devices are not complete, because their GPU has no profile. The reasons hold on
2026-12-11:

| Device | GPU | Reason |
|---|---|---|
| `acer-nitro-5-an515-58-win10` | RTX 3050 Laptop | `ampere`. The measured NVIDIA GPU is `lovelace`. |
| `custom-desktop-12400f-rtx3060-win10` | RTX 3060 | `ampere`. The measured NVIDIA GPU is `lovelace`. |
| `custom-desktop-7600-rx7600-win11` | Radeon RX 7600 | No AMD GPU was measured. |
| `lenovo-ideapad-slim-5-14abr8-win11` | Radeon (TM) 0x15E7 | No AMD GPU was measured. |
| `macbook-pro-13-2020-intel-macos13` | Iris Plus on Metal | `gen-11`. The only Intel GPU measured on Metal, the BrowserStack Intel UHD 630, is `gen-9`. |
| `custom-desktop-13400-rtx4060-ubuntu2404` | RTX 4060, Linux OpenGL | No NVIDIA GPU on Linux OpenGL was measured. |
| `custom-desktop-5700x-rx6600-ubuntu2404` | Radeon RX 6600, Linux OpenGL | No AMD GPU was measured. |

A Chrome 141 run on the GPU, or on a GPU of the same vendor, Dawn architecture and backend,
closes a row. BrowserStack Windows desktops draw with SwiftShader, and no run in `research/` measured such
a GPU. No run measured the NVIDIA GPU of `linux-laptop-adl`
(`research/linux-laptop-adl/README.md`). Section 9 of `research/public/family-rule.md` gives the same for the generated database
rows: the Adreno 735, the Mali-G720 MC12, the RTX 3060 on Direct3D and on Linux OpenGL, and the
Mesa Intel UHD (CML GT2) have no profile.

| Profile | File | Source |
|---|---|---|
| `windows-10`, `windows-11` | `data/os/windows-<n>.json` | BrowserStack, Chrome 141.0.7390.55, on the claimed OS. The voices add the 19 Google voices to the 3 measured SAPI voices. `sources.voices.note` gives the evidence. |
| `macos-12` to `macos-15` | `data/os/macos-<n>.json` | BrowserStack, Chrome 141.0.7390.55, on the claimed OS. The voices add the 19 Google voices to the measured macOS voices. `systemUi` (System Font) is inferred. |
| Android | `data/os/android-<n>.json`, `data/os/android-<n>-<vendor>.json` | BrowserStack, the Chrome of the phone (152, 149 or 114), on the claimed Android version and vendor. The Samsung emoji family `SamsungColorEmoji` is inferred: the Samsung face has no redistributable file, and the font store takes it from a One UI 5.1 phone. |
| `ubuntu-24.04` | `data/os/ubuntu-24.04.json` | `linux-laptop-arc`, an Ubuntu 24.04 based distribution, Chrome 149.0.7827.196, measured. `systemUi` (Ubuntu Sans) is inferred. |
| Apple M4 | `data/gpu/angle-apple-angle-metal-renderer-apple-m4-unspecified-version.json` | `macos-desktop-m4`, the real GPU through ANGLE Metal, Chrome 141.0.7390.54, measured. |
| Apple M1 | `data/gpu/angle-apple-angle-metal-renderer-apple-m1-unspecified-version.json` | BrowserStack macOS 14.3, the real GPU, Chrome 141.0.7390.55, measured. The `macos-12` entry of `osOverrides` gives the Dawn architecture `common-3` and is inferred. |
| Apple M1 Pro, M2, M2 Pro, M3 | `data/gpu/angle-apple-angle-metal-renderer-apple-<gpu>-unspecified-version.json` | The Apple M4 run, inferred. `maxBufferSize` and `maxStorageBufferBindingSize` are left out. |
| RTX 4060 Laptop (2), RTX 4070 Laptop, RTX 4070 SUPER | `data/gpu/angle-nvidia-nvidia-geforce-rtx-40<nn>-...-d3d11.json` | `windows-laptop-rtx4090` RTX 4090 Laptop run, Chrome 141.0.7390.54, inferred. |
| Iris Xe 0x46A6, 0x46A8, 0x9A49, 0xA7A0, 0xA7A1 | `data/gpu/angle-intel-intel-r-iris-r-xe-graphics-0x0000<id>-...-d3d11.json` | `windows-laptop-rtx4090` Intel UHD (0xA788) run, Chrome 141.0.7390.54, inferred. |
| Mesa Intel RPL-P, OpenGL 4.6 | `data/gpu/angle-intel-mesa-intel-r-graphics-rpl-p-opengl-4-6.json` | `linux-laptop-adl` Iris Xe (ADL GT2) run on desktop OpenGL 4.6, Chrome 141.0.7390.54, inferred. No `webgpu`: Chrome 141 gives no adapter on Linux. |
| 12 phone GPUs | `data/gpu/<adreno, mali, xclipse or powervr key>.json` | The BrowserStack run of a catalog phone, Chrome 152.0.7977.54 (an `osOverrides` entry can name 114), inferred for Chrome 141. |

Section 6 of `research/public/family-rule.md` gives the reason for each GPU without a profile.

## Lock file

`data/devices.lock.json` maps each id to the sha256 of its device file in a canonical form. The
canonical form is the JSON object without the `retired` field, with sorted keys and no spaces, in
UTF-8. In Python:

```python
kept = {key: value for key, value in entry.items() if key != "retired"}
text = json.dumps(kept, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
hashlib.sha256(text.encode("utf-8")).hexdigest()
```

The test fails when a hash changes, when a locked id has no file, and when a file has no lock line.
A device id keeps its values forever, because the app stores a device id per profile.

`data/profiles.lock.json` maps `os/<os-key>` and `gpu/<gpu-key>` to the sha256 of each profile file
in the same canonical form. `profile_lock_problems()` lists a changed, removed or unlocked profile,
and a test fails on each. A correction of a profile is a new file.

## Host signals

`data/host-signals.json` holds one entry per device id
(`docs/specs/2026-11-23-host-signal-consistency.md`, section 2.4). The device files are locked, so
these values live beside them.

```json
{
  "hp-elitebook-840-g9-win11": {
    "capacityGB": [512],
    "bluetooth": true,
    "source": "https://www.notebookcheck.net/..., read 2026-12-11"
  }
}
```

| Field | Content |
|---|---|
| `capacityGB` | The marketed disk sizes of the device in decimal GB, from the source page. When the page names no size, the entry takes the default of its group and `source` says so. |
| `bluetooth` | True for a phone, a Mac and a laptop. False for a custom desktop. |
| `source` | The page that names the sizes, or the reason for the group default. |

| Group | `capacityGB` when the source names none |
|---|---|
| Android phones | `[128, 256]` |
| Macs | `[256, 512]` |
| Laptops | `[512, 1000]` |
| Custom desktops | `[1000, 2000]` |

Render adds `storage: { capacityGB }` and `bluetooth: { adapterPresent }` to the config of each
device. The app core picks one size per profile and sets `storage.volumeBytes` at launch. Both
readers refuse a device with no entry and an entry with no device. A data folder without the file
renders each device without the two blocks.

`data/profiles.lock.json` maps `host-signals/<device id>` to the sha256 of the entry in the
canonical form above. A changed entry fails the lock test in Python (`profile_lock_problems()`)
and in TypeScript (`tests/hostSignals.test.ts`). A new device needs an entry and its lock line.

## Refresh rates

`data/refresh-rates.json` holds one entry per device id
(`docs/specs/archive/2026-12-16-agent-display-and-live-move.md`, section 2.5 and R14). Render sets
`screen.refreshRate` of the config to `refreshRate`. The engine host passes it to the engine, and a
page then reads that rate on any monitor. A data folder without the file renders each device
without the field, and the engine then presents 60.

| Field | Content |
|---|---|
| `refreshRate` | The rate in Hz, from 1 to 500. |
| `basis` | `spec`, `measured` or `fallback`. |
| `source` | The page or the research file that gives the rate, and the day it was read. |
| `note` | Optional. Another panel option of the model, or why the rate differs from the panel. |

| Basis | Rule |
|---|---|
| `spec` | A laptop or an iMac: the published rate of the panel that the device claims, from the vendor page or from the review page of the unit. Chrome on Windows and macOS runs `requestAnimationFrame` at the display rate, so a 120 Hz ProMotion MacBook Pro takes 120. |
| `measured` | A phone: the rate that Chrome gave on the real phone. Chrome on Android does not always follow the panel rate. |
| `fallback` | 60: a desktop build or a Mac mini names no monitor, or the source names no rate. |

A phone rate comes from `research/refresh-rate/`. The `frame-rate` command of
`research/tools/browserstack_collect.mjs` opens `https://example.com/` on a BrowserStack real
device. It reads the median `requestAnimationFrame` interval for 5 s on a still page, on an
animated page, and on an animated page after a swipe. `research/refresh-rate/README.md` lists the
runs.

`data/profiles.lock.json` maps `refresh-rates/<device id>` to the sha256 of the entry in the
canonical form above. A changed entry fails the lock tests in both languages, because a changed
rate changes a live fingerprint. Both readers refuse a device with no entry and an entry with no
device.

## Use the Python part

```python
from antidetect_device_catalog import get_device, headers, load_devices, render

device = get_device("dell-xps-15-9530-win11")
config = render(device, 141)
sent = headers(device, 152)
```

`load_devices()` gives the devices that are not retired. `get_device(id)` also gives a retired
device. `load_devices(chrome=131)` gives the devices that the release offers. `available_majors()`
and `load_release(major)` read the release files. `load_profiles()`,
`profiles_for(device, profiles)`, `os_key_for`, `gpu_key` and `is_complete` read and join the OS and
GPU profiles. Each refusal raises `CatalogError`.

`headers(device, major)` gives `user_agent`, `sec_ch_ua`, `sec_ch_ua_mobile`, `sec_ch_ua_platform`
and `impersonate`. `sec_ch_ua` uses the release brand order and majors only. It also gives
`sec_ch_ua_model`, `sec_ch_ua_platform_version` and `sec_ch_ua_full_version_list`. A browser sends
these three only after the server asks with `Accept-CH`, so send them only then.

A platform whose release `impersonate` entry is `null` makes `headers` raise. The error names the
device and the majors that have a target:
`no curl_cffi target for google-pixel-9-android15 (Android) at Chrome 152; Android has a target at: 131`.

| Major | Windows | Linux | macOS | Android |
|---|---|---|---|---|
| 131 | none | none | `chrome131` | `chrome131_android` |
| 141 | none | none | none | none |
| 152 | `chrome152` | `chrome152` | `chrome152_macos` | none |

### A phone in an HTTP client

curl_cffi 0.17.1 has one Android target newer than Chrome 99: `chrome131_android`. So a phone gets
headers at Chrome 131 only, and only when it launched by 2024-11-06. `headers` never gives a
desktop target for a phone, and never a target of another major: the TLS fingerprint and the user
agent would then name two browsers.

```python
phones = [d for d in load_devices(complete_only=True, chrome=131) if d["platform"] == "Android"]
sent = headers(phones[0], 131)
session = curl_cffi.requests.Session(impersonate=sent.impersonate)
session.headers.update({
    "User-Agent": sent.user_agent,
    "sec-ch-ua": sent.sec_ch_ua,
    "sec-ch-ua-mobile": sent.sec_ch_ua_mobile,
    "sec-ch-ua-platform": sent.sec_ch_ua_platform,
})
```

Set the four headers yourself. The target `chrome131_android` sends `sec-ch-ua-mobile: ?0` by
default, measured on 2026-12-11, and a phone sends `?1`.

Two limits stay. Chrome 131 left the stable channel in January 2025, so a site can score the age
of the browser. No run compares the TLS fingerprint of `chrome131_android` with a real phone. At
Chrome 141 and Chrome 152 a phone works in the browser path only: the app core and the
`antidetect-lw` (Python) and `@launchwrighthq/antidetect-lw` (Node) clients.

The command line prints JSON on stdout. A failure prints the error on stderr and exits 1.

```sh
python -m antidetect_device_catalog list
python -m antidetect_device_catalog list --all
python -m antidetect_device_catalog list --chrome 131
python -m antidetect_device_catalog render dell-xps-15-9530-win11 --chrome 141
python -m antidetect_device_catalog render dell-xps-15-9530-win11 --chrome 141 --compact
python -m antidetect_device_catalog headers dell-xps-15-9530-win11 --chrome 152
```

`list --chrome <major>` prints the devices that the release offers. Each row then has `impersonate`:
the curl_cffi target of the device at that major, or `null`.

`--compact` prints the config on one line. `engine/build/verify-mobile-viewport.sh` uses it.

## Add a device

1. Write `data/devices/<id>.json` in the format of the device file. Give the source of each value
   in `source` and in the provenance tables below.
2. Add the line `"<id>": "<sha256>"` to `data/devices.lock.json`, sorted by id. Compute the hash
   with `canonical_hash` from the Python part.
3. Add the entry of the device to `data/host-signals.json`, and its line `host-signals/<id>` to
   `data/profiles.lock.json` with the hash from `profile_hashes()`.
4. Add the entry of the device to `data/refresh-rates.json`, and its line `refresh-rates/<id>` to
   `data/profiles.lock.json` in the same way.
5. For a phone, add its entry to `data/launch-dates.json`, sorted by id. Take the dates from the
   vendor page, or name the second source.
6. Run the gate: `bash tools/verify.sh`.

## Add a Chrome release

1. Write `data/releases/chrome-<major>.json` with every field of the release file.
2. Take the brands, the GREASE entry and the order from a measurement of that major. Write in
   `source` which values are measured and which are inferred.
3. Set `impersonate` to the curl_cffi target names of that major, or `null` where curl_cffi has
   none. Send one request with each target to a local server first, and give a platform the target
   only when the user agent of the target names that platform.
4. Set `stableDate` to the first `serving.startTime` of that major in the Chrome VersionHistory API,
   platform `android`, channel `stable`.
5. Run the gate: `bash tools/verify.sh`.

A new release changes no device file and no lock line.

### A release file per published engine major

Each published engine major has a release file (engine version updates spec 2.5, D9, D14). A core
refuses an engine whose major has no release file. The engine release routine writes the file on
the branch `engine-release/<version>`:

```
python3 engine/build/release_watch.py draft-release <major> --reading reading-a.json
```

Reading A comes from `engine/build/verify-release.sh`: real Google Chrome of that major, read
headful in a private Xvfb on the Linux CI runner. The source rule of a drafted file:

| Field | Source |
|---|---|
| `fullVersion`, `brands`, `fullVersionList`, `userAgent.Linux` | Measured from reading A. |
| `userAgent.Windows`, `userAgent.macOS`, `userAgent.Android` | Inferred: the previous release file's strings with `Chrome/<major>.0.0.0`. |
| `plugins`, `mimeTypes` | Inferred: copied from the previous release file. |
| `impersonate` | `null` on every platform until curl_cffi names a target for that major. |
| `stableDate` | The day of reading A. Stable Chrome of that major ran on that day. |
| `source` | The measurement date and version, and each inferred field. |

A resolver may replace an inferred value with a BrowserStack measurement, and then updates
`source`. `verify-release.sh` fails when the brands, the order or the GREASE entry of real Chrome
differ from the file.

## Add an OS or GPU profile

1. Run the collector page `engine/build/hardware-probe/` in real Chrome on the OS or the GPU, and
   save its output in `research/<source>/` with `source`, `chromeVersion` and `date` at the top.
2. Write `data/os/<os-key>.json` or `data/gpu/<gpu-key>.json` in the format above. Name the
   research file in each source, and mark a value from another OS version as inferred.
3. Add its line to `data/profiles.lock.json`, sorted, with the hash from `profile_hashes()`.
4. Run the gate: `bash tools/verify.sh`.

## Correct a device

Never edit the values of a device in place. A changed value changes a live fingerprint.

1. Write the corrected device as a new file with a new id, and add its lock line.
2. Set `"retired": true` in the old file. The hash leaves out `retired`, so the old lock line stays.
3. Run the gate: `bash tools/verify.sh`.

A retired device stays readable by id, so a bound profile still launches. `list` and the core device
list leave it out, and a new profile never draws it.

## Build the wheel

The version in `package.json` and in `pyproject.toml` must be the same.

```sh
git tag device-catalog-v0.3.0
bash tools/build-device-catalog-wheel.sh
```

The script refuses a dirty tree, a version mismatch, and a HEAD without the tag
`device-catalog-v<version>`. Each refusal names the failed check and exits 1. It then runs
`uv build --wheel`, writes the wheel and `SHA256SUMS` into
`packages/device-catalog/dist/antidetect-lw-device-catalog/<version>/`, and prints the wheel path and
its sha256. The script never creates or pushes a tag. The wheel carries `data/`
inside the module, so it needs no repository on disk.

## Pack the npm package

```sh
pnpm --filter @antidetect/device-catalog pack:npm
```

`scripts/npm-pack.sh` writes `dist/npm/launchwrighthq-antidetect-lw-device-catalog-<version>.tgz`
and prints its path. The workspace keeps the name `@antidetect/device-catalog`, and npm cannot
rename a package in `publishConfig`, so the script writes the public manifest itself. It compiles
`src/` and `contracts/src/deviceConfig.ts`, the one module of `@antidetect/contracts` that the
reader imports, to `build/` with declarations. The tarball holds `build/`, `data/` and this README,
and it has no dependency.

## Include the wheel in another project

A project that vendors the wheel does these steps:

1. Copy the folder `dist/antidetect-lw-device-catalog/<version>/` as it is to
   `vendor/antidetect-lw-device-catalog/<version>/`, and run `sha256sum -c SHA256SUMS` in it.
2. Add one line to `[tool.uv.sources]` in the root `pyproject.toml`:
   `antidetect-lw-device-catalog = { path = "vendor/antidetect-lw-device-catalog/<version>/antidetect_lw_device_catalog-<version>-py3-none-any.whl" }`.
3. Add `antidetect-lw-device-catalog` to the dependencies of the workspace member that picks a device.
4. Run `uv lock`, and commit the wheel, `SHA256SUMS`, the line and the lock file.
5. Store the device id with each profile. An upgrade changes the version in the path and runs
   `uv lock` again.

The `impersonate` names are those of curl_cffi 0.17.1. A project on another curl_cffi version
checks that the name exists.

Version 0.3.0 changes three things for a caller. `Headers` has three more fields. The error text
of a platform without a target now names the device. `render` and `headers` raise `CatalogError`
for a phone that launched after the release, so pick a phone with `load_devices(chrome=<major>)`.

## Provenance

The hardware values come from the real device. The release values come from the release files. The
two sections below give the source of each device. Each device renders at Chrome 141 to a config
that passes `validateDeviceConfig` and the JSON schema `contracts/device-config.schema.json`.

### Phones: Android phone profiles

Each file holds the facts of one real Android phone. The hardware values come from a BrowserStack
real device on 2026-11-19. One Automate session per device opened `https://example.com` in Chrome
and ran one collector script. The raw dumps and the collector script stay outside the repository.

#### Devices

| id | Label | `userAgentData.model` | Android | Screen (CSS px @ DPR) | Cores / memory | WebGL vendor / renderer | Observed Chrome | Observed renderer string |
|---|---|---|---|---|---|---|---|---|
| `google-pixel-10-android16` | Google Pixel 10 | `Pixel 10` | 16.0.0 | 412x924 @ 2.625 | 8 / 8 | Imagination Technologies / PowerVR D-Series DXT-48-1536 | 152.0.7977.54 | ANGLE (Imagination Technologies, PowerVR D-Series DXT-48-1536, OpenGL ES 3.2) |
| `google-pixel-10-pro-android16` | Google Pixel 10 Pro | `Pixel 10 Pro` | 16.0.0 | 412x919 @ 2.625 | 8 / 8 | Imagination Technologies / PowerVR D-Series DXT-48-1536 | 152.0.7977.54 | ANGLE (Imagination Technologies, PowerVR D-Series DXT-48-1536, OpenGL ES 3.2) |
| `google-pixel-10-pro-xl-android16` | Google Pixel 10 Pro XL | `Pixel 10 Pro XL` | 16.0.0 | 444x987 @ 2.4375 | 8 / 8 | Imagination Technologies / PowerVR D-Series DXT-48-1536 | 152.0.7977.54 | ANGLE (Imagination Technologies, PowerVR D-Series DXT-48-1536, OpenGL ES 3.2) |
| `google-pixel-6-android12` | Google Pixel 6 | `Pixel 6` | 12.0.0 | 412x915 @ 2.625 | 8 / 8 | ARM / Mali-G78 | 152.0.7977.54 | ANGLE (ARM, Mali-G78, OpenGL ES 3.2) |
| `google-pixel-7-android13` | Google Pixel 7 | `Pixel 7` | 13.0.0 | 412x915 @ 2.625 | 8 / 8 | ARM / Mali-G710 | 152.0.7977.54 | ANGLE (ARM, Mali-G710, OpenGL ES 3.2) |
| `google-pixel-7-pro-android13` | Google Pixel 7 Pro | `Pixel 7 Pro` | 13.0.0 | 412x892 @ 2.625 | 8 / 8 | ARM / Mali-G710 | 152.0.7977.54 | ANGLE (ARM, Mali-G710, OpenGL ES 3.2) |
| `google-pixel-8-android14` | Google Pixel 8 | `Pixel 8` | 14.0.0 | 412x915 @ 2.625 | 9 / 8 | ARM / Mali-G715 | 152.0.7977.54 | ANGLE (ARM, Mali-G715, OpenGL ES 3.2) |
| `google-pixel-8-pro-android14` | Google Pixel 8 Pro | `Pixel 8 Pro` | 14.0.0 | 448x998 @ 2.25 | 9 / 8 | ARM / Mali-G715 | 152.0.7977.54 | ANGLE (ARM, Mali-G715, OpenGL ES 3.2) |
| `google-pixel-9-android15` | Google Pixel 9 | `Pixel 9` | 15.0.0 | 412x924 @ 2.625 | 8 / 8 | ARM / Mali-G715 | 152.0.7977.54 | ANGLE (ARM, Mali-G715, OpenGL ES 3.2) |
| `google-pixel-9-pro-android15` | Google Pixel 9 Pro | `Pixel 9 Pro` | 15.0.0 | 427x952 @ 2.25 | 8 / 8 | ARM / Mali-G715 | 152.0.7977.54 | ANGLE (ARM, Mali-G715, OpenGL ES 3.2) |
| `google-pixel-9-pro-xl-android15` | Google Pixel 9 Pro XL | `Pixel 9 Pro XL` | 15.0.0 | 448x998 @ 2.25 | 8 / 8 | ARM / Mali-G715 | 152.0.7977.54 | ANGLE (ARM, Mali-G715, OpenGL ES 3.2) |
| `motorola-moto-g71-5g-android11` | Motorola Moto G71 5G | `moto g71 5G` | 11.0.0 | 412x915 @ 2.625 | 8 / 4 | Qualcomm / Adreno (TM) 619 | 152.0.7977.54 | ANGLE (Qualcomm, Adreno (TM) 619, OpenGL ES 3.2) |
| `oneplus-11r-android13` | OnePlus 11R | `CPH2487` | 13.0.0 | 355x793 @ 3.5 | 8 / 8 | Qualcomm / Adreno (TM) 730 | 152.0.7977.54 | ANGLE (Qualcomm, Adreno (TM) 730, OpenGL ES 3.2) |
| `oneplus-12r-android14` | OnePlus 12R | `CPH2585` | 14.0.0 | 362x795 @ 3.5 | 8 / 8 | Qualcomm / Adreno (TM) 740 | 152.0.7977.54 | ANGLE (Qualcomm, Adreno (TM) 740, OpenGL ES 3.2) |
| `oneplus-13r-android15` | OnePlus 13R | `CPH2691` | 15.0.0 | 362x795 @ 3.5 | 8 / 8 | Qualcomm / Adreno (TM) 750 | 152.0.7977.54 | ANGLE (Qualcomm, Adreno (TM) 750, OpenGL ES 3.2) |
| `samsung-galaxy-m32-android11` | Samsung Galaxy M32 | `SM-M326B` | 11.0.0 | 385x854 @ 1.875 | 8 / 4 | ARM / Mali-G57 MC3 | 152.0.7977.54 | ANGLE (ARM, Mali-G57 MC3, OpenGL ES 3.2) |
| `samsung-galaxy-s21-android12` | Samsung Galaxy S21 | `SM-G991B` | 12.0.0 | 360x800 @ 3 | 8 / 8 | ARM / Mali-G78 | 114.0.5735.130 | Mali-G78 |
| `samsung-galaxy-s22-android12` | Samsung Galaxy S22 | `SM-S901B` | 12.0.0 | 360x780 @ 3 | 8 / 8 | Samsung Electronics Co., Ltd. / ANGLE (Samsung Xclipse 920) on Vulkan 1.1.179 | 152.0.7977.54 | ANGLE (Samsung Electronics Co. Ltd., ANGLE (Samsung Xclipse 920) on Vulkan 1.1.179, OpenGL ES 3.2) |
| `samsung-galaxy-s22-plus-android12` | Samsung Galaxy S22 Plus | `SM-S906B` | 12.0.0 | 384x832 @ 2.8125 | 8 / 8 | Samsung Electronics Co., Ltd. / ANGLE (Samsung Xclipse 920) on Vulkan 1.1.179 | 152.0.7977.54 | ANGLE (Samsung Electronics Co. Ltd., ANGLE (Samsung Xclipse 920) on Vulkan 1.1.179, OpenGL ES 3.2) |
| `samsung-galaxy-s22-ultra-android12` | Samsung Galaxy S22 Ultra | `SM-S908B` | 12.0.0 | 384x824 @ 2.8125 | 8 / 8 | Samsung Electronics Co., Ltd. / ANGLE (Samsung Xclipse 920) on Vulkan 1.1.179 | 114.0.5735.130 | ANGLE (Samsung Xclipse 920) on Vulkan 1.1.179 |
| `samsung-galaxy-s23-android13` | Samsung Galaxy S23 | `SM-S911B` | 13.0.0 | 360x780 @ 3 | 8 / 8 | Qualcomm / Adreno (TM) 740 | 149.0.7827.160 | Adreno (TM) 740 |
| `samsung-galaxy-s23-ultra-android13` | Samsung Galaxy S23 Ultra | `SM-S918B` | 13.0.0 | 384x824 @ 2.8125 | 8 / 8 | Qualcomm / Adreno (TM) 740 | 152.0.7977.54 | ANGLE (Qualcomm, Adreno (TM) 740, OpenGL ES 3.2) |
| `samsung-galaxy-s24-android14` | Samsung Galaxy S24 | `SM-S921B` | 14.0.0 | 360x780 @ 3 | 10 / 8 | Samsung Electronics Co., Ltd. / ANGLE (Samsung Xclipse 940) on Vulkan 1.3.231 | 152.0.7977.54 | ANGLE (Samsung Electronics Co. Ltd., ANGLE (Samsung Xclipse 940) on Vulkan 1.3.231, OpenGL ES 3.2) |
| `samsung-galaxy-s24-ultra-android14` | Samsung Galaxy S24 Ultra | `SM-S928B` | 14.0.0 | 384x832 @ 2.8125 | 8 / 8 | Qualcomm / Adreno (TM) 750 | 152.0.7977.54 | ANGLE (Qualcomm, Adreno (TM) 750, OpenGL ES 3.2) |
| `samsung-galaxy-s25-android15` | Samsung Galaxy S25 | `SM-S931B` | 15.0.0 | 360x780 @ 3 | 8 / 8 | Qualcomm / Adreno (TM) 830 | 152.0.7977.54 | ANGLE (Qualcomm, Adreno (TM) 830, OpenGL ES 3.2) |
| `samsung-galaxy-s25-ultra-android15` | Samsung Galaxy S25 Ultra | `SM-S938B` | 15.0.0 | 384x832 @ 2.8125 | 8 / 8 | Qualcomm / Adreno (TM) 830 | 152.0.7977.54 | ANGLE (Qualcomm, Adreno (TM) 830, OpenGL ES 3.2) |

Every row has the source kind "browserstack real device". No profile comes from research only.

#### Values taken from the device

`userAgentData.model`, `platformVersion`, `architecture` and `bitness` (both `""` on every
device), `hardwareConcurrency`, `deviceMemory`, `maxTouchPoints`, the full `screen` block, the
WebGL parameters, extensions and shader precision, the font families, the media device kinds,
the sensor flags and the motion sample rate. Each device reported empty `plugins` and `mimeTypes`,
which the `mobile` lists of both release files keep.

#### Values of the Chrome 141 release

These values are in `data/releases/chrome-141.json`, not in the device files.

- `userAgent` and `appVersion` use the reduced mobile string with `Android 10; K` and
  `Chrome/141.0.0.0`.
- `brands` is `Google Chrome` 141, `Not?A_Brand` 8, `Chromium` 141, in that order.
  `fullVersionList` adds `141.0.7390.54` and `8.0.0.0`. Chromium derives the GREASE brand, its
  version and the order from the major version. Chrome 152 on the devices gave `Not?A_Brand` 24
  in the order Chromium, GREASE, Google Chrome, which matches that rule for seed 152. These are the
  values of `data/releases/chrome-152.json`.
  The `Not=A?Brand` 24 value in `sampleMobileConfig` is the Chrome 140 value.
- `tls.templateId` is `chrome-141-android-arm64`, without `ja3` or `ja4`.

#### Values set in the device files

- `navigator.platform` is `Linux armv81`. Every device on Chrome 149 or 152 reports it. The S21
  and the S22 Ultra run Chrome 114 and report `Linux aarch64`, the value before the reduction.

#### Inferred values

- WebGL vendor and renderer. Chrome 152 wraps the driver strings as
  `ANGLE (<vendor>, <renderer>, OpenGL ES 3.2)`. The Galaxy S23 on Chrome 149 reports the bare
  driver strings `Qualcomm` / `Adreno (TM) 740`, and the S23 Ultra with the same GPU on Chrome 152
  reports the ANGLE form. So the files carry the bare driver strings, which Chrome 141 most likely
  reports. The last table column keeps the observed string. This is not checked on a Chrome 141
  device.
- WebGL parameters and extensions on Chrome 152 come through the ANGLE path. Chrome 141 on the
  same device can report a different extension list and different limits. The S21 and the S22
  Ultra lists come from Chrome 114, which exposes fewer extensions (18 and 28).
- `mediaDevices` holds one `audioinput`, one `videoinput` and one `audiooutput` with empty
  `label` and `groupId`. Chrome 152 reports this without a permission grant. Chrome 114 listed
  four cameras on the S21 and the S22 Ultra; the files use the newer shape.
- `battery` is random per file: not charging, level 0.38 to 0.94, `chargingTime` 0 and
  `dischargingTime` near level x 30000 s. Every BrowserStack device was on its charger at level 1,
  and JSON cannot hold the `Infinity` that `chargingTime` then reports.
- `networkInfo` is `4g`, downlink 10, rtt 50. BrowserStack reports its lab Wi-Fi (rtt 0).
- `timezone` `America/New_York`, `locale` `en-US`, `languages` `["en-US", "en"]`,
  `firstDayOfWeek` 0. The app overrides them from the proxy location.
- `fonts` lists the families that the probe found, from a list of 73 candidates (the AOSP
  `fonts.xml` aliases plus Samsung, Pixel and OEM names). A family outside that list is not
  in the file. Chrome on Android does not match `Roboto`, `Noto Sans` or `Google Sans` as named
  families, so they are absent. `system-ui` matched and is left out as a CSS generic name.
- `sensors.magnetometer` is false: no device exposes the `Magnetometer` interface. Each device
  fired `devicemotion` every 16 ms, so `sampleRateHz` is 62.5.
- `voices` is left out of the device file: every device returned an empty
  `speechSynthesis.getVoices()` on 2026-11-19. The Android OS profiles hold the voices of the
  2026-11-20 runs.
- `noiseSeeds` are random 16-hex values. The core replaces them per profile at launch. A caller
  that uses the rendered config directly gets the same seeds for every profile on that device.

#### Collected but left out

- Google Pixel 11 (Android 17) and Samsung Galaxy S26 (Android 16) launched after Chrome 141
  was current. A Chrome 141 claim on them is not consistent, so the catalog leaves them out.
- No BrowserStack device is a Xiaomi, Redmi, OPPO or Vivo phone. The public viewport tables
  disagree for these models (for the Xiaomi 14, 424x944 @ 2.83 on 1440px.com against
  393x873 @ 3 on dev-toolbox.tech) and name no measurement method. No file for them is written.

### Desktops: Desktop device profiles

Each `<id>.json` file holds the facts of one real desktop or laptop.

#### Devices

| id | Device | OS | platformVersion | arch | threads | Screen (CSS px) | WebGL renderer | Sources |
|---|---|---|---|---|---|---|---|---|
| `acer-nitro-5-an515-58-win10` | Acer Nitro 5 AN515-58 (i5-12500H, RTX 3050 Laptop) | Windows 10 22H2 | `10.0.0` | x86 | 16 | 1536x864 (avail 1536x824), DPR 1.25, depth 24 | `ANGLE (NVIDIA, NVIDIA GeForce RTX 3050 Laptop GPU (0x000025A2) Direct3D11 vs_5_0 ps_5_0, D3D11)` | [1](https://www.notebookcheck.net/Acer-Nitro-5-AN515-Series.565355.0.html) [2](https://en.wikipedia.org/wiki/Alder_Lake) [3](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(NVIDIA)) browserstack Windows 10 Chrome 141 (fonts, platformVersion 10.0.0, brands) |
| `asus-rog-strix-g16-g614jv-win11` | ASUS ROG Strix G16 G614JV (i7-13650HX, RTX 4060 Laptop) | Windows 11 23H2 | `15.0.0` | x86 | 20 | 1536x960 (avail 1536x912), DPR 1.25, depth 24 | `ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Laptop GPU (0x000028A0) Direct3D11 vs_5_0 ps_5_0, D3D11)` | [1](https://rog.asus.com/laptops/rog-strix/rog-strix-g16-2023-series/spec/) [2](https://en.wikipedia.org/wiki/Raptor_Lake) [3](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(NVIDIA)) [4](https://learn.microsoft.com/en-us/microsoft-edge/web-platform/how-to-detect-win11) [5](https://textslashplain.com/2021/09/21/determining-os-platform-version/) browserstack Windows 11 Chrome 141 (fonts, platformVersion 19.0.0, brands) |
| `asus-zenbook-14-oled-ux3402za-win11` | ASUS Zenbook 14 OLED UX3402ZA (i7-1260P, 2.8K) | Windows 11 22H2 | `15.0.0` | x86 | 16 | 1440x900 (avail 1440x852), DPR 2, depth 24 | `ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x000046A6) Direct3D11 vs_5_0 ps_5_0, D3D11)` | [1](https://www.asus.com/laptops/for-home/zenbook/zenbook-14-oled-ux3402-12th-gen-intel/techspec/) [2](https://en.wikipedia.org/wiki/Alder_Lake) [3](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(Intel)) [4](https://learn.microsoft.com/en-us/microsoft-edge/web-platform/how-to-detect-win11) [5](https://textslashplain.com/2021/09/21/determining-os-platform-version/) browserstack Windows 11 Chrome 141 (fonts, platformVersion 19.0.0, brands) |
| `custom-desktop-12400f-rtx3060-win10` | Custom desktop (Core i5-12400F, RTX 3060, 1080p) | Windows 10 22H2 | `10.0.0` | x86 | 12 | 1920x1080 (avail 1920x1040), DPR 1, depth 24 | `ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 (0x00002504) Direct3D11 vs_5_0 ps_5_0, D3D11)` | [1](https://en.wikipedia.org/wiki/Alder_Lake) [2](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(NVIDIA)) browserstack Windows 10 Chrome 141 (fonts, platformVersion 10.0.0, brands) |
| `custom-desktop-13400-rtx4060-ubuntu2404` | Custom desktop (Core i5-13400, RTX 4060, NVIDIA driver), Ubuntu 24.04 | Ubuntu 24.04 | `(empty)` | x86 | 16 | 1920x1080 (avail 1920x1080), DPR 1, depth 24 | `ANGLE (NVIDIA Corporation, NVIDIA GeForce RTX 4060/PCIe/SSE2, OpenGL 4.5.0)` | [1](https://en.wikipedia.org/wiki/Raptor_Lake) [2](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(NVIDIA%20Corporation)) [3](https://www.mathworks.com/matlabcentral/answers/2183448-linux-gui-slow-and-no-hardware-opengl) local Chrome probe on Ubuntu 24.04 (ANGLE GL renderer format, Mesa limits, extensions, fonts) |
| `custom-desktop-5700x-rx6600-ubuntu2404` | Custom desktop (Ryzen 7 5700X, Radeon RX 6600), Ubuntu 24.04 | Ubuntu 24.04 | `(empty)` | x86 | 16 | 2560x1440 (avail 2560x1440), DPR 1, depth 24 | `ANGLE (AMD, AMD Radeon RX 6600 (radeonsi navi23 LLVM 19.1.1), OpenGL 4.6)` | [1](https://en.wikipedia.org/wiki/List_of_AMD_Ryzen_processors) [2](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(AMD)) local Chrome probe on Ubuntu 24.04 (ANGLE GL renderer format, Mesa limits, extensions, fonts) |
| `custom-desktop-7600-rx7600-win11` | Custom desktop (Ryzen 5 7600, Radeon RX 7600, 1080p) | Windows 11 24H2 | `19.0.0` | x86 | 12 | 1920x1080 (avail 1920x1032), DPR 1, depth 24 | `ANGLE (AMD, AMD Radeon RX 7600 (0x00007480) Direct3D11 vs_5_0 ps_5_0, D3D11)` | [1](https://www.amd.com/en/products/processors/desktops/ryzen/7000-series/amd-ryzen-5-7600.html) [2](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(AMD)) browserstack Windows 11 Chrome 141 (fonts, platformVersion 19.0.0, brands) |
| `custom-desktop-7800x3d-rtx4070s-win11` | Custom gaming desktop (Ryzen 7 7800X3D, RTX 4070 SUPER, 1440p) | Windows 11 23H2 | `15.0.0` | x86 | 16 | 2560x1440 (avail 2560x1392), DPR 1, depth 24 | `ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 SUPER (0x00002783) Direct3D11 vs_5_0 ps_5_0, D3D11)` | [1](https://www.amd.com/en/products/processors/desktops/ryzen/7000-series/amd-ryzen-7-7800x3d.html) [2](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(NVIDIA)) [3](https://learn.microsoft.com/en-us/microsoft-edge/web-platform/how-to-detect-win11) [4](https://textslashplain.com/2021/09/21/determining-os-platform-version/) browserstack Windows 11 Chrome 141 (fonts, platformVersion 19.0.0, brands) |
| `dell-inspiron-15-3520-win11` | Dell Inspiron 15 3520 (i5-1235U) | Windows 11 24H2 | `19.0.0` | x86 | 12 | 1536x864 (avail 1536x816), DPR 1.25, depth 24 | `ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x000046A8) Direct3D11 vs_5_0 ps_5_0, D3D11)` | [1](https://www.notebookcheck.net/Dell-Inspiron-15-3520.729934.0.html) [2](https://www.notebookcheck.net/Intel-Core-i5-1235U-Processor-Benchmarks-and-Specs.589637.0.html) [3](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(Intel)) browserstack Windows 11 Chrome 141 (fonts, platformVersion 19.0.0, brands) |
| `dell-latitude-5440-win10` | Dell Latitude 5440 (i5-1345U) | Windows 10 22H2 | `10.0.0` | x86 | 12 | 1280x720 (avail 1280x680), DPR 1.5, depth 24 | `ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x0000A7A1) Direct3D11 vs_5_0 ps_5_0, D3D11)` | [1](https://www.notebookcheck.net/Intel-Core-i5-1345U-Processor-Benchmarks-and-Specs.678468.0.html) [2](https://en.wikipedia.org/wiki/Raptor_Lake) [3](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(Intel)) browserstack Windows 10 Chrome 141 (fonts, platformVersion 10.0.0, brands) |
| `dell-xps-15-9530-win11` | Dell XPS 15 9530 (i7-13700H, Arc A370M, FHD+) | Windows 11 23H2 | `15.0.0` | x86 | 20 | 1280x800 (avail 1280x752), DPR 1.5, depth 24 | `ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x0000A7A0) Direct3D11 vs_5_0 ps_5_0, D3D11)` | [1](https://www.notebookcheck.net/Dell-XPS-15-9530-Intel-Arc-A370M.822260.0.html) [2](https://en.wikipedia.org/wiki/Raptor_Lake) [3](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(Intel)) [4](https://learn.microsoft.com/en-us/microsoft-edge/web-platform/how-to-detect-win11) [5](https://textslashplain.com/2021/09/21/determining-os-platform-version/) browserstack Windows 11 Chrome 141 (fonts, platformVersion 19.0.0, brands) |
| `hp-elitebook-840-g9-win11` | HP EliteBook 840 G9 (i5-1245U, WUXGA) | Windows 11 22H2 | `15.0.0` | x86 | 12 | 1280x800 (avail 1280x752), DPR 1.5, depth 24 | `ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x000046A8) Direct3D11 vs_5_0 ps_5_0, D3D11)` | [1](https://www.notebookcheck.net/HP-EliteBook-840-G9-laptop-review-The-Lenovo-ThinkPad-X1-Carbon-alternative.674583.0.html) [2](https://www.notebookcheck.net/Intel-Core-i5-1245U-Processor-Benchmarks-and-Specs.589634.0.html) [3](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(Intel)) [4](https://learn.microsoft.com/en-us/microsoft-edge/web-platform/how-to-detect-win11) [5](https://textslashplain.com/2021/09/21/determining-os-platform-version/) browserstack Windows 11 Chrome 141 (fonts, platformVersion 19.0.0, brands) |
| `hp-omen-16-wf0-win11` | HP OMEN 16-wf0xxx (i7-13700HX, RTX 4070 Laptop) | Windows 11 24H2 | `19.0.0` | x86 | 24 | 1536x864 (avail 1536x816), DPR 1.25, depth 24 | `ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Laptop GPU (0x00002860) Direct3D11 vs_5_0 ps_5_0, D3D11)` | [1](https://www.notebookcheck.net/HP-Omen-16-2023-laptop-review-145-W-GeForce-RTX-4080-performance.728507.0.html) [2](https://www.notebookcheck.net/Intel-Core-i7-13700HX-Processor-Benchmarks-and-Specs.671658.0.html) [3](https://pci-ids.ucw.cz/read/PC/10de/2860) [4](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(NVIDIA)) browserstack Windows 11 Chrome 141 (fonts, platformVersion 19.0.0, brands) |
| `hp-pavilion-15-eg0-win10` | HP Pavilion 15-eg0xxx (i7-1165G7, MX450) | Windows 10 22H2 | `10.0.0` | x86 | 8 | 1536x864 (avail 1536x824), DPR 1.25, depth 24 | `ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x00009A49) Direct3D11 vs_5_0 ps_5_0, D3D11)` | [1](https://www.notebookcheck.net/HP-Pavilion-15-2021-Laptop-Review-11th-Gen-Intel-and-GeForce-MX450-Combo.545218.0.html) [2](https://www.notebookcheck.net/Intel-Core-i7-1165G7-Processor-Benchmarks-and-Specs.467756.0.html) [3](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(Intel)) browserstack Windows 10 Chrome 141 (fonts, platformVersion 10.0.0, brands) |
| `imac-24-m1-2021-macos14` | iMac 24-inch (M1, 2021) | macOS 14.7.6 | `14.7.6` | arm | 8 | 2240x1260 (avail 2240x1235), DPR 2, depth 30 | `ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)` | [1](https://support.apple.com/en-us/111895) [2](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(Apple)) browserstack OS X Ventura/Sonoma/Sequoia Chrome 141 (fonts, platformVersion format, brands) |
| `imac-24-m3-2023-macos15` | iMac 24-inch (M3, 2023) | macOS 15.6.1 | `15.6.1` | arm | 8 | 2240x1260 (avail 2240x1235), DPR 2, depth 30 | `ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)` | [1](https://support.apple.com/en-us/117734) [2](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(Apple)) browserstack OS X Ventura/Sonoma/Sequoia Chrome 141 (fonts, platformVersion format, brands) |
| `lenovo-ideapad-slim-5-14abr8-win11` | Lenovo IdeaPad Slim 5 14ABR8 (Ryzen 7 7730U) | Windows 11 23H2 | `15.0.0` | x86 | 16 | 1280x800 (avail 1280x752), DPR 1.5, depth 24 | `ANGLE (AMD, AMD Radeon (TM) Graphics (0x000015E7) Direct3D11 vs_5_0 ps_5_0, D3D11)` | [1](https://psref.lenovo.com/Product/IdeaPad/IdeaPad_Slim_5_14ABR8) [2](https://www.amd.com/en/products/processors/laptop/ryzen/7000-series/amd-ryzen-7-7730u.html) [3](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(AMD)) [4](https://learn.microsoft.com/en-us/microsoft-edge/web-platform/how-to-detect-win11) [5](https://textslashplain.com/2021/09/21/determining-os-platform-version/) browserstack Windows 11 Chrome 141 (fonts, platformVersion 19.0.0, brands) |
| `lenovo-legion-5-16irx9-win11` | Lenovo Legion 5 16IRX9 (i7-14650HX, RTX 4060 Laptop) | Windows 11 24H2 | `19.0.0` | x86 | 24 | 1707x1067 (avail 1707x1019), DPR 1.5, depth 24 | `ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Laptop GPU (0x000028E0) Direct3D11 vs_5_0 ps_5_0, D3D11)` | [1](https://psref.lenovo.com/Product/Legion/Legion_5_16IRX9) [2](https://en.wikipedia.org/wiki/Raptor_Lake) [3](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(NVIDIA)) [4](https://pci-ids.ucw.cz/read/PC/10de/28e0) browserstack Windows 11 Chrome 141 (fonts, platformVersion 19.0.0, brands) |
| `lenovo-thinkpad-t14-gen4-intel-win11` | Lenovo ThinkPad T14 Gen 4 Intel (i7-1365U, WUXGA) | Windows 11 23H2 | `15.0.0` | x86 | 12 | 1280x800 (avail 1280x752), DPR 1.5, depth 24 | `ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x0000A7A1) Direct3D11 vs_5_0 ps_5_0, D3D11)` | [1](https://psref.lenovo.com/Product/ThinkPad/ThinkPad_T14_Gen_4_Intel) [2](https://en.wikipedia.org/wiki/Raptor_Lake) [3](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(Intel)) [4](https://learn.microsoft.com/en-us/microsoft-edge/web-platform/how-to-detect-win11) [5](https://textslashplain.com/2021/09/21/determining-os-platform-version/) browserstack Windows 11 Chrome 141 (fonts, platformVersion 19.0.0, brands) |
| `lenovo-thinkpad-x1-carbon-gen11-ubuntu2404` | Lenovo ThinkPad X1 Carbon Gen 11 (i7-1365U), Ubuntu 24.04 | Ubuntu 24.04 | `(empty)` | x86 | 12 | 1920x1200 (avail 1920x1200), DPR 1, depth 24 | `ANGLE (Intel, Mesa Intel(R) Graphics (RPL-P), OpenGL 4.6)` | [1](https://psref.lenovo.com/Product/ThinkPad/ThinkPad_X1_Carbon_Gen_11) [2](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(Intel)) [3](https://www.omgubuntu.co.uk/2025/08/chrome-140-wayland-auto-detection-linux) local Chrome probe on Ubuntu 24.04 (ANGLE GL renderer format, Mesa limits, extensions, fonts) |
| `mac-mini-m2-2023-macos15` | Mac mini (M2, 2023) with 27-inch QHD monitor | macOS 15.3.2 | `15.3.2` | arm | 8 | 2560x1440 (avail 2560x1415), DPR 1, depth 24 | `ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)` | [1](https://support.apple.com/en-us/111837) [2](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(Apple)) browserstack OS X Ventura/Sonoma/Sequoia Chrome 141 (fonts, platformVersion format, brands) |
| `macbook-air-15-m3-2024-macos14` | MacBook Air 15-inch (M3, 2024) | macOS 14.7.6 | `14.7.6` | arm | 8 | 1710x1112 (avail 1710x1075), DPR 2, depth 30 | `ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)` | [1](https://support.apple.com/en-us/118552) [2](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(Apple)) browserstack OS X Ventura/Sonoma/Sequoia Chrome 141 (fonts, platformVersion format, brands) |
| `macbook-air-m1-2020-macos12` | MacBook Air (M1, 2020) | macOS 12.7.6 | `12.7.6` | arm | 8 | 1440x900 (avail 1440x875), DPR 2, depth 30 | `ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)` | [1](https://support.apple.com/en-us/111883) [2](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(Apple)) browserstack OS X Monterey 12.5.1 Chrome 141 (fonts, brands) |
| `macbook-air-m2-2022-macos13` | MacBook Air 13-inch (M2, 2022) | macOS 13.6.7 | `13.6.7` | arm | 8 | 1470x956 (avail 1470x919), DPR 2, depth 30 | `ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)` | [1](https://support.apple.com/en-us/111867) [2](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(Apple)) browserstack OS X Ventura/Sonoma/Sequoia Chrome 141 (fonts, platformVersion format, brands) |
| `macbook-pro-13-2020-intel-macos13` | MacBook Pro 13-inch (2020, four Thunderbolt 3 ports, i5-1038NG7) | macOS 13.7.6 | `13.7.6` | x86 | 8 | 1440x900 (avail 1440x875), DPR 2, depth 24 | `ANGLE (Intel, ANGLE Metal Renderer: Intel(R) Iris(TM) Plus Graphics, Unspecified Version)` | [1](https://support.apple.com/en-us/111339) [2](https://en.wikipedia.org/wiki/Ice_Lake_(microprocessor)) [3](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(Intel)) [4](https://chromium.googlesource.com/chromium/src/+/refs/tags/141.0.7390.54/ui/display/mac/screen_mac.mm) browserstack OS X Ventura/Sonoma/Sequoia Chrome 141 (fonts, platformVersion format, brands) |
| `macbook-pro-14-m1-pro-2021-macos14` | MacBook Pro 14-inch (M1 Pro 10-core, 2021) | macOS 14.6.1 | `14.6.1` | arm | 10 | 1512x982 (avail 1512x945), DPR 2, depth 30 | `ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Pro, Unspecified Version)` | [1](https://support.apple.com/en-us/111902) [2](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(Apple)) browserstack OS X Ventura/Sonoma/Sequoia Chrome 141 (fonts, platformVersion format, brands) |
| `macbook-pro-14-m2-pro-2023-macos15` | MacBook Pro 14-inch (M2 Pro 10-core, 2023) | macOS 15.5.0 | `15.5.0` | arm | 10 | 1512x982 (avail 1512x945), DPR 2, depth 30 | `ANGLE (Apple, ANGLE Metal Renderer: Apple M2 Pro, Unspecified Version)` | [1](https://support.apple.com/en-us/111340) [2](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(Apple)) browserstack OS X Ventura/Sonoma/Sequoia Chrome 141 (fonts, platformVersion format, brands) |
| `macbook-pro-14-m3-2023-macos15` | MacBook Pro 14-inch (M3, Nov 2023) | macOS 15.4.1 | `15.4.1` | arm | 8 | 1512x982 (avail 1512x945), DPR 2, depth 30 | `ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)` | [1](https://support.apple.com/en-us/117735) [2](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(Apple)) browserstack OS X Ventura/Sonoma/Sequoia Chrome 141 (fonts, platformVersion format, brands) |
| `macbook-pro-14-m4-2024-macos15` | MacBook Pro 14-inch (M4, 2024) | macOS 15.6.1 | `15.6.1` | arm | 10 | 1512x982 (avail 1512x945), DPR 2, depth 30 | `ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)` | [1](https://support.apple.com/en-us/121552) [2](https://web3dsurvey.com/webgl/vendors/Google%20Inc.%20(Apple)) browserstack OS X Ventura/Sonoma/Sequoia Chrome 141 (fonts, platformVersion format, brands) |

#### Measured values

BrowserStack Automate ran Chrome 141.0 once on each of Windows 10, Windows 11, and macOS 12.5.1,
13.4.1, 14.3 and 15.4 (6 sessions). Each session read the font list, UA-CH values, plugins and media
devices. The Chrome probe runs of `research/linux-laptop-arc/` (Ubuntu 24.04, an Intel iGPU and
an NVIDIA RTX GPU) gave the Linux values.

- Brands for Chrome 141: `Google Chrome` 141, `Not?A_Brand` 8, `Chromium` 141, in this order. The
  `fullVersionList` GREASE entry is `8.0.0.0`. These values are in `data/releases/chrome-141.json`.
  The fake-engine sample uses the Chrome 140 GREASE (`Not=A?Brand` 24), which a site can detect.
- Plugins: 5 PDF entries (`PDF Viewer`, `Chrome PDF Viewer`, `Chromium PDF Viewer`,
  `Microsoft Edge PDF Viewer`, `WebKit built-in PDF`). They are the `desktop` lists of the release
  files. The sample has 2.
- `enumerateDevices()` before a permission grant returns one entry per kind, with empty `label`,
  `deviceId` and `groupId`. The order is audioinput, videoinput, audiooutput. The profiles set
  `groupId` to "".
- platformVersion: Windows 10 22H2 is `10.0.0`, Windows 11 24H2 is `19.0.0`. macOS uses
  `major.minor.patch`, for example `15.4.0` and `13.4.1`.
- Windows `availHeight` is the height minus the taskbar: 40 DIP on Windows 10 (1080 to 1040) and
  48 DIP on Windows 11 (1080 to 1032). macOS lost 25 pt to the menu bar (1080 to 1055).
- Fonts: the Windows 10 and Windows 11 lists are the BrowserStack probe results. Windows 11 adds
  Cascadia Code, Cascadia Mono, Segoe UI Variable and SimSun-ExtG. macOS 12 lacks STIX Two Math and
  STIX Two Text. macOS 13, 14 and 15 gave the same 178 fonts.
- Linux renderer format: `ANGLE (Intel, Mesa Intel(R) Graphics (ARL), OpenGL 4.6)` and vendor
  `Google Inc. (Intel)`. Chrome 141 reports deviceMemory 8 at most. Chrome 149 reports values above
  8, so the cap rose after 141.

#### Inferred values

- Windows 11 22H2 and 23H2 use `15.0.0`. The table at textslashplain.com gives 15.0.0 for 22H2 and
  19.0.0 for 24H2. 23H2 is an enablement package on 22H2, so it keeps contract 15.
- Windows 11 22H2/23H2 profiles drop SimSun-ExtG, which the 24H2 probe found. The Windows lists drop
  Arial Narrow (an Office font that is not in the Microsoft Windows font list) and add the icon fonts
  that Microsoft lists (HoloLens MDL2 Assets, Segoe MDL2 Assets, and Segoe Fluent Icons on Windows
  11). A Latin width probe cannot see icon fonts.
- Windows scale is the recommended default for the panel density: 100% for desktop monitors, 125%
  for 15.6 and 16 inch FHD panels, 150% for 14 inch FHD/WUXGA, 15.6 inch FHD+ and 16 inch WQXGA,
  200% for the 2.8K panel. Chrome 141 maps pixels to CSS px with `ScaleToEnclosingRect`
  (ui/display/win/screen_win.cc), so 2560x1600 at 150% gives 1707x1067.
- Hybrid-GPU laptops: the XPS 15 (Arc A370M) and the Pavilion (MX450) report the Intel iGPU, because
  Windows gives Chrome the power-saving GPU by default. The gaming laptops (Legion, Omen, ROG,
  Nitro) report the NVIDIA GPU: dGPU mode through the MUX switch, or Chrome set to high performance.
- WebGL renderer strings and PCI ids come from web3dsurvey.com and the pci.ids database. They are
  real strings for the GPU model, not read from the exact machine.
- WebGL `parameters`, `extensions` and `shaderPrecision`: the Linux values come from the local
  probe. The D3D11 values are the ANGLE D3D11 caps. D3D11 drops the ETC formats, and the Apple Metal
  list adds ASTC. Nothing in the engine reads these fields today.
- macOS `colorDepth` is 30 where Chrome enables HDR:
  `maximumPotentialExtendedDynamicRangeColorComponentValue` above 1, with Intel built-in screens
  excluded (ui/display/mac/screen_mac.mm). So Apple silicon built-in screens and the iMac give 30,
  and the Intel MacBook Pro and the Mac mini on an SDR monitor give 24. No Apple silicon laptop was
  measured.
- macOS `availHeight`: 25 pt menu bar on screens without a notch, as measured. Notched MacBooks use
  37 pt. Public reports give 32 to 39 pt. The Dock is taken as hidden, as on the BrowserStack Macs.
- Ubuntu 24.04 runs Chrome 141 on GNOME Wayland (Chrome 140 made `--ozone-platform-hint=auto` the
  default). The profiles take avail equal to the screen, because Wayland gives no work area. The
  NVIDIA string uses `OpenGL 4.5.0`, as user reports show for the proprietary driver. The AMD string
  uses the Mesa 24.2 LLVM 19.1.1 form seen on web3dsurvey.
- Ubuntu fonts are the default packages (DejaVu, Liberation, Ubuntu, Noto CJK, Noto Color Emoji,
  FreeFont, URW base35), plus the fontconfig aliases that a probe sees (Arial, Times New Roman,
  Helvetica, MS Gothic).
- No touch screens: every SKU is a non-touch configuration, so `maxTouchPoints` is 0.
- Battery is plugged in and full: charging true, level 1. Real Chrome reports `dischargingTime`
  Infinity, which JSON cannot hold, so the files carry 0. The engine must map 0 to Infinity.
- `tls.templateId` is `chrome-<major>-<os>-<arch>`, set by render. `chrome-141-mac-x64` is new
  (Intel Mac). `ja3` and `ja4` are left out: Chrome permutes the extension order, and no Chrome 141
  JA4 value was verified.

#### Conflicts with the repository

- `data/src/antidetect_data/knowledge.py` marks Tahoma as Windows-only and Noto Color Emoji as
  Android-only. Real Chrome 141 on macOS 12 to 15 reports Tahoma, and Ubuntu ships Noto Color Emoji.
  So `validate_consistency` rejects the 11 macOS and 3 Linux profiles on fonts. The other 15 pass.
- `validate_consistency` also rejects any desktop with `maxTouchPoints` above 0, so a touch laptop
  cannot be a profile today.
- In the engine, `enumerateDevices` builds a `deviceId` hash from `groupId` even when it is empty.
  Real Chrome returns an empty `deviceId` before a permission grant.
