#!/usr/bin/env bash
# Prove the mobile emulation (spec D38, R63) on a compiled chrome. It loads one
# probe page with the Google Pixel 9 config at two window sizes, one larger and
# one smaller than the phone, and asserts that the page reads the same phone
# viewport, pixel ratio, screen and touch pointer in both. A mouse click sent
# over CDP must reach the page as the event sequence of a phone tap. The same
# page with a desktop config and with no config must read none of that.
#
# Usage: verify-mobile-viewport.sh <chrome-binary> [--headful]
# --headful runs real windows on $DISPLAY through X11 instead of new headless.
set -euo pipefail

bin="${1:?usage: verify-mobile-viewport.sh <chrome-binary> [--headful]}"
if [ ! -x "$bin" ]; then
  echo "verify-mobile-viewport: binary not found or not executable: $bin" >&2
  exit 1
fi
mode=()
if [ "${2:-}" = "--headful" ]; then
  mode=(--cdp-headful --ozone-platform=x11)
fi

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
catalog="$here/../../packages/device-catalog/python"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

major="$("$bin" --version | grep -oE '[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+' | head -n 1 | cut -d. -f1)"
if [ -z "$major" ]; then
  echo "verify-mobile-viewport: $bin --version printed no Chromium version" >&2
  exit 1
fi
# The device catalog command line renders one device at the engine major, as
# one-line JSON.
config_of() {
  python3 -I -c 'import sys; sys.path.insert(0, sys.argv[1]); from antidetect_device_catalog.cli import main; sys.exit(main(sys.argv[2:]))' \
    "$catalog" render "$1" --chrome "$major" --compact
}
phone="$(config_of google-pixel-9-android15)"
desktop="$(config_of dell-xps-15-9530-win11)"

# A real phone page sets the viewport meta tag. Without it, a phone lays the
# page out 980 px wide, and the emulation does the same.
cat > "$work/probe.html" <<'HTML'
<!doctype html><html><head><title>probe</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>html, body { margin: 0; height: 100%; background: #0a7; }</style>
</head><body>
<script>
  window.__events = [];
  ["pointerdown", "pointerup", "touchstart", "touchend", "mousedown",
   "mouseup", "click"].forEach(function (name) {
    document.addEventListener(name, function () { window.__events.push(name); });
  });
</script>
</body></html>
HTML

expr='new Promise(function (resolve) { setTimeout(function () {
  var mq = function (q) { return matchMedia(q).matches; };
  resolve([
    "iw=" + innerWidth, "ih=" + innerHeight, "dpr=" + devicePixelRatio,
    "screen=" + screen.width + "x" + screen.height,
    "vv=" + Math.round(visualViewport.width) + "x" + Math.round(visualViewport.height),
    "coarse=" + mq("(pointer: coarse)"), "hovernone=" + mq("(hover: none)"),
    "anycoarse=" + mq("(any-pointer: coarse)"), "anyhovernone=" + mq("(any-hover: none)"),
    "touch=" + ("ontouchstart" in window), "portrait=" + mq("(orientation: portrait)"),
    "mqwidth=" + mq("(width: 412px)"), "mqdevicewidth=" + mq("(device-width: 412px)"),
    "mqres=" + mq("(resolution: 2.625dppx)"), "events=" + window.__events.join(",")
  ].join(";"));
}, 500); })'

probe() {
  # $1 window size, $2 config JSON or the empty string for no config.
  local args=("${mode[@]}" --window-size="$1" --user-data-dir="$work/udd-$RANDOM"
    --no-first-run --no-default-browser-check --cdp-tap=20,20)
  if [ -n "$2" ]; then
    args+=(--antidetect-device-config="$2")
  fi
  local out
  # A headful window on a busy desktop sometimes returns nothing, also with no
  # config. One retry tells that from a real failure.
  for _ in 1 2; do
    out="$(python3 -I "$here/cdp-eval.py" "$bin" "file://$work/probe.html" "$expr" \
      "${args[@]}" 2>/dev/null | tr -d '"' || true)"
    if [ -n "$out" ]; then break; fi
  done
  echo "$out"
}

# innerHeight 868 is screen.availHeight 924 minus the 56 px toolbar.
want_phone="iw=412;ih=868;dpr=2.625;screen=412x924;vv=412x868;coarse=true;hovernone=true;anycoarse=true;anyhovernone=true;touch=true;portrait=true;mqwidth=true;mqdevicewidth=true;mqres=true;events=pointerdown,touchstart,pointerup,touchend,mousedown,mouseup,click"

fail=0
for size in 1600,1000 500,900; do
  got="$(probe "$size" "$phone")"
  echo "phone   window $size: $got"
  if [ "$got" = "$want_phone" ]; then
    echo "OK: phone viewport at window $size"
  else
    echo "FAIL: phone at window $size, want $want_phone" >&2
    fail=1
  fi
  for label in desktop none; do
    cfg=""
    if [ "$label" = desktop ]; then cfg="$desktop"; fi
    got="$(probe "$size" "$cfg")"
    echo "$label window $size: $got"
    # The page follows the window, and a mouse stays a mouse. Hover is not
    # checked: new headless has no mouse device and reads hover none.
    case "$got" in
      "iw=412;"*) ;;
      "iw="*";coarse=false;"*";anycoarse=false;"*";touch=false;"*";events=pointerdown,mousedown,pointerup,mouseup,click")
        echo "OK: $label config at window $size keeps the desktop page"
        continue ;;
    esac
    echo "FAIL: $label config at window $size reads a phone or no value" >&2
    fail=1
  done
done

if [ "$fail" -ne 0 ]; then
  echo "verify-mobile-viewport: the phone emulation is wrong" >&2
  exit 1
fi
echo "verify-mobile-viewport: the phone viewport holds at both window sizes"
