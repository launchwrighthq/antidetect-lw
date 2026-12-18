# Font store

A profile draws text only from the real font files of its claimed OS (spec
`docs/specs/2026-11-20-hardware-leaks.md`, D4 to D6). The files live in the font store on each
engine host. `engine/fonts/STORE_COMMIT` on `main` pins one commit of the store (one-file-installer
spec D3). The release `fonts-<STORE_COMMIT>` holds that commit as parts (public open-source spec
2.5, D6). The git branch `fonts` holds it too, where a checkout has that branch. The server image,
the one-file installers and the client `install` command carry that commit. No font file enters
a wheel, a package or the git tree of `main`.

## Location and layout

The store is `<data dir>/fonts/`, so `~/.antidetect-lw/fonts/` by default. `ANTIDETECT_DATA_DIR`
moves the core data dir and the store with it. The collection tool writes to
`ANTIDETECT_FONT_STORE`, default `~/.antidetect-lw/fonts`, and the core also reads that variable
first. Keep the two paths the same.

```
~/.antidetect-lw/fonts/
  windows-11/
    arial.ttf
    ...
    manifest.json
  macos-15/
  android-14/
  ...
```

Each OS folder holds the font files of one OS, flat, and one `manifest.json`:

| Field | Content |
|---|---|
| `osKey` | The folder name. The core refuses a manifest whose `osKey` differs. |
| `sourceHost`, `sourceOsVersion`, `collectedAt` | Where and when the files came from. |
| `license` | The license of the files, in one line. |
| `files` | `[{file, families}]`. `file` is a plain file name in the folder. `families` are the family names that fontconfig reads from it. |
| `aliases` | Optional. A family with no file of its own, mapped to the family that stands in for it on that OS, for example `Arial` to `Liberation Sans` on Ubuntu. A target can be a key of `styles`. |
| `styles` | Optional, Android. A style name mapped to `{family, weight, width}`: the fontconfig family at a CSS weight and a width in percent. A weighted `fonts.xml` alias, and a family that only its `wdth` axis tells apart, point at a style: `sans-serif-thin` to `Roboto Thin`, which is `Roboto` at weight 100 in the one variable Roboto file of Android 12 and later. |
| `emojiFallback` | Optional, Android. The emoji and symbol faces of the `fonts.xml` fallback list, `[{file, family, lang}]` in `fonts.xml` order, `lang` `und-Zsye` or `und-Zsym`. |

The collection tool also writes `catalogFamilies`, `catalogMissing`, `unreadableFiles`, for macOS
`extraFiles` and `replacedFiles` (PingFang below), and for Android `measuredAliases`, `newerEmoji`,
`phoneFiles` and `phoneEmojiSubset` (Android vendor faces below). The core does not read them. They show how much of the device catalog the folder covers.

## OS keys

The core maps each device to one OS key from `navigator.userAgentData` (`app/core/src/osKey.ts`).

| OS key | Device | Source of the files | License |
|---|---|---|---|
| `windows-11` | Windows, `platformVersion` 13.0.0 or higher | `C:\Windows\Fonts` of a Windows 11 machine | Microsoft. Vendor license. Shipped in the fonts release by decision D6 of `docs/specs/2026-12-13-public-open-source.md`. |
| `windows-10` | Windows, `platformVersion` below 13.0.0 | The `windows-11` files, hard-linked. The device file lists only Windows 10 families, so the renderer hides the rest (D6). | As `windows-11`. |
| `macos-15` | macOS 15 | `/System/Library/Fonts` and `/Library/Fonts` of a macOS 26 Mac, plus `PingFang.ttc` of the macOS 15 font asset (PingFang below) | Apple. Vendor license. Shipped in the fonts release by decision D6 of `docs/specs/2026-12-13-public-open-source.md`. |
| `macos-12`, `macos-13`, `macos-14` | macOS 12, 13 and 14 | The `macos-15` files, hard-linked. | As `macos-15`. |
| `ubuntu-24.04` | Linux | The Ubuntu 24.04 font packages of the collecting machine. `fonts-opensymbol` and `fonts-droid-fallback` come from the noble release pocket of the Ubuntu archive, pinned by sha256 in `UBUNTU_DEBS` of the collection tool. | OFL, Apache 2.0, GPL with the font exception, AGPL for the URW base35 set, and MPL 2.0 for OpenSymbol. Redistributable. |
| `android-11` to `android-16` | Android 11 to 16 | The AOSP release branch `android<N>-release`, as `fonts.xml` names the files. `android-11` and `android-12` take the CBDT emoji face of `android13-release`, and `android-11` its flags face: the BrowserStack Moto G71 and Pixel 6 draw U+1FAE0, which the release face lacks. Their Samsung emoji face is a subset (Android vendor faces below). | Apache 2.0 and OFL (Roboto, Noto, Droid). Redistributable. The `phoneFiles` of a vendor phone: never redistribute. |

A device with no OS key, such as macOS 26 or iOS, has no font set and no OS profile, so it is not
complete and stays out of the random pool.

A vendor face with no redistributable file, such as OnePlus Sans, is not in the store. The OS
profile of the catalog records the face that stands in for it, and marks it inferred (spec 2.4).

## Android vendor faces

`ANDROID_EXTRA_FONTS` (default `<store>-extra`, so `~/.antidetect-lw/fonts-extra/`) holds one folder
per source phone: `fonts/` (the phone `/system/fonts`), the phone `fonts.xml` and a `source.json`
with `source`. `add_phone_fonts` names the families of each folder that each Android key takes,
and stops when the phone `fonts.xml` lacks one of them. A family enters a key only where the engine
widths of the phone file match the BrowserStack runs of that key, and it replaces the measured
alias of the same name. The store key has no vendor suffix, so a Pixel shares the folder. A Pixel
lists none of these families and its emoji face is Noto Color Emoji, so its set holds none of
these files.

| Folder | Key | Families |
|---|---|---|
| `samsung-oneui5-android13` (a source phone) | `android-11` | `sec-roboto-light`, `roboto-num3L`, `roboto-num3R`, `SamsungColorEmoji` (subset) |
| | `android-12` | `sec`, `sec-roboto-light`, `roboto-num3L`, `roboto-num3R`, `SamsungColorEmoji` (subset) |
| | `android-13` | `sec`, `sec-roboto-light`, `roboto-num3L`, `roboto-num3R`, `SamsungColorEmoji` |
| | `android-14`, `android-15` | `SamsungColorEmoji` |

The Galaxy M32 (One UI 3, Android 11) and the Galaxy S21, S22, S22 Plus and S22 Ultra (One UI 4,
Android 12) lack U+1FAE0 (melting face, Emoji 14.0) in their Samsung face. Their BrowserStack runs
draw it from Noto Color Emoji at 59.89 px, and every other probe emoji at the 56.35 px of the source
phone face. So `android-11` and `android-12` get a subset of the source phone face: `subset_phone_emoji` in the
collection tool runs `tools/subset_emoji_face.py`, which drops every code point and sequence that
the Unicode `emoji-test.txt` 16.0 marks `E14.0` or later. The family name, the CBDT bitmaps and the
GSUB sequences of the kept emoji stay the same. The manifest field `phoneEmojiSubset` lists what
the subset dropped.

| Fact | Value |
|---|---|
| Dropped | 57 code points (37 of Emoji 14.0, 20 of 15.0), 87 sequences, 143 glyphs. 5166 code points and sequences stay. |
| Emoji data | `https://www.unicode.org/Public/emoji/16.0/emoji-test.txt`, sha256 `24f0c534e86cf142e2496953e8f0e46a3e702392911eddcd29c6cced85139697` |
| Subset file | 15063660 bytes, sha256 `1d750aa9208c58af4da23ab6fa7275e7b9e8ff8f2038f8b42faf21108ac01606`, from fontTools 4.68.0 |
| Kept | 75 sequences that are not RGI and carry no Emoji version, such as U+1F46A with a skin tone. |

The collection tool runs fontTools through `uv run`, so the host needs `uv`. The probe emoji set
holds no Emoji 13.1 emoji, so no run shows whether One UI 3 has them. The subset keeps them.

SamsungOne of One UI 6 and 7 (`sec` on the Galaxy S24 and S25) draws wider than the source phone face, so
`sec` on Android 14 and 15 stays a known gap. Fill the folder with `adb pull /system/fonts` and
`adb pull /system/etc/fonts.xml`.

A `windows-10` or `macos-12` profile draws with the newer files. A glyph that changed between the
two versions can differ. The spec lists this under Risks (3.5).

## macOS on-demand families

`FontServices.framework/.../Fonts/Subsets` holds a stub face for each on-demand family. Chrome on
macOS finds a family through its `NSFontManager` members, so the collection tool asks the source
Mac for the members of each stub family and acts on the answer.

| Members on the source Mac | Store result | Example on macOS 26 |
|---|---|---|
| None | The stub leaves the store. The family is absent, as in Chrome on that Mac. The manifest lists it in `absentStubFamilies`. | Apple LiGothic, Apple LiSung |
| In another store file | The stub leaves the store. The manifest `aliases` maps the family to the family of that file. | Kefa to Kefa III |
| In the stub itself, or in a file outside the store | The stub stays. | |

The tool compiles a small Swift program in a temporary folder on the source Mac and removes it
after the run. It installs nothing.

## PingFang

`PingFangUI.ttc` in the FontServices `Reserved` folder holds PingFang HK, MO, SC and TC as
variable `hvgl` faces. This is true on macOS 26 and in the macOS 15.8.3 installer (24H241).
FreeType 2.13.3, Skrifa 0.34 and the HarfBuzz of Chromium 141 read no `hvgl` table. The store
therefore serves `PingFang.ttc` of the macOS 15 font asset in place of `PingFangUI.ttc`.

| Fact | Value |
|---|---|
| Catalog | `https://mesu.apple.com/assets/macos/com_apple_MobileAsset_Font7/com_apple_MobileAsset_Font7.xml`, the asset with `PingFangCompatibility` 1, build `10M7626` |
| Asset | `https://updates.cdn-apple.com/2024/mobileassets/062-14283/992898D8-65BC-436B-B9F9-EB2D576A24BC/com_apple_MobileAsset_Font7/3419f2a427639ad8c8e139149a287865a90fa17e.zip` |
| File | `AssetData/PingFang.ttc`, 78201856 bytes, sha256 `6bccdb1a967b2ae7e856927eb559591b2ce05656b0d4ad2764b9c9429f12c0b7` |
| Faces | 24: PingFang HK, MO, SC and TC in Ultralight, Thin, Light, Regular, Medium and Semibold. `CFF ` outlines, version 20.0d4e1. |
| Link to macOS 15 | The macOS 15.8.3 installer holds `ATS.framework/Versions/A/Resources/FontInfo/PingFang.ttc.4A94400_0.fontinfo`. 0x4A94400 is 78201856, the size of the file. The Sequoia font list of Apple gives version 20.0d4e1. |
| Widths | 650.784 and 1297.872 px for the probe strings. The BrowserStack runs of macOS 12, 14 and 15 measured the same widths. |

## Known gaps

| Family | OS key | Cause | Evidence |
|---|---|---|---|
| Franklin Gothic Medium | `windows-*` | Microsoft Office adds Franklin Gothic Book, Demi and Heavy. With Office, DirectWrite resolves "Franklin Gothic Medium" to `FRADM.TTF`, which has other widths. A stock Windows 11 has only `framd.ttf`, which the store serves. | The engine widths 651.30 and 1197.14 px equal the HarfBuzz widths of `framd.ttf`. The Windows reference run reads other widths, so the check takes the `framd.ttf` widths of `stock-widths.json`. No catalog device lists an Office Franklin family. |

## Fill the store

```bash
tools/collect-os-fonts.sh [--source-label <label>] <os-key>|all [<ssh-host>]
```

`windows-11` and `macos-15` need an ssh host: `<ssh-host>`, else `WINDOWS_FONTS_HOST` or `MACOS_FONTS_HOST`. The tool copies over
ssh, reads each family with `fc-scan` and writes the manifest. Run it again after an OS update on a
source machine. The Windows and macOS files carry vendor licenses (public open-source spec 3.5).

`--source-label` sets `sourceHost` of each manifest, default `source-host`. The tool never writes
the host name or the ssh host into a manifest.

## The release `fonts-<commit>`

The release `fonts-<STORE_COMMIT>` of `launchwrighthq/antidetect-lw` holds the store of the pinned
commit. The workflow `.github/workflows/fonts-release.yml` publishes it. A GitHub release asset
must be under 2 GiB, so the store ships as parts.

| Asset | Content |
|---|---|
| `fonts-<commit>.tar.gz.partNN` | The store as one gzip tar, cut into parts of 1900000000 bytes at most. A hardlinked copy stays a hardlink in the tar. |
| `fonts-<commit>.json` | The file count, the size and sha256 of the whole tar, and the size and sha256 of each part. |
| `SHA256SUMS` | One `sha256sum` line for each part and for the `.json` note. |

```bash
python3 tools/font-store.py release-pack ~/.antidetect-lw/fonts <empty dir> --name fonts-<commit>
python3 tools/font-store.py release-unpack <dir of the parts> <empty dir> --name fonts-<commit>
python3 tools/font-store.py release-upload <dir of the parts> fonts-<commit> --name fonts-<commit>
python3 tools/font-store.py release-fetch fonts-<commit> <empty dir>
python3 tools/font-store.py fetch "$(cat engine/fonts/STORE_COMMIT)" <empty dir>
```

| Subcommand | Effect |
|---|---|
| `release-pack` | Writes the parts, the `.json` note and `SHA256SUMS`. The tar has mtime 0 and owner 0, so one store gives the same bytes each time. It refuses a folder that already holds parts. |
| `release-unpack` | Checks each line of `SHA256SUMS`, joins the parts, checks the sha256 of the whole tar and the file count, and extracts the store. The target folder must be empty. |
| `release-upload` | Creates the release when it is absent, as not the latest, and uploads every file with `gh`. `--repo` names the repository, default the one of the checkout. |
| `release-fetch` | Downloads `SHA256SUMS` of the release and each file it names. It needs no `gh` login. |
| `fetch` | Runs `release-fetch` of `fonts-<commit>` and `release-unpack`. When the download fails, it unpacks the commit from the git branch `fonts` (`--remote`, default `origin`). A checksum mismatch stops it. |

`release-fetch` and `fetch` read the release of `ANTIDETECT_ENGINE_REPO`, default
`launchwrighthq/antidetect-lw`. `--base-url` replaces the address, for example with a `file://`
folder that holds `<tag>/<file>`. The installer builds and `tools/build-core-image.sh` run `fetch`.

## The branch `fonts`

`tools/font-store.py` moves the store in and out of the branch. GitHub refuses a file over 100 MB,
so the tool splits each file over 95 MB into `.partNN` pieces and a `.parts.json` note.

```bash
python3 tools/font-store.py pack ~/.antidetect-lw/fonts --parent "$(cat engine/fonts/STORE_COMMIT)"
git push origin <each printed commit, in order>:refs/heads/fonts
python3 tools/font-store.py check <last commit> ~/.antidetect-lw/fonts
echo <last commit> > engine/fonts/STORE_COMMIT
python3 tools/font-store.py unpack "$(cat engine/fonts/STORE_COMMIT)" <empty dir>
```

`pack` cuts a new commit each 1.2 GB of new files, so each push stays under GitHub's 2 GB limit.
`unpack` writes each file once and hardlinks the copies, so the 13 keys take 1.7 GB on 2026-12-06.
The branch is never merged into `main`, so a checkout of `main` holds no font file.

For `macos-15`, the tool also adds the files of `MACOS_EXTRA_FONTS` when that folder exists. The
default is `<store>-extra/macos`, so `~/.antidetect-lw/fonts-extra/macos/`. The folder holds the
font files and a `source.json`:

```json
{"source": "<where the files come from>", "replaces": ["PingFangUI.ttc"]}
```

The tool removes each replaced file from the store. The manifest lists the added files in
`extraFiles` with the source, and the removed files in `replacedFiles`. To fill the folder for
PingFang, download the asset zip of the PingFang table above. Unzip `AssetData/PingFang.ttc` into
the folder and check its sha256.

## How a launch uses the store

At each launch of a real engine, the core reads the manifest of the device's OS key and selects
the files whose families the device lists, plus the emoji face and the CSS generic defaults of
the OS profile (`app/core/src/fontSet.ts`).

1. The core writes `<profile folder>/antidetect-font-set.json` as
   `{"osKey", "files": [absolute paths], "families": [device families]}` and passes
   `--antidetect-font-set=<path>` to the engine.
2. On a Linux host, the core also links the selected files into
   `<profile folder>/antidetect-fonts/` and writes `<profile folder>/fonts.conf`. That file names
   only the link folder, keeps the fontconfig cache in the profile folder, includes no system
   config, binds the CSS generics, the emoji face and the manifest aliases, turns each style
   into its family, weight and width, puts the emoji fallback faces in Android order, and sets
   slight hinting. The engine process alone gets `FONTCONFIG_FILE=<profile folder>/fonts.conf`.
3. On a Windows host the engine builds a DirectWrite font set from the file list. On a macOS host
   it registers the files with process scope through CoreText (spec 2.4).

A launch fails with the file name when the manifest lists a file that is gone. Run the collection
tool again to repair the folder.

## Host compatibility

Every complete device runs on every host (spec D9, A4). When the store has no folder for a
device's OS key, or lacks a listed family, the Fonts machine check in the app status bar names the
gap. Such a launch draws with the host fonts until the store has the OS.
