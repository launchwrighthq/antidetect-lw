# Host signal consistency

Date: 2026-11-23
Status: in-progress

A profile reads a different storage quota and a different Bluetooth state on each machine. The
engine takes the quota from the disk of the host and the Bluetooth availability from the host
adapter. The live moves of 2026-11-23 found both in the CreepJS Status and Navigator sections, and
the CreepJS fingerprint id changed (backup spec R4). This spec delivers:

1. **Storage quota from the profile.** `navigator.storage.estimate()` and every other quota
   reading report a disk size that the profile owns. The host disk no longer shows.
2. **Bluetooth from the device.** `navigator.bluetooth.getAvailability()` and the no-adapter
   answer of `requestDevice()` follow the claimed device on every host.
3. **Readings that move with the profile.** A profile restored on another machine reads the same
   quota and the same Bluetooth state, with no new archive field.
4. **Leak test rows.** The hardware leak test fails when a quota or a Bluetooth reading comes from
   the host again.

## 1. Scope and current behavior

### 1.1 What the user asked

Row R4 of the [backup spec](2026-11-22-profile-backup-transfer.md) failed its live move. The owner
decided that a follow-up spec spoofs the storage quota and Bluetooth so they match across machines,
and that R4 is deferred until then. The backup spec records the decision as its amendment A3.

### 1.2 Acting accounts

The synthetic checks use no account. The live cases use the local fixture account of the backup
spec (section "Live moves, 2026-11-23 (A2)"), because the owner named no account. The hosts are
two Linux hosts and a Windows host.

### 1.3 Current implementation (before this spec, checked again on 2026-12-11)

The check of 2026-12-11 found each row still true. The work that landed since 2026-11-23 changes
no row: fingerprint consistency, the WebRTC policy, the network user agent and the hidden display
touch neither reading. No file of `main` holds `volumeBytes`, `capacityGB` or `adapterPresent`.

| Area | Implemented | Gap |
|---|---|---|
| Quota formula | Chromium 141 computes the quota of one origin from the total size of the volume that holds the profile. `PoolSizeRatio` is 0.8 (`storage/browser/quota/quota_features.cc`) and `kDefaultPerStorageKeyRatio` is 0.75 (`quota_settings.cc`), so the quota is 0.6 times the volume size. | The host volume reaches the page. |
| Quota source | `StoragePartitionImpl::GetQuotaSettings` (`content/browser/storage_partition_impl.cc`) passes `storage::GetDefaultDeviceInfoHelper()` to `GetNominalDynamicSettings`. Its `AmountOfTotalDiskSpace` calls `base::SysInfo::AmountOfTotalDiskSpace` on the partition path. The method is virtual. | No override in `engine/overrides` or `engine/build/integrate.py`. |
| Quota readings | `navigator.storage.estimate()` and `navigator.webkitTemporaryStorage.queryUsageAndQuota()` reach `QuotaManagerHost::QueryStorageUsageAndQuota`, then `GetUsageAndReportedQuotaWithBreakdown`. `StorageBucket.estimate()` and the estimate of a storage access handle reach `GetBucketUsageAndReportedQuota`. Both read the quota settings above. | Each one shows the host volume. |
| Static quota | `kStaticStorageQuota` reports the usage plus 10 GiB. It is `FEATURE_DISABLED_BY_DEFAULT` in Chromium 141. | A stock Chrome 141 does not report it. |
| Bluetooth presence | `kPlatformApis` (`engine/overrides/blink/public/common/antidetect/platform_apis.h`) sets the `WebBluetooth` runtime feature from the claimed platform: Windows, macOS and Android yes, Linux no. The probe row "bluetooth present" read true for the Dell XPS 15 claim on a Linux host (the leak test results in `engine/build/hardware-probe/results/`). | None found. Q5 covers the Windows host reading. |
| Bluetooth availability | Stock. `WebBluetoothServiceImpl::GetAvailability` answers false when Low Energy is not supported, else `adapter->IsPresent()` of the host. The probe row "call bluetoothAvailability" accepts any settled value. The Linux host got true. | The host adapter reaches the page. The probe cannot see it. |
| Bluetooth chooser | Stock. A host without an adapter rejects `requestDevice()` with `NotFoundError` "Bluetooth adapter not available." (`bluetooth_error.cc`). A host without Low Energy rejects with `NotFoundError` "Bluetooth Low Energy not available.". | The host adapter reaches the page after a click. |
| Bluetooth events | Chromium 141 has no `availabilitychanged` event: no file of `content/browser/bluetooth` or `modules/bluetooth` names it. | None. |
| Device data | `DeviceConfig` (`contracts/src/deviceConfig.ts`) has no storage and no Bluetooth field. A device file of `packages/device-catalog/data/devices/` has neither. Device-catalog D6 freezes each device file by a hash in `data/devices.lock.json`. | No claim to read. |
| Archive | The archive carries the profile seeds (backup D8) and the bound and preset device configs (backup D6). A restored profile builds the same launch config as its source (backup D15). | The two readings come from neither, so the archive cannot carry them. |

The live moves recorded these readings on 2026-11-23. CreepJS prints GiB with the label "GB", and
the bracket after it holds the quota in bytes.

| Host | Status: storage quota (quota / 0.6 gives the volume size) | Navigator |
|---|---|---|
| A Linux host | Follows its system disk. | has `bluetooth` |
| A second Linux host with the data folder on a small volume | Follows that volume size, much smaller than a disk. | no `bluetooth` |
| A Windows host | Follows its system disk. | no `bluetooth` |

The record does not say which Bluetooth input CreepJS saw change. The presence follows the claim on
the first Linux host, so the likely input is `getAvailability()`. Check C1 records both inputs on each host.

### 1.4 Related specs

| Spec | Relation |
|---|---|
| [Profile backup and transfer](2026-11-22-profile-backup-transfer.md) | Its R4 waits on this spec (A3). Its live moves found the two readings. This spec adds no archive field. |
| [Hardware leaks](2026-11-20-hardware-leaks.md) | Owns the device config switch, the platform API table and the leak test. This spec adds two readings and their leak test rows. |
| [Device catalog package](2026-11-20-device-catalog-package.md) | Owns the device files and their lock (D6). This spec adds one data file beside them. |
| [Fingerprint consistency](2026-11-23-fingerprint-consistency.md) | Owns the canvas noise and the rectangle noise. This spec does not change them. |

| Earlier row | Change in this spec |
|---|---|
| Backup D6, "A target that holds the same id uses its own copy" | When the target copy lacks the `storage` or the `bluetooth` block, the target takes that block from the archived config (2.6). |
| Hardware leak test row "call bluetoothAvailability", rule "settles" | The row wants the claimed value (D8). |

### 1.5 Exclusions

- The WebGL, Canvas 2d and Audio sections stay host-dependent. The owner asked for the storage
  quota and Bluetooth only. 2.7 gives the reason and Q1 the follow-up.
- The WebRTC, Headless and Computed Style changes of the move to Windows stay out. WebRTC changed
  in each launch on one host too. The Headless platform hint fonts and the Computed Style system
  styles come from the Windows host fonts, which the DirectWrite font proxy owns (hardware leaks
  Q3).
- No change to the presence table of `navigator.bluetooth`.
- No change to `estimate().usage`. The usage comes from the site storage, which travels in the
  archive.
- No change to eviction. Chromium keeps reading the real free space of the host disk for it.
- No off-the-record quota. The core starts no incognito profile, and that quota comes from memory.
- No change to the chooser of `requestDevice()` on a host whose adapter backs the claim.
- No editor field for the disk size or for Bluetooth (Q3).

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | Under a device config, the browser gives the quota settings a disk helper that returns `storage.volumeBytes` as the volume size. Chromium's own formula then sets the quota (2.2). | One hook sets every quota reading and the `QuotaExceededError` limit. The value has the shape of a stock Chrome on that disk. | A rewrite of the reported number only: a page that fills its storage then hits another limit than the one it read. `kStaticStorageQuota`: stock Chrome 141 has it off, so usage plus 10 GiB marks the browser. |
| D2 | The core sets `storage.volumeBytes` per profile from the device's disk sizes, the profile's canvas seed and a band per claimed OS (2.3). | The value stays the same for the life of the profile. Profiles of one device spread over the real disk sizes of that device. The seed travels in the archive. | The host disk: the current leak. One value per device: it links every profile of that device. A value per launch: the fingerprint changes at each launch. A new seed column: a migration and an archive field for the same result. |
| D3 | The disk sizes and the Bluetooth state of each catalog device live in a new file `data/host-signals.json`, keyed by device id. Render joins it into the config. The device files stay as they are (2.4). | Device-catalog D6 freezes each device file. Hardware leaks D12 joins the OS and GPU profiles the same way. | New fields in the 55 device files: every locked hash changes. |
| D4 | Under a device config, `getAvailability()` answers `bluetooth.adapterPresent`. `requestDevice()` answers by the table of 2.5 when the host adapter does not back the claim (2.5). | The claim decides what the page reads. A missing host adapter must not show after a click either. | The host state: the current leak. Always true: a desktop with no wireless card has no adapter. |
| D5 | Phones, Macs and laptops claim an adapter. A custom desktop claims none. A Linux claim has no `navigator.bluetooth`, so its value has no reader (2.5). | Each phone, Mac and laptop of the catalog ships with Bluetooth. No custom desktop source names a board with wireless. | One value for every device: wrong for one group or the other. |
| D6 | A config with no `storage` or `bluetooth` block gets both from a table per claimed platform at launch. A restore takes a missing block from the archived config (2.6). | A row of `devices.db` and an older transferred device have no block. The same platform then gives the same value on every host. | A launch failure: the profile stops working after an update. The host value: the current leak. |
| D7 | The core computes `storage.volumeBytes`. The engine reads the resolved number and does no arithmetic (2.3). | One derivation in TypeScript, under unit tests. The launch config comparison of backup D15 then covers the value. | The derivation in the engine: a second copy in C++, and the self-test needs the value too. |
| D8 | The hardware leak test gets a quota row and a Bluetooth availability row with exact wanted values, and a presence row per claim (2.8). | The current rows pass with any host value. | A separate script: a second place to forget. |

### 2.2 Storage quota (D1)

`integrate_host_signals()` in `engine/build/integrate.py` adds the hook. The file
`engine/overrides/content/browser/antidetect/claimed_disk.cc` (with `claimed_disk.h`) holds a subclass of
`storage::QuotaDeviceInfoHelper`. Its `AmountOfTotalDiskSpace` returns `storage.volumeBytes` of the
config. `AmountOfPhysicalMemory` stays stock. `StoragePartitionImpl::GetQuotaSettings` passes this
helper when the config holds a `storage.volumeBytes`, and the stock helper otherwise.
The test hook `g_test_quota_settings` keeps its place first.

Chromium then computes the settings as it does for a real disk. The pool is the volume size times
0.8, truncated to an integer. The quota of one origin is the pool times 0.75, truncated again. The
settings refresh every 60 seconds, and the claimed size gives the same value each time.

| Reading | Result under a config with `storage.volumeBytes` |
|---|---|
| `navigator.storage.estimate().quota` | The quota from the claimed size. |
| `navigator.webkitTemporaryStorage.queryUsageAndQuota()` | The same quota. |
| `StorageBucket.estimate().quota` | The same quota, or the smaller quota that the bucket asked for. |
| Estimate of a storage access handle | The same quota. |
| The size at which a write fails with `QuotaExceededError` | The same quota. |
| `estimate().usage`, `usageDetails` | Stock: the real usage of the origin. |
| Eviction and storage pressure | Stock: the real free space of the host disk. |

A launch without a config keeps the stock helper. A config without the block also keeps it, and
leak test row C2 fails on such a launch.

### 2.3 The volume size of a profile (D2, D7)

`app/core/src/storageVolume.ts` computes the value at each launch, in `boundDeviceConfig` after the
Advanced overrides:

1. Take `h`, the SHA-256 of the UTF-8 text `antidetect-storage-volume:` followed by
   `profile.seeds.canvas`.
2. Read `a`, the first 4 bytes of `h`, and `b`, the next 4 bytes, as big-endian unsigned integers.
3. Pick the capacity `c = storage.capacityGB[a mod n] * 10^9` bytes, where `n` is the list length.
4. Pick the fraction `f = lo + (hi - lo) * b / 2^32` from the band of the claimed platform.
5. Set `storage.volumeBytes` to `c * f`, rounded down to a multiple of 4096.

The capacity list holds marketed sizes in decimal GB, as the maker sells them. The band is the
share of the marketed size that the volume holding the profile reports. The bands below are
estimates of 2026-11-23 with no measured source (Q2).

| Claimed platform | `lo` | `hi` | What takes the rest |
|---|---|---|---|
| Windows | 0.9950 | 0.9990 | The EFI, MSR and recovery partitions. |
| macOS | 0.9900 | 0.9990 | The APFS recovery and preboot volumes. |
| Linux | 0.9700 | 0.9990 | A boot or swap partition on some installs. |
| Android | 0.8500 | 0.9300 | The system and vendor partitions outside `/data`. |

A profile on the Dell XPS 15 with capacities `[512, 1000]` reads a 512 GB or a 1 TB class disk. On
512 GB with `f` 0.9970, the volume is 510,464,000,000 bytes rounded down to 4096, and the quota is
about 285 GiB.

A device switch in the editor changes the capacity list, so the value changes with the device. A
Keep both restore keeps the seeds (backup D8), so the copy reads the same quota as the original.

### 2.4 Catalog data (D3)

`packages/device-catalog/data/host-signals.json` holds one entry per device id:

```json
{
  "dell-xps-15-9530-win11": {
    "capacityGB": [512, 1000],
    "bluetooth": true,
    "source": "https://www.notebookcheck.net/Dell-XPS-15-9530-Intel-Arc-A370M.822260.0.html"
  }
}
```

The capacities come from the source page of the device. When the page names no storage size, the
entry takes the default of its group and its `source` says so.

| Group | Devices | `capacityGB` when the source names none | `bluetooth` |
|---|---|---|---|
| Android phones | 26 | `[128, 256]` | true |
| Macs | 11 | `[256, 512]` | true |
| Windows laptops | 12 | `[512, 1000]` | true |
| Windows custom desktops | 3 | `[1000, 2000]` | false (Q4) |
| Linux laptop (ThinkPad X1 Carbon) | 1 | `[512, 1000]` | true, with no reader |
| Linux custom desktops | 2 | `[1000, 2000]` | false, with no reader |

Render adds `storage: { capacityGB }` and `bluetooth: { adapterPresent }` to the `DeviceConfig`
of each catalog device. Both readers, TypeScript and Python, refuse a catalog with a device that
has no entry, and an entry for an unknown id. A data folder without the file renders each device
without the blocks, as a folder without `os/` renders without an OS profile. The shipped folder and
the wheel hold the file. `data/profiles.lock.json` gains one hash per entry, under the key
`host-signals/<device id>`.
A test fails when a shipped entry changes, as device-catalog D6 does for device files. The package
version goes from 0.2.0 to 0.3.0.

`DeviceConfig` gains two optional blocks:

| Field | Type | Set by | Read by |
|---|---|---|---|
| `storage.capacityGB` | number list | The catalog render, or the platform table of 2.6. | The core (2.3). |
| `storage.volumeBytes` | integer, a multiple of 4096 | The core at launch. | The engine (2.2). |
| `bluetooth.adapterPresent` | boolean | The catalog render, or the platform table of 2.6. | The engine (2.5). |

`validateDeviceConfig` accepts a config without the blocks and refuses a wrong type or a
`volumeBytes` that is not a positive multiple of 4096.

### 2.5 Bluetooth (D4, D5)

`integrate_host_signals()` also edits `WebBluetoothServiceImpl`. Under a config, the answers
follow `bluetooth.adapterPresent`. The `GetBluetoothAllowed` check stays first in each method, so
a blocked origin still reads false.

`engine/overrides/content/browser/antidetect/claimed_bluetooth.cc` reads the claim.
`WebBluetoothServiceImpl::GetAvailability` answers it after the `GetBluetoothAllowed` check.
`WebBluetoothServiceImpl::RequestDevice` answers the rows of the table that need no adapter. It
runs the blocklist check and the `GetBluetoothAllowed` check of the stock chooser first, so those
errors stay stock. `BluetoothDeviceChooserController::GetDevice` answers the row of a host with
Low Energy and no adapter.

| Claim | Host adapter | `getAvailability()` | `requestDevice()` with a user activation |
|---|---|---|---|
| `adapterPresent` true | Present, with Low Energy | true | Stock: the chooser. |
| `adapterPresent` true | Absent, or no Low Energy | true | `NotFoundError` "User cancelled the requestDevice() chooser." |
| `adapterPresent` false | Any | false | `NotFoundError` "Bluetooth adapter not available.", with no call to the host adapter. |
| Linux platform | Any | No `navigator.bluetooth` (platform API table). | None. |
| No config | Any | Stock. | Stock. |

A call without a user activation keeps the stock `SecurityError` of Blink. Chromium 141 fires no
`availabilitychanged` event (1.3), so no host adapter change reaches the page that way.

### 2.6 A moved profile (D6)

The archive needs no new field. The readings come from data that the archive already carries:

| Input | Carried by | On the target |
|---|---|---|
| `profile.seeds.canvas` | The profile row (backup D8). | Same seed, so the same capacity pick and fraction. |
| `storage.capacityGB`, `bluetooth.adapterPresent` | The archived bound and preset configs (backup D6). | The target copy applies when it has the blocks. A target copy without a block takes it from the archived config. |
| The band of the claimed platform | The claimed platform of the config. | One table in the core, the same on every host. |
| `storage.volumeBytes` | The launch config, computed on each host. | Backup D15 compares the launch configs, so the test covers the value. |

A config with neither block and no archived block takes this table. It applies to a `devices.db`
row and to a device transferred before this spec.

| Claimed platform | `capacityGB` | `adapterPresent` |
|---|---|---|
| Windows | `[512, 1000]` | true |
| macOS | `[256, 512]` | true |
| Linux | `[512, 1000]` | false |
| Android | `[128, 256]` | true |

A restore keeps the archived block in the `transferred_devices` table, which backup D6 already
owns. A target with no transferred row of that id gets a row with the archived config. A
transferred row without the block gets the block added. The device resolver adds the block of the
transferred row to a `devices.db` config that lacks it. An undo of the restore puts the table back.

A claimed platform outside the table gets no block, and the engine then reads the host, as the
platform API table does for such a claim.

Both cores must run a build with this spec. An engine without the hooks reads the host values.

### 2.7 The GPU and CPU sections stay host-dependent

This spec does not make the WebGL, Canvas 2d and Audio sections match across hosts. The owner asked
for the storage quota and Bluetooth only. A match there needs one render path on every host, for
example software raster for every canvas and a fixed audio math path. That is a large engine change
with a speed cost, and the software path is itself a reading that a page can see.

The measured differences of 2026-11-23:

| Section | Linux host to the second Linux host | Linux host to the Windows host | Source |
|---|---|---|---|
| WebGL | 63 to 58 extensions | 63 to 67 extensions | The host GPU. The second Linux host rendered in software. |
| Canvas 2d | The hash changes. | The hash changes. | The host GPU raster path. |
| Audio | The sum changes in the eighth decimal place. | The sum changes in the eighth decimal place. | One binary changed it on two Linux hosts, which points to the host CPU math path. |

After this spec, a move still changes the CreepJS fingerprint id when the two hosts differ in GPU
or CPU. The re-run of backup R4 (L3) records each section. R4 stays open until the user decides Q1.

### 2.8 Leak test rows (D8)

`engine/build/hardware-probe` gets these rows for every catalog device:

| Row | Wanted |
|---|---|
| `storage quota` | `estimate().quota` equals the Chromium quota of `storage.volumeBytes`: the two truncations of 2.2. |
| `storage quota (temporary)` | `webkitTemporaryStorage.queryUsageAndQuota()` gives the same quota. |
| `storage quota (bucket)` | `StorageBucket.estimate()` of a bucket with no quota of its own gives the same quota. |
| `bluetooth present` | True for a Windows, macOS or Android claim, false for Linux. |
| `call bluetoothAvailability` | Resolves to `bluetooth.adapterPresent`. |
| `call bluetoothRequestDevice` | With `adapterPresent` false: rejects with `NotFoundError` "Bluetooth adapter not available.". With `adapterPresent` true on a host without an adapter: rejects with `NotFoundError` "User cancelled the requestDevice() chooser.". On a host with an adapter the chooser waits for a user, so the call times out after 5 s. The probe cannot tell the two hosts apart, so with `adapterPresent` true either outcome passes. |

`launch-plan.ts` sets `storage.volumeBytes` with the core function of 2.3, so the probe launch
carries the value of a profile launch. The plan output names the value, and `compare.py` computes
the wanted quota from it. A config without `storage.volumeBytes` or without the `bluetooth` block
fails its row.

## 3. Delivery and validation

### 3.1 Migration and configuration

1. Add `data/host-signals.json` with an entry for each of the 55 devices, the lock hashes, and the
   join in both catalog readers and in render. Bump the package to 0.3.0.
2. Add the optional `storage` and `bluetooth` blocks to `DeviceConfig` and to
   `validateDeviceConfig` in `contracts/src/deviceConfig.ts`.
3. Add `app/core/src/storageVolume.ts`, the platform table of 2.6, and the call in
   `boundDeviceConfig`.
4. Teach the restore of the backup spec to take a missing block from the archived config.
5. Add `integrate_host_signals()` to `engine/build/integrate.py`, with the override files under
   `engine/overrides/content/browser/antidetect/`.
6. Add the rows of 2.8 to the hardware probe.

No database table, no settings key, no environment variable and no screen changes. The migration
never rewrites a device file, a seed or a profile row.

### 3.2 Documentation

- `engine/README.md`: a "Storage quota" section, and the `navigator.bluetooth` row of the host gap
  table.
- `packages/device-catalog/README.md`: the `host-signals.json` file and its lock.
- `engine/build/hardware-probe/README.md`: the rows of 2.8.
- The backup spec: amendment A3 (this change).

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| C1 Derivation | One seed and one config give the same `volumeBytes` on every call. 10,000 random seeds pick each capacity of the list, stay inside the band, and give multiples of 4096. |
| C2 No host input | The core gives the same launch config for one profile with two data folders on volumes of different sizes. |
| C3 Catalog | Every catalog device has an entry, render adds both blocks, an unknown id is refused, and a changed entry fails the lock test. Same results in TypeScript and Python. |
| C4 Fallback | A `devices.db` config without blocks gets the platform table. A restore onto a target copy without blocks takes the archived blocks. |
| C5 Validation | `validateDeviceConfig` accepts a config without the blocks and refuses `volumeBytes` 1000. |
| C6 Hooks | `integrate.py` reports each edit of `integrate_host_signals()` applied, and refuses a Chromium tree where the edited lines are missing (`engine/build/tests/test_integrate_report.py`). |
| C7 Engine | `verify-hardware.sh` passes the rows of 2.8 for every catalog device on one host. |

The gate is `bash tools/verify.sh` (`harness.gateCommand`). This document renders with
`python3 .claude/agent-harness/bin/ah spec render docs/specs/2026-11-23-host-signal-consistency.md`.

The engine runs of 2026-12-11 on a Linux host used `out/linux-x64-host-signal`, headless:

| Run | Result |
|---|---|
| C7, 55 devices and the touch case | Every row of 2.8 ok: 56 rows per quota row, 53 per Bluetooth call row (Linux claims have no `navigator.bluetooth`). |
| C7 with the data folder on `/dev/shm` (a tmpfs), 5 devices | Every quota row ok. |
| `DBUS_SYSTEM_BUS_ADDRESS` to no bus (no host adapter), 5 devices | A claimed adapter reads true and rejects with "User cancelled the requestDevice() chooser.". |
| The same, engine without the hooks (`out/linux-x64`) | `getAvailability()` false and "Bluetooth adapter not available.": both rows FAIL. |
| Engine without the hooks, 5 devices | Each quota row FAIL with the quota of the host disk. A claim without an adapter FAILs both Bluetooth rows. |
| Cache API writes with `volumeBytes` 67,108,864 | Quota 40,265,318. A write to 0.8 of it is stored, and the next write gets `QuotaExceededError`. |

### 3.4 Live qualification

- **L1. Two Linux hosts.** One engine binary on two Linux hosts, one profile on the
  Dell XPS 15, moved with the backup export. Record `estimate().quota`, `'bluetooth' in navigator`
  and `getAvailability()` on each host, and the CreepJS Navigator and Status hashes, with the date.
- **L2. Linux to Windows.** The same reading after a move to a Windows host on its Windows build.
- **L3. Backup R4 re-run.** Backup L1 again with this spec built on both hosts. Record the
  fingerprint id and the hash of each CreepJS section on both hosts, with the date.

A live case does not allow the use of a real customer account.

The build of 2026-12-11 ran no live case. R1, R2 and R3 stay open until the live cases run.

### 3.5 Risks

- **A claim larger than the host disk.** A page can write up to the claimed quota. Past the real
  free space, the write fails with a disk error, as on a full real disk. Eviction still guards the
  real disk.
- **A fast cancel.** The cancelled chooser of 2.5 answers at once, and a real user takes seconds.
  A page that times the answer can see it. The share stub of the platform APIs has the same limit.
- **Estimated bands.** The bands of 2.3 have no measured source. A band far from real devices
  makes a quota that no real device reports (Q2).
- **Catalog drift.** Two cores with different catalog versions read one device id. The entry lock
  keeps a shipped entry the same, so both read one value.
- **R4 stays open.** The GPU and CPU sections still change between unlike hosts (2.7).

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | R4 asks for the same CreepJS fingerprint id after a move. The WebGL, Canvas 2d and Audio sections still differ between unlike hosts. Write a follow-up spec for them, or change R4 to the sections that this spec owns? | R4 stays open. L3 records each section, and the user decides after L3. |
| Q2 | Measure the bands of 2.3 on real machines before the build? | Build with the estimates of 2.3. L1 and L2 record the real volume sizes of three hosts. |
| Q3 | Add an editor field to set the disk size or Bluetooth of one profile? | No field. The device decides. |
| Q4 | Should a custom desktop draw Bluetooth per profile, since some boards have wireless? | No. Each custom desktop claims no adapter. |
| Q5 | The Windows host read "no `bluetooth`" with a Windows claim, where the platform API table gives presence. Was it presence or availability? | Availability. L2 records both inputs. A presence that differs from the claim is a bug of the platform API table, fixed under this spec and checked by R2. |

## 4. Amendments

| ID | Change |
|---|---|
| A1 | The owner decided: the build goes ahead as written. The status goes from `draft` to `in-progress`. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | Under a config, `estimate()`, `webkitTemporaryStorage`, `StorageBucket.estimate()` and the `QuotaExceededError` limit report the quota of `storage.volumeBytes`, on any host disk. | C7, and C7 again with the data folder on a small tmpfs. | merged |
| D2 | One profile gets the same `storage.volumeBytes` at every launch, inside the band of its platform, from the capacity list of its device. | C1. | merged |
| D3 | Every catalog device has an entry in `host-signals.json`, render adds both blocks, and a changed shipped entry fails the lock test, in TypeScript and Python. | C3. | merged |
| D4 | Under a config, `getAvailability()` answers `bluetooth.adapterPresent`, and `requestDevice()` answers by the table of 2.5 when the host adapter does not back the claim. | C7, and a run on a host without an adapter. | merged |
| D5 | Phones, Macs and laptops claim an adapter. Custom desktops claim none. | C3. | merged |
| D6 | A config without blocks gets the platform table, and a restore takes a missing block from the archived config. | C4. | merged |
| D7 | The launch config of a profile does not depend on the host disk. | C2. | merged |
| D8 | The hardware leak test fails when a quota or a Bluetooth reading differs from the claim. | C7, and a run of the probe on an engine without the hooks, which fails the rows. | merged |
| R1 | A profile moved from one Linux host to a second Linux host reads the same storage quota, Bluetooth presence and Bluetooth availability on both, and the CreepJS Navigator and Status hashes match. | L1, with the date and both readings. | proven |
| R2 | The same profile moved to a Windows host reads the same storage quota and Bluetooth values as on the Linux host. | L2, with the date and both readings. | proven |
| R3 | The re-run of backup R4 records the fingerprint id and each CreepJS section hash on both hosts. | L3, with the date. | proven |
