#!/usr/bin/env bash
# Prove --antidetect-hide-extensions (spec D30, R40, R41) on a compiled chrome.
# It loads a test extension with a web-accessible image and an
# externally_connectable match for 127.0.0.1, serves a probe page on 127.0.0.1
# (listed) and on localhost (unlisted), and runs the binary with the switch and
# without it.
#
# With the switch: the page cannot load the image by the fixed extension id,
# the content script still loads it through chrome.runtime.getURL() (a guid
# host), the listed page messages the extension and gets the reply, and the
# unlisted page has no chrome.runtime. Without it: stock behavior.
#
# Usage: verify-hide-extensions.sh <chrome-binary>
set -euo pipefail

bin="${1:?usage: verify-hide-extensions.sh <chrome-binary>}"
if [ ! -x "$bin" ]; then
  echo "verify-hide-extensions: binary not found or not executable: $bin" >&2
  exit 1
fi
here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
work="$(mktemp -d)"
server_pid=""
cleanup() {
  if [ -n "$server_pid" ]; then kill "$server_pid" 2>/dev/null || true; fi
  rm -rf "$work"
}
trap cleanup EXIT

# A fixed manifest key gives a known extension id: the first 32 hex digits of
# the sha256 of the public key, with 0-f mapped to a-p.
openssl genrsa -out "$work/key.pem" 2048 2>/dev/null
openssl rsa -in "$work/key.pem" -pubout -outform DER -out "$work/pub.der" 2>/dev/null
ext_id="$(sha256sum "$work/pub.der" | head -c 32 | tr '0-9a-f' 'a-p')"
pub_b64="$(base64 -w0 "$work/pub.der")"

mkdir -p "$work/ext" "$work/site"
base64 -d > "$work/ext/probe.png" <<'PNG'
iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==
PNG
cat > "$work/ext/manifest.json" <<JSON
{
  "manifest_version": 3,
  "name": "hide-extensions probe",
  "version": "1.0",
  "key": "$pub_b64",
  "web_accessible_resources": [{"resources": ["probe.png"], "matches": ["<all_urls>"]}],
  "externally_connectable": {"matches": ["http://127.0.0.1/*"]},
  "background": {"service_worker": "worker.js"},
  "content_scripts": [{"matches": ["http://127.0.0.1/*", "http://localhost/*"], "js": ["content.js"], "run_at": "document_idle"}]
}
JSON
cat > "$work/ext/worker.js" <<'JS'
chrome.runtime.onMessageExternal.addListener((message, sender, reply) => {
  reply(message === "ping" ? "pong" : "unexpected");
});
JS
cat > "$work/ext/content.js" <<'JS'
const url = chrome.runtime.getURL("probe.png");
const img = new Image();
const out = document.getElementById("out");
img.onload = () => { out.dataset.cs = "loaded " + new URL(url).host; };
img.onerror = () => { out.dataset.cs = "failed " + new URL(url).host; };
img.src = url;
JS
cat > "$work/site/probe.html" <<'HTML'
<!doctype html><html><body><pre id="out"></pre>
<script>
const out = document.getElementById("out");
const id = new URLSearchParams(location.search).get("id");
out.dataset.runtime = typeof (window.chrome && window.chrome.runtime);
if (window.chrome && chrome.runtime && chrome.runtime.sendMessage) {
  chrome.runtime.sendMessage(id, "ping", (reply) => {
    out.dataset.msg = reply || "error " + (chrome.runtime.lastError || {}).message;
  });
} else {
  out.dataset.msg = "none";
}
const img = new Image();
img.onload = () => { out.dataset.page = "loaded"; };
img.onerror = () => { out.dataset.page = "failed"; };
img.src = "chrome-extension://" + id + "/probe.png";
</script></body></html>
HTML

port="$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')"
python3 -m http.server "$port" --bind 127.0.0.1 --directory "$work/site" >/dev/null 2>&1 &
server_pid=$!
for _ in $(seq 50); do
  if python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:$port/probe.html')" 2>/dev/null; then break; fi
  sleep 0.1
done

listed="http://127.0.0.1:$port/probe.html?id=$ext_id"
unlisted="http://localhost:$port/probe.html?id=$ext_id"
wait_expr='new Promise((resolve) => { const t = setInterval(() => { const d = document.getElementById("out").dataset; if (d.page && d.cs && d.msg) { clearInterval(t); resolve(d.page + "|" + d.cs + "|" + d.runtime + "|" + d.msg); } }, 100); setTimeout(() => resolve("timeout|" + JSON.stringify(document.getElementById("out").dataset)), 15000); })'

# run <profile> <url> [chrome args...]
run() {
  python3 "$here/cdp-eval.py" "$bin" "$2" "$wait_expr" \
    --user-data-dir="$work/profile-$1" \
    --disable-features=DisableLoadExtensionCommandLineSwitch \
    --load-extension="$work/ext" "${@:3}" | tr -d '"'
}

fail=0
check() {
  if [ "$2" = "$3" ]; then
    echo "ok   $1: $2"
  else
    echo "FAIL $1: got '$2', want '$3'"
    fail=1
  fi
}

IFS='|' read -r page cs runtime msg <<<"$(run hidden "$listed" --antidetect-hide-extensions)"
check "hidden: page load by fixed id" "$page" "failed"
check "hidden: content script getURL load" "${cs%% *}" "loaded"
if [ "${cs#* }" = "$ext_id" ]; then
  echo "FAIL hidden: getURL host is the fixed id"; fail=1
else
  echo "ok   hidden: getURL host is the session guid ${cs#* }"
fi
check "hidden: listed page chrome.runtime" "$runtime" "object"
check "hidden: listed page message reply" "$msg" "pong"

IFS='|' read -r page cs runtime msg <<<"$(run unlisted "$unlisted" --antidetect-hide-extensions)"
check "hidden: unlisted page chrome.runtime" "$runtime" "undefined"
check "hidden: unlisted page message" "$msg" "none"

IFS='|' read -r page cs runtime msg <<<"$(run shown "$listed")"
check "shown: page load by fixed id" "$page" "loaded"
check "shown: content script getURL load" "$cs" "loaded $ext_id"
check "shown: listed page chrome.runtime" "$runtime" "object"
check "shown: listed page message reply" "$msg" "pong"

exit "$fail"
