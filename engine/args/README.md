# Engine gn arguments

One `.gn` file per build target (spec D14). Each sets the gn build arguments for
one platform. `gn-gen.sh <target>` copies the file to
`$CHROMIUM_SRC/out/<target>/args.gn` and runs `gn gen`.

| File | target_os | target_cpu | Build order |
|---|---|---|---|
| `linux-x64.gn` | linux | x64 | 1 |
| `linux-arm64.gn` | linux | arm64 | 2 |
| `win-x64.gn` | win | x64 | 3 |
| `mac-arm64.gn` | mac | arm64 | 4 |
| `win-arm64.gn` | win | arm64 | 5 |
| `android-arm64.gn` | android | arm64 | 6 |

## Shared arguments

`common.gni` holds the arguments every target shares. Each target file imports
it as `//antidetect_args_common.gni`. `apply-series.sh` copies `common.gni` to
the Chromium src root so the import path resolves.

## Present as Google Chrome (D16)

The build enables Chrome's codecs with `proprietary_codecs = true` and
`ffmpeg_branding = "Chrome"`. A plain Chromium cannot play H.264 or AAC, and
that gap is a signal.

`is_chrome_branded` stays off. That argument needs Google's internal `src/`
repository, which this fork does not have. The engine presents as Google Chrome
through the patch series. The navigator patch sets the Chrome user-agent string.
The client-hints patch sets the `Google Chrome` brand. The codecs come from the
gn arguments above.

## Widevine through the component updater (D16)

The build sets `enable_widevine = true` and `bundle_widevine_cdm = false`. The
Widevine code compiles, but the CDM binary is not bundled. The component updater
fetches the CDM at runtime. Desktop targets set `enable_library_cdms = true` for
the library CDM. Android gets Widevine from the platform MediaDrm, so it leaves
`enable_library_cdms` at its Android default.

The component updater reaches Google's servers with an API key, and the same key
enables Chrome's page-translate. `gn-gen.sh` bakes `google_api_key`,
`google_default_client_id` and `google_default_client_secret` into the generated
`out/<target>/args.gn` from the build environment variables `GOOGLE_API_KEY`,
`GOOGLE_DEFAULT_CLIENT_ID` and `GOOGLE_DEFAULT_CLIENT_SECRET`. When the
environment has no `GOOGLE_API_KEY`, `gn-gen.sh` reads one from the file named by
`GOOGLE_API_KEY_FILE`, default `engine/args/google-api-key`. That file is in the
repository (decision D5 of `docs/specs/2026-12-13-public-open-source.md`), so
every build bakes the same key with no extra step. `gn-gen.sh` stops when the
file is missing and the environment sets no key. The engine-build workflow
checks that `args.gn` holds exactly one `google_api_key` line.

## Confirm the argument names

A gn argument can change name across Chromium versions. On the pinned tag, the
build host confirms each one:

```
gn args out/<target> --list | grep -i widevine
gn args out/<target> --list | grep -i codec
```

A renamed argument is a rebase task (spec 2.9 step 4), recorded with the tag.

## Official build and PGO

`is_official_build = true` turns on profile-guided optimization. The gclient
hooks download the PGO profile for the target during the sync step. A first
build without the profile fails fast with the missing-profile path named. A
target that has no published profile sets `chrome_pgo_phase = 0` in its args
file to build without PGO, which the build host records with the tag.
