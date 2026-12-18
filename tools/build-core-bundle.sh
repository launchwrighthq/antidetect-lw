#!/usr/bin/env bash
# Build the standalone core bundle antidetect-lw-core-<version>-<platform>.tar.gz (public
# open-source spec 2.6). It holds a pinned Node runtime, the core deployed with its production
# dependencies and the built UI. Run it on a host of the platform, so pnpm installs the native
# modules (better-sqlite3, esbuild) of that platform.
#
#   build-core-bundle.sh --platform <linux-x64|mac-arm64|windows-x64> [--version <v>] [--out <dir>] [--dry-run]
#
# --version defaults to the version of app/shell/src-tauri/tauri.conf.json. --dry-run checks the
# inputs, prints each step and writes nothing. <out>/SHA256SUMS gets one line per tarball, so
# several platforms can share one folder. bundle.json says how to start the core.
set -euo pipefail

usage="usage: build-core-bundle.sh --platform <linux-x64|mac-arm64|windows-x64> [--version <v>] [--out <dir>] [--dry-run]"
repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
platform=""
version=""
out_dir="$repo_root/dist-core"
dry_run=0
while [ $# -gt 0 ]; do
  case "$1" in
    --platform) platform="${2:?$usage}"; shift 2 ;;
    --version) version="${2:?$usage}"; shift 2 ;;
    --out) out_dir="${2:?$usage}"; shift 2 ;;
    --dry-run) dry_run=1; shift ;;
    *) echo "build-core-bundle: unknown argument $1" >&2; echo "$usage" >&2; exit 1 ;;
  esac
done

# The platform names follow the engine release targets. Each one has a Node pin of the installers.
case "$platform" in
  linux-x64) node_sums="$repo_root/tools/installer/node.sha256"; host_want="Linux-x86_64"; node_exe="node/bin/node" ;;
  mac-arm64) node_sums="$repo_root/tools/installer/macos/node.sha256"; host_want="Darwin-arm64"; node_exe="node/bin/node" ;;
  windows-x64) node_sums="$repo_root/tools/installer/windows/node.sha256"; host_want="Windows-x86_64"; node_exe="node/node.exe" ;;
  "") echo "build-core-bundle: pass --platform" >&2; echo "$usage" >&2; exit 1 ;;
  *) echo "build-core-bundle: unknown platform '$platform'; use linux-x64, mac-arm64 or windows-x64" >&2; exit 1 ;;
esac
[ -f "$node_sums" ] || { echo "build-core-bundle: the Node pin $node_sums is missing" >&2; exit 1; }
node_file="$(awk '{print $2}' "$node_sums")"
node_sha="$(awk '{print $1}' "$node_sums")"
node_version="$(echo "$node_file" | sed -E 's/^node-(v[0-9.]+)-.*/\1/')"
[[ "$node_sha" =~ ^[0-9a-f]{64}$ ]] || { echo "build-core-bundle: $node_sums holds no sha256" >&2; exit 1; }

if [ -z "$version" ]; then
  version="$(sed -n 's/^  "version": "\([^"]*\)",$/\1/p' "$repo_root/app/shell/src-tauri/tauri.conf.json" | head -n 1)"
fi
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.-][0-9A-Za-z.-]+)?$ ]] || {
  echo "build-core-bundle: version '$version' is not <major>.<minor>.<patch>; pass --version" >&2
  exit 1
}

name="antidetect-lw-core-$version-$platform"
tarball="$name.tar.gz"

host_os="$(uname -s)"
case "$host_os" in MINGW*|MSYS*|CYGWIN*) host_os=Windows ;; esac
host="$host_os-$(uname -m)"

if [ "$dry_run" = 1 ]; then
  echo "build-core-bundle: dry run, nothing is written"
  echo "  platform $platform, version $version, host $host"
  [ "$host" = "$host_want" ] || echo "  note: a real run needs a $host_want host"
  echo "  1. download https://nodejs.org/dist/$node_version/$node_file and check sha256 $node_sha"
  echo "  2. pnpm --filter @antidetect/ui build, copy app/ui/dist to $name/ui"
  echo "  3. tools/installer/deploy-core.sh $name/core --config.node-linker=hoisted"
  echo "  4. write $name/bundle.json"
  echo "  5. write $out_dir/$tarball and its line in $out_dir/SHA256SUMS"
  exit 0
fi

[ "$host" = "$host_want" ] || { echo "build-core-bundle: $platform needs a $host_want host; this host is $host" >&2; exit 1; }
tools="curl tar gzip pnpm node git"
for tool in $tools; do
  command -v "$tool" >/dev/null || { echo "build-core-bundle: $tool is not on PATH" >&2; exit 1; }
done
# Git Bash on the GitHub Windows runner has no unzip; that image ships 7-Zip as 7z.
case "$node_sums" in
  */windows/*)
    if command -v unzip >/dev/null; then unzip_node() { unzip -q -j "$1" "$3" "$4" -d "$2"; }
    elif command -v 7z >/dev/null; then unzip_node() { 7z e -y -bso0 -bsp0 -o"$2" "$1" "$3" "$4"; }
    else echo "build-core-bundle: neither unzip nor 7z is on PATH" >&2; exit 1
    fi
    ;;
esac
if command -v sha256sum >/dev/null; then sha256() { sha256sum "$1" | awk '{print $1}'; }
else sha256() { shasum -a 256 "$1" | awk '{print $1}'; }
fi

mkdir -p "$out_dir"
out_dir="$(cd "$out_dir" && pwd)"
work="$(mktemp -d "${TMPDIR:-/tmp}/antidetect-core-bundle.XXXXXX")"
trap 'rm -rf "$work"' EXIT
root="$work/$name"
mkdir -p "$root/node"

# 1. Node, from nodejs.org, checked against the pin.
cache="${XDG_CACHE_HOME:-$HOME/.cache}/antidetect-installer"
mkdir -p "$cache"
if [ ! -f "$cache/$node_file" ] || [ "$(sha256 "$cache/$node_file")" != "$node_sha" ]; then
  curl -fsSL -o "$cache/$node_file" "https://nodejs.org/dist/$node_version/$node_file"
fi
got="$(sha256 "$cache/$node_file")"
[ "$got" = "$node_sha" ] || { echo "build-core-bundle: $node_file has sha256 $got, $node_sums says $node_sha" >&2; exit 1; }
case "$node_file" in
  *.zip)
    node_dir="${node_file%.zip}"
    unzip_node "$cache/$node_file" "$root/node" "$node_dir/node.exe" "$node_dir/LICENSE"
    ;;
  *)
    node_dir="${node_file%.tar.xz}"
    mkdir -p "$root/node/bin"
    tar -xJf "$cache/$node_file" -C "$work" "$node_dir/bin/node" "$node_dir/LICENSE"
    mv "$work/$node_dir/bin/node" "$root/node/bin/node"
    mv "$work/$node_dir/LICENSE" "$root/node/LICENSE"
    ;;
esac
echo "build-core-bundle: Node $node_version for $platform"

# 2. The UI.
(cd "$repo_root" && pnpm --filter @antidetect/ui build | tail -n 2)
cp -R "$repo_root/app/ui/dist" "$root/ui"
echo "build-core-bundle: UI built"

# 3. The core. The hoisted linker writes a flat node_modules with no link, which every
# platform's tar extracts the same way.
bash "$repo_root/tools/installer/deploy-core.sh" "$root/core" --config.node-linker=hoisted
rm -rf "$root/core/node_modules/.bin"
[ -f "$root/core/node_modules/tsx/dist/cli.mjs" ] || { echo "build-core-bundle: the deployed core has no tsx" >&2; exit 1; }
links="$(find "$root" -type l | head -n 5)"
[ -z "$links" ] || { echo "build-core-bundle: the bundle holds links: $links" >&2; exit 1; }
echo "build-core-bundle: core deployed"

# 4. bundle.json tells a client how to start the core. "runtime", "cwd" and each "env" value are
# paths under the bundle root; "args" are relative to "cwd".
commit="$(git -C "$repo_root" rev-parse HEAD)"
cat > "$root/bundle.json" <<EOF
{
  "name": "antidetect-lw-core",
  "version": "$version",
  "platform": "$platform",
  "commit": "$commit",
  "node": "$node_version",
  "runtime": "$node_exe",
  "cwd": "core",
  "args": ["node_modules/tsx/dist/cli.mjs", "src/main.ts"],
  "env": {"ANTIDETECT_UI_DIR": "ui"}
}
EOF

# 5. The tarball and its SHA256SUMS line. COPYFILE_DISABLE keeps macOS AppleDouble files out.
COPYFILE_DISABLE=1 tar -C "$work" -cf - "$name" | gzip -6 > "$out_dir/$tarball"
size="$(wc -c < "$out_dir/$tarball" | tr -d ' ')"
if [ "$size" -ge 2147483648 ]; then
  echo "build-core-bundle: $tarball is $size bytes, over the 2 GiB limit of a release file" >&2
  exit 1
fi
sums="$out_dir/SHA256SUMS"
touch "$sums"
awk -v file="$tarball" '$2 != file' "$sums" > "$work/sums"
echo "$(sha256 "$out_dir/$tarball")  $tarball" >> "$work/sums"
sort -k 2 "$work/sums" > "$sums"
echo "build-core-bundle: $out_dir/$tarball ($size bytes)"
