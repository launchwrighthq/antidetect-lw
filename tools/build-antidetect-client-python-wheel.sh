#!/usr/bin/env bash
# Build the antidetect-lw wheel of packages/antidetect-client-python from one known commit
# (client-languages spec D2, 2.2). It refuses a dirty tree and a HEAD without the tag
# antidetect-lw-python-v<version>. It writes the wheel and SHA256SUMS into the vendoring layout
# packages/antidetect-client-python/dist/antidetect-lw/<version>/, then prints the wheel path
# and its sha256. It never creates or pushes a tag.
set -euo pipefail

refuse() {
  echo "build-antidetect-client-python-wheel: refused: $1" >&2
  exit 1
}

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
root="$(git -C "$here" rev-parse --show-toplevel)"
pkg="$root/packages/antidetect-client-python"

if [ -n "$(git -C "$root" status --porcelain)" ]; then
  refuse "clean tree: git status --porcelain is not empty; commit or remove the changes"
fi

read -r project version < <(python3 -I -c 'import sys, tomllib; p = tomllib.load(open(sys.argv[1], "rb"))["project"]; print(p["name"], p["version"])' \
  "$pkg/pyproject.toml")

dist="$pkg/dist/$project/$version"
tag="antidetect-lw-python-v$version"
head="$(git -C "$root" rev-parse HEAD)"
tagged="$(git -C "$root" rev-parse -q --verify "refs/tags/$tag^{commit}" || true)"
if [ "$tagged" != "$head" ]; then
  refuse "release tag: $tag does not point at HEAD $head"
fi

# A wheel file name spells the distribution name with underscores (PEP 427).
name="${project//-/_}-$version-py3-none-any.whl"
wheel="$dist/$name"
rm -f "$wheel" "$dist/SHA256SUMS"
uv build --wheel --no-create-gitignore --out-dir "$dist" "$pkg" >&2
if [ ! -f "$wheel" ]; then
  echo "build-antidetect-client-python-wheel: uv build wrote no $wheel" >&2
  exit 1
fi
sum="$(sha256sum "$wheel" | cut -d' ' -f1)"
printf '%s  %s\n' "$sum" "$name" > "$dist/SHA256SUMS"
echo "$wheel"
echo "$sum"
