# OS version fonts

A detector can place the OS version from the set of fonts that a page finds. This file lists the
public version tables, the evidence for each marker family per OS key, and the families that the
OS profiles add to the rendered `fonts` list through `extraFonts` (hardware-leaks spec D4, D6,
D12). Read on 2026-11-20.

## Public detector tables

| Detector | Source | Version table |
|---|---|---|
| CreepJS | `src/fonts/index.ts` of github.com/abrahamjuliot/creepjs at commit `10aa6724cd33a1015db1574211890518cd04f0cc` (2026-06-11). The file last changed in `f617c2aeb1fda9446a8fa8caeb2a9ceb27769f8b` (2026-03-24). The macOS 12 and 13 rows came in `d08ed6a39d36e9a0b1dee6fe0829bf1bc44c666c` (2023-11-28). | `WindowsFonts` and `MacOSFonts`, read by `getPlatformVersion`. |
| CreepJS | `src/utils/fonts.ts` at the same commit. | None. `isFontOSBad` flags Windows, Apple or Linux marker fonts under another user agent OS. |
| FingerprintJS | `src/sources/fonts.ts` of github.com/fingerprintjs/fingerprintjs at commit `7a738d0e9920c7431b34aff24b345a21f9054855` (2026-10-21). The file last changed in `6006ce5fce7c8b8ed2534418b82e9fb2a6f737ac` (2026-09-11). | None. A flat `fontList` of 52 families, measured against `monospace`, `sans-serif` and `serif`. |
| BrowserLeaks | browserleaks.com/fonts. The page script is not public. | None found. The page reports a count of found fonts and a hash of the metrics. |

## How CreepJS places the version

`getFontFaceLoadFonts` keeps a name when `document.fonts.check('0px "<name>"')` is true or
`new FontFace(name, 'local("<name>")').load()` resolves. Most names are face names, such as
`Noto Sans Gunjala Gondi Regular`. A group counts when one of its names is found. The `7` and
`10.9` groups count only when all their names are found. The sorted list of found groups must
equal one key of a fixed map. Any other list gives no version, and the page prints `Like undefined`.

| Group | Names |
|---|---|
| Windows `7` | Cambria Math, Lucida Console (both) |
| Windows `8` | Aldhabi, Gadugi, Myanmar Text, Nirmala UI |
| Windows `8.1` | Leelawadee UI, Javanese Text, Segoe UI Emoji |
| Windows `10` | HoloLens MDL2 Assets, Segoe MDL2 Assets, Bahnschrift, Ink Free |
| Windows `11` | Segoe Fluent Icons |
| macOS `10.9` | Helvetica Neue, Geneva (both) |
| macOS `10.10` | Kohinoor Devanagari Medium, Luminari |
| macOS `10.11` | PingFang HK Light |
| macOS `10.12` | American Typewriter Semibold, Futura Bold, SignPainter-HouseScript Semibold |
| macOS `10.13-10.14` | InaiMathi Bold |
| macOS `10.15-11` | Galvji, MuktaMahee Regular |
| macOS `12` | Noto Sans Gunjala Gondi Regular, Noto Sans Masaram Gondi Regular, Noto Serif Yezidi Regular |
| macOS `13` | Apple SD Gothic Neo ExtraBold, STIX Two Math Regular, STIX Two Text Regular, Noto Sans Canadian Aboriginal Regular |

The highest macOS key is Ventura (`13`). A macOS 13, 14 or 15 machine reads as `macOS Ventura`.

## Vendor font lists

| OS key | Source |
|---|---|
| `macos-12` | "Fonts included with macOS Monterey", https://support.apple.com/en-us/HT212587 |
| `macos-13` | "Fonts included with macOS Ventura", https://support.apple.com/en-us/HT213266 |
| `macos-14` | "Fonts included with macOS Sonoma", https://support.apple.com/en-us/108939 |
| `macos-15` | "Fonts included with macOS Sequoia", https://support.apple.com/en-us/120414 |
| `windows-10` | "Font List Windows 10", https://learn.microsoft.com/en-us/typography/fonts/windows_10_font_list, MicrosoftDocs/typography commit `3c4fe5a0080a33a6db0a023464415ea928ef90f6` |
| `windows-11` | "Font List Windows 11", https://learn.microsoft.com/en-us/typography/fonts/windows_11_font_list, MicrosoftDocs/typography commit `5fe5c42a62c5c28d3e7a07294fe67bdd5e3a336a` |

Each Apple page has two sections: "Installed or downloadable fonts" and "Document-support fonts".
The Document-support fonts are files in the system font folders. Chrome finds them: the BrowserStack
runs found Athelas, Iowan Old Style and Seravek, which are Document-support fonts, on macOS 12 to 15.

## Evidence per marker family

The BrowserStack runs (`research/browserstack/`) tested only the catalog families, so they hold no
row for a family outside the device files. The font store is `~/.antidetect-lw/fonts/<os-key>/`.
The `macos-12` to `macos-14` folders hold the `macos-15` files (`sameFilesAs`), collected on
`macos-desktop-m4` with macOS 26.5. The `windows-10` folder holds the `windows-11` files of
`windows-laptop-rtx4090`.

| Family | Monterey | Ventura | Sonoma | Sequoia | macOS 26.5 store file |
|---|---|---|---|---|---|
| Noto Sans Gunjala Gondi | Document-support, 1.002 | Document-support, 1.002 | Document-support, 1.002 | Document-support, 1.002 | `NotoSansGunjalaGondi-Regular.otf` |
| Noto Sans Masaram Gondi | Document-support, 1.003 | Document-support, 1.003 | Document-support, 1.003 | Document-support, 1.003 | `NotoSansMasaramGondi-Regular.otf` |
| Noto Serif Yezidi | Document-support, 1.000 | Document-support, 1.000 | Document-support, 1.000 | Document-support, 1.000 | `NotoSerifYezidi-Regular.otf` |
| Noto Sans Canadian Aboriginal | not listed | Document-support, 2.001 | Document-support, 2.001 | Document-support, 2.001 | `NotoSansCanadianAboriginal-Regular.otf` |
| STIX Two Math | listed, 2.00 b137 | listed, 2.13 b171 | listed, 2.13 b171 | listed, 2.13 b171 | `STIXTwoMath.otf` |
| PingFang HK Light | listed, 17.d1e2 | listed, 18.d1 | listed, 19.0d5e3 | listed, 20.0d4e1 | `PingFang.ttc` of the macOS 15 font asset, 20.0d4e1 (below) |

STIX Two Math is "Installed or downloadable" on Monterey. The BrowserStack `macos-12` run did not
find it, and found it on `macos-13` to `macos-15`. The `macos-12` device file does not list it.

On Windows every marker family that CreepJS needs is in the device files of both keys. The
BrowserStack runs found Segoe Fluent Icons on `windows-11` and not on `windows-10`, and found Segoe
MDL2 Assets, Bahnschrift, Ink Free, Leelawadee UI, Javanese Text, Segoe UI Emoji, Gadugi, Myanmar
Text, Nirmala UI, Cambria Math and Lucida Console on both. Aldhabi is in the Arabic Script
Supplemental Fonts Feature on Demand package of both Microsoft lists, so a default install lacks it.
The engine run of 2026-11-20 on `linux-laptop-adl` read the `dell-xps-15-9530-win11` profile as
`Like Windows 11` (the 2026-11-20 results in `engine/build/hardware-probe/results/`).

## Families that the OS profiles add

| OS key | `extraFonts` |
|---|---|
| `macos-12` | Noto Sans Gunjala Gondi, Noto Sans Masaram Gondi, Noto Serif Yezidi |
| `macos-13`, `macos-14`, `macos-15` | Noto Sans Gunjala Gondi, Noto Sans Masaram Gondi, Noto Serif Yezidi, Noto Sans Canadian Aboriginal |
| `windows-10`, `windows-11` | none |

`research/tools/os_profiles.py` writes these entries. Render appends each family that the device
file does not list to the end of `fonts`, in the order of the profile.

## Gaps that `extraFonts` does not close

1. PingFang HK Light (group `10.11`). The device files list PingFang HK. The store serves
   `PingFang.ttc` of the macOS 15 font asset (`engine/fonts/README.md`, PingFang), which holds a
   PingFang HK Light face. No engine run has checked the group `10.11` match yet.
2. Apple SD Gothic Neo ExtraBold (group `13`) on `macos-12`. Monterey names this face
   "Apple SD GothicNeo ExtraBold", so CreepJS does not find it there. The macOS 26.5 file names it
   "Apple SD Gothic Neo ExtraBold". D6 allows the family Apple SD Gothic Neo, so a `macos-12`
   profile matches group `13` and reads as Ventura. Only a face-level filter in the engine closes it.
3. HoloLens MDL2 Assets. The BrowserStack `windows-10` run found it, and the store lacks it
   (`catalogMissing`). CreepJS needs only one family of group `10`, so the version does not change.
