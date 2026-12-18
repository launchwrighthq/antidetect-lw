# Fingerprint consistency

Date: 2026-11-23
Status: in-progress - R1 to R13 have evidence: the leak test results in `engine/build/hardware-probe/results/` and the deploy and probe on a test host; R14 has the owner's report (A4)

A profile on a test host cannot pass the press-and-hold check of HUMAN Security on a
sign-in page. Probes in that profile found four readings that no
real Chrome on Windows gives. A page reads each one with a few lines of script. This spec
delivers:

1. **Exact rectangles.** A launch adds no rectangle noise, so every rectangle API gives the
   layout value.
2. **Canvas noise that a read-back test cannot see.** Pixels that a page wrote come back as they
   are, and a worker reads the same bytes as the page.
3. **Pointer types from the device.** A desktop device with no touch screen reports a mouse only,
   on a host that has a touch screen too.
4. **Three new rows in the hardware leak test.** The test fails when one of the readings returns.

## 1. Scope and current behavior

### 1.1 What the user asked

The owner reported that a profile fails the press-and-hold check and asked for the cause and a
plan. The owner then approved the build of the plan.

### 1.2 Acting accounts

The synthetic checks use no account. The live case L2 uses a test account in
one profile on a test host, and only the owner holds the button.

### 1.3 Current implementation (before this spec)

Readings come from one profile (device `custom-desktop-7800x3d-rtx4070s-win11`) on a test
host.

| Area | Implemented | Gap |
|---|---|---|
| Rectangle noise | `MaybeAddRectNoise` in `engine/overrides/blink/platform/antidetect/noise.cc` moves each value of `Element.getBoundingClientRect()` by up to 0.01 px. `integrate.py` wires that one call site. The core sends `noiseSeeds.rects` on every launch (`app/core/src/launchDevice.ts`). | A 200 by 50 px box reads 199.9924 by 49.9945 px. `getClientRects()`, `Range.getBoundingClientRect()`, `IntersectionObserver` and `offsetWidth` read 200 by 50. |
| Canvas noise, page | `integrate.py` sets the canvas noise token from `noiseSeeds.canvas` and drops Chrome's high-entropy trigger. `MaybeNoiseDistinctPixels` moves one color byte by 1 in every pixel that differs from its 4 neighbours. | 1024 opaque pixels written with `putImageData` and read with `getImageData`: 1024 pixels differ by 1. |
| Canvas noise, worker | No wiring sets a token for a worker. | The same test on an `OffscreenCanvas` in a dedicated worker: 0 pixels differ. The page and the worker disagree. |
| Pointer types | `integrate.py` forces coarse pointer and no hover for a mobile profile only. A desktop profile keeps the pointer types of the host. `navigator.maxTouchPoints` reads the device file. | `(any-pointer: coarse)` matches, from the touch screen of the host, while `maxTouchPoints` is 0 and `ontouchstart` is absent. |
| Leak test | `engine/build/hardware-probe/` checks `(pointer: ...)`, `maxTouchPoints` and worker navigator values over 47 devices. | No row compares rectangle APIs, writes and reads known pixels, compares a page canvas with a worker canvas, or reads `any-pointer` and `any-hover`. |

Readings that are correct today, and that this spec must keep: the user agent and client hints
agree between the page and a worker, the unmasked WebGL renderer is the device's, Linux fonts stay
hidden, and `navigator.webdriver` is false.

### 1.4 Related specs

`docs/specs/2026-11-20-hardware-leaks.md` (implemented) owns the leak test and the flat-area rule
of the canvas noise. `docs/specs/2026-11-17-antidetect-browser.md` section 2.2 introduced the
noise seeds.

| Earlier row | Change in this spec |
|---|---|
| antidetect-browser 2.2, rectangle noise from `noiseSeeds.rects` | A launch sends no rectangle seed (D1). |
| antidetect-browser 2.2, canvas noise on every readback | The noise leaves page-written pixels alone and covers a worker (D2, D3). |
| hardware-leaks R8, a flat area stays exact | Kept. D2 adds a second exact case. |

### 1.5 Exclusions

- No change to the WebGL `readPixels` noise or the audio noise.
- No change to stored seeds: the database keeps all four seeds of each profile.
- No new control in the UI.
- No work on the test account, the proxy pool or profile warm-up.
- No change for a mobile profile's pointer types.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | The core sends an empty `noiseSeeds.rects` on every launch. The engine code stays, and an empty seed keeps it off (2.2). | Layout at device pixel ratio 1 gives whole numbers. Any offset is a fraction that no real browser gives, in one API or in four. | Noise in all four rectangle APIs: consistent, and still fractional. A per-profile switch: no caller sets it today. |
| D2 | Canvas noise changes no pixel that the page supplied. A canvas that holds only `putImageData`, `drawImage` or flat fills reads back exact (2.3). | The write-and-read test is the standard noise detector, and it needs four lines of script. | Noise off for all canvases: every profile on one host then shares one canvas hash. |
| D3 | A worker `OffscreenCanvas` gets the same noise as a page canvas for the same drawing and the same seed (2.3). | A check that draws once in the page and once in a worker compares the two hashes. | Noise off in the page to match the worker: same loss as the rejected option of D2. |
| D4 | A desktop device reports pointer types from its device file. `maxTouchPoints` 0 gives fine pointer and hover only. `maxTouchPoints` above 0 gives fine and coarse (2.4). | The host touch screen is host hardware, and the device file is the claim. | Always mouse only on desktop: wrong for a catalog device with a touch screen. |
| D5 | The leak test gets rows for D1 to D4 and runs them for every device (2.5). | The four readings passed a 47-device test that did not look at them. | A separate script: a second place to forget. |
| D6 | If D2 cannot hold for a drawing that mixes text with supplied pixels, the canvas keeps noise for that drawing (2.3). | A real Chrome with its own canvas protection behaves the same way in that case. | Tracking the origin of each pixel: a new subsystem for one edge case. |

### 2.2 Rectangles (D1)

`boundDeviceConfig` builds the launch config. It sets `noiseSeeds.rects` to the empty string
after the advanced overrides apply. The stored seed stays in the profile row, so a backup, a
transfer and a clone keep their format.

A team profile and a transferred profile launch through the same function, so they get the same
config. A test in `app/core/tests` asserts the empty seed for a normal launch.

### 2.3 Canvas (D2, D3, D6)

The noise applies only to a canvas that recorded a high-entropy drawing operation: text, a path,
an arc, a gradient, a shadow or a filter. Chrome's `HighEntropyCanvasOpType` tracks these. The
build restores that trigger and makes it work on a canvas with no GPU backing, which is the
reason an earlier change dropped it.

| Canvas content | Readback |
|---|---|
| Only `putImageData` | Exact |
| Only `drawImage` of a bitmap or an image | Exact |
| Only `fillRect` in one color | Exact (hardware-leaks R8) |
| Text, paths, arcs or gradients | Noise from `noiseSeeds.canvas`, stable across calls and launches |
| Text, then `putImageData` over a part | Noise allowed (D6) |

The same rule and the same seed apply to `OffscreenCanvas` in a dedicated worker, a shared worker
and a service worker. One drawing gives the same bytes in the page and in each worker. The
readback paths are `getImageData`, `toDataURL`, `toBlob`, `convertToBlob` and
`transferToImageBitmap` followed by a readback.

Two profiles with different seeds still give different hashes for a text drawing. One profile
gives the same hash on two launches.

### 2.4 Pointer types (D4)

| Device file | `pointer` | `any-pointer: fine` | `any-pointer: coarse` | `hover` | `any-hover: hover` |
|---|---|---|---|---|---|
| Desktop, `maxTouchPoints` 0 | fine | true | false | hover | true |
| Desktop, `maxTouchPoints` above 0 | fine | true | true | hover | true |
| Mobile | coarse | false | true | none | false (unchanged) |

`ontouchstart` is absent on every desktop device, with a touch screen too. Chrome on a desktop OS
keeps touch event feature detection off (`slow_web_preference_cache.cc` at 141.0.7390.54). The
values hold on a host with a touch screen and on a host without one.

### 2.5 Leak test (D5)

The probe page and `checks.py` gain these rows. Each row runs in the headless run and the headful
run of `engine/build/verify-hardware.sh`.

| Row | Passes when |
|---|---|
| Rectangle APIs agree | A fixed 200 by 50 px box at 100, 100 reads those four whole numbers from `getBoundingClientRect`, `getClientRects`, `Range` and `IntersectionObserver`. |
| Supplied pixels read back | 1024 distinct opaque pixels written with `putImageData` come back with 0 differences, in the page and in a dedicated worker. |
| Page and worker canvas agree | One text drawing gives the same bytes in the page and in a dedicated worker. |
| Canvas noise is live | The text drawing differs between two seeds and is equal across two reads. |
| Pointer types follow the device | `any-pointer`, `any-hover` and `ontouchstart` match the table of 2.4. |
| Supplied pixels after a same-size reset | Text, then `canvas.width = canvas.width`, then 1024 pixels with `putImageData`: 0 differences, page and worker. |
| Supplied pixels under composite copy | `drawImage` of supplied pixels with `globalCompositeOperation` `copy`: 0 differences, page and worker. |
| First read against second | At most 100 pixels differ between the first and the second read of one text drawing. |
| Desktop touch device | A synthetic desktop config with `maxTouchPoints` 10 reads fine and coarse, hover, and no `ontouchstart`. |

## 3. Delivery and validation

### 3.1 Migration and configuration

1. No database migration. Stored seeds stay.
2. The engine change goes through `engine/build/integrate.py` and `engine/overrides/`, as every
   engine change does.
3. The engine builds from a Chromium tree with no uncommitted edits. Check the tree before a
   build.
4. The deploy to the test host swaps the engine and the app only while no profile runs. It
   keeps a rollback copy of both folders.

### 3.2 Documentation

`engine/build/README.md` names the new leak-test rows where it lists the others.

### 3.3 Synthetic checks

| Case | Required observation |
|---|---|
| Core launch config | `noiseSeeds.rects` is empty, and the other three seeds are the stored ones. |
| Leak test, 47 devices, Linux headless | 0 FAIL rows, the five new rows included. |
| Leak test, headful in a private display | 0 FAIL rows. No window reaches the desktop of the user. |
| Earlier engine checks | `verify-spoof.sh` and the canvas F16 case still pass. |

The gate is `bash tools/verify.sh`. This document renders with `ah spec render`.

### 3.4 Live qualification

- **L1. Probe on the test host.** After the swap, the first probes run again in a launched
  profile there. They record the four readings.
- **L2. The press-and-hold check.** The owner holds the button once in the test profile. The result is
  recorded as pass or refusal. Only the owner does this.

### 3.5 Risks

- **The check still refuses.** The account history and the age of the profile also count.
  A clean fingerprint does not change those two. L2 records the outcome either way.
- **The trigger misses a drawing.** A text drawing on an unaccelerated canvas could read back with
  no noise. The row "Canvas noise is live" catches it.
- **Uncommitted tree edits.** A Chromium tree with edits of another change puts them into the
  build. Step 3 of 3.1 limits this.
- **WebGL noise has the same weakness.** `readPixels` noise is excluded here. A later spec covers
  it when a probe shows a detectable reading.

### 3.6 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | May the build push to origin to use the CI release engine build? | No push. The engine builds locally, and the deploy uses that build. |

## 4. Amendments

| ID | Amendment |
|---|---|
| A1 | The owner decided: the plan is accepted, with three engine fixes, the leak-test rows, the build and the deploy to the test host while no profile runs. |
| A2 | The owner decided: the change lands on `main` before the engine build and the leak-test run. The engine rows stay open until a build proves them. |
| A3 | The owner decided: the test host gets a local build, with no push to origin, and the agent stops the running profiles for the swap. This answers Q1 and changes R12: the profiles stop through the app, then the swap runs. |
| A4 | The owner reported that the press-and-hold check passes on the new engine. This is the L2 outcome and the evidence of R14. |

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| R1 | A launch config from the core carries an empty rectangle seed and the stored canvas, audio and WebGL seeds. | A core test builds the config of a profile with four stored seeds. | merged |
| R2 | In a launched profile, the four rectangle APIs give the same whole-number box. | Leak-test row "Rectangle APIs agree", 47 devices. | merged |
| R3 | Pixels written with `putImageData` read back with 0 differences in the page. | Leak-test row "Supplied pixels read back", page part. | merged |
| R4 | The same holds on an `OffscreenCanvas` in a dedicated worker. | Leak-test row "Supplied pixels read back", worker part. | merged |
| R5 | One text drawing gives the same bytes in the page and in a dedicated worker. | Leak-test row "Page and worker canvas agree". | merged |
| R6 | A text drawing differs between two canvas seeds and is equal across two reads and two launches. | Leak-test row "Canvas noise is live". | merged |
| R7 | A flat fill reads back exact (hardware-leaks R8 holds). | The existing flat-area row passes. | merged |
| R8 | A desktop device with `maxTouchPoints` 0 reports no coarse pointer and no touch events, on a host with a touch screen. | Leak-test row "Pointer types follow the device" on the test host, which has a touch screen. | deployed |
| R9 | A desktop device with `maxTouchPoints` above 0 reports fine and coarse. A mobile profile is unchanged. | The same row for a touch device and a mobile device of the catalog. | merged |
| R10 | The leak test passes 47 of 47 devices headless and the headful set, with the five new rows. | `engine/build/verify-hardware.sh` output with 0 FAIL rows, stored under `engine/build/hardware-probe/results/`. | merged |
| R11 | `verify-spoof.sh` and the gate pass. | Both exit 0. | merged |
| R12 | The test host runs the new engine and app, swapped while no profile ran, with a rollback copy. | The swap log, and the engine checksum on the host. | deployed |
| R13 | The four readings of 1.3 are gone in a profile on the test host (L1). | The recorded probe output. | proven |
| R14 | The owner tries the press-and-hold check once on the new engine, and the outcome is recorded (L2). | The owner's report (A4): the check passes. | proven |
