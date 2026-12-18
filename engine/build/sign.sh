#!/usr/bin/env bash
# Sign the built engine payload for one target. The signing method follows the
# target OS (spec 3.1). The script reads every credential from the environment
# and never prints a secret. It is a release step, not a compile step.
#
#   sign.sh linux-x64
#
# Input:
#   CHROMIUM_SRC   the src/ checkout with the built out/<target> (required)
#
# Per-OS credentials, supplied as environment variables, never on the command
# line and never echoed:
#   win:   WIN_CERT_SUBJECT (signtool selects the cert by subject or thumbprint)
#   mac:   MAC_SIGN_IDENTITY (Developer ID), MAC_NOTARY_PROFILE (notarytool)
#   linux: GPG_KEY_ID (gpg selects the detached-signature key)

set -euo pipefail

HERE=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=engine/build/lib.sh
. "$HERE/lib.sh"

TARGET=${1:-}
if [ -z "$TARGET" ]; then
  echo "usage: sign.sh <target>" >&2
  echo "targets: $(ad_target_names | tr '\n' ' ')" >&2
  exit 1
fi

ad_require_chromium_src
OS=$(ad_target_os "$TARGET")
OUT_DIR="$CHROMIUM_SRC/out/$TARGET"

require_env() {
  local name="$1"
  if [ -z "${!name:-}" ]; then
    echo "signing needs $name in the environment for target $TARGET" >&2
    exit 1
  fi
}

case "$OS" in
  win)
    require_env WIN_CERT_SUBJECT
    echo "signing Windows binaries in $OUT_DIR"
    # signtool picks the certificate from the local store by subject. The
    # thumbprint and the timestamp URL come from the host, not from this file.
    find "$OUT_DIR" -maxdepth 1 -name 'chrome.exe' -print0 \
      | xargs -0 -r signtool sign /n "$WIN_CERT_SUBJECT" /fd sha256 /tr \
        "${WIN_TIMESTAMP_URL:-http://timestamp.digicert.com}" /td sha256
    ;;
  mac)
    require_env MAC_SIGN_IDENTITY
    require_env MAC_NOTARY_PROFILE
    echo "signing and notarizing the macOS app in $OUT_DIR"
    codesign --force --options runtime --timestamp \
      --sign "$MAC_SIGN_IDENTITY" "$OUT_DIR/Chromium.app"
    ditto -c -k --keepParent "$OUT_DIR/Chromium.app" "$OUT_DIR/engine.zip"
    xcrun notarytool submit "$OUT_DIR/engine.zip" \
      --keychain-profile "$MAC_NOTARY_PROFILE" --wait
    xcrun stapler staple "$OUT_DIR/Chromium.app"
    ;;
  linux)
    require_env GPG_KEY_ID
    echo "writing a detached signature for the Linux payload in $OUT_DIR"
    gpg --local-user "$GPG_KEY_ID" --armor --detach-sign \
      --output "$OUT_DIR/chrome.sig" "$OUT_DIR/chrome"
    ;;
  android)
    require_env ANDROID_KEYSTORE
    echo "signing the Android apk in $OUT_DIR"
    # apksigner reads the keystore password from an env file descriptor, never
    # from argv. ANDROID_KEYSTORE_PASS_FILE names that file.
    require_env ANDROID_KEYSTORE_PASS_FILE
    apksigner sign --ks "$ANDROID_KEYSTORE" \
      --ks-pass "file:$ANDROID_KEYSTORE_PASS_FILE" "$OUT_DIR/apks/chrome.apk"
    ;;
  *)
    echo "no signing method for OS $OS" >&2
    exit 1
    ;;
esac

echo "signed $TARGET"
