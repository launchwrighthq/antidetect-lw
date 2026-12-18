#!/usr/bin/env bash
# Deploy @antidetect/core with its production dependencies into a folder of an installer payload.
#
#   deploy-core.sh <target dir> [pnpm option]...
#
# A pnpm option goes to the deploy, such as --config.node-linker=hoisted for a flat node_modules.
# tsx runs the core (package.json start), so it moves to the dependencies first, as
# app/core/deploy/Dockerfile does. The trap restores package.json.
set -euo pipefail
target="${1:?usage: deploy-core.sh <target dir> [pnpm option]...}"
shift
repo_root="$(cd "$(dirname "$0")/../.." && pwd)"
core_json="$repo_root/app/core/package.json"
saved="$(mktemp)"
cp "$core_json" "$saved"
trap 'cp "$saved" "$core_json"; rm -f "$saved"' EXIT
node -e 'const f=process.argv[1],fs=require("fs"),p=JSON.parse(fs.readFileSync(f));p.dependencies.tsx=p.devDependencies.tsx;delete p.devDependencies;fs.writeFileSync(f,JSON.stringify(p,null,2))' "$core_json"
(cd "$repo_root" && pnpm --filter @antidetect/core --prod --config.frozen-lockfile=false "$@" deploy --legacy "$target" >/dev/null)
cp "$saved" "$core_json"
# The deploy marks the workspace production-only; the next pnpm run would refuse it.
(cd "$repo_root" && pnpm install --frozen-lockfile >/dev/null)
