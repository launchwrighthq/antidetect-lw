#!/usr/bin/env bash
# Generate the build directory for one target. It copies args/<target>.gn to
# $CHROMIUM_SRC/out/<target>/args.gn and runs gn gen. Pass the target name.
#
#   gn-gen.sh linux-x64
#
# Input:
#   CHROMIUM_SRC   the patched src/ checkout (required)
#   ANTIDETECT_OUT_DIR  the build folder under CHROMIUM_SRC (default out/<target>).
#                  A release build on a host with a dev build sets another one.
#
# The Widevine CDM is not bundled; the component updater fetches it at runtime
# (spec D16). The same Google API key also enables Chrome page-translate. When
# the build sets GOOGLE_API_KEY, GOOGLE_DEFAULT_CLIENT_ID or
# GOOGLE_DEFAULT_CLIENT_SECRET, this script bakes each into out/<target>/args.gn.
# When the environment has no GOOGLE_API_KEY, it reads one from GOOGLE_API_KEY_FILE
# (default engine/args/google-api-key, committed by decision D5 of
# docs/specs/2026-12-13-public-open-source.md). So every build bakes the key.

set -euo pipefail

HERE=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=engine/build/lib.sh
. "$HERE/lib.sh"

TARGET=${1:-}
if [ -z "$TARGET" ]; then
  echo "usage: gn-gen.sh <target>" >&2
  echo "targets: $(ad_target_names | tr '\n' ' ')" >&2
  exit 1
fi

ad_require_chromium_src
# Validate the target before touching the tree.
ad_target_os "$TARGET" >/dev/null

ARGS_FILE=$(ad_args_file "$TARGET")
if [ ! -f "$ARGS_FILE" ]; then
  echo "missing args file: $ARGS_FILE" >&2
  exit 1
fi

OUT_DIR="${ANTIDETECT_OUT_DIR:-out/$TARGET}"
mkdir -p "$CHROMIUM_SRC/$OUT_DIR"
cp "$ARGS_FILE" "$CHROMIUM_SRC/$OUT_DIR/args.gn"
echo "wrote $CHROMIUM_SRC/$OUT_DIR/args.gn from $ARGS_FILE"

# A dev build drops official optimization, uses a component build, and removes
# symbols for a much faster compile and a light link. common.gni selects the
# build from antidetect_dev_build, but its conditional runs when args/<target>.gn
# imports it, before a flag appended here would take effect. So append the
# concrete args instead; being last in args.gn, they override common.gni.
if [ "${ANTIDETECT_DEV_BUILD:-0}" = "1" ]; then
  {
    echo "antidetect_dev_build = true"
    echo "is_official_build = false"
    echo "is_component_build = true"
    echo "symbol_level = 0"
  } >>"$CHROMIUM_SRC/$OUT_DIR/args.gn"
  echo "appended dev build args (component build, no official optimization)"
fi

# The key file holds only the key. GOOGLE_API_KEY_FILE overrides the path.
if [ -z "${GOOGLE_API_KEY:-}" ]; then
  KEY_FILE=${GOOGLE_API_KEY_FILE:-$ENGINE_DIR/args/google-api-key}
  if [ ! -f "$KEY_FILE" ]; then
    echo "missing Google API key file: $KEY_FILE; set GOOGLE_API_KEY or GOOGLE_API_KEY_FILE" >&2
    exit 1
  fi
  GOOGLE_API_KEY=$(tr -d '[:space:]' <"$KEY_FILE")
  export GOOGLE_API_KEY
  echo "read GOOGLE_API_KEY from $KEY_FILE"
fi

# Bake the Google API keys into the generated args.gn when the build sets them
# (spec D16). gn reads these from gn args, not the environment, so a build-time
# key must be an arg. out/<target>/args.gn is not committed.
ad_bake_google_key() {
  local var=$1 arg=$2
  local val=${!var:-}
  [ -n "$val" ] || return 0
  local esc=${val//\\/\\\\}; esc=${esc//\"/\\\"}
  printf '%s = "%s"\n' "$arg" "$esc" >>"$CHROMIUM_SRC/$OUT_DIR/args.gn"
  echo "appended $arg from \$$var"
}
ad_bake_google_key GOOGLE_API_KEY google_api_key
ad_bake_google_key GOOGLE_DEFAULT_CLIENT_ID google_default_client_id
ad_bake_google_key GOOGLE_DEFAULT_CLIENT_SECRET google_default_client_secret

( cd "$CHROMIUM_SRC" && gn gen "$OUT_DIR" )
echo "gn gen done for $TARGET"
echo "Confirm the Widevine arg names against: gn args $OUT_DIR --list | grep -i widevine"
