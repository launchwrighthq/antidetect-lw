#!/usr/bin/env bash
# Build the server image of the core daemon (server-no-gpu spec 2.4, R10). It
# stages the pinned Linux engine, then builds app/core/deploy/Dockerfile with the
# engine and the font store as named build contexts. It tags the image by the
# engine version and prints the image digest and size. The Windows and macOS
# fonts carry vendor licenses (public open-source spec 3.5).
#
#   build-core-image.sh --engine-version <version|latest>   # from the engine store release
#   build-core-image.sh --engine-dir <out/linux-x64>        # from a local component build
#
# Options:
#   --tag <name>      image tag, default ghcr.io/launchwrighthq/antidetect-lw-daemon:<engine-version>
#   --target <t>      engine target, default linux-x64
#   --repo <owner/r>  engine and fonts release repository (ANTIDETECT_ENGINE_REPO),
#                     default launchwrighthq/antidetect-lw
#   --font-store <d>  font store, default ANTIDETECT_FONT_STORE, else the release
#                     fonts-<commit> of engine/fonts/STORE_COMMIT, else the git branch
#                     fonts (tools/font-store.py fetch)
set -euo pipefail

usage="usage: build-core-image.sh (--engine-version <v|latest> | --engine-dir <dir>) [--tag <name>] [--target <t>] [--repo <owner/repo>] [--font-store <dir>]"
repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
engine_version=""
engine_dir=""
tag=""
target="linux-x64"
engine_repo="${ANTIDETECT_ENGINE_REPO:-launchwrighthq/antidetect-lw}"
font_store="${ANTIDETECT_FONT_STORE:-}"
fonts_tmp=""
while [ $# -gt 0 ]; do
  case "$1" in
    --engine-version) engine_version="${2:?$usage}"; shift 2 ;;
    --engine-dir) engine_dir="${2:?$usage}"; shift 2 ;;
    --tag) tag="${2:?$usage}"; shift 2 ;;
    --target) target="${2:?$usage}"; shift 2 ;;
    --repo) engine_repo="${2:?$usage}"; shift 2 ;;
    --font-store) font_store="${2:?$usage}"; shift 2 ;;
    *) echo "build-core-image: unknown argument: $1" >&2; echo "$usage" >&2; exit 1 ;;
  esac
done
if [ -z "$engine_version" ] && [ -z "$engine_dir" ]; then
  echo "build-core-image: pass --engine-version or --engine-dir" >&2
  echo "$usage" >&2
  exit 1
fi

trap 'rm -rf "$fonts_tmp"' EXIT
if [ -z "$font_store" ]; then
  fonts_tmp="$(mktemp -d)"
  font_store="$fonts_tmp/fonts"
  ANTIDETECT_ENGINE_REPO="$engine_repo" python3 "$repo_root/tools/font-store.py" fetch \
    "$(tr -d '[:space:]' < "$repo_root/engine/fonts/STORE_COMMIT")" "$font_store"
fi

# Every OS folder of the store needs its manifest.json, or the core refuses it.
font_keys=()
for dir in "$font_store"/*/; do
  [ -d "$dir" ] || continue
  key="$(basename "$dir")"
  if [ ! -f "$dir/manifest.json" ]; then
    echo "build-core-image: font store folder $dir has no manifest.json; run tools/collect-os-fonts.sh $key" >&2
    exit 1
  fi
  font_keys+=("$key")
done
if [ "${#font_keys[@]}" -eq 0 ]; then
  echo "build-core-image: no OS folder in the font store $font_store; run tools/collect-os-fonts.sh all, or pass --font-store" >&2
  exit 1
fi
echo "build-core-image: font store $font_store ($(du -sh "$font_store" | cut -f1)): ${font_keys[*]}"

stage="$(mktemp -d)"
trap 'rm -rf "$stage" "$fonts_tmp"' EXIT

if [ -n "$engine_dir" ]; then
  # A local component build. Stage the runtime files only (the installer's
  # exclude list), then write an engine.json the store accepts.
  if [ ! -x "$engine_dir/chrome" ]; then
    echo "build-core-image: no chrome binary in $engine_dir" >&2
    exit 1
  fi
  version="$("$engine_dir/chrome" --version | grep -oE '[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+' | head -n1)"
  if [ -z "$version" ]; then
    echo "build-core-image: $engine_dir/chrome --version printed no Chrome version" >&2
    exit 1
  fi
  dest="$stage/$version"
  mkdir -p "$dest"
  rsync -a \
    --exclude=obj/ --exclude=gen/ --exclude='*.ninja' --exclude='*.ninja_*' \
    --exclude='siso*' --exclude='.siso*' --exclude='*.TOC' --exclude='*.d' \
    --exclude='*.stamp' --exclude='args.gn' --exclude='.ninja_deps' --exclude='.ninja_log' \
    "$engine_dir/" "$dest/"
  sha="$(sha256sum "$dest/chrome" | awk '{print $1}')"
  major="${version%%.*}"
  today="$(date -u +%F)"
  next="$(date -u -d '+30 days' +%F)"
  printf '{"version":"%s","major":%s,"target":"%s","binary":"chrome","sha256":"%s","commit":"local-build","stableDate":"%s","nextStableDate":"%s","checks":{}}\n' \
    "$version" "$major" "$target" "$sha" "$today" "$next" > "$dest/engine.json"
  echo "build-core-image: staged local engine $version from $engine_dir"
else
  # A published engine. engine-install.sh downloads and verifies it into the
  # staging store, with the release engine.json beside the binary.
  echo "build-core-image: installing engine $engine_version ($target) from $engine_repo"
  ANTIDETECT_ENGINE_REPO="$engine_repo" ANTIDETECT_ENGINE_DIR="$stage" \
    bash "$repo_root/tools/engine-install.sh" "$engine_version" --target "$target" --port 0
  version="$(ls "$stage" | grep -E '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -n1)"
  if [ -z "$version" ]; then
    echo "build-core-image: engine-install produced no version folder in $stage" >&2
    exit 1
  fi
fi

tag="${tag:-ghcr.io/launchwrighthq/antidetect-lw-daemon:$version}"
echo "build-core-image: building $tag"
docker build \
  -f "$repo_root/app/core/deploy/Dockerfile" \
  --build-context "engine=$stage" \
  --build-context "fonts=$font_store" \
  --build-arg "ENGINE_VERSION=$version" \
  -t "$tag" \
  "$repo_root"

digest="$(docker image inspect "$tag" --format '{{.Id}}')"
size_bytes="$(docker image inspect "$tag" --format '{{.Size}}')"
size_h="$(docker image ls "$tag" --format '{{.Size}}')"
echo "build-core-image: built $tag"
echo "build-core-image: engine version $version"
echo "build-core-image: digest $digest"
echo "build-core-image: size $size_h ($size_bytes bytes)"
