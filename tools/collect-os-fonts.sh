#!/usr/bin/env bash
# collect-os-fonts.sh [--source-label <label>] <os-key>|all [<ssh-host>]
#
# Fills the local font store~/.antidetect-lw/fonts/<os-key>/ with the real font files of one
# OS and writes its manifest.json (docs/specs/2026-11-20-hardware-leaks.md, 2.4 and D5).
# Sources: windows-* from C:\Windows\Fonts of a Windows 11 ssh host, macos-* from /System/Library/Fonts and
# /Library/Fonts of a macOS ssh host, ubuntu-24.04 from the font packages of this machine, android-* from
# the AOSP release branch android<N>-release, and the emoji faces of android-11 and android-12 from
# android13-release (collect_android says why). No file enters git: the store is outside the tree.
# windows-10 and macos-12..14 hard-link the files of windows-11 and macos-15, and their manifest
# names that source. <ssh-host>, else WINDOWS_FONTS_HOST and MACOS_FONTS_HOST, names the source hosts.
# --source-label (default source-host) is the sourceHost of the manifest: never a host name or ssh alias.
# ANTIDETECT_FONT_STORE moves the store; WINDOWS_FONTS_DIR is the sftp path
# of the Windows font folder on the ssh host. MACOS_EXTRA_FONTS is a folder of macOS font files
# from another source, added to macos-15 when the folder exists (engine/fonts/README.md).
# ANDROID_EXTRA_FONTS (default ~/.antidetect-lw/fonts-extra) holds folders of vendor fonts pulled
# from a source phone; add_phone_fonts names the families that each android-* key takes.
# subset_phone_emoji trims the phone emoji face of android-11 and android-12 with uv and fontTools.
set -euo pipefail

STORE=${ANTIDETECT_FONT_STORE:-$HOME/.antidetect-lw/fonts}
MACOS_EXTRA=${MACOS_EXTRA_FONTS:-$STORE-extra/macos}
ANDROID_EXTRA=${ANDROID_EXTRA_FONTS:-$STORE-extra}
REPO=$(cd "$(dirname "$(readlink -f "$0")")/.." && pwd)
DEVICES=$REPO/packages/device-catalog/data/devices
AOSP=https://android.googlesource.com
EMOJI_REF=refs/heads/android13-release
CASCADIA_VERSION=2407.24
EMOJI_TEST_URL=https://www.unicode.org/Public/emoji/16.0/emoji-test.txt
EMOJI_TEST_SHA256=24f0c534e86cf142e2496953e8f0e46a3e702392911eddcd29c6cced85139697
FONTTOOLS_VERSION=4.68.0
UBUNTU_ARCHIVE=https://archive.ubuntu.com/ubuntu
# Ubuntu 24.04 release-pocket packages that the store takes from the archive, not from this
# machine: "<pool path> <sha256>". A derived distribution can lack fonts-droid-fallback and ship its
# own LibreOffice build of OpenSymbol.
UBUNTU_DEBS=(
  "pool/main/libr/libreoffice/fonts-opensymbol_102.12+LibO24.2.2-0ubuntu1_all.deb ee358b3eeb59219ab8f90bbb37dfa277b513667214278578bfbe19d458cc5d96"
  "pool/main/f/fonts-android/fonts-droid-fallback_6.0.1r16-1.1build1_all.deb 353e093dd32677e48edbdc9c94c4e92db0e80763fc326ddec1ba8281d8553a5e"
)
ALL_KEYS="windows-11 windows-10 macos-15 macos-14 macos-13 macos-12 ubuntu-24.04 android-11 android-12 android-13 android-14 android-15 android-16"

die() { echo "collect-os-fonts: $*" >&2; exit 1; }

usage() {
  echo "usage: $0 [--source-label <label>] <os-key>|all [<ssh-host>]" >&2
  echo "os keys: $ALL_KEYS" >&2
  exit 2
}

# Prints one JSON manifest for the files in $1. Families come from fc-scan, plus the
# fonts.xml names of an Android set. The coverage fields compare with the catalog devices.
write_manifest() {
  local dir=$1 key=$2 host=$3 osver=$4 license=$5 extra=${6:-"{}"}
  python3 -I - "$dir" "$key" "$host" "$osver" "$license" "$extra" "$DEVICES" <<'PY'
import datetime, json, re, struct, subprocess, sys
from pathlib import Path

folder, key, host, osver, license, extra, devices = sys.argv[1:]
folder, extra = Path(folder), json.loads(extra)
xml_families = extra.pop("xmlFamilies", {})


STYLE_WORDS = {"thin", "hairline", "extralight", "ultralight", "light", "semilight", "demilight", "regular", "normal",
               "book", "medium", "semibold", "demibold", "bold", "extrabold", "ultrabold", "black", "heavy",
               "italic", "oblique"}


def scan(path):
    """Every family name of every face. A named instance or a face whose style holds more than a
    weight and a slope (Sitka Small Bold, Segoe UI Variable "Light Text") also gets the legacy GDI
    family that DirectWrite and CoreText expose: the family plus those extra style words."""
    out = subprocess.run(["fc-scan", "--format", "%{family}\t%{style[0]}\n", str(path)], capture_output=True, text=True)
    if out.returncode != 0:
        return None
    names = set()
    for line in out.stdout.splitlines():
        family, _, style = line.partition("\t")
        found = [n.replace("\\,", ",").strip() for n in re.split(r"(?<!\\),", family) if n.strip()]
        names.update(found)
        extra = [w for w in style.split() if w.lower().replace("-", "") not in STYLE_WORDS]
        if found and extra:
            base = found[0]
            words = [w for w in extra if w not in base.split()]
            if words:
                names.add(f"{base} {' '.join(words)}")
    return names


def name_table(path):
    """Family names (name IDs 1 and 16, Windows platform) of each face, for a file that FreeType
    cannot load, such as the hvgl outlines of PingFangUI.ttc on macOS 26."""
    data = path.read_bytes()
    if data[:4] == b"ttcf":
        count = struct.unpack(">I", data[8:12])[0]
        offsets = struct.unpack(f">{count}I", data[12:12 + 4 * count])
    elif data[:4] in (b"\0\1\0\0", b"OTTO", b"true"):
        offsets = (0,)
    else:
        return set()
    names = set()
    for off in offsets:
        tables = {data[off + 12 + 16 * i:off + 16 + 16 * i]: struct.unpack(">I", data[off + 20 + 16 * i:off + 24 + 16 * i])[0]
                  for i in range(struct.unpack(">H", data[off + 4:off + 6])[0])}
        base = tables.get(b"name")
        if base is None:
            continue
        count, strings = struct.unpack(">HH", data[base + 2:base + 6])
        for i in range(count):
            pid, _, _, nid, length, soff = struct.unpack(">6H", data[base + 6 + 12 * i:base + 18 + 12 * i])
            if pid == 3 and nid in (1, 16):
                names.add(data[base + strings + soff:base + strings + soff + length].decode("utf-16-be"))
    return names


files, unreadable, no_freetype = [], [], []
for path in sorted(p for p in folder.iterdir() if p.is_file() and p.suffix.lower() not in (".json", ".txt")):
    names = scan(path)
    if not names and path.suffix.lower() in (".ttf", ".ttc", ".otf"):
        names = name_table(path)
        if names:
            no_freetype.append(path.name)
    if names is None or (not names and path.suffix.lower() != ".fon"):
        unreadable.append(path.name)
        continue
    names |= set(xml_families.get(path.name, []))
    files.append({"file": path.name, "families": sorted(names)})

suffix = {"windows-10": "-win10", "windows-11": "-win11", "ubuntu-24.04": "-ubuntu2404"}.get(
    key, "-" + key.replace("-", ""))
listed = set()
for dev in Path(devices).glob(f"*{suffix}.json"):
    listed.update(json.loads(dev.read_text())["device"].get("fonts", []))
os_profile = Path(devices).parent / "os" / f"{key}.json"
if os_profile.is_file():
    listed.update(entry["family"] for entry in json.loads(os_profile.read_text()).get("extraFonts", []))
have = {n.lower() for f in files for n in f["families"]} | {a.lower() for a in extra.get("aliases", {})}
manifest = {
    "osKey": key, "sourceHost": host, "sourceOsVersion": osver,
    "collectedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
    "license": license, **extra,
    "catalogFamilies": len(listed),
    "catalogMissing": sorted(f for f in listed if f.lower() not in have),
    "unreadableFiles": unreadable,
    "freetypeUnreadableFiles": no_freetype,
    "files": files,
}
(folder / "manifest.json").write_text(json.dumps(manifest, indent=1, ensure_ascii=False) + "\n")
print(f"{key}: {len(files)} files, {len(listed) - len(manifest['catalogMissing'])}/{len(listed)} catalog families,"
      f" missing {manifest['catalogMissing']}")
PY
}

fresh_dir() {
  rm -rf "${1:?}"
  mkdir -p "$1"
}

# Hard-links the files of the base key into the target key and writes its manifest.
link_from() {
  local key=$1 base=$2 note=$3
  [ -f "$STORE/$base/manifest.json" ] || collect "$base" "${HOST:-}"
  fresh_dir "$STORE/$key"
  find "$STORE/$base" -maxdepth 1 -type f ! -name manifest.json -exec ln {} "$STORE/$key/" \;
  local fields
  mapfile -t fields < <(python3 -I -c 'import json, sys
m = json.load(open(sys.argv[1]))
print(m["sourceHost"], m["sourceOsVersion"], m["license"], sep="\n")
kept = {k: m[k] for k in ("aliases", "aliasSource", "extraFiles", "replacedFiles") if k in m}
print(json.dumps({"sameFilesAs": sys.argv[2], "note": sys.argv[3], **kept}))' "$STORE/$base/manifest.json" "$base" "$note")
  write_manifest "$STORE/$key" "$key" "${fields[@]}"
}

collect_windows() {
  local key=$1 host=$2 dir=$STORE/$1
  fresh_dir "$dir"
  # sftp, because a tar stream from the msys shell of a Windows ssh host stalls after about 60 MB.
  printf 'cd %s\nlcd %s\nmget -p *\n' "${WINDOWS_FONTS_DIR:-/C:/Windows/Fonts}" "$dir" \
    | sftp -q -o BatchMode=yes -b - "$host" > /dev/null || die "copying the Windows fonts from $host failed"
  rm -f "$dir/desktop.ini"
  local osver
  osver=$(ssh -o BatchMode=yes "$host" 'cmd //c ver || cmd /c ver' | tr -d '\r' | grep -o 'Version [0-9.]*') \
    || die "reading the Windows version on $host failed"
  local subs extra
  subs=$(ssh -o BatchMode=yes "$host" 'reg query "HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion\FontSubstitutes"') \
    || die "reading the font substitutes of $host failed"
  extra=$(printf '%s' "$subs" | python3 -I -c '
import json, re, sys
aliases = {}
for line in sys.stdin.read().splitlines():
    m = re.match(r"\s+(.+?)\s+REG_SZ\s+(.+?)\s*$", line)
    if m:
        aliases.setdefault(m.group(1).split(",")[0], m.group(2).split(",")[0])
print(json.dumps({"aliases": aliases, "aliasSource": "HKLM FontSubstitutes"}))')
  supplement_cascadia "$dir"
  write_manifest "$dir" "$key" "$SOURCE_LABEL" "Windows $osver" \
    "Microsoft, licensed with the source Windows machine; never redistribute. Cascadia Code and Cascadia Mono: SIL OFL 1.1, microsoft/cascadia-code $CASCADIA_VERSION" \
    "$extra"
}

# Cascadia Code and Cascadia Mono come with Windows Terminal and Visual Studio, not with every
# Windows 11 image. The OFL release files fill the gap.
supplement_cascadia() {
  local dir=$1 tmp
  tmp=$(mktemp -d)
  curl -fsSL -o "$tmp/c.zip" \
    "https://github.com/microsoft/cascadia-code/releases/download/v$CASCADIA_VERSION/CascadiaCode-$CASCADIA_VERSION.zip" \
    || die "downloading Cascadia Code $CASCADIA_VERSION failed"
  unzip -q -o "$tmp/c.zip" 'ttf/CascadiaCode.ttf' 'ttf/CascadiaCodeItalic.ttf' 'ttf/CascadiaMono.ttf' \
    'ttf/CascadiaMonoItalic.ttf' -d "$tmp" || die "unpacking Cascadia Code failed"
  local f
  for f in "$tmp"/ttf/*.ttf; do
    [ -e "$dir/$(basename "$f")" ] || cp "$f" "$dir/"
  done
  rm -rf "$tmp"
}

collect_macos() {
  local key=$1 host=$2 dir=$STORE/$1 tmp
  tmp=$(mktemp -d)
  # FontServices holds PingFang (Reserved) and the stub faces of the on-demand families (Subsets,
  # Kefa for example), which Chrome on macOS 26 lists as present.
  local fs=System/Library/PrivateFrameworks/FontServices.framework/Versions/A/Resources
  ssh -o BatchMode=yes "$host" "tar -cf - -C / System/Library/Fonts Library/Fonts $fs/Reserved $fs/Fonts/Subsets" \
    | tar --warning=no-unknown-keyword -xf - -C "$tmp" || die "copying the macOS fonts from $host failed"
  fresh_dir "$dir"
  local dupes
  dupes=$(find "$tmp" -type f -printf '%f\n' | sort | uniq -d)
  [ -z "$dupes" ] || die "two macOS font folders hold the same file name: $dupes"
  local stubs
  stubs=$(find "$tmp/$fs/Fonts/Subsets" -type f -printf '%f\n')
  find "$tmp" -type f -exec mv {} "$dir/" \;
  rm -rf "$tmp"
  local osver extra
  osver=$(ssh -o BatchMode=yes "$host" 'echo "macOS $(sw_vers -productVersion) ($(sw_vers -buildVersion))"') \
    || die "reading the macOS version on $host failed"
  extra=$(resolve_mac_stubs "$host" "$dir" "$stubs") || die "resolving the stub faces of $host failed"
  if [ -d "$MACOS_EXTRA" ]; then
    extra=$(add_extra_fonts "$dir" "$MACOS_EXTRA" "$extra") || die "adding the fonts of $MACOS_EXTRA failed"
  fi
  write_manifest "$dir" "$key" "$SOURCE_LABEL" "$osver" \
    "Apple, licensed with the source Mac; never redistribute" "$extra"
}

# A Subsets stub names an on-demand family. Chrome on macOS finds a family through its
# NSFontManager members, so the source Mac decides. A family with no member is absent. A family
# whose members live in another store file (Kefa in KefaIII.ttf on macOS 26) is an alias of
# that file's family. Such a stub leaves the store; any other stub stays.
MAC_MEMBERS_SWIFT='import AppKit
import CoreText

// One line per family read from stdin: the family, a tab, the files of its members.
while let family = readLine() {
  var files = Set<String>()
  for member in NSFontManager.shared.availableMembers(ofFontFamily: family) ?? [] {
    if let name = member[0] as? String, let font = NSFont(name: name, size: 12),
       let url = CTFontCopyAttribute(font as CTFont, kCTFontURLAttribute) as? URL {
      files.insert(url.lastPathComponent)
    }
  }
  print(family + "\t" + files.sorted().joined(separator: "|"))
}'

resolve_mac_stubs() {
  local host=$1 dir=$2 stubs=$3 families members source
  families=$(printf '%s\n' "$stubs" | while IFS= read -r f; do
    [ -n "$f" ] && fc-scan --format '%{family[0]}\n' "$dir/$f"
  done | sort -u)
  source=$(printf '%s' "$MAC_MEMBERS_SWIFT" | base64 -w0)
  members=$(printf '%s\n' "$families" | ssh -o BatchMode=yes "$host" \
    "d=\$(mktemp -d) && echo $source | base64 -D > \$d/m.swift && swiftc -O -o \$d/m \$d/m.swift 2>/dev/null && \$d/m; s=\$?; rm -rf \$d; exit \$s") \
    || return 1
  python3 -I - "$dir" "$stubs" "$members" <<'PY'
import json, subprocess, sys
from pathlib import Path

folder, stubs = Path(sys.argv[1]), [s for s in sys.argv[2].splitlines() if s]
served = {}
for line in sys.argv[3].splitlines():
    family, _, files = line.partition("\t")
    served[family] = [f for f in files.split("|") if f]


def families(path):
    out = subprocess.run(["fc-scan", "--format", "%{family}\n", str(path)], capture_output=True, text=True)
    names = {n.replace("\\-", "-").strip() for line in out.stdout.splitlines() for n in line.split(",")}
    return sorted(n for n in names if n and not n.startswith("."))


aliases, absent = {}, []
for stub in sorted(set(stubs)):
    path = folder / stub
    names = families(path)
    decided = {}
    for name in names:
        files = served.get(name, [])
        others = [f for f in files if f != stub and (folder / f).is_file()]
        if not files:
            decided[name] = None
        elif others and stub not in files:
            target = families(folder / others[0])
            decided[name] = name if name in target else target[0]
    if not names or len(decided) < len(names):
        continue
    for name, target in decided.items():
        if target is None:
            absent.append(name)
        elif target != name:
            aliases[name] = target
    path.unlink()
print(json.dumps({"aliases": aliases, "aliasSource": "NSFontManager members on the source Mac",
                  "absentStubFamilies": sorted(set(absent))}))
PY
}

# Copies the font files of an extra folder into the store and removes the store files that they
# replace. source.json in the folder holds {"source": "<where the files come from>",
# "replaces": ["<store file>", ...]}. Prints the manifest fields of $3 with extraFiles and
# replacedFiles added.
add_extra_fonts() {
  local dir=$1 extra_dir=$2 fields=$3
  [ -f "$extra_dir/source.json" ] || die "$extra_dir has no source.json that names where its fonts come from"
  python3 -I - "$dir" "$extra_dir" "$fields" <<'PY'
import json, shutil, sys
from pathlib import Path

store, extra, fields = Path(sys.argv[1]), Path(sys.argv[2]), json.loads(sys.argv[3])
meta = json.loads((extra / "source.json").read_text())
added = []
for path in sorted(p for p in extra.iterdir() if p.is_file() and p.name != "source.json"):
    if (store / path.name).exists():
        sys.exit(f"{path.name} of {extra} is already in the store")
    shutil.copyfile(path, store / path.name)
    added.append({"file": path.name, "source": meta["source"]})
for name in meta.get("replaces", []):
    if not (store / name).is_file():
        sys.exit(f"{extra}/source.json replaces {name}, which the source Mac did not give")
    (store / name).unlink()
print(json.dumps({**fields, "extraFiles": added, "replacedFiles": meta.get("replaces", [])}))
PY
}

# Downloads the UBUNTU_DEBS packages, checks each sha256 and unpacks them into $1. Nothing from a
# package runs: dpkg-deb -x only copies the files.
fetch_ubuntu_debs() {
  local root=$1 entry pool sha deb
  command -v dpkg-deb > /dev/null || die "dpkg-deb is missing: install dpkg"
  mkdir -p "$root/debs" "$root/files"
  for entry in "${UBUNTU_DEBS[@]}"; do
    read -r pool sha <<< "$entry"
    deb=$root/debs/$(basename "$pool")
    curl -fsS -o "$deb" "$UBUNTU_ARCHIVE/$pool" || die "downloading $UBUNTU_ARCHIVE/$pool failed"
    echo "$sha  $deb" | sha256sum -c --quiet - || die "$UBUNTU_ARCHIVE/$pool changed"
    dpkg-deb -x "$deb" "$root/files" || die "unpacking $deb failed"
  done
}

# Copies every OpenType and TrueType face of each family that the Ubuntu catalog devices and the
# extraFonts of the ubuntu-24.04 OS profile list. A family in a UBUNTU_DEBS package comes from its
# files under /usr/share/fonts, the folder that fontconfig reads on Ubuntu. A family with no file
# of its own (Arial, MS Gothic) resolves through fontconfig: the target family is copied and the
# manifest records the alias.
collect_ubuntu() {
  local key=$1 dir=$STORE/$1 debs
  fresh_dir "$dir"
  debs=$(mktemp -d)
  fetch_ubuntu_debs "$debs"
  local aliases
  aliases=$(python3 -I - "$DEVICES" "$dir" "$debs/files" <<'PY'
import json, re, shutil, subprocess, sys
from pathlib import Path

devices, dest, unpacked = Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3])
FONT_SUFFIXES = (".ttf", ".otf", ".ttc")
families = set()
for dev in devices.glob("*-ubuntu2404.json"):
    families.update(json.loads(dev.read_text())["device"].get("fonts", []))
os_profile = json.loads((devices.parent / "os" / "ubuntu-24.04.json").read_text())
families.update(entry["family"] for entry in os_profile.get("extraFonts", []))
families |= {"Noto Color Emoji", "DejaVu Sans", "DejaVu Serif", "DejaVu Sans Mono"}

packaged = {}
for path in sorted((unpacked / "usr/share/fonts").rglob("*")):
    if not path.is_file() or path.suffix.lower() not in FONT_SUFFIXES:
        continue
    out = subprocess.run(["fc-scan", "--format", "%{family}\n", str(path)], capture_output=True, text=True, check=True)
    for line in out.stdout.splitlines():
        for name in re.split(r"(?<!\\),", line):
            if name.strip():
                packaged.setdefault(name.replace("\\,", ",").strip(), []).append(str(path))


def files_of(family):
    if family in packaged:
        return sorted(set(packaged[family]))
    out = subprocess.run(["fc-list", f":family={family}", "file"], capture_output=True, text=True, check=True)
    return [l.rstrip(": ") for l in out.stdout.splitlines()
            if l.rstrip(": ").lower().endswith(FONT_SUFFIXES)]


aliases = {}
for family in sorted(families):
    found = files_of(family)
    if not found:
        target = subprocess.run(["fc-match", "-f", "%{family[0]}", family], capture_output=True, text=True,
                                check=True).stdout
        aliases[family] = target
        found = files_of(target)
    for f in found:
        out = dest / Path(f).name
        if out.exists() and out.read_bytes() != Path(f).read_bytes():
            sys.exit(f"two Ubuntu font files share the name {out.name}")
        shutil.copyfile(f, out)
print(json.dumps({"aliases": aliases}))
PY
) || die "collecting the Ubuntu fonts failed"
  rm -rf "${debs:?}"
  write_manifest "$dir" "$key" "$SOURCE_LABEL" "$(. /etc/os-release && echo "$NAME $VERSION, Ubuntu $UBUNTU_CODENAME base")" \
    "Ubuntu 24.04 font packages (OFL, Apache 2.0, GPL with font exception, AGPL for URW base35, MPL 2.0 for OpenSymbol); redistributable" \
    "$aliases"
}

# Downloads the AOSP font repositories of one Android release, resolves each file that
# fonts.xml names (Android.bp prebuilt_font rules first, then the file name), and copies them.
# A weighted fonts.xml alias, and a family that only its wdth axis tells apart, becomes a style:
# its manifest alias names "<family> <style words>", which fonts.conf turns into the family at the
# fonts.xml weight and width. The emoji and symbol faces of the fallback list go to emojiFallback.
collect_android() {
  local key=$1 ver=${1#android-} dir=$STORE/$1 tmp
  tmp=$(mktemp -d)
  local ref="refs/heads/android$ver-release"
  curl -fsS "$AOSP/platform/frameworks/base/+/$ref/data/fonts/fonts.xml?format=TEXT" | base64 -d > "$tmp/fonts.xml" \
    || die "downloading fonts.xml of android$ver-release failed"
  local repo
  for repo in platform/external/noto-fonts platform/external/roboto-fonts platform/external/roboto-flex-fonts \
      platform/external/google-fonts/carrois-gothic-sc platform/external/google-fonts/coming-soon \
      platform/external/google-fonts/cutive-mono platform/external/google-fonts/dancing-script \
      platform/external/google-fonts/source-sans-pro platform/external/lohit-fonts platform/external/sil-fonts \
      platform/external/naver-fonts platform/external/cibu-fonts "platform/frameworks/base/+archive/$ref/data/fonts"; do
    local url out=$tmp/src/${repo//\//_}
    case $repo in
      */+archive/*) url="$AOSP/${repo%%/+archive/*}/+archive/${repo#*/+archive/}.tar.gz" ;;
      *) url="$AOSP/$repo/+archive/$ref.tar.gz" ;;
    esac
    mkdir -p "$out"
    if ! curl -fs -o "$tmp/a.tgz" "$url"; then
      echo "collect-os-fonts: $key: $repo has no android$ver-release archive, skipped" >&2
      continue
    fi
    tar -xzf "$tmp/a.tgz" -C "$out"
  done
  mkdir -p "$tmp/emoji13"
  if [ "$ver" -lt 13 ]; then
    curl -fsS "$AOSP/platform/external/noto-fonts/+archive/$EMOJI_REF/emoji-compat/font.tar.gz" \
      | tar -xzf - -C "$tmp/emoji13" || die "downloading the emoji faces of $EMOJI_REF failed"
  fi
  fresh_dir "$dir"
  local extra
  extra=$(python3 -I - "$tmp" "$dir" "$DEVICES" "$key" "$tmp/emoji13" <<'PY'
import json, re, shutil, subprocess, sys
import xml.etree.ElementTree as ET
from pathlib import Path

tmp, dest, devices, key, emoji13 = (Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]), sys.argv[4],
                                    Path(sys.argv[5]))
root = ET.parse(tmp / "fonts.xml").getroot()

# Samsung families whose BrowserStack widths equal a fonts.xml name on the same phone: Galaxy M32
# (android-11), Galaxy S21 and S22 (android-12), Galaxy S23 (android-13). sec-roboto-light draws
# Roboto Regular there. SamsungOne (sec on Android 14 and 15) matches no AOSP face and gets none. A
# phone family of add_phone_fonts replaces the alias of the same name.
MEASURED_ALIASES = {
    "android-11": {"sec-roboto-light": "sans-serif", "sec-roboto-condensed": "sans-serif-condensed",
                   "sec-roboto-condensed-light": "sans-serif-condensed-light"},
    "android-12": {"sec": "sans-serif", "sec-roboto-light": "sans-serif"},
    "android-13": {"sec": "sans-serif", "sec-roboto-light": "sans-serif"},
}
# The BrowserStack Moto G71 (Android 11) and Pixel 6 (Android 12) draw U+1FAE0 at 59.89 px, which
# the release emoji face of android11 and android12 lacks. The CBDT face of android13-release draws
# all ten probe emoji and the U+1F600 shape hash of both phones. It has no flags, so Android 11 also
# takes the android13 flags face, after the emoji face, as Android 12 orders them.
NEWER_EMOJI = {
    "android-11": {"NotoColorEmoji.ttf": "NotoColorEmojiCompatLegacy.ttf",
                   "NotoColorEmojiFlags.ttf": "NotoColorEmojiFlags.ttf"},
    "android-12": {"NotoColorEmoji.ttf": "NotoColorEmojiCompatLegacy.ttf"},
}
WEIGHT_WORDS = {100: "Thin", 200: "ExtraLight", 300: "Light", 400: "Regular", 500: "Medium", 600: "SemiBold",
                700: "Bold", 800: "ExtraBold", 900: "Black"}
WIDTH_WORDS = {75: "Condensed", 100: ""}
by_name = {}
for p in (tmp / "src").rglob("*"):
    if p.suffix.lower() in (".ttf", ".otf", ".ttc"):
        by_name.setdefault(p.name, p)
for bp in (tmp / "src").rglob("Android.bp"):
    for block in re.findall(r"^prebuilt_\w*font\s*\{(.*?)\n\}", bp.read_text(), re.S | re.M):
        name = re.search(r'name:\s*"([^"]+)"', block)
        src = re.search(r'src:\s*"([^"]+)"', block)
        font_file, version = re.search(r'fontFile:\s*"([^"]+)"', block), re.search(r'defaultVersion:\s*"([^"]+)"', block)
        rel = src.group(1) if src else f"font/{version.group(1)}/{font_file.group(1)}" if font_file and version else None
        if name and rel and (bp.parent / rel).is_file():
            by_name[name.group(1)] = bp.parent / rel
newer = NEWER_EMOJI.get(key, {})
for fname, source in newer.items():
    if not (emoji13 / source).is_file():
        sys.exit(f"{emoji13 / source} is missing: the emoji faces of android13-release did not download")
    by_name[fname] = emoji13 / source


def fc_names(fname):
    """The family names of the first face of a store file, in fc-scan order."""
    out = subprocess.run(["fc-scan", "--format", "%{family}\n", str(dest / fname)], capture_output=True, text=True,
                         check=True).stdout.splitlines()
    return [n.replace("\\,", ",").strip() for n in re.split(r"(?<!\\),", out[0] if out else "") if n.strip()]


# Each named family: its fonts as (file, weight, style, axis values). Each unnamed emoji or symbol
# family of the fallback list: its first file and lang.
named, fallback, unresolved = {}, [], []
for fam in root.iter("family"):
    fonts = []
    for font in fam.iter("font"):
        fname = (font.text or "").strip()
        if not fname:
            continue
        if fname not in by_name:
            unresolved.append(fname)
            continue
        if not (dest / fname).exists():
            shutil.copyfile(by_name[fname], dest / fname)
        fonts.append((fname, int(font.get("weight", "400")), font.get("style", "normal"),
                      {a.get("tag"): float(a.get("stylevalue")) for a in font.iter("axis")}))
    if fam.get("name"):
        named.setdefault(fam.get("name"), []).extend(fonts)
    elif fonts and fam.get("lang") in ("und-Zsye", "und-Zsym") and fam.get("ignore") != "true":
        fallback.append({"file": fonts[0][0], "lang": fam.get("lang")})
if "NotoColorEmojiFlags.ttf" in newer and not any(f["file"] == "NotoColorEmojiFlags.ttf" for f in fallback):
    shutil.copyfile(by_name["NotoColorEmojiFlags.ttf"], dest / "NotoColorEmojiFlags.ttf")
    first = next(i for i, f in enumerate(fallback) if f["lang"] == "und-Zsye")
    fallback.insert(first + 1, {"file": "NotoColorEmojiFlags.ttf", "lang": "und-Zsye"})
for face in fallback:
    face["family"] = fc_names(face["file"])[0]

aliases = {a.get("name"): (a.get("to"), a.get("weight")) for a in root.iter("alias")}
aliases.update({name: (to, None) for name, to in MEASURED_ALIASES.get(key, {}).items()})


def resolve(name):
    """The named family behind a fonts.xml name and the weight of the first weighted alias on the way."""
    weight = None
    while name in aliases and name not in named:
        name, alias_weight = aliases[name]
        weight = weight or alias_weight
    if name not in named:
        sys.exit(f"{key}: fonts.xml name {name} has no family")
    return name, int(weight) if weight else None


def face_of(family, weight):
    """The upright font of a family nearest the weight, as Android picks it. Android 12 and 13 draw
    weight 400 from RobotoStatic-Regular.ttf and every other weight from the variable Roboto."""
    fonts = named[family]
    if not fonts:
        sys.exit(f"{key}: fonts.xml family {family} has no resolved file")
    upright = [font for font in fonts if font[2] != "italic"] or fonts
    return min(upright, key=lambda font: abs(font[1] - (weight or 400)))


def style_of(name):
    """A style for a weighted alias, or for a family that only its width axis tells apart."""
    family, weight = resolve(name)
    fname, _, _, axes = face_of(family, weight)
    width = axes.get("wdth")
    width = int(width) if width is not None and width.is_integer() else width
    if weight is None and width in (None, 100):
        return None
    words = [WIDTH_WORDS.get(width, f"wdth{width:g}") if width else "", WEIGHT_WORDS.get(weight, f"wght{weight}")
             if weight else ""]
    base = fc_names(fname)[0]
    style = {"family": base, **({"weight": weight} if weight else {}), **({"width": width} if width else {})}
    return " ".join([base, *(w for w in words if w)]), style


styles, manifest_aliases, xml_names = {}, {}, {}
for name in [*named, *aliases]:
    found = style_of(name)
    if found:
        styles[found[0]] = found[1]
        manifest_aliases[name] = found[0]
        continue
    if name in aliases:
        manifest_aliases[name] = aliases[name][0]
    for fname, *_ in named[resolve(name)[0]]:
        xml_names.setdefault(fname, set()).add(name)
shutil.copyfile(tmp / "fonts.xml", dest / "fonts.xml.txt")
print(json.dumps({"aliases": manifest_aliases, "styles": styles, "emojiFallback": fallback,
                  "measuredAliases": MEASURED_ALIASES.get(key, {}),
                  "newerEmoji": {f: f"{s} of AOSP android13-release" for f, s in newer.items()},
                  "fontsXml": "fonts.xml.txt", "unresolvedFiles": sorted(set(unresolved)),
                  "xmlFamilies": {k: sorted(v) for k, v in xml_names.items()}}))
PY
) || die "resolving the AOSP font files of $key failed"
  rm -rf "$tmp"
  extra=$(add_phone_fonts "$dir" "$key" "$extra") || die "adding the phone fonts of $ANDROID_EXTRA to $key failed"
  extra=$(subset_phone_emoji "$dir" "$key" "$extra") || die "subsetting the phone emoji face of $key failed"
  write_manifest "$dir" "$key" "android.googlesource.com" "AOSP android$ver-release" \
    "AOSP font repositories (Apache 2.0, OFL); redistributable. Vendor fonts have no file here, except the phoneFiles of a source phone: never redistribute those" \
    "$extra"
}

# Vendor faces from a source phone. $ANDROID_EXTRA/<folder>/ holds fonts/ (the phone's
# /system/fonts), the phone's fonts.xml and a source.json that names the source. A store key
# takes the families of PHONE_FONTS only, so a family enters only where the engine widths of the
# phone file match the BrowserStack runs. A phone family replaces the measured alias of that name.
# Prints the manifest fields of $3 with the phone families added.
add_phone_fonts() {
  local dir=$1 key=$2 fields=$3
  python3 -I - "$dir" "$key" "$ANDROID_EXTRA" "$fields" <<'PY'
import json, shutil, subprocess, sys
import xml.etree.ElementTree as ET
from pathlib import Path

store, key, extra_root, fields = Path(sys.argv[1]), sys.argv[2], Path(sys.argv[3]), json.loads(sys.argv[4])

# Engine widths of the source phone files against the
# BrowserStack runs of the Samsung catalog phones.
# SEC (sec) and SEC-Kor (sec-roboto-light) draw the test strings at the 661.05 and
# 1229.16 px of the Galaxy S21 to S23; the S24 and S25 draw sec at 663.36 px, a newer SamsungOne.
# SECNum draws roboto-num3l and roboto-num3r of the M32 to S23. SamsungColorEmoji draws the probe
# emoji at the 56.35 px of every Samsung phone, except U+1FAE0 on the M32 to S22 (subset_phone_emoji), and
# U+1F600 with 909 inked pixels, within 2 % of the 908 of the M32 to S22, 3.4 % below
# the 941 of the S24 and S25.
EMOJI = "SamsungColorEmoji.ttf"
PHONE_FONTS = {
    "samsung-oneui5-android13": {
        "android-11": ["sec-roboto-light", "roboto-num3L", "roboto-num3R", EMOJI],
        "android-12": ["sec", "sec-roboto-light", "roboto-num3L", "roboto-num3R", EMOJI],
        "android-13": ["sec", "sec-roboto-light", "roboto-num3L", "roboto-num3R", EMOJI],
        "android-14": [EMOJI],
        "android-15": [EMOJI],
    },
}


def phone_families(phone):
    """Each named family of the phone fonts.xml: its fonts as (file, weight)."""
    root = ET.parse(phone / "fonts.xml").getroot()
    return {fam.get("name").lower(): [((f.text or "").strip(), int(f.get("weight", "400"))) for f in fam.iter("font")]
            for fam in root.iter("family") if fam.get("name")}


def first_family(path):
    out = subprocess.run(["fc-scan", "--format", "%{family[0]}\n", str(path)], capture_output=True, text=True,
                         check=True).stdout.splitlines()
    return out[0] if out else ""


def regular_target(store, fonts):
    """None when every file of a family carries one fontconfig family, so the name can be a file
    family. Else the fontconfig family of the font nearest weight 400: sec-roboto-light holds
    SEC-Regular-Kor and SEC-Medium-Kor, two families, and the engine would try the first file."""
    families = {first_family(store / fname) for fname, _ in fonts}
    if len(families) == 1:
        return None
    return first_family(store / min(fonts, key=lambda font: abs(font[1] - 400))[0])


xml_families, added = fields.setdefault("xmlFamilies", {}), []
for folder, plan in PHONE_FONTS.items():
    phone = extra_root / folder
    if key not in plan or not phone.is_dir():
        continue
    meta = json.loads((phone / "source.json").read_text())
    named = phone_families(phone)
    for item in plan[key]:
        fonts = [(item, 400)] if item == EMOJI else named.get(item.lower())
        if not fonts:
            sys.exit(f"{phone}/fonts.xml has no family {item}")
        if item != EMOJI:
            for names in xml_families.values():
                names[:] = [n for n in names if n.lower() != item.lower()]
            fields["aliases"] = {k: v for k, v in fields["aliases"].items() if k.lower() != item.lower()}
        for fname in dict.fromkeys(f for f, _ in fonts):
            if fname not in {a["file"] for a in added}:
                if (store / fname).exists():
                    sys.exit(f"{fname} of {phone} is already in the store")
                shutil.copyfile(phone / "fonts" / fname, store / fname)
                added.append({"file": fname, "source": meta["source"]})
        if item == EMOJI:
            continue
        target = regular_target(store, fonts)
        if target:
            fields["aliases"][item] = target
            continue
        for fname, _ in fonts:
            xml_families.setdefault(fname, []).append(item)
print(json.dumps({**fields, "phoneFiles": added}))
PY
}

# The Galaxy M32 (One UI 3, android-11) and the Galaxy S21 and S22 (One UI 4, android-12) draw
# U+1FAE0 (Emoji 14.0) at the 59.89 px of Noto Color Emoji in their BrowserStack runs: their Samsung
# face lacks it. On those keys the source phone face loses every emoji of Emoji 14.0 and later. Prints the
# manifest fields of $3 with phoneEmojiSubset added.
subset_phone_emoji() {
  local dir=$1 key=$2 fields=$3 face=$1/SamsungColorEmoji.ttf tmp dropped
  if [[ ! $key =~ ^android-1[12]$ ]] || [ ! -f "$face" ]; then
    printf '%s\n' "$fields"
    return
  fi
  tmp=$(mktemp -d)
  curl -fsS -o "$tmp/emoji-test.txt" "$EMOJI_TEST_URL" || die "downloading $EMOJI_TEST_URL failed"
  echo "$EMOJI_TEST_SHA256  $tmp/emoji-test.txt" | sha256sum -c --quiet - || die "$EMOJI_TEST_URL changed"
  dropped=$(uv run -q --no-project --with "fonttools==$FONTTOOLS_VERSION" python -I "$REPO/tools/subset_emoji_face.py" \
    "$face" "$tmp/emoji-test.txt" 14.0 "$tmp/subset.ttf") || die "subset_emoji_face.py failed on $face"
  mv "$tmp/subset.ttf" "$face"
  rm -rf "$tmp"
  python3 -I -c 'import json, sys
print(json.dumps({**json.loads(sys.argv[1]), "phoneEmojiSubset": {"file": "SamsungColorEmoji.ttf",
                  "emojiTest": sys.argv[3], **json.loads(sys.argv[2])}}))' "$fields" "$dropped" "$EMOJI_TEST_URL"
}

collect() {
  local key=$1 host=${2:-}
  case $key in
    windows-11) collect_windows "$key" "${host:-${WINDOWS_FONTS_HOST:?windows-11 needs <ssh-host> or WINDOWS_FONTS_HOST}}" ;;
    windows-10) link_from "$key" windows-11 "The windows-11 files; D6 hides the families that Windows 10 lacks" ;;
    macos-15) collect_macos "$key" "${host:-${MACOS_FONTS_HOST:?macos-15 needs <ssh-host> or MACOS_FONTS_HOST}}" ;;
    macos-1[234]) link_from "$key" macos-15 "The macos-15 files, collected on a newer macOS; D6 hides the families that this version lacks" ;;
    ubuntu-24.04) collect_ubuntu "$key" ;;
    android-1[1-6]) collect_android "$key" ;;
    *) usage ;;
  esac
}

SOURCE_LABEL=source-host
if [ "${1:-}" = --source-label ]; then
  [ $# -ge 3 ] || usage
  SOURCE_LABEL=$2
  shift 2
fi
[ $# -ge 1 ] || usage
command -v fc-scan > /dev/null || die "fc-scan is missing: install fontconfig"
HOST=${2:-}
if [ "$1" = all ]; then
  for k in $ALL_KEYS; do collect "$k" "$HOST"; done
else
  collect "$1" "$HOST"
fi
