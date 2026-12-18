// Collects OS and GPU research data on BrowserStack Automate (spec 2026-11-20-hardware-leaks, D15).
// Run it under `ah env run ... --require BROWSERSTACK_USERNAME --require BROWSERSTACK_ACCESS_KEY`:
// the keys travel only in the Authorization header and are never printed.
//
//   node browserstack_collect.mjs plan
//   node browserstack_collect.mjs browsers <out.json>
//   node browserstack_collect.mjs script <out.js> <windows|macos|android>
//   node browserstack_collect.mjs run <targets.json> <out-dir> [--only name,name] [--parallel N]
//   node browserstack_collect.mjs frame-rate <targets.json> <out-dir> [--only name,name] [--parallel N]
//
// A target is {name, osKey, kind: "desktop"|"android", os, osVersion} or {..., device}.
// The probe page needs a real origin for its workers, so a session loads https://example.com and
// runs the probe sections that need no server (README.md of engine/build/hardware-probe).
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '../../../..');
const PROBE = join(REPO, 'engine/build/hardware-probe');
const DEVICES = join(REPO, 'packages/device-catalog/data/devices');
const HUB = 'https://hub-cloud.browserstack.com/wd/hub';
const API = 'https://api.browserstack.com/automate';
const PAGE = 'https://example.com/';
const VIRTUAL_GPU = /SwiftShader|Basic Render|llvmpipe|softpipe|VMware|VirtualBox|Parallels|SVGA|Hyper-V|Red Hat|virgl|Paravirtual|Microsoft Corporation/i;
const SPEAK_TEXT = 'The quick brown fox jumps over the lazy dog, then it sleeps under the old oak tree.';
// The engine claims Chrome 141, and BrowserStack offers 141.0 on every desktop OS of targets.json
// (browsers.json, 2026-11-20). A real Android device runs its installed Chrome and takes no version.
const DESKTOP_CHROME = '141.0';

function authorization() {
  const user = process.env.BROWSERSTACK_USERNAME;
  const key = process.env.BROWSERSTACK_ACCESS_KEY;
  if (!user || !key) throw new Error('BROWSERSTACK_USERNAME and BROWSERSTACK_ACCESS_KEY are not set: run under `ah env run`');
  return `Basic ${Buffer.from(`${user}:${key}`).toString('base64')}`;
}

async function wd(method, path, body, timeoutMs = 120_000) {
  const res = await fetch(HUB + path, {
    method,
    headers: { 'content-type': 'application/json', authorization: authorization() },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch (e) {
    throw new Error(`${method} ${path} answered ${res.status} with no JSON: ${text.slice(0, 200)}`, { cause: e });
  }
  if (!res.ok || json?.value?.error) {
    throw new Error(`${method} ${path} answered ${res.status}: ${json?.value?.error ?? ''} ${json?.value?.message ?? text.slice(0, 300)}`);
  }
  return json.value;
}

async function api(path) {
  const res = await fetch(API + path, { headers: { authorization: authorization() }, signal: AbortSignal.timeout(60_000) });
  const text = await res.text();
  if (!res.ok) throw new Error(`GET ${path} answered ${res.status}: ${text.slice(0, 200)}`);
  return JSON.parse(text);
}

// The font families that the catalog devices of one OS family list.
function catalogFonts(family) {
  const names = new Set();
  for (const f of readdirSync(DEVICES).filter((n) => n.endsWith('.json'))) {
    const d = JSON.parse(readFileSync(join(DEVICES, f), 'utf8'));
    if (d.device.navigator.userAgentData.platform.toLowerCase().startsWith(family)) d.device.fonts.forEach((n) => names.add(n));
  }
  return [...names].sort();
}

function capabilities(t) {
  const options = { projectName: 'device-research', buildName: `hardware-leaks ${new Date().toISOString().slice(0, 10)}`,
    sessionName: t.name, idleTimeout: 120, debug: false, networkLogs: false, consoleLogs: 'disable' };
  if (t.kind === 'android') Object.assign(options, { deviceName: t.device, osVersion: t.osVersion, realMobile: 'true' });
  else Object.assign(options, { os: t.os, osVersion: t.osVersion });
  const match = { browserName: 'chrome', 'bstack:options': options };
  if (t.kind !== 'android') match.browserVersion = t.browserVersion ?? DESKTOP_CHROME;
  return { capabilities: { alwaysMatch: match } };
}

// The page part: the probe sections of common.js and page.js that run without a server. The voices
// come from voicesInfo of page.js: 5 s with no voiceschanged event, 15 s at most. `speak()` needs a
// user activation, so it runs from a button that the driver clicks.
function collectorScript(fonts) {
  const probe = readFileSync(join(PROBE, 'common.js'), 'utf8') + '\n' + readFileSync(join(PROBE, 'page.js'), 'utf8');
  return `var done = arguments[arguments.length - 1];
${probe}
function speakTimed(text) {
  return new Promise((resolve) => {
    const events = [];
    const t0 = performance.now();
    const u = new SpeechSynthesisUtterance(text);
    u.volume = 0;
    const finish = (timedOut) => { speechSynthesis.cancel(); resolve({ text, chars: text.length, events, timedOut,
      defaultVoice: (speechSynthesis.getVoices().find((v) => v.default) || {}).name || null }); };
    for (const name of ["start", "boundary", "end", "error"]) {
      u.addEventListener(name, (e) => {
        events.push({ type: name, ms: Math.round(performance.now() - t0), elapsedTime: e.elapsedTime,
          charIndex: e.charIndex, charLength: e.charLength, name: e.name || null, error: e.error || null });
        if (name === "end" || name === "error") finish(false);
      });
    }
    setTimeout(() => finish(true), 20000);
    speechSynthesis.speak(u);
  });
}
const button = document.createElement("button");
button.id = "speak-probe";
button.textContent = "speak";
button.style.cssText = "position:fixed;left:10px;top:10px;width:200px;height:80px;z-index:99999";
button.onclick = () => { window.__speak = speakTimed(${JSON.stringify(SPEAK_TEXT)}); };
document.body.appendChild(button);
(async () => {
  const families = ${JSON.stringify(fonts)};
  const voices = section(voicesInfo);
  const result = {
    collectedAt: new Date().toISOString(), url: location.href,
    navigator: navigatorInfo(navigator), high: await highEntropy(navigator),
    screen: screenInfo(window), plugins: plugins(), localFontAccess: await section(localFontAccess),
    fonts: await section(() => pageFonts(families)),
    emoji: await section(emojiInfo),
    webgl: await section(() => glInfo(document.createElement("canvas"), 1)),
    webgl2: await section(() => glInfo(document.createElement("canvas"), 2)),
    webgpu: await section(() => withTimeout(gpuInfo(navigator), 10000, "webgpu")),
    canvasHash: await section(canvasHash), audioHash: await section(audioHash),
  };
  result.voices = await voices;
  done({ ok: true, value: result });
})().catch((e) => done({ ok: false, error: String((e && e.stack) || e) }));`;
}

const SPEAK_WAIT = `var done = arguments[arguments.length - 1];
if (!window.__speak) done({ error: "the click gave no speak call" });
else window.__speak.then((v) => done(v), (e) => done({ error: String(e) }));`;

function rendererOf(result) {
  return result?.webgl?.parameters?.UNMASKED_RENDERER_WEBGL ?? result?.webgl2?.parameters?.UNMASKED_RENDERER_WEBGL ?? null;
}

async function collectOne(t, outDir) {
  const fonts = catalogFonts(t.kind === 'android' ? 'android' : t.os === 'Windows' ? 'windows' : 'macos');
  const started = Date.now();
  const created = await wd('POST', '/session', capabilities(t), 600_000);
  const id = created.sessionId;
  const caps = created.capabilities ?? {};
  console.log(`${t.name}: session ${id} allocated in ${((Date.now() - started) / 1000).toFixed(0)} s`);
  let out;
  try {
    await wd('POST', `/session/${id}/timeouts`, { script: 110_000, pageLoad: 60_000 });
    await wd('POST', `/session/${id}/url`, { url: PAGE });
    const r = await wd('POST', `/session/${id}/execute/async`, { script: collectorScript(fonts), args: [] }, 180_000);
    if (!r?.ok) throw new Error(`${t.name}: the probe failed: ${r?.error}`);
    let speak;
    try {
      const el = await wd('POST', `/session/${id}/element`, { using: 'css selector', value: '#speak-probe' });
      await wd('POST', `/session/${id}/element/${Object.values(el)[0]}/click`, {});
      speak = await wd('POST', `/session/${id}/execute/async`, { script: SPEAK_WAIT, args: [] }, 60_000);
    } catch (e) {
      speak = { error: `speak step: ${e.message}` };
    }
    const renderer = rendererOf(r.value);
    const virtualGpu = renderer ? VIRTUAL_GPU.test(renderer) : null;
    const chromeVersion = r.value.high?.fullVersionList?.find((b) => b.brand === 'Google Chrome')?.version ?? null;
    out = {
      source: `browserstack-automate ${t.kind === 'android' ? `real device ${t.device} Android ${t.osVersion}` : `${t.os} ${t.osVersion}`}`,
      chromeVersion, date: r.value.collectedAt.slice(0, 10),
      method: 'WebDriver execute/async of engine/build/hardware-probe common.js and page.js on https://example.com/; voices by voicesInfo (5 s with no voiceschanged, 15 s cap); speak() from a WebDriver click at volume 0',
      gpuReachable: renderer !== null && !virtualGpu,
      chromeChoice: t.kind === 'android'
        ? 'real device: BrowserStack runs the installed Chrome and takes no browserVersion'
        : `browserVersion ${t.browserVersion ?? DESKTOP_CHROME}: the engine claims Chrome 141 and BrowserStack offers it`,
      target: t, osKey: t.osKey, sessionId: id,
      browserName: caps.browserName ?? null, browserVersion: caps.browserVersion ?? caps.version ?? null,
      platformName: caps.platformName ?? caps.platform ?? null,
      collectedAt: r.value.collectedAt, renderer, virtualGpu,
      fontsMeasured: fonts, result: { ...r.value, speak },
    };
    console.log(`${t.name}: Chrome ${chromeVersion}, renderer ${renderer}, virtual ${virtualGpu}, voices ${r.value.voices?.voices?.length}`);
  } finally {
    await wd('DELETE', `/session/${id}`).catch((e) => console.error(`${t.name}: session ${id} stop failed: ${e.message}`));
  }
  out.wallSeconds = Math.round((Date.now() - started) / 1000);
  writeFileSync(join(outDir, `${t.name}.json`), JSON.stringify(out, null, 1) + '\n');
}

// The requestAnimationFrame deltas over 5 s, with an element that moves in every frame or not.
const FRAME_DELTAS = `var done = arguments[arguments.length - 1];
var moves = arguments[0];
var box = document.getElementById("frame-box") || document.body.appendChild(document.createElement("div"));
box.id = "frame-box";
box.style.cssText = "position:fixed;top:40%;left:0;width:80px;height:80px;background:#06c;will-change:transform";
var deltas = [], first = 0, last = 0;
requestAnimationFrame(function step(now) {
  if (last) deltas.push(Math.round((now - last) * 100) / 100); else first = now;
  last = now;
  if (moves) box.style.transform = "translateX(" + (Math.round(now / 4) % 200) + "px)";
  if (now - first < 5000) requestAnimationFrame(step); else done(deltas);
});`;

const CHROME_VERSION = `var done = arguments[arguments.length - 1];
navigator.userAgentData.getHighEntropyValues(["fullVersionList"]).then(function (v) {
  done(v.fullVersionList.find(function (b) { return b.brand === "Google Chrome"; }).version);
});`;

const SWIPE = { actions: [{ type: 'pointer', id: 'finger', parameters: { pointerType: 'touch' }, actions: [
  { type: 'pointerMove', duration: 0, x: 150, y: 400 }, { type: 'pointerDown', button: 0 },
  { type: 'pointerMove', duration: 400, x: 150, y: 250 }, { type: 'pointerUp', button: 0 }] }] };

function frameSummary(deltas) {
  const sorted = [...deltas].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  const seconds = deltas.reduce((sum, delta) => sum + delta, 0) / 1000;
  return { frames: deltas.length, medianMs: median, medianHz: Math.round(1000 / median), meanHz: Math.round(deltas.length / seconds) };
}

// A phone can change its display mode after a touch. So one session measures a still page, an
// animated page, and an animated page after a swipe.
async function collectFrameRate(t, outDir) {
  const { sessionId: id } = await wd('POST', '/session', capabilities(t), 600_000);
  const pageScript = (script, args = []) => wd('POST', `/session/${id}/execute/async`, { script, args });
  const result = {};
  let chromeVersion;
  try {
    await wd('POST', `/session/${id}/timeouts`, { script: 30_000, pageLoad: 60_000 });
    await wd('POST', `/session/${id}/url`, { url: PAGE });
    chromeVersion = await pageScript(CHROME_VERSION);
    result.still = frameSummary(await pageScript(FRAME_DELTAS, [false]));
    result.animated = frameSummary(await pageScript(FRAME_DELTAS, [true]));
    await wd('POST', `/session/${id}/actions`, SWIPE);
    result.afterSwipe = frameSummary(await pageScript(FRAME_DELTAS, [true]));
  } finally {
    await wd('DELETE', `/session/${id}`).catch((e) => console.error(`${t.name}: session ${id} stop failed: ${e.message}`));
  }
  const out = { source: `browserstack-automate real device ${t.device} Android ${t.osVersion}`, chromeVersion,
    date: new Date().toISOString().slice(0, 10), method: `requestAnimationFrame deltas over 5 s per state on ${PAGE}`, result };
  console.log(`${t.name}: Chrome ${chromeVersion} ${JSON.stringify(result)}`);
  writeFileSync(join(outDir, `${t.name}.json`), JSON.stringify(out, null, 1) + '\n');
}

async function cmdRun(collect, targetsFile, outDir, rest) {
  let targets = JSON.parse(readFileSync(targetsFile, 'utf8'));
  const only = rest.indexOf('--only');
  if (only >= 0) targets = targets.filter((t) => rest[only + 1].split(',').includes(t.name));
  const p = rest.indexOf('--parallel');
  const parallel = p >= 0 ? Number(rest[p + 1]) : 1;
  mkdirSync(outDir, { recursive: true });
  const queue = targets.filter((t) => !existsSync(join(outDir, `${t.name}.json`)));
  const failures = [];
  await Promise.all(Array.from({ length: parallel }, async () => {
    for (let t = queue.shift(); t; t = queue.shift()) {
      try {
        await collect(t, outDir);
      } catch (e) {
        failures.push(`${t.name}: ${e.message}`);
        console.error(`${t.name}: FAILED ${e.message}`);
      }
    }
  }));
  if (failures.length) {
    writeFileSync(join(outDir, 'failures.log'), failures.join('\n') + '\n', { flag: 'a' });
    process.exitCode = 1;
  }
}

async function cmdPlan() {
  console.log(JSON.stringify(await api('/plan.json')));
}

async function cmdBrowsers(out) {
  const all = await api('/browsers.json');
  const keep = all.filter((b) => b.browser === 'chrome' || b.browser === 'android' || (b.os === 'android' && b.real_mobile));
  writeFileSync(out, JSON.stringify(keep, null, 1) + '\n');
  console.log(`${keep.length} of ${all.length} rows saved`);
}

// Writes the page script for a local check with no BrowserStack session.
function cmdScript(out, family) {
  writeFileSync(out, collectorScript(catalogFonts(family)));
}

const [cmd, ...args] = process.argv.slice(2);
const commands = { plan: cmdPlan, browsers: cmdBrowsers, script: cmdScript, run: (a, b, ...r) => cmdRun(collectOne, a, b, r),
  'frame-rate': (a, b, ...r) => cmdRun(collectFrameRate, a, b, r) };
if (!commands[cmd]) {
  console.error('usage: browserstack_collect.mjs plan | browsers <out.json> | script <out.js> <windows|macos|android> | run|frame-rate <targets.json> <out-dir> [--only a,b] [--parallel N]');
  process.exit(2);
}
await commands[cmd](...args);
