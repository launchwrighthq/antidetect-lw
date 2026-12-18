#!/usr/bin/env bash
# Build the device catalog wheel from one known commit (spec D9, section 2.9).
# It refuses a dirty tree, a version mismatch between package.json and
# pyproject.toml, and a HEAD without the tag device-catalog-v<version>.
# It writes the wheel and SHA256SUMS into the vendoring layout
# packages/device-catalog/dist/antidetect-lw-device-catalog/<version>/. It never creates or pushes a tag.
set -euo pipefail

refuse() {
  echo "build-device-catalog-wheel: refused: $1" >&2
  exit 1
}

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
root="$(git -C "$here" rev-parse --show-toplevel)"
pkg="$root/packages/device-catalog"

if [ -n "$(git -C "$root" status --porcelain)" ]; then
  refuse "clean tree: git status --porcelain is not empty; commit or remove the changes"
fi

json_version="$(python3 -I -c 'import json, sys; print(json.load(open(sys.argv[1]))["version"])' \
  "$pkg/package.json")"
toml_version="$(python3 -I -c 'import sys, tomllib; print(tomllib.load(open(sys.argv[1], "rb"))["project"]["version"])' \
  "$pkg/pyproject.toml")"
if [ "$json_version" != "$toml_version" ]; then
  refuse "version match: package.json has $json_version, pyproject.toml has $toml_version"
fi

tag="device-catalog-v$json_version"
head="$(git -C "$root" rev-parse HEAD)"
tagged="$(git -C "$root" rev-parse -q --verify "refs/tags/$tag^{commit}" || true)"
if [ "$tagged" != "$head" ]; then
  refuse "release tag: $tag does not point at HEAD $head"
fi

dist="$pkg/dist/antidetect-lw-device-catalog/$json_version"
name="antidetect_lw_device_catalog-$json_version-py3-none-any.whl"
wheel="$dist/$name"
rm -f "$wheel" "$dist/SHA256SUMS"
uv build --wheel --no-create-gitignore --out-dir "$dist" "$pkg" >&2
if [ ! -f "$wheel" ]; then
  echo "build-device-catalog-wheel: uv build wrote no $wheel" >&2
  exit 1
fi
sum="$(sha256sum "$wheel" | cut -d' ' -f1)"
printf '%s  %s\n' "$sum" "$name" > "$dist/SHA256SUMS"
echo "$wheel"
echo "$sum"
