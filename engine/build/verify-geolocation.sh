#!/usr/bin/env bash
# Prove the config geolocation on a compiled chrome. A probe page on
# 127.0.0.1 holds a cross-site iframe on localhost, which runs in a second
# renderer process. The profile holds a granted geolocation exception for
# 127.0.0.1, so the permission check runs its stock path with no prompt.
#
# With a config `geolocation` field: getCurrentPosition, watchPosition, a
# getCurrentPosition made while a watch runs, and the iframe all read the
# config fix with a fresh timestamp and null altitude, heading and speed, and
# the net log holds no request to the Google location service. An origin with
# no grant still gets no fix. Without the field: the stock result.
#
# Usage: verify-geolocation.sh <chrome-binary> [--headful]
# --headful runs real windows on $DISPLAY through X11 instead of new headless.
set -euo pipefail

bin="${1:?usage: verify-geolocation.sh <chrome-binary> [--headful]}"
if [ ! -x "$bin" ]; then
  echo "verify-geolocation: binary not found or not executable: $bin" >&2
  exit 1
fi
mode=()
if [ "${2:-}" = "--headful" ]; then
  mode=(--cdp-headful --ozone-platform=x11)
fi

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
work="$(mktemp -d)"
server_pid=""
cleanup() {
  if [ -n "$server_pid" ]; then kill "$server_pid" 2>/dev/null || true; fi
  rm -rf "$work"
}
trap cleanup EXIT

mkdir -p "$work/site"
# fmt() gives latitude, longitude, accuracy, altitude, altitudeAccuracy,
# heading, speed, and whether the timestamp is within 5 s of now.
cat > "$work/site/geo.js" <<'JS'
function fmt(p) {
  var c = p.coords;
  return [c.latitude, c.longitude, c.accuracy, c.altitude, c.altitudeAccuracy,
          c.heading, c.speed, Math.abs(Date.now() - p.timestamp) < 5000].join(",");
}
function once() {
  return new Promise(function (resolve) {
    navigator.geolocation.getCurrentPosition(
      function (p) { resolve(fmt(p)); },
      function (e) { resolve("error" + e.code); },
      {timeout: 10000, maximumAge: 0});
  });
}
JS
cat > "$work/site/probe.html" <<'HTML'
<!doctype html><html><head><title>probe</title><script src="geo.js"></script></head>
<body><script>
  window.frameResult = new Promise(function (resolve) {
    addEventListener("message", function (e) { resolve(e.data); });
  });
  var f = document.createElement("iframe");
  f.allow = "geolocation";
  f.src = "http://localhost:" + location.port + "/frame.html";
  document.body.appendChild(f);
</script></body></html>
HTML
cat > "$work/site/frame.html" <<'HTML'
<!doctype html><html><head><script src="geo.js"></script></head><body><script>
  once().then(function (r) { parent.postMessage(r, "*"); });
</script></body></html>
HTML

port="$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')"
python3 -m http.server "$port" --bind 127.0.0.1 --directory "$work/site" >/dev/null 2>&1 &
server_pid=$!
for _ in $(seq 50); do
  if python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:$port/probe.html')" 2>/dev/null; then break; fi
  sleep 0.1
done

# A watch, a one-shot read while the watch runs, then the iframe read.
expr='new Promise(function (resolve) {
  var out = [];
  once().then(function (r) {
    out.push("once=" + r);
    var id = navigator.geolocation.watchPosition(function (p) {
      out.push("watch=" + fmt(p));
      once().then(function (r2) {
        navigator.geolocation.clearWatch(id);
        out.push("during=" + r2);
        frameResult.then(function (fr) { out.push("frame=" + fr); resolve(out.join(";")); });
      });
    }, function (e) {
      navigator.geolocation.clearWatch(id);
      out.push("watch=error" + e.code);
      frameResult.then(function (fr) { out.push("frame=" + fr); resolve(out.join(";")); });
    }, {timeout: 10000});
  });
})'
# A read that a pending prompt would hold forever gets 4 s.
expr_ungranted='Promise.race([once(), new Promise(function (r) { setTimeout(function () { r("pending"); }, 4000); })])'

seed_profile() {
  # $1 user data dir, $2 origin to grant.
  mkdir -p "$1/Default"
  python3 -I -c 'import json,sys; json.dump({"profile": {"content_settings": {"exceptions": {"geolocation": {sys.argv[2] + ",*": {"setting": 1}}}}}}, open(sys.argv[1], "w"))' \
    "$1/Default/Preferences" "$2"
}

run() {
  # $1 label, $2 config JSON or empty, $3 URL, $4 expression.
  local udd="$work/udd-$1"
  seed_profile "$udd" "http://127.0.0.1:$port"
  local args=(${mode[@]+"${mode[@]}"} --user-data-dir="$udd" --no-first-run
    --no-default-browser-check --log-net-log="$work/net-$1.json")
  if [ -n "$2" ]; then
    args+=(--antidetect-device-config="$2")
  fi
  # 120 s bounds one run, so a stuck browser fails the check instead of the job.
  timeout -k 10 120 python3 -I "$here/cdp-eval.py" "$bin" "$3" "$4" "${args[@]}" 2>"$work/err-$1.log" \
    | tr -d '"' || true
  grep '^cdp-eval:' "$work/err-$1.log" >&2 || true
}

google_requests() {
  grep -c 'googleapis.com/geolocation' "$work/net-$1.json" || true
}

config='{"geolocation":{"latitude":51.5072,"longitude":-0.1276,"accuracy":20}}'
fix="51.5072,-0.1276,20,,,,,true"
want="once=$fix;watch=$fix;during=$fix;frame=$fix"
fail=0

got="$(run config "$config" "http://127.0.0.1:$port/probe.html" "$expr")"
echo "config:    $got"
if [ "$got" = "$want" ]; then
  echo "OK: every read returns the config fix"
else
  echo "FAIL: config, want $want" >&2
  fail=1
fi
requests="$(google_requests config)"
echo "config:    google location requests in the net log: $requests"
if [ "$requests" != 0 ]; then
  echo "FAIL: the config run asked the Google location service" >&2
  fail=1
fi

got="$(run ungranted "$config" "http://localhost:$port/probe.html" "$expr_ungranted")"
echo "ungranted: $got"
case "$got" in
  pending|error1) echo "OK: an origin with no grant gets no fix" ;;
  *) echo "FAIL: an origin with no grant read $got" >&2; fail=1 ;;
esac

got="$(run stock "" "http://127.0.0.1:$port/probe.html" "$expr")"
echo "stock:     $got"
echo "stock:     google location requests in the net log: $(google_requests stock)"
case "$got" in
  *51.5072*) echo "FAIL: the stock run read the config fix" >&2; fail=1 ;;
  "") echo "FAIL: the stock run returned nothing" >&2; fail=1 ;;
  *) echo "OK: no field keeps the stock result" ;;
esac

if [ "$fail" -ne 0 ]; then
  echo "verify-geolocation: the config geolocation is wrong" >&2
  exit 1
fi
echo "verify-geolocation: the config fix holds in every read and frame"
