#!/usr/bin/env bash
# Pack the TypeScript reader as the npm package @launchwrighthq/antidetect-lw-device-catalog
# (spec 2026-12-13-public-open-source D7). The workspace name @antidetect/device-catalog stays.
# npm and pnpm cannot rename a package in publishConfig, so this step writes the public manifest.
# It compiles src/ and contracts/src/deviceConfig.ts, the one module of @antidetect/contracts
# that the reader imports, to build/ with declarations. It copies data/ and README.md, packs
# the tarball into dist/npm/ and prints its path.
set -euo pipefail

pkg="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
root="$(cd -- "$pkg/../.." && pwd)"
tsc="$pkg/node_modules/.bin/tsc"
[ -x "$tsc" ] || { echo "npm-pack: $tsc is missing: run pnpm install" >&2; exit 1; }

out="$pkg/dist/npm"
stage="$out/stage"
rm -rf "$stage"
mkdir -p "$stage/src/contracts"
cp "$pkg"/src/*.ts "$stage/src/"
cp "$root/contracts/src/deviceConfig.ts" "$stage/src/contracts/deviceConfig.ts"
sed -i 's#from "@antidetect/contracts"#from "./contracts/deviceConfig.ts"#' "$stage"/src/*.ts
if grep -rq 'from "@antidetect/' "$stage/src"; then
  echo "npm-pack: src/ imports a workspace package other than contracts/src/deviceConfig.ts" >&2
  exit 1
fi
cp -r "$pkg/data" "$stage/data"
cp "$pkg/README.md" "$stage/README.md"

cat > "$stage/tsconfig.json" <<'JSON'
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "rewriteRelativeImportExtensions": true,
    "lib": ["ES2022"],
    "types": ["node"],
    "strict": true,
    "skipLibCheck": true,
    "declaration": true,
    "rootDir": "src",
    "outDir": "build"
  },
  "include": ["src/**/*.ts"]
}
JSON
"$tsc" -p "$stage/tsconfig.json"
rm -rf "$stage/src" "$stage/tsconfig.json"

node --input-type=module - "$pkg/package.json" "$stage/package.json" <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
const [source, target] = process.argv.slice(2);
const { version, description } = JSON.parse(readFileSync(source, "utf8"));
const manifest = {
  name: "@launchwrighthq/antidetect-lw-device-catalog",
  version,
  description,
  license: "MIT",
  type: "module",
  engines: { node: ">=22" },
  repository: {
    type: "git",
    url: "git+https://github.com/launchwrighthq/antidetect-lw.git",
    directory: "packages/device-catalog",
  },
  exports: { ".": { types: "./build/index.d.ts", default: "./build/index.js" } },
  files: ["build", "data", "README.md"],
};
writeFileSync(target, `${JSON.stringify(manifest, null, 2)}\n`);
JS

tarball="$(cd "$stage" && npm pack --silent --pack-destination "$out")"
echo "$out/$tarball"
