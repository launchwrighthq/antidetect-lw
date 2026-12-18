#!/usr/bin/env bash
# Build the @launchwrighthq/antidetect-lw tarball of packages/antidetect-client-node from one
# known commit (client-languages spec D9, 2.7). It refuses a dirty tree and a HEAD without the
# tag antidetect-lw-node-v<version>. It compiles with tsc, packs with pnpm pack, and writes the
# tarball and SHA256SUMS into the vendoring layout
# packages/antidetect-client-node/dist/launchwrighthq-antidetect-lw/<version>/, then prints the
# tarball path and its sha256. It never creates or pushes a tag.
set -euo pipefail

refuse() {
  echo "build-antidetect-client-node-tarball: refused: $1" >&2
  exit 1
}

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
root="$(git -C "$here" rev-parse --show-toplevel)"
pkg="$root/packages/antidetect-client-node"

if [ -n "$(git -C "$root" status --porcelain)" ]; then
  refuse "clean tree: git status --porcelain is not empty; commit or remove the changes"
fi

read -r project version < <(node -e 'const p = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); console.log(p.name, p.version)' \
  "$pkg/package.json")

# pnpm pack names the file of @scope/name as scope-name-<version>.tgz, and the folder
# takes the same scope-name.
stem="${project#@}"
dist="$pkg/dist/${stem//\//-}/$version"
tag="antidetect-lw-node-v$version"
head="$(git -C "$root" rev-parse HEAD)"
tagged="$(git -C "$root" rev-parse -q --verify "refs/tags/$tag^{commit}" || true)"
if [ "$tagged" != "$head" ]; then
  refuse "release tag: $tag does not point at HEAD $head"
fi

name="${stem//\//-}-$version.tgz"
tarball="$dist/$name"
mkdir -p "$dist"
rm -f "$tarball" "$dist/SHA256SUMS"
rm -rf "${pkg:?}/build"
"$pkg/node_modules/.bin/tsc" -p "$pkg/tsconfig.build.json" >&2
pnpm --dir "$pkg" pack --pack-destination "$dist" >&2
if [ ! -f "$tarball" ]; then
  echo "build-antidetect-client-node-tarball: pnpm pack wrote no $tarball" >&2
  exit 1
fi

# The tarball holds build/, package.json, README.md and LICENSE, no source map, and no
# dependency.
entries="$(tar -tzf "$tarball")"
stray="$(grep -Ev '^package/(build/.+|package\.json|README\.md|LICENSE)$' <<<"$entries" || true)"
maps="$(grep -E '\.map$' <<<"$entries" || true)"
if [ -n "$stray$maps" ]; then
  rm -f "$tarball"
  refuse "tarball content: unexpected entries: $stray $maps"
fi
for required in package/README.md package/build/index.js package/build/index.d.ts; do
  if ! grep -qx "$required" <<<"$entries"; then
    rm -f "$tarball"
    refuse "tarball content: $required is missing"
  fi
done
dependencies="$(tar -xzOf "$tarball" package/package.json \
  | node -e 'let t = ""; process.stdin.on("data", (c) => (t += c)).on("end", () => console.log(Object.keys(JSON.parse(t).dependencies ?? {}).length))')"
if [ "$dependencies" != "0" ]; then
  rm -f "$tarball"
  refuse "tarball dependencies: package.json names $dependencies runtime dependencies"
fi

sum="$(sha256sum "$tarball" | cut -d' ' -f1)"
printf '%s  %s\n' "$sum" "$name" > "$dist/SHA256SUMS"
echo "$tarball"
echo "$sum"
