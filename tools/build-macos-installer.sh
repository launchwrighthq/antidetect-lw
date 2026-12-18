#!/bin/bash
# Build the one-file macOS installer antidetect-lw-<version>-<sha7>-mac-arm64.run
# (one-file-installer spec 2.7). It runs on a Mac with Apple silicon, in a git checkout.
#
#   build-macos-installer.sh --shell-app <Antidetect LW.app> [--engine-version <version|latest>]
#                            [--engine-assets <dir>] [--fonts-commit <commit>] [--out <dir>]
#
# --engine-assets takes the engine release files from a folder in place of a download.
#
# The payload holds Node 22 (pinned in tools/installer/macos/node.sha256), the core deployed with
# its production dependencies, the built UI, one published engine, the font store of the pinned
# fonts commit (engine/fonts/STORE_COMMIT) and the window app of `cargo tauri build --bundles app`.
# The fonts come from the release fonts-<commit>, else from the git branch fonts
# (tools/font-store.py fetch).
# The script stays inside what bash 3.2 and the BSD tools of macOS accept.
set -euo pipefail

usage="usage: build-macos-installer.sh --shell-app <app> [--engine-version <v|latest>] [--engine-assets <dir>] [--fonts-commit <c>] [--out <dir>]"
repo_root="$(cd "$(dirname "$0")/.." && pwd)"
shell_app=""
engine_version=latest
engine_assets=""
fonts_commit="$(tr -d '[:space:]' < "$repo_root/engine/fonts/STORE_COMMIT")"
out_dir="$repo_root/dist-installer"
while [ $# -gt 0 ]; do
  case "$1" in
    --shell-app) shell_app="${2:?$usage}"; shift 2 ;;
    --engine-version) engine_version="${2:?$usage}"; shift 2 ;;
    --engine-assets) engine_assets="${2:?$usage}"; shift 2 ;;
    --fonts-commit) fonts_commit="${2:?$usage}"; shift 2 ;;
    --out) out_dir="${2:?$usage}"; shift 2 ;;
    *) echo "build-macos-installer: unknown argument $1" >&2; echo "$usage" >&2; exit 1 ;;
  esac
done
[ "$(uname -s)-$(uname -m)" = Darwin-arm64 ] || { echo "build-macos-installer: run this on macOS arm64" >&2; exit 1; }
[ -x "$shell_app/Contents/MacOS/antidetect-lw-shell" ] || {
  echo "build-macos-installer: no window app at '$shell_app'" >&2
  exit 1
}
shell_app="$(cd "$shell_app" && pwd)"
mkdir -p "$out_dir"
out_dir="$(cd "$out_dir" && pwd)"

app_version="$(node -p 'require(process.argv[1]).version' "$repo_root/app/shell/src-tauri/tauri.conf.json")"
sha7="$(git -C "$repo_root" rev-parse --short=7 HEAD)"
name="antidetect-lw-$app_version-$sha7-mac-arm64.run"
work="$(mktemp -d "${TMPDIR:-/tmp}/antidetect-installer.XXXXXX")"
trap 'rm -rf "$work"' EXIT
payload="$work/antidetect-lw"
mkdir -p "$payload/node/bin" "$payload/shell" "$payload/engines"

# Node, from nodejs.org, checked against the pinned sha256.
node_sums="$repo_root/tools/installer/macos/node.sha256"
node_tarball="$(awk '{print $2}' "$node_sums")"
node_dir="${node_tarball%.tar.xz}"
node_version="$(echo "$node_tarball" | sed -E 's/^node-(v[0-9.]+)-.*/\1/')"
cache="$HOME/Library/Caches/antidetect-installer"
mkdir -p "$cache"
if ! (cd "$cache" && shasum -a 256 -c "$node_sums" >/dev/null 2>&1); then
  curl -fsSL -o "$cache/$node_tarball" "https://nodejs.org/dist/$node_version/$node_tarball"
  (cd "$cache" && shasum -a 256 -c "$node_sums" >/dev/null)
fi
tar -xJf "$cache/$node_tarball" -C "$work" "$node_dir/bin/node" "$node_dir/LICENSE"
mv "$work/$node_dir/bin/node" "$payload/node/bin/node"
mv "$work/$node_dir/LICENSE" "$payload/node/LICENSE"

(cd "$repo_root" && pnpm --filter @antidetect/ui build | tail -n 2)
cp -R "$repo_root/app/ui/dist" "$payload/ui"
echo "build-macos-installer: UI built"

bash "$repo_root/tools/installer/deploy-core.sh" "$payload/core"
echo "build-macos-installer: core deployed"

if [ -n "$engine_assets" ]; then
  ANTIDETECT_ENGINE_DIR="$payload/engines" bash "$repo_root/tools/engine-install.sh" "$engine_version" \
    --target mac-arm64 --port 0 --assets-dir "$engine_assets"
else
  ANTIDETECT_ENGINE_DIR="$payload/engines" bash "$repo_root/tools/engine-install.sh" "$engine_version" \
    --target mac-arm64 --port 0
fi
engine=""
for dir in "$payload/engines"/[0-9]*/; do
  [ -d "$dir" ] && engine="$(basename "$dir")"
done
[ -n "$engine" ] || { echo "build-macos-installer: engine-install left no engine folder" >&2; exit 1; }

python3 "$repo_root/tools/font-store.py" fetch "$fonts_commit" "$payload/fonts"

cp -R "$shell_app" "$payload/shell/Antidetect LW.app"
cp "$repo_root/tools/installer/macos/install.sh" "$repo_root/tools/installer/macos/uninstall.sh" "$payload/"
chmod +x "$payload/install.sh" "$payload/uninstall.sh"
echo "$app_version-$sha7 engine $engine fonts ${fonts_commit:0:12}" > "$payload/VERSION"

run="$out_dir/$name"
cp "$repo_root/tools/installer/macos/header.sh" "$run"
# COPYFILE_DISABLE keeps the AppleDouble ._ files of extended attributes out of the tar.
COPYFILE_DISABLE=1 tar -C "$work" -cf - antidetect-lw | gzip -6 >> "$run"
chmod +x "$run"
size=$(stat -f %z "$run")
if [ "$size" -ge 2147483648 ]; then
  echo "build-macos-installer: $name is $size bytes, over the 2 GiB limit of a release file" >&2
  exit 1
fi
(cd "$out_dir" && shasum -a 256 "$name" > SHA256SUMS)
echo "build-macos-installer: $run ($size bytes), $(cat "$payload/VERSION")"
