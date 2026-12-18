#!/usr/bin/env bash
# Prove that a compiled chrome honors the WebRTC leak guard of a proxied launch
# (app/proxy/src/launchArgs.ts). A page gathers ICE candidates with no STUN
# server, so the run needs no network: a host candidate is the leak signal.
#
# guard:   --proxy-server and --webrtc-ip-handling-policy=disable_non_proxied_udp
#          give no candidate.
# control: no proxy and no policy give at least one candidate, so the probe works.
# content: the content_shell switch --force-webrtc-ip-handling-policy, printed
#          for the record. Chrome ignores it, so it gives candidates.
#
# Usage: verify-webrtc-policy.sh <chrome-binary> [--headful]
set -euo pipefail

bin="${1:?usage: verify-webrtc-policy.sh <chrome-binary> [--headful]}"
if [ ! -x "$bin" ]; then
  echo "verify-webrtc-policy: binary not found or not executable: $bin" >&2
  exit 1
fi
mode=()
if [ "${2:-}" = "--headful" ]; then
  mode=(--cdp-headful --ozone-platform=x11)
fi

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

printf '<!doctype html><title>webrtc</title>\n' > "$work/probe.html"
# Each candidate as type/protocol/address. "none" when gathering ends empty.
expr='new Promise(function (resolve) {
  var found = [];
  var pc = new RTCPeerConnection({iceServers: []});
  pc.createDataChannel("probe");
  pc.onicecandidate = function (e) {
    if (!e.candidate) { pc.close(); resolve(found.length ? found.join(";") : "none"); return; }
    var p = e.candidate.candidate.split(" ");
    found.push(p[7] + "/" + p[2] + "/" + p[4]);
  };
  pc.createOffer().then(function (o) { return pc.setLocalDescription(o); });
  setTimeout(function () { pc.close(); resolve((found.length ? found.join(";") : "none") + ";timeout"); }, 8000);
})'

# A proxy port with no listener: the file:// page needs no proxy, and the
# policy only asks whether a proxy is configured.
proxy_args=(--proxy-server=http://127.0.0.1:9 "--proxy-bypass-list=<-loopback>")

run() {
  # $1 label, then the chrome args of the run.
  local label="$1"
  shift
  python3 -I "$here/cdp-eval.py" "$bin" "file://$work/probe.html" "$expr" \
    "${mode[@]}" --user-data-dir="$work/udd-$label" --no-first-run \
    --no-default-browser-check "$@" 2>/dev/null | tr -d '"' || true
}

fail=0

got="$(run guard "${proxy_args[@]}" --webrtc-ip-handling-policy=disable_non_proxied_udp)"
echo "guard:   $got"
case "$got" in
  none|none\;timeout) echo "OK: a proxied launch gives no WebRTC candidate" ;;
  *) echo "FAIL: a proxied launch with the guard gives candidates" >&2; fail=1 ;;
esac

got="$(run control)"
echo "control: $got"
case "$got" in
  ""|none|none\;timeout) echo "FAIL: the control run gives no candidate, so the probe proves nothing" >&2; fail=1 ;;
  *) echo "OK: a launch with no guard gives candidates" ;;
esac

got="$(run content "${proxy_args[@]}" --force-webrtc-ip-handling-policy=disable_non_proxied_udp)"
echo "content: $got (the content_shell switch, for the record)"

if [ "$fail" -ne 0 ]; then
  echo "verify-webrtc-policy: the WebRTC leak guard does not hold" >&2
  exit 1
fi
echo "verify-webrtc-policy: a proxied launch exposes no WebRTC candidate"
