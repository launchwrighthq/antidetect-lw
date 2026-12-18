#!/usr/bin/env bash
# Build the one-file Windows installer antidetect-lw-<version>-<sha7>-windows-x64-setup.exe
# (one-file-installer spec 2.8). It runs on Linux and needs makensis, 7z, unzip, pnpm and node.
#
#   build-windows-installer.sh --shell-setup <file> [--engine-version <version|latest>]
#                              [--engine-assets <dir>] [--fonts-commit <commit>] [--out <dir>]
#
# --shell-setup is the NSIS setup of the window from `cargo tauri build` on Windows.
# --engine-assets takes the engine release files from a folder in place of a download.
# The fonts come from the release fonts-<commit>, else from the git branch fonts
# (tools/font-store.py fetch).
set -euo pipefail

usage="usage: build-windows-installer.sh --shell-setup <file> [--engine-version <v|latest>] [--engine-assets <dir>] [--fonts-commit <c>] [--out <dir>]"
repo_root="$(cd "$(dirname "$0")/.." && pwd)"
files="$repo_root/tools/installer/windows"
shell_setup=""
engine_version=latest
engine_assets=()
fonts_commit="$(tr -d '[:space:]' < "$repo_root/engine/fonts/STORE_COMMIT")"
out_dir="$repo_root/dist-installer"
while [ $# -gt 0 ]; do
  case "$1" in
    --shell-setup) shell_setup="${2:?$usage}"; shift 2 ;;
    --engine-version) engine_version="${2:?$usage}"; shift 2 ;;
    --engine-assets) engine_assets=(--assets-dir "${2:?$usage}"); shift 2 ;;
    --fonts-commit) fonts_commit="${2:?$usage}"; shift 2 ;;
    --out) out_dir="${2:?$usage}"; shift 2 ;;
    *) echo "build-windows-installer: unknown argument $1" >&2; echo "$usage" >&2; exit 1 ;;
  esac
done
[ -f "$shell_setup" ] || { echo "build-windows-installer: no window setup at '$shell_setup'" >&2; exit 1; }
for tool in makensis 7z unzip pnpm node; do
  command -v "$tool" >/dev/null || { echo "build-windows-installer: $tool is not on PATH" >&2; exit 1; }
done
mkdir -p "$out_dir"
out_dir="$(cd "$out_dir" && pwd)"

app_version="$(node -p 'require(process.argv[1]).version' "$repo_root/app/shell/src-tauri/tauri.conf.json")"
sha7="$(git -C "$repo_root" rev-parse --short=7 HEAD)"
name="antidetect-lw-$app_version-$sha7-windows-x64-setup.exe"
work="$(mktemp -d "${TMPDIR:-/tmp}/antidetect-installer.XXXXXX")"
trap 'rm -rf "$work"' EXIT
payload="$work/payload"
mkdir -p "$payload/node" "$payload/shell" "$payload/engines"

# Node, from nodejs.org, checked against the pinned sha256.
node_zip="$(awk '{print $2}' "$files/node.sha256")"
node_dir="${node_zip%.zip}"
node_version="$(echo "$node_zip" | sed -E 's/^node-(v[0-9.]+)-.*/\1/')"
cache="${XDG_CACHE_HOME:-$HOME/.cache}/antidetect-installer"
mkdir -p "$cache"
if ! (cd "$cache" && sha256sum -c --quiet "$files/node.sha256" >/dev/null 2>&1); then
  curl -fsSL -o "$cache/$node_zip" "https://nodejs.org/dist/$node_version/$node_zip"
  (cd "$cache" && sha256sum -c --quiet "$files/node.sha256")
fi
unzip -q -j "$cache/$node_zip" "$node_dir/node.exe" "$node_dir/LICENSE" -d "$payload/node"

(cd "$repo_root" && pnpm --filter @antidetect/ui build | tail -n 2)
cp -a "$repo_root/app/ui/dist" "$payload/ui"
echo "build-windows-installer: UI built"

# The hoisted linker writes a flat node_modules with no link, which NSIS can carry.
bash "$repo_root/tools/installer/deploy-core.sh" "$payload/core" --config.node-linker=hoisted
modules="$payload/core/node_modules"
rm -rf "$modules/.bin"
find "$modules/better-sqlite3/prebuilds" -name '*.node' ! -name 'win32-x64.node' -delete
[ -f "$modules/better-sqlite3/prebuilds/win32-x64.node" ] || { echo "build-windows-installer: better-sqlite3 ships no win32-x64 binary" >&2; exit 1; }

# pnpm installs the esbuild binary of the build host only. tsx needs the Windows one, at the
# version of the deployed esbuild and with the integrity that pnpm-lock.yaml records.
esbuild_version="$(node -p 'require(process.argv[1]).version' "$modules/esbuild/package.json")"
esbuild_integrity="$(awk -v key="  '@esbuild/win32-x64@$esbuild_version':" '$0 == key { getline; print; exit }' "$repo_root/pnpm-lock.yaml" | sed -E 's/.*integrity: sha512-([^}]+)\}.*/\1/')"
[ -n "$esbuild_integrity" ] || { echo "build-windows-installer: pnpm-lock.yaml has no @esbuild/win32-x64@$esbuild_version" >&2; exit 1; }
curl -fsSL -o "$work/esbuild.tgz" "https://registry.npmjs.org/@esbuild/win32-x64/-/win32-x64-$esbuild_version.tgz"
esbuild_actual="$(openssl dgst -sha512 -binary "$work/esbuild.tgz" | base64 -w 0)"
if [ "$esbuild_actual" != "$esbuild_integrity" ]; then
  echo "build-windows-installer: @esbuild/win32-x64@$esbuild_version has sha512 $esbuild_actual, pnpm-lock.yaml says $esbuild_integrity" >&2
  exit 1
fi
rm -rf "$modules/@esbuild"
mkdir -p "$modules/@esbuild/win32-x64"
tar -xzf "$work/esbuild.tgz" -C "$modules/@esbuild/win32-x64" --strip-components=1
links="$(find "$payload" -type l | head -n 5)"
[ -z "$links" ] || { echo "build-windows-installer: the payload holds links, which NSIS cannot carry: $links" >&2; exit 1; }
echo "build-windows-installer: core deployed for win32-x64"

ANTIDETECT_ENGINE_DIR="$payload/engines" bash "$repo_root/tools/engine-install.sh" "$engine_version" --target windows-x64 --port 0 "${engine_assets[@]}"
engine="$(find "$payload/engines" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*' -printf '%f\n' | sort -V | tail -n 1)"
[ -n "$engine" ] || { echo "build-windows-installer: engine-install left no engine folder" >&2; exit 1; }

(cd "$repo_root" && python3 tools/font-store.py fetch "$fonts_commit" "$payload/fonts")
python3 "$files/font_links.py" "$payload/fonts" "$payload/fonts.links"

7z e -y -bso0 -o"$payload/shell" "$shell_setup" antidetect-lw-shell.exe
[ -f "$payload/shell/antidetect-lw-shell.exe" ] || { echo "build-windows-installer: $shell_setup holds no antidetect-lw-shell.exe" >&2; exit 1; }
echo "$app_version-$sha7 engine $engine fonts ${fonts_commit:0:12}" > "$payload/VERSION"

icon="$repo_root/app/shell/src-tauri/icons/icon.ico"
(cd "$files" && makensis -V2 -DOUT="$payload/antidetect-lw.exe" -DICON="$icon" launcher.nsi)
setup="$out_dir/$name"
# makensis reads a file name in the encoding of the locale. 12 macOS font names are Japanese.
(cd "$files" && LC_ALL=C.UTF-8 makensis -V2 -DPAYLOAD="$payload" -DOUT="$setup" -DICON="$icon" -DVERSION="$app_version-$sha7" installer.nsi)
size=$(stat -c %s "$setup")
if [ "$size" -ge 2147483648 ]; then
  echo "build-windows-installer: $name is $size bytes, over the 2 GiB limit of a release file" >&2
  exit 1
fi
(cd "$out_dir" && sha256sum "$name" > SHA256SUMS)
echo "build-windows-installer: $setup ($size bytes), $(cat "$payload/VERSION")"
