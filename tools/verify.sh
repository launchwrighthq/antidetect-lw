#!/bin/sh
# The test gate. It runs the TypeScript typecheck, every package test, the
# engine build script tests in engine/build/tests/, the Python lint and tests in
# data/, packages/device-catalog/, packages/antidetect-client-python/ and
# tools/leak-test/, and the client checks of packages/antidetect-client-node/.
# Any failure exits non-zero.
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ROOT"

echo "[verify] TypeScript typecheck"
pnpm -r --if-present typecheck

echo "[verify] package tests"
pnpm -r --if-present test

echo "[verify] engine build script tests (unittest)"
cd "$ROOT"
python3 -m unittest discover -s engine/build/tests -p 'test_*.py'

echo "[verify] Python lint (ruff)"
cd "$ROOT/data"
uv run ruff check .

echo "[verify] Python tests (pytest)"
uv run pytest

echo "[verify] device catalog Python lint (ruff)"
cd "$ROOT/packages/device-catalog"
uv run ruff check .

echo "[verify] device catalog Python tests (pytest)"
uv run pytest

echo "[verify] antidetect-client-python lint (ruff)"
cd "$ROOT/packages/antidetect-client-python"
uv run ruff check .

echo "[verify] antidetect-client-python tests (pytest, contract suite on FakeSession, tool coverage)"
uv run pytest

echo "[verify] antidetect-client-python wheel build and clean-venv install"
uv run pytest -m wheel

echo "[verify] antidetect-client-python contract suite on a daemon with the fake engine"
uv run pytest -m daemon

echo "[verify] antidetect-client-node tarball build and install in an empty project"
cd "$ROOT"
pnpm --filter ./packages/antidetect-client-node test:tarball

echo "[verify] antidetect-client-node contract suite on a daemon with the fake engine"
pnpm --filter ./packages/antidetect-client-node test:daemon

echo "[verify] client conformance: each scenario has one test in each client"
node tools/check-client-conformance.mjs --client all

echo "[verify] no file outside docs/specs/ names the old Python client folder or build script"
old=antidetect-client
if git grep --untracked -nE "packages/${old}([^-]|\$)|build-${old}-wheel" -- ':!docs/specs/'; then
  echo "[verify] the lines above name the old Python client folder or build script" >&2
  exit 1
fi

echo "[verify] leak-test (ruff, pytest)"
cd "$ROOT/tools/leak-test"
uv run ruff check .
uv run pytest

echo "[verify] all checks passed"
