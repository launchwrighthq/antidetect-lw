#!/usr/bin/env bash
# Build the one-file Linux installer antidetect-lw-<version>-<sha7>-linux-x64.run
# (one-file-installer spec 2.2 to 2.5).
#
#   build-linux-installer.sh --shell-appimage <file> [--engine-version <version|latest>]
#                            [--engine-assets <dir>] [--fonts-commit <commit>] [--out <dir>]
#
# --engine-assets takes the engine release files from a folder in place of a download.
#
# The payload holds Node 22 (pinned in tools/installer/node.sha256), the core deployed with its
# production dependencies, the built UI, one published engine, the font store of the pinned
# fonts commit (engine/fonts/STORE_COMMIT) and the shell AppImage. The fonts come from the
# release fonts-<commit>, else from the git branch fonts (tools/font-store.py fetch).
set -euo pipefail

usage="usage: build-linux-installer.sh --shell-appimage <file> [--engine-version <v|latest>] [--fonts-commit <c>] [--out <dir>]"
repo_root="$(cd "$(dirname "$0")/.." && pwd)"
appimage=""
engine_version=latest
engine_assets=()
fonts_commit="$(tr -d '[:space:]' < "$repo_root/engine/fonts/STORE_COMMIT")"
out_dir="$repo_root/dist-installer"
while [ $# -gt 0 ]; do
  case "$1" in
    --shell-appimage) appimage="${2:?$usage}"; shift 2 ;;
    --engine-version) engine_version="${2:?$usage}"; shift 2 ;;
    --engine-assets) engine_assets=(--assets-dir "${2:?$usage}"); shift 2 ;;
    --fonts-commit) fonts_commit="${2:?$usage}"; shift 2 ;;
    --out) out_dir="${2:?$usage}"; shift 2 ;;
    *) echo "build-linux-installer: unknown argument $1" >&2; echo "$usage" >&2; exit 1 ;;
  esac
done
[ -f "$appimage" ] || { echo "build-linux-installer: no shell AppImage at '$appimage'" >&2; exit 1; }
appimage="$(cd "$(dirname "$appimage")" && pwd)/$(basename "$appimage")"
mkdir -p "$out_dir"
out_dir="$(cd "$out_dir" && pwd)"

app_version="$(node -p 'require(process.argv[1]).version' "$repo_root/app/shell/src-tauri/tauri.conf.json")"
sha7="$(git -C "$repo_root" rev-parse --short=7 HEAD)"
name="antidetect-lw-$app_version-$sha7-linux-x64.run"
work="$(mktemp -d "${TMPDIR:-/tmp}/antidetect-installer.XXXXXX")"
trap 'rm -rf "$work"' EXIT
payload="$work/antidetect-lw"
mkdir -p "$payload/node/bin" "$payload/bin" "$payload/shell" "$payload/engines"

# Node, from nodejs.org, checked against the pinned sha256.
node_tarball="$(awk '{print $2}' "$repo_root/tools/installer/node.sha256")"
node_dir="${node_tarball%.tar.xz}"
node_version="$(echo "$node_tarball" | sed -E 's/^node-(v[0-9.]+)-.*/\1/')"
cache="${XDG_CACHE_HOME:-$HOME/.cache}/antidetect-installer"
mkdir -p "$cache"
if ! (cd "$cache" && sha256sum -c --quiet "$repo_root/tools/installer/node.sha256" >/dev/null 2>&1); then
  curl -fsSL -o "$cache/$node_tarball" "https://nodejs.org/dist/$node_version/$node_tarball"
  (cd "$cache" && sha256sum -c --quiet "$repo_root/tools/installer/node.sha256")
fi
tar -xJf "$cache/$node_tarball" -C "$work" "$node_dir/bin/node" "$node_dir/LICENSE"
mv "$work/$node_dir/bin/node" "$payload/node/bin/node"
mv "$work/$node_dir/LICENSE" "$payload/node/LICENSE"

(cd "$repo_root" && pnpm --filter @antidetect/ui build | tail -n 2)
cp -a "$repo_root/app/ui/dist" "$payload/ui"
echo "build-linux-installer: UI built"

bash "$repo_root/tools/installer/deploy-core.sh" "$payload/core"
echo "build-linux-installer: core deployed"

ANTIDETECT_ENGINE_DIR="$payload/engines" bash "$repo_root/tools/engine-install.sh" "$engine_version" --target linux-x64 --port 0 "${engine_assets[@]}"
engine="$(find "$payload/engines" -mindepth 1 -maxdepth 1 -type d -name '[0-9]*' -printf '%f\n' | sort -V | tail -n 1)"
[ -n "$engine" ] || { echo "build-linux-installer: engine-install left no engine folder" >&2; exit 1; }

python3 "$repo_root/tools/font-store.py" fetch "$fonts_commit" "$payload/fonts"

cp "$appimage" "$payload/shell/"
cp "$repo_root/tools/installer/linux/install.sh" "$repo_root/tools/installer/linux/uninstall.sh" "$payload/"
chmod +x "$payload/install.sh" "$payload/uninstall.sh" "$payload/shell/"*.AppImage
echo "$app_version-$sha7 engine $engine fonts ${fonts_commit:0:12}" > "$payload/VERSION"

run="$out_dir/$name"
cp "$repo_root/tools/installer/linux/header.sh" "$run"
if command -v pigz >/dev/null; then gz=pigz; else gz=gzip; fi
tar -C "$work" -cf - antidetect-lw | "$gz" -6 >> "$run"
chmod +x "$run"
size=$(stat -c %s "$run")
if [ "$size" -ge 2147483648 ]; then
  echo "build-linux-installer: $name is $size bytes, over the 2 GiB limit of a release file" >&2
  exit 1
fi
(cd "$out_dir" && sha256sum "$name" > SHA256SUMS)
echo "build-linux-installer: $run ($size bytes), $(cat "$payload/VERSION")"
