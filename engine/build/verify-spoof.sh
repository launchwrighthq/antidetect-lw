#!/usr/bin/env bash
# Prove a compiled Antidetect LW chrome reads the device config. It loads one
# probe page that serializes fingerprint surfaces to the DOM, runs the binary
# with a config and without it, and asserts each spoofed value appears with the
# config and the real host value appears without it. A data: URL whose script
# rewrites the body dumps empty in new headless, so the probe is a real file.
#
# Usage: verify-spoof.sh <chrome-binary>
set -euo pipefail

bin="${1:?usage: verify-spoof.sh <chrome-binary>}"
if [ ! -x "$bin" ]; then
  echo "verify-spoof: binary not found or not executable: $bin" >&2
  exit 1
fi

here="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
probe="$work/probe.html"

# The script prints one "@@label=value@@" marker line per surface into the pre.
# The @@ markers never appear in the script source, so a fixed-string match on a
# dumped line is unambiguous. Add a surface by adding its expression here and its
# expectations below.
cat > "$probe" <<'HTML'
<!doctype html><html><head><title>probe</title></head><body>
<pre id="out">PENDING</pre>
<script>
  const conn = navigator.connection || {};
  const uad = navigator.userAgentData || {};
  const brandStr = (list) =>
    (list || []).map((b) => b.brand + ";" + b.version).join("|");
  let wglVendor = "none";
  let wglRenderer = "none";
  let wglMaxTexture = "none";
  let wglExtCount = "none";
  try {
    const gl = document.createElement("canvas").getContext("webgl");
    const ext = gl && gl.getExtension("WEBGL_debug_renderer_info");
    if (ext) {
      wglVendor = gl.getParameter(ext.UNMASKED_VENDOR_WEBGL);
      wglRenderer = gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
    }
    if (gl) {
      wglMaxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      wglExtCount = (gl.getSupportedExtensions() || []).length;
    }
  } catch (e) {
    wglVendor = "err:" + e;
  }
  let wglPixels = "none";
  try {
    const gc = document.createElement("canvas");
    gc.width = 64;
    gc.height = 64;
    const g2 = gc.getContext("webgl");
    if (g2) {
      // A flat fill reads back exact by design (spec R8), so draw a gradient.
      const prog = g2.createProgram();
      const shaders = [[g2.VERTEX_SHADER, "attribute vec2 p; varying vec2 v; void main() { v = p; gl_Position = vec4(p, 0.0, 1.0); }"],
        [g2.FRAGMENT_SHADER, "precision mediump float; varying vec2 v; void main() { gl_FragColor = vec4(v * 0.5 + 0.5, 0.7, 1.0); }"]];
      for (const [type, src] of shaders) {
        const sh = g2.createShader(type);
        g2.shaderSource(sh, src);
        g2.compileShader(sh);
        g2.attachShader(prog, sh);
      }
      g2.linkProgram(prog);
      g2.useProgram(prog);
      g2.bindBuffer(g2.ARRAY_BUFFER, g2.createBuffer());
      g2.bufferData(g2.ARRAY_BUFFER, new Float32Array([-0.9, -0.9, 0.9, -0.7, 0.1, 0.9]), g2.STATIC_DRAW);
      const loc = g2.getAttribLocation(prog, "p");
      g2.vertexAttribPointer(loc, 2, g2.FLOAT, false, 0, 0);
      g2.enableVertexAttribArray(loc);
      g2.drawArrays(g2.TRIANGLES, 0, 3);
      const px = new Uint8Array(64 * 64 * 4);
      g2.readPixels(0, 0, 64, 64, g2.RGBA, g2.UNSIGNED_BYTE, px);
      let hp = 0;
      for (let i = 0; i < px.length; i++) {
        hp = (Math.imul(31, hp) + px[i]) | 0;
      }
      wglPixels = (hp >>> 0).toString(16);
    }
  } catch (e) {
    wglPixels = "err:" + e;
  }
  let canvasHash = "none";
  try {
    const cc = document.createElement("canvas");
    cc.width = 240;
    cc.height = 32;
    const cx = cc.getContext("2d");
    cx.textBaseline = "top";
    cx.font = "16px sans-serif";
    cx.fillStyle = "#069";
    cx.fillText("Antidetect LW canvas 12345", 2, 2);
    cx.fillStyle = "rgba(102,204,0,0.6)";
    cx.fillText("Antidetect LW canvas 12345", 4, 10);
    const url = cc.toDataURL();
    let h = 0;
    for (let i = 0; i < url.length; i++) {
      h = (Math.imul(31, h) + url.charCodeAt(i)) | 0;
    }
    canvasHash = (h >>> 0).toString(16);
  } catch (e) {
    canvasHash = "err:" + e;
  }
  const orient = screen.orientation || {};
  const probe = document.createElement("div");
  probe.style.cssText = "width:100px;height:50px;position:absolute;left:0;top:0";
  document.body.appendChild(probe);
  const pr = probe.getBoundingClientRect();
  const rows = [
    ["navigator.hardwareConcurrency", navigator.hardwareConcurrency],
    ["navigator.deviceMemory", navigator.deviceMemory],
    ["navigator.platform", navigator.platform],
    ["navigator.vendor", navigator.vendor],
    ["navigator.webdriver", navigator.webdriver],
    ["navigator.userAgent", navigator.userAgent],
    ["navigator.appVersion", navigator.appVersion],
    ["navigator.maxTouchPoints", navigator.maxTouchPoints],
    ["navigator.language", navigator.language],
    ["navigator.languages", navigator.languages.join(",")],
    ["screen.width", screen.width],
    ["screen.height", screen.height],
    ["screen.availWidth", screen.availWidth],
    ["screen.availHeight", screen.availHeight],
    ["screen.colorDepth", screen.colorDepth],
    ["screen.pixelDepth", screen.pixelDepth],
    ["connection.effectiveType", conn.effectiveType],
    ["connection.rtt", conn.rtt],
    ["connection.downlink", conn.downlink],
    ["connection.saveData", conn.saveData],
    ["uadata.brands", brandStr(uad.brands)],
    ["uadata.mobile", uad.mobile],
    ["uadata.platform", uad.platform],
    ["webgl.unmaskedVendor", wglVendor],
    ["webgl.unmaskedRenderer", wglRenderer],
    ["webgl.maxTexture", wglMaxTexture],
    ["webgl.extCount", wglExtCount],
    ["orientation.type", orient.type],
    ["orientation.angle", orient.angle],
    ["tz.intl", Intl.DateTimeFormat().resolvedOptions().timeZone],
    ["tz.offset", new Date("2021-01-01T00:00:00Z").getTimezoneOffset()],
    ["locale.intl", Intl.DateTimeFormat().resolvedOptions().locale],
    ["rect.noised", (pr.width !== 100 || pr.height !== 50) ? "yes" : "no"],
    ["rect.width.round", Math.round(pr.width)],
    ["rect.width.exact", pr.width],
    ["canvas.hash", canvasHash],
    ["webglpx.hash", wglPixels],
  ];
  const out = document.getElementById("out");
  const line = ([k, v]) => "@@" + k + "=" + v + "@@";
  out.textContent = rows.map(line).join("\n");
  // The high-entropy hints resolve on a posted task, so append them after the
  // await. They reach the --dump-dom output because the resolve task runs
  // before the dump fires.
  (async () => {
    try {
      const he = await uad.getHighEntropyValues([
        "platformVersion", "architecture", "model", "bitness", "wow64",
        "fullVersionList", "uaFullVersion",
      ]);
      const herows = [
        ["he.platformVersion", he.platformVersion],
        ["he.architecture", he.architecture],
        ["he.model", he.model],
        ["he.bitness", he.bitness],
        ["he.wow64", he.wow64],
        ["he.fullVersionList", brandStr(he.fullVersionList)],
        ["he.uaFullVersion", he.uaFullVersion],
      ];
      out.textContent += "\n" + herows.map(line).join("\n");
    } catch (e) {
      out.textContent += "\n@@he.error=" + e + "@@";
    }
    try {
      const actx = new OfflineAudioContext(1, 5000, 44100);
      const osc = actx.createOscillator();
      osc.type = "triangle";
      osc.frequency.value = 10000;
      const comp = actx.createDynamicsCompressor();
      comp.threshold.value = -50;
      comp.knee.value = 40;
      comp.ratio.value = 12;
      comp.attack.value = 0;
      comp.release.value = 0.25;
      osc.connect(comp);
      comp.connect(actx.destination);
      osc.start(0);
      const rendered = await actx.startRendering();
      const samples = rendered.getChannelData(0);
      let sum = 0;
      for (let i = 2000; i < 4000; i++) {
        sum += Math.abs(samples[i]);
      }
      out.textContent += "\n@@audio.sum=" + sum + "@@";
    } catch (e) {
      out.textContent += "\n@@audio.error=" + e + "@@";
    }
  })();
</script>
</body></html>
HTML

run() {
  # $1 is the config JSON or the empty string for the baseline run.
  local cfg="$1"
  # SwiftShader gives a software WebGL context in headless so the unmasked
  # vendor and renderer readback works without a GPU.
  local args=(--headless=new --no-sandbox --disable-gpu --enable-unsafe-swiftshader --disable-dev-shm-usage --dump-dom)
  if [ -n "$cfg" ]; then
    args=(--antidetect-device-config="$cfg" "${args[@]}")
  fi
  "$bin" "${args[@]}" "file://$probe" 2>/dev/null || true
}

cores="$(nproc)"
# Each value differs from this Linux host's real value, so a match proves the
# override fired, not a coincidence. webdriver true is the opposite of the
# non-automation default. platform Win32 differs from Linux x86_64. appVersion
# is the user agent with the leading "Mozilla/" removed, which is how stock
# Chromium derives it, so it follows the spoofed user agent.
ua='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36'  # publish-audit: allow version string
appver="${ua#Mozilla/}"
# userAgentData values differ from the Linux host: platform Windows not Linux,
# architecture arm not x86, bitness 32 not 64, mobile and wow64 true not false,
# and uaFullVersion follows the top-level chromeVersion.
uadata='{"brands":[{"brand":"Chromium","version":"141"},{"brand":"Acme Browser","version":"9"}],"mobile":true,"model":"TestModel","platform":"Windows","platformVersion":"15.0.0","fullVersionList":[{"brand":"Chromium","version":"141.0.9999.1"},{"brand":"Acme Browser","version":"9.1"}],"architecture":"arm","bitness":"32","wow64":true}'
# A software WebGL vendor and renderer differ from the SwiftShader host strings.
# orientation landscape-secondary at 270 degrees is an unlikely host default.
# parameters and extensions prove the WebGL limits and extension list come from
# the config, not the host GPU (or SwiftShader with no GPU). 4096 and a 3-entry
# list are distinctive; a real context reports higher. WEBGL_debug_renderer_info
# stays in the list so the unmasked vendor and renderer above still read.
webgl='{"unmaskedVendor":"Acme GPU Co.","unmaskedRenderer":"Acme Radeon 9000","parameters":{"MAX_TEXTURE_SIZE":4096},"extensions":["ANGLE_instanced_arrays","OES_texture_float","WEBGL_debug_renderer_info"]}'
# A rects seed makes getBoundingClientRect leak sub-pixel noise, so a 100px box
# no longer reads exactly 100. The other seeds are required by the schema.
noiseseeds='{"canvas":"seed-canvas","audio":"seed-audio","webgl":"seed-webgl","rects":"seed-rects-v1"}'
# A fixed media device list the headless host does not have, with full labels.
media='[{"kind":"audioinput","label":"Acme Microphone","groupId":"grp-a"},{"kind":"videoinput","label":"Acme Webcam HD","groupId":"grp-b"},{"kind":"audiooutput","label":"Acme Speakers","groupId":"grp-a"}]'
# locale de-DE differs from the host and from the spoofed fr-FR languages, so it
# proves the locale field, not navigator.languages, drives Intl.
battery='{"charging":false,"level":0.42,"chargingTime":0,"dischargingTime":12345}'
screen='{"width":1366,"height":768,"availWidth":1366,"availHeight":728,"colorDepth":30,"orientation":{"type":"landscape-secondary","angle":270}}'
# Asia/Tokyo is UTC+9 with no daylight saving, so a January date reads -540
# minutes, which proves Date math uses the spoofed zone, not only the label.
cfg='{"chromeVersion":"141.0.9999.1","timezone":"Asia/Tokyo","locale":"de-DE","navigator":{"hardwareConcurrency":7,"deviceMemory":4,"platform":"Win32","vendor":"Acme Inc.","webdriver":true,"userAgent":"'"$ua"'","maxTouchPoints":5,"languages":["fr-FR","fr","en-US"],"userAgentData":'"$uadata"'},"screen":'"$screen"',"webgl":'"$webgl"',"noiseSeeds":'"$noiseseeds"',"mediaDevices":'"$media"',"battery":'"$battery"',"networkInfo":{"effectiveType":"3g","rtt":150,"downlink":1.5,"saveData":true}}'

spoofed="$(run "$cfg")"
baseline="$(run "")"
# A second run with the same config proves the noise is stable across launches.
spoofed2="$(run "$cfg")"

echo "host cores: $cores"
echo "--- with config ---"; echo "$spoofed" | grep -oE '@@[^@"]+@@' || true
echo "--- baseline ---"; echo "$baseline" | grep -oE '@@[^@"]+@@' || true

fail=0
assert() {
  # $1 label, $2 dumped text, $3 expected "label=value" (matched inside @@...@@)
  if grep -qF "@@$3@@" <<< "$2"; then
    echo "OK: $1 -> $3"
  else
    echo "FAIL: $1 -> expected '$3'" >&2
    fail=1
  fi
}

# With the config, every surface reads the configured value.
assert "hardwareConcurrency" "$spoofed" "navigator.hardwareConcurrency=7"
assert "deviceMemory" "$spoofed" "navigator.deviceMemory=4"
assert "platform" "$spoofed" "navigator.platform=Win32"
assert "vendor" "$spoofed" "navigator.vendor=Acme Inc."
assert "webdriver" "$spoofed" "navigator.webdriver=true"
assert "userAgent" "$spoofed" "navigator.userAgent=$ua"
assert "appVersion" "$spoofed" "navigator.appVersion=$appver"
assert "maxTouchPoints" "$spoofed" "navigator.maxTouchPoints=5"
assert "language" "$spoofed" "navigator.language=fr-FR"
assert "languages" "$spoofed" "navigator.languages=fr-FR,fr,en-US"
assert "screen.width" "$spoofed" "screen.width=1366"
assert "screen.height" "$spoofed" "screen.height=768"
assert "screen.availWidth" "$spoofed" "screen.availWidth=1366"
assert "screen.availHeight" "$spoofed" "screen.availHeight=728"
assert "screen.colorDepth" "$spoofed" "screen.colorDepth=30"
assert "screen.pixelDepth" "$spoofed" "screen.pixelDepth=30"
assert "connection.effectiveType" "$spoofed" "connection.effectiveType=3g"
assert "connection.rtt" "$spoofed" "connection.rtt=150"
assert "connection.downlink" "$spoofed" "connection.downlink=1.5"
assert "connection.saveData" "$spoofed" "connection.saveData=true"
assert "uadata.brands" "$spoofed" "uadata.brands=Chromium;141|Acme Browser;9"
assert "uadata.mobile" "$spoofed" "uadata.mobile=true"
assert "uadata.platform" "$spoofed" "uadata.platform=Windows"
assert "he.platformVersion" "$spoofed" "he.platformVersion=15.0.0"
assert "he.architecture" "$spoofed" "he.architecture=arm"
assert "he.model" "$spoofed" "he.model=TestModel"
assert "he.bitness" "$spoofed" "he.bitness=32"
assert "he.wow64" "$spoofed" "he.wow64=true"
assert "he.fullVersionList" "$spoofed" "he.fullVersionList=Chromium;141.0.9999.1|Acme Browser;9.1"
assert "he.uaFullVersion" "$spoofed" "he.uaFullVersion=141.0.9999.1"
assert "webgl.unmaskedVendor" "$spoofed" "webgl.unmaskedVendor=Acme GPU Co."
assert "webgl.unmaskedRenderer" "$spoofed" "webgl.unmaskedRenderer=Acme Radeon 9000"
# The WebGL limit and extension list read the config, never the host or SwiftShader.
assert "webgl.maxTexture" "$spoofed" "webgl.maxTexture=4096"
assert "webgl.extCount" "$spoofed" "webgl.extCount=3"
webgl_maxtex() { echo "$1" | grep -oE '@@webgl\.maxTexture=[^@]+@@' | head -1; }
if [ "$(webgl_maxtex "$spoofed")" != "$(webgl_maxtex "$baseline")" ]; then
  echo "OK: webgl MAX_TEXTURE_SIZE is config-driven (spoofed $(webgl_maxtex "$spoofed") vs baseline $(webgl_maxtex "$baseline"))"
else
  echo "FAIL: webgl MAX_TEXTURE_SIZE not config-driven: $(webgl_maxtex "$spoofed")" >&2
  fail=1
fi
assert "orientation.type" "$spoofed" "orientation.type=landscape-secondary"
assert "orientation.angle" "$spoofed" "orientation.angle=270"
assert "tz.intl" "$spoofed" "tz.intl=Asia/Tokyo"
assert "tz.offset" "$spoofed" "tz.offset=-540"
assert "locale.intl" "$spoofed" "locale.intl=de-DE"
# The 100px box reads noised with a seed, and the noise stays sub-pixel so the
# width still rounds to 100.
assert "rect.noised" "$spoofed" "rect.noised=yes"
assert "rect.width.round" "$spoofed" "rect.width.round=100"
rect_exact() { echo "$1" | grep -oE '@@rect\.width\.exact=[^@]+@@' | head -1; }
if [ -n "$(rect_exact "$spoofed")" ] &&
   [ "$(rect_exact "$spoofed")" = "$(rect_exact "$spoofed2")" ]; then
  echo "OK: rect noise stable across launches -> $(rect_exact "$spoofed")"
else
  echo "FAIL: rect noise not stable: '$(rect_exact "$spoofed")' vs '$(rect_exact "$spoofed2")'" >&2
  fail=1
fi

# Canvas noise: a text canvas reads noised with a seed, clean without one, and
# the same on a second run.
canvas_hash() { echo "$1" | grep -oE '@@canvas\.hash=[^@]+@@' | head -1; }
ch_s="$(canvas_hash "$spoofed")"
ch_b="$(canvas_hash "$baseline")"
ch_s2="$(canvas_hash "$spoofed2")"
case "$ch_s" in
  "" | *err* | *=none@@) echo "FAIL: canvas readback failed: '$ch_s'" >&2; fail=1 ;;
esac
if [ -n "$ch_s" ] && [ "$ch_s" != "$ch_b" ]; then
  echo "OK: canvas noised with a seed ($ch_s vs clean $ch_b)"
else
  echo "FAIL: canvas not noised: with config '$ch_s', baseline '$ch_b'" >&2
  fail=1
fi
if [ "$ch_s" = "$ch_s2" ]; then
  echo "OK: canvas noise stable across launches -> $ch_s"
else
  echo "FAIL: canvas noise not stable: '$ch_s' vs '$ch_s2'" >&2
  fail=1
fi

# WebGL readPixels noise: the readback hash is noised with a seed, clean without
# one, and the same on a second run.
webglpx() { echo "$1" | grep -oE '@@webglpx\.hash=[^@]+@@' | head -1; }
wp_s="$(webglpx "$spoofed")"
wp_b="$(webglpx "$baseline")"
wp_s2="$(webglpx "$spoofed2")"
case "$wp_s" in
  "" | *err* | *=none@@) echo "FAIL: webgl readPixels failed: '$wp_s'" >&2; fail=1 ;;
esac
if [ -n "$wp_s" ] && [ "$wp_s" != "$wp_b" ]; then
  echo "OK: webgl readPixels noised with a seed ($wp_s vs clean $wp_b)"
else
  echo "FAIL: webgl readPixels not noised: with config '$wp_s', baseline '$wp_b'" >&2
  fail=1
fi
if [ "$wp_s" = "$wp_s2" ]; then
  echo "OK: webgl readPixels noise stable across launches -> $wp_s"
else
  echo "FAIL: webgl readPixels noise not stable: '$wp_s' vs '$wp_s2'" >&2
  fail=1
fi

# Audio noise: the OfflineAudioContext sum reads noised with a seed, clean
# without one, and the same on a second run.
audio_sum() { echo "$1" | grep -oE '@@audio\.sum=[^@]+@@' | head -1; }
au_s="$(audio_sum "$spoofed")"
au_b="$(audio_sum "$baseline")"
au_s2="$(audio_sum "$spoofed2")"
case "$au_s" in
  "" | *error*) echo "FAIL: audio readback failed: '$au_s'" >&2; fail=1 ;;
esac
if [ -n "$au_s" ] && [ "$au_s" != "$au_b" ]; then
  echo "OK: audio noised with a seed ($au_s vs clean $au_b)"
else
  echo "FAIL: audio not noised: with config '$au_s', baseline '$au_b'" >&2
  fail=1
fi
if [ "$au_s" = "$au_s2" ]; then
  echo "OK: audio noise stable across launches -> $au_s"
else
  echo "FAIL: audio noise not stable: '$au_s' vs '$au_s2'" >&2
  fail=1
fi

# Without the config, hardwareConcurrency reads the real host count, proving the
# value is config-driven and not a constant baked into the build. maxTouchPoints,
# saveData and userAgentData.mobile are stable host readings on a desktop, so
# they prove the same for the surfaces added after hardwareConcurrency.
assert "hardwareConcurrency baseline" "$baseline" "navigator.hardwareConcurrency=$cores"
assert "maxTouchPoints baseline" "$baseline" "navigator.maxTouchPoints=0"
assert "saveData baseline" "$baseline" "connection.saveData=false"
assert "uadata.mobile baseline" "$baseline" "uadata.mobile=false"
assert "rect.noised baseline" "$baseline" "rect.noised=no"

# enumerateDevices needs a browser round trip that --dump-dom cannot wait for,
# so drive it over the CDP pipe and await the promise. With a config the devices
# carry labels and 64-hex ids; the headless host reports empty labels and ids.
media_expr='navigator.mediaDevices.enumerateDevices().then(function(d){return "labels="+d.map(function(x){return x.label;}).join("|")+";idlen="+(d[0]?d[0].deviceId.length:0);})'
media_spoof="$(python3 -I "$here/cdp-eval.py" "$bin" "file://$probe" "$media_expr" --antidetect-device-config="$cfg" 2>/dev/null || true)"
media_base="$(python3 -I "$here/cdp-eval.py" "$bin" "file://$probe" "$media_expr" 2>/dev/null || true)"
echo "--- mediaDevices (CDP) ---"
echo "with config: $media_spoof"
echo "baseline: $media_base"
if printf '%s' "$media_spoof" | grep -qF 'labels=Acme Microphone|Acme Webcam HD|Acme Speakers;idlen=64'; then
  echo "OK: mediaDevices spoofed with labels and 64-hex ids"
else
  echo "FAIL: mediaDevices not spoofed: $media_spoof" >&2
  fail=1
fi
if printf '%s' "$media_base" | grep -qF 'idlen=0'; then
  echo "OK: mediaDevices baseline has empty ids, so the list is config-driven"
else
  echo "FAIL: mediaDevices baseline unexpected: $media_base" >&2
  fail=1
fi

# navigator.getBattery is a promise, so read it over CDP too.
battery_expr='navigator.getBattery().then(function(b){return "charging="+b.charging+";level="+b.level+";chargingTime="+b.chargingTime+";dischargingTime="+b.dischargingTime;})'
battery_spoof="$(python3 -I "$here/cdp-eval.py" "$bin" "file://$probe" "$battery_expr" --antidetect-device-config="$cfg" 2>/dev/null || true)"
echo "--- battery (CDP) ---"
echo "with config: $battery_spoof"
if printf '%s' "$battery_spoof" | grep -qF 'charging=false;level=0.42;chargingTime=0;dischargingTime=12345'; then
  echo "OK: battery spoofed from the config"
else
  echo "FAIL: battery not spoofed: $battery_spoof" >&2
  fail=1
fi

if [ "$fail" -ne 0 ]; then
  echo "verify-spoof: one or more surfaces did not read the device config" >&2
  exit 1
fi
echo "verify-spoof: all surfaces read the device config"
