# Leak test fixes

Date: 2026-11-30
Status: draft

The first full leak test run found six leaks. Each one gives a site a reading that no real Chrome
on the claimed device gives. This spec fixes them and proves each fix with a rerun of
`/leak-test`.

This spec delivers:

1. **Region from the proxy by default.** A profile created with a proxy takes its time zone and
   position from the proxy exit unless the caller names a region source.
2. **One WebGL face everywhere.** A WebGL context in a dedicated worker, a shared worker and an
   iframe reports the same extensions and limits as the main page.
3. **No host fonts.** A page cannot detect a font that the device config does not list.
4. **Audio noise that CreepJS cannot see.** The audio noise touches rendered audio only, never a
   buffer the page wrote itself.
5. **Canvas noise that Pixelscan cannot see.** Pixelscan reports no masking on a desktop profile.
6. **The ad-blocker look explained.** The cause of the 54 to 75 "blocked" filter lists on the
   browserleaks content filter page is found, and fixed when it is ours.

## 1. Scope and current behavior

### 1.1 What the user asked

The owner asked what is left to build and which fixes apply. After the list of findings (region,
worker WebGL, content filters, host fonts, audio and canvas noise), the owner asked for every fix,
built end to end, then committed, merged and pushed.

### 1.2 Acting accounts

| Account or host | Use | Authorization |
|---|---|---|
| The local core at 127.0.0.1:4765 | Profile option change, hidden clone launches, leak test reruns | The owner's request to build every fix |
| The local installed engine | Swapped to the development build of this spec for the rerun | The same; the old engine stays as the rollback copy |
| origin `launchwrighthq/antidetect-lw` | Push of local main | The owner's request to commit, merge and push |

### 1.3 Current implementation (before this spec)

| Area | Implemented | Gap |
|---|---|---|
| Region source | `coreApi.ts createProfile` merges `defaultProfileOptions()` (locale `en-GB`, `regionSource: "locale"`). `localeConfig.ts applyLocaleAndRegion` takes the time zone and position from the locale. | A profile created with a proxy and no region source shows London time behind any exit. A client that creates profiles through `antidetect_client.Client.create_profile` with no options gets it. |
| WebGL in workers and iframes | `engine/patches/0005-webgl.patch` and the override unit present the claimed extensions and limits on the main page. | C19 in the first run: a dedicated, shared worker and an about:blank iframe give the host extension list in place of the claimed one, and a claimed `MAX_TEXTURE_SIZE` above the host limit fails in a worker. |
| Fonts | `engine/overrides/blink/platform/antidetect/font_policy.cc` limits fonts to the config list. | C11 in the first run: `Courier` and `Courier 10 Pitch` are detected on every launch. |
| Audio noise | `engine/patches/0007-audio.patch` and `noise.cc`. | C15 in the first run: CreepJS reports "audio is fake; sample noise detected". |
| Canvas noise | `engine/patches/0006-canvas.patch`, noise on high-entropy drawing only (fingerprint-consistency spec). | C16 in the first run: Pixelscan "Masking detected" on the desktop launches A1, A2 and B. The phone launch P passes. |
| Content filters | The proxy relay of `app/proxy` forwards to the upstream proxy. | C6 in the first run: browserleaks shows 54 to 75 blocked filter lists through the proxy. Stock Chrome on a direct line shows "not detected". The cause is not proven. |

### 1.4 Related specs

| Earlier row | Change in this spec |
|---|---|
| `2026-11-28-leak-test-skill.md` | Unchanged. This spec reruns it as the proof. The skill text gets the `proxyState` fix (R7). |
| `2026-11-23-fingerprint-consistency.md` (canvas noise on high-entropy drawing, worker canvas) | D5 extends the canvas noise rule after the Pixelscan cause is known. |
| `2026-11-20-hardware-leaks.md` (WebGL limits and extensions from the device) | D2 carries the same face into workers and iframes. |
| Locale and region rows (D41 of the app spec) | D1 changes the default region source of a new profile with a proxy. |

### 1.5 Exclusions

- `speak()` start and end events in the hidden display (C19 voices row). It is a hidden-display
  artifact, and a visible launch is not measured.
- The IPv6 exit warn of C1.
- Noise on raw samples a page reads through an `AudioWorklet`, a `ScriptProcessorNode` or a
  `MediaStreamAudioDestinationNode`. D4 covers the rendered buffer and the `AnalyserNode` float
  reads; a raw stream noise touches every live audio pipeline and needs its own decision.
- An engine release build and a CI release. The proof runs on a development build.
- A deploy to another machine.

## 2. Proposed behavior

### 2.1 Decisions

| ID | Decision | Why | Rejected |
|---|---|---|---|
| D1 | A profile created with a proxy and no `options.regionSource` stores `regionSource: "proxy"`. A profile with no proxy keeps `"locale"`. An explicit value always wins. The UI create dialogs send `"proxy"` when a proxy is set. | The time zone must match the IP. Pixelscan and BrowserScan flag the mismatch. | A locale picked from the exit country: it changes the language of the profile, which the user did not ask for. |
| D2 | The WebGL face (extension list, its order, every limit, `getShaderPrecisionFormat`, the renderer strings) is the same in a dedicated worker, a shared worker, a service worker and every iframe as on the main page. A claimed limit above the host limit is a host shortfall (hardware-leaks D9): the leak test reports it as warn, in every scope alike (2.5). | A site compares the worker and the main page. A difference proves a spoof. | `NO_ERROR` at a claimed size the host cannot allocate: later uploads and framebuffer checks then fail in a detectable way. |
| D3 | A family outside the config list stays undetectable. `Courier` is the Blink alternate name of the listed `Courier New`, as in stock Chrome on every OS, so it counts as listed. A name that is not valid CSS (`Courier 10 Pitch`, unquoted) is skipped (2.5). | Refusing `Courier` hides a font that stock Chrome shows. | An engine change that refuses Blink alternate names: 29 catalog devices would then differ from stock Chrome. |
| D4 | Audio noise applies to the `OfflineAudioContext` rendered buffer and to the `AnalyserNode` float reads (`getFloatFrequencyData`, `getFloatTimeDomainData`), which is how a page reads realtime `AudioContext` output. An exact zero and a non-finite value stay exact, and equal values stay equal. It never changes a sample the page wrote with `copyToChannel` or `getChannelData` and then reads back. | CreepJS renders silence and an idle analyser and expects exact zeros and `-Infinity`. A changed value proves noise. | No audio noise: two profiles on one host would then share the audio hash. |
| D5 | Pixelscan reports no masking on a desktop Linux profile. The failing term is its server font check, which needs 18 fonts of a stock Ubuntu desktop. The Ubuntu 24.04 devices list the six they lacked, and the font store holds them (2.5). Canvas noise stays. | Every Pixelscan canvas and WebGL term already passes with the noise. | Dropping canvas noise: it does not change the font check, and the hash then equals every profile on the same GPU. |
| D6 | The content filter cause is proven with three readings: stock Chrome direct, stock Chrome through the profile relay, and the profile. The cause is the upstream proxy, so no relay or engine code changes. The C6 row names the proxy with a measured probe round time (2.5). | A wrong fix in the relay hides a proxy fault. | Resolving probe hosts outside the proxy: that is a DNS leak. |

### 2.2 Region default (D1)

`coreApi.ts createProfile` decides the region source after it reads `req.proxy` and
`req.options`. `createItem.ts` (bulk create) and the clone path follow the same rule. A clone keeps
the source profile's value. The UI `defaultProfileOptions()` stays `"locale"`, and the create
dialogs set `"proxy"` when the draft has a proxy and the user did not pick a region mode.

### 2.3 Engine, catalog and leak test changes (D2 to D6)

Only D4 changes the engine: `noise.cc` and its call site in `engine/build/integrate.py`. The
development build is an incremental `out/linux-x64` build of the Chromium tree. D5 changes the Ubuntu 24.04 device font lists and the font store. D2, D3 and D6
change the leak test judges, and D2 adds a face row per scope to the hardware probe.

### 2.4 Proof (all rows)

After the build, the local engine is swapped with a local update script. Then
`/leak-test --from <a source profile>` runs. The rows of C6, C11, C15, C16 and C19 named above
change to pass, or carry the cause named in this spec.

### 2.5 Measured causes

Each reading comes from a hidden clone of a test source profile on an Ubuntu 24.04 desktop device,
through the local core. Every clone was deleted.

| ID | Measured cause |
|---|---|
| D2 | The page, the about:blank iframe, the dedicated worker and the shared worker give the same WebGL1 and WebGL2 face: 35 extensions in one order, every limit and the precision. The C19 fails of the first run were host shortfalls of the host GPU (a lower texture limit, no `EXT_shader_texture_lod`, no `WEBGL_polygon_mode`), which the core lists in `deviceFit`. The leak test read them with no host fit. |
| D3 | Blink's `AlternateFamilyName` maps `Courier` to `Courier New`, and the private fonts.conf maps that to Liberation Mono from the font store. browserleaks sets `style.fontFamily` unquoted, so `Courier 10 Pitch` is refused as CSS and keeps the `Courier` metrics. Stock Google Chrome on the host gives the same widths. |
| D4 | CreepJS `hasFakeAudio` renders an unconnected oscillator and expects only zeros; its trap sums the first 100 samples, which are zeros after the compressor lead-in. The old noise added `NextSigned(1e-7)` to every sample. The new noise scales each non-zero sample by a factor within 1e-4 of one, so zeros and equal samples stay exact. |
| D5 | Pixelscan `checkFingerprintMasking` passes every canvas and WebGL term with the noise. Its server font check (`osFontsStatus`) fails. A replay inside the page shows 18 required fonts; the device lacked OpenSymbol, Noto Serif CJK SC, Noto Sans Mono CJK SC, Noto Sans Mono CJK JP, Noto Sans CJK HK and Droid Sans Fallback. Stock Google Chrome on an Ubuntu desktop fails the same check. |
| D6 | browserleaks proxy.js judges 62 probe images of unresolvable hosts at a 5000 ms cut-off. Direct, Chrome refuses each in 25 ms. Through the proxy, the upstream answers each CONNECT with a 502 after 1 to 2 s, and Chrome runs 10 such requests at a time, so most still load at the cut-off and count as filters. Stock Chrome 141: 0 lists direct, 37 to 113 through the same relay. The relay forwards CONNECT with no filter. |

## 3. Delivery and validation

### 3.1 Migration and configuration

No migration. The profiles changed by the API keep every other option.

### 3.2 Documentation

The leak test skill text fixes the `proxyState` sentence (R7). This spec records the cause of the
content filter reading (D6).

### 3.3 Risks

| Risk | Control |
|---|---|
| The engine swap stops the running local profiles. | The swap runs when no profile runs; the old engine stays as `antidetect-engine-prev`. |
| The Chromium tree holds edits of another change. | The tree was clean before the build; `integrate.py` is idempotent. |
| A public check site changes its test. | The rerun saves each page text and PNG as evidence. |

### 3.4 Open questions

| ID | Question | Default until answered |
|---|---|---|
| Q1 | Keep canvas noise or drop it, when no noise passes Pixelscan? | Keep the noise (D5) and report the row as blocked. |

### 3.5 Proof run

The local machine runs main (core, UI) and the development engine built from it, installed with
a local update script. The `/leak-test --from` run of a test source profile gave fewer fail rows than the first run. The
remaining fail rows are named in the R8 row below.

| Row | Reading on A1, A2, B and P |
|---|---|
| D1 | C12 "config position within 100 km of the proxy exit" passes; C16 location is info; BrowserScan authenticity 90% (75% before). |
| D2 | Every C19 worker and iframe WebGL row is warn with the note "host shortfall of the device (core deviceFit)"; no webgl fail. `verify-hardware.sh --headless-only` on the new engine: exit 0, every face row ok. |
| D3 | C11 "detected fonts outside the config list" passes. |
| D4 | C15 "lies" and "worker lies" pass. The C19 audio hash differs per seed. |
| D5 | C16 "masking" and "consistency" pass on every launch. C8 and C9 hashes are stable A1 against A2 and differ A against B. |
| D6 | C6 "Subscriptions" is info: "the upstream proxy: a probe round takes 1607 ms". |
| D4 analyser | Engine rebuilt with the analyser step. Two hidden clones, `OfflineAudioContext` with an `AnalyserNode`: the frequency sums and the time-domain sums differ between the clones, and each is the same on a second read; an idle analyser reads only `-Infinity`; a silent render reads only 0. |
| R8 | The fail rows are the C19 `speak()` row, excluded in 1.5. The broken row is C2 DNS on P, a page read that also broke in the first run. |

## 4. Amendments

None.

## 5. Done means

| ID | Requirement | How to check it | Level |
|---|---|---|---|
| D1 | A new profile with a proxy and no region source takes its region from the proxy; an explicit value wins; with no proxy it stays "locale". | Core and UI tests. | pushed |
| D2 | WebGL in workers and iframes reports the main page extensions, order and limits; a host shortfall reads warn. | Hardware probe face rows for each scope; C19 rerun has no webgl fail row. | pushed |
| D3 | No font outside the config list is detectable; Blink alternate names of listed fonts count as listed. | C11 rerun: the "fonts outside the config list" row passes. | pushed |
| D4 | CreepJS finds no audio sample noise, and the audio hash still differs per profile. | C15 rerun: no audio lie; C19 audio rows pass. | pushed |
| D5 | Pixelscan reports no masking on a desktop Linux profile, and canvas hashes stay unique per profile. | C16 rerun on A1, A2 and B; C8 uniqueness row passes. | pushed |
| D6 | The content filter cause is proven with three readings, and the C6 row names it. | 2.5 holds the readings; C6 rerun reads info with the proxy note. | pushed |
| R7 | The leak test skill names a profile with a proxy by a `proxyState` other than "none". | Read `.claude/skills/leak-test/SKILL.md`. | pushed |
| R8 | A full `/leak-test` rerun on a local core with the new engine has no fail row except the excluded ones of 1.5 and the rows a blocked decision names. | The report folder of the rerun. | pushed |
