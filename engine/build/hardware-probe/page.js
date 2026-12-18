// Page-only probe sections: screen and window, media features, emoji, voices,
// plugins, iframes, workers and the request headers. window.__probe(options)
// returns the result object that README.md describes. consistency.js holds the
// rectangle, canvas read-back and pointer-type sections.

const EMOJI = ["\u{1F600}", "\u{1F44D}\u{1F3FD}", "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}", "\u{1F1FA}\u{1F1F8}",
  "\u2764\uFE0F", "\u{1FAE0}", "\u{1F972}", "\u263A", "\u270C\uFE0F", "\u{1F9D1}\u200D\u{1F4BB}"];
const EMOJI_FAMILIES = ["Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", "Samsung Color Emoji",
  "Twemoji Mozilla", "Android Emoji", "EmojiOne Color"];
const RESOLUTION_STEPS = 1024;

const mq = (q) => matchMedia(q).matches;

// The largest value v for which `(min-<feature>: v px)` matches.
function mediaPixels(win, feature) {
  let lo = 0, hi = 20000;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (win.matchMedia("(min-" + feature + ": " + mid + "px)").matches) lo = mid; else hi = mid - 1;
  }
  return lo;
}

// The dppx value of the resolution media feature: devicePixelRatio when the
// feature equals it, else the largest multiple of 1/RESOLUTION_STEPS that
// `(min-resolution)` matches. Android ratios are dpi/160, so a multiple of
// 1/1024 holds each catalog ratio exactly (2.8125 is 450 dpi).
function mediaResolution(win) {
  const dpr = win.devicePixelRatio;
  if (win.matchMedia("(resolution: " + dpr + "dppx)").matches) return dpr;
  let lo = 0, hi = 16 * RESOLUTION_STEPS;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (win.matchMedia("(min-resolution: " + mid / RESOLUTION_STEPS + "dppx)").matches) lo = mid; else hi = mid - 1;
  }
  return lo === 0 ? null : lo / RESOLUTION_STEPS;
}

function screenInfo(win) {
  const s = win.screen;
  return {
    width: s.width, height: s.height, availWidth: s.availWidth, availHeight: s.availHeight,
    availLeft: s.availLeft, availTop: s.availTop, colorDepth: s.colorDepth, pixelDepth: s.pixelDepth,
    orientation: s.orientation ? s.orientation.type : null, dpr: win.devicePixelRatio,
    innerWidth: win.innerWidth, innerHeight: win.innerHeight, outerWidth: win.outerWidth,
    outerHeight: win.outerHeight, screenX: win.screenX, screenY: win.screenY,
    visualViewport: win.visualViewport ? [win.visualViewport.width, win.visualViewport.height] : null,
    mqDeviceWidth: mediaPixels(win, "device-width"), mqDeviceHeight: mediaPixels(win, "device-height"),
    mqWidth: mediaPixels(win, "width"), mqResolution: mediaResolution(win),
    pointer: ["coarse", "fine", "none"].find((p) => win.matchMedia("(pointer: " + p + ")").matches) || null,
    hover: ["hover", "none"].find((h) => win.matchMedia("(hover: " + h + ")").matches) || null,
    colorGamut: ["rec2020", "p3", "srgb"].find((g) => win.matchMedia("(color-gamut: " + g + ")").matches) || null,
  };
}

function emojiShape(text) {
  const c = new OffscreenCanvas(40, 40);
  const x = c.getContext("2d");
  x.font = "32px sans-serif";
  x.textBaseline = "top";
  x.fillText(text, 2, 2);
  const a = x.getImageData(0, 0, 40, 40).data;
  let bits = "", inked = 0;
  for (let i = 3; i < a.length; i += 4) {
    const on = a[i] > 128;
    bits += on ? "1" : "0";
    inked += on;
  }
  return { hash: hash(bits), inked };
}

function emojiInfo() {
  const measure = measurer();
  const widths = EMOJI.map((e) => measure("48px sans-serif", e));
  const presence = fontPresence(EMOJI_FAMILIES);
  // A text font can hold U+263A or U+2764, so only the astral emoji name the emoji face.
  // A fallback face draws 0.11 px narrower at 48 px than the same face as the
  // primary font (Chrome 149, Noto Color Emoji), so equal means within 0.25 px.
  const astral = EMOJI.filter((e) => e.codePointAt(0) > 0xffff);
  const resolvesTo = EMOJI_FAMILIES.filter((f) => presence[f] &&
    astral.every((e) => Math.abs(measure("48px " + cssFamily(f), e) - measure("48px sans-serif", e)) < 0.25));
  return { emoji: EMOJI, widths, presence, resolvesTo, shape: emojiShape(EMOJI[0]) };
}

// For each generic family, the present listed families with the same test-string widths.
function genericInfo(families, presence) {
  const widths = textWidths(GENERIC_FAMILIES);
  const listed = textWidths(families);
  const out = {};
  for (const g of GENERIC_FAMILIES) {
    out[g] = { widths: widths[g], matches: families.filter((f) => presence[f] &&
      JSON.stringify(listed[f]) === JSON.stringify(widths[g])) };
  }
  return out;
}

function pageFonts(families) {
  const base = fontSection(families);
  return Object.assign(base, { widths: textWidths(families), generics: genericInfo(families, base.presence),
    testStrings: TEST_STRINGS });
}

function voiceList() {
  return speechSynthesis.getVoices().map((v) => ({ name: v.name, lang: v.lang,
    localService: v.localService, default: v.default, voiceURI: v.voiceURI }));
}

// A browser can fire voiceschanged more than once while its voice sources load
// (24 voices in two events at 2 and 5 ms on a Windows 11 machine), so the list is read
// after VOICES_QUIET_MS with no event, at most VOICES_MAX_MS after the start.
const VOICES_QUIET_MS = 5000;
const VOICES_MAX_MS = 15000;

async function voicesInfo() {
  const firstCall = voiceList().length;
  const started = performance.now();
  const events = [];
  await new Promise((resolve) => {
    let quiet = setTimeout(resolve, VOICES_QUIET_MS);
    speechSynthesis.addEventListener("voiceschanged", () => {
      events.push({ ms: Math.round(performance.now() - started), length: speechSynthesis.getVoices().length });
      clearTimeout(quiet);
      quiet = setTimeout(resolve, VOICES_QUIET_MS);
    });
    setTimeout(resolve, VOICES_MAX_MS);
  });
  return { firstCall, voiceschanged: events.length > 0, events, waitedMs: Math.round(performance.now() - started),
    voices: voiceList() };
}

// Volume 0: a collector on a real machine must not make a sound.
function speakInfo() {
  return new Promise((resolve) => {
    const events = [];
    const t0 = performance.now();
    const u = new SpeechSynthesisUtterance("Hardware probe check.");
    u.volume = 0;
    const done = (timedOut) => { speechSynthesis.cancel(); resolve({ events, timedOut }); };
    for (const name of ["start", "boundary", "end", "error"]) {
      u.addEventListener(name, (e) => {
        events.push({ type: name, ms: Math.round(performance.now() - t0), error: e.error || null });
        if (name === "end" || name === "error") done(false);
      });
    }
    setTimeout(() => done(true), 6000);
    speechSynthesis.speak(u);
  });
}

function canvasHash() {
  const c = document.createElement("canvas");
  c.width = 240; c.height = 60;
  const x = c.getContext("2d");
  x.textBaseline = "top"; x.font = "16px Arial"; x.fillStyle = "#f60"; x.fillRect(100, 1, 62, 20);
  x.fillStyle = "#069"; x.fillText("hw probe \u{1F600} 1.0", 2, 15);
  return hash(c.toDataURL());
}

async function audioHash() {
  const ctx = new OfflineAudioContext(1, 5000, 44100);
  const osc = ctx.createOscillator();
  osc.type = "triangle"; osc.frequency.value = 10000;
  const comp = ctx.createDynamicsCompressor();
  osc.connect(comp); comp.connect(ctx.destination); osc.start(0);
  const d = (await ctx.startRendering()).getChannelData(0);
  let s = 0;
  for (let i = 4500; i < 5000; i++) s += Math.abs(d[i]);
  return s.toFixed(12);
}

async function localFontAccess() {
  let permission = null;
  try {
    permission = (await navigator.permissions.query({ name: "local-fonts" })).state;
  } catch (e) {
    permission = "err " + e.name;
  }
  return { queryLocalFonts: typeof window.queryLocalFonts, permission };
}

function plugins() {
  return { plugins: Array.from(navigator.plugins).map((p) => p.name),
    mimeTypes: Array.from(navigator.mimeTypes).map((m) => m.type), pdfViewerEnabled: navigator.pdfViewerEnabled };
}

// frame.html answers {cmd: "collect"} with frameProbe(); a cross-site frame
// swaps 127.0.0.1 and localhost, so it runs in its own renderer process.
function frameProbe(families) {
  return section(async () => ({
    navigator: navigatorInfo(navigator), screen: screenInfo(window),
    webgl: glSummary(document.createElement("canvas"), 1), webgl2: glSummary(document.createElement("canvas"), 2),
    plugins: navigator.plugins.length, fonts: fontSection(families),
  }));
}

function crossSiteOrigin() {
  const h = location.hostname;
  const other = h === "127.0.0.1" ? "localhost" : h === "localhost" ? "127.0.0.1" : null;
  return other ? location.protocol + "//" + other + ":" + location.port : null;
}

function iframeProbe(origin, families) {
  return withTimeout(new Promise((resolve) => {
    const f = document.createElement("iframe");
    f.src = origin + "/frame.html";
    window.addEventListener("message", (e) => { if (e.source === f.contentWindow) resolve(e.data); });
    f.onload = () => f.contentWindow.postMessage({ cmd: "collect", families }, "*");
    document.body.appendChild(f);
  }), 15000, "iframe " + origin);
}

function dedicatedWorker(families, canvasFont) {
  return withTimeout(new Promise((resolve) => {
    const w = new Worker("/worker.js");
    w.onmessage = (e) => resolve(e.data);
    w.onerror = (e) => resolve({ error: e.message });
    w.postMessage({ families, full: true, canvasFont });
  }), 20000, "dedicated worker");
}

function sharedWorker() {
  return withTimeout(new Promise((resolve) => {
    const w = new SharedWorker("/worker.js");
    w.port.onmessage = (e) => resolve(e.data);
    w.port.start();
    w.port.postMessage({ families: [], full: false });
  }), 10000, "shared worker");
}

async function serviceWorker() {
  const reg = await navigator.serviceWorker.register("/sw.js");
  await navigator.serviceWorker.ready;
  const sw = reg.active || reg.waiting || reg.installing;
  return withTimeout(new Promise((resolve) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = (e) => resolve(e.data);
    sw.postMessage("collect", [ch.port2]);
  }), 10000, "service worker");
}

// The quota of this origin from each quota API (host-signal-consistency spec 2.8).
async function storageQuota() {
  const temporary = await new Promise((resolve, reject) =>
    navigator.webkitTemporaryStorage.queryUsageAndQuota((usage, quota) => resolve({ usage, quota }), reject));
  const bucket = await (await navigator.storageBuckets.open("hardware-probe")).estimate();
  const origin = await navigator.storage.estimate();
  return {
    quota: origin.quota, usage: origin.usage,
    temporaryQuota: temporary.quota, temporaryUsage: temporary.usage,
    bucketQuota: bucket.quota, bucketUsage: bucket.usage,
  };
}

async function headers() {
  const r = await fetch("/echo", { cache: "no-store" });
  return r.json();
}

window.__screen = () => screenInfo(window);

// The readable-size box of box.py: 100 CSS px, black on white, two frames later.
window.__box = () => new Promise((resolve) => {
  document.body.replaceChildren();
  document.documentElement.style.background = document.body.style.background = "#fff";
  const box = document.createElement("div");
  box.style.cssText = "position:fixed;left:20px;top:20px;width:100px;height:100px;background:#000;z-index:2147483647";
  document.body.appendChild(box);
  requestAnimationFrame(() => requestAnimationFrame(() => resolve({ innerWidth, innerHeight, dpr: devicePixelRatio })));
});

window.__probe = async (options) => {
  const families = (options && options.fonts) || [];
  const voices = section(voicesInfo);
  const speak = section(() => withTimeout(speakInfo(), 8000, "speak"));
  const other = crossSiteOrigin();
  const canvasFont = textDrawingFont(families);
  const result = {
    probeVersion: 2, collectedAt: new Date().toISOString(), url: location.href,
    navigator: navigatorInfo(navigator), high: await highEntropy(navigator),
    screen: screenInfo(window), plugins: plugins(), localFontAccess: await section(localFontAccess),
    platformApis: await section(() => platformApis(window)),
    storage: await section(storageQuota),
    fonts: await section(() => pageFonts(families)),
    emoji: await section(emojiInfo),
    webgl: await section(() => glInfo(document.createElement("canvas"), 1)),
    webgl2: await section(() => glInfo(document.createElement("canvas"), 2)),
    webgpu: await section(() => withTimeout(gpuInfo(navigator), 8000, "webgpu")),
    canvasHash: await section(canvasHash), audioHash: await section(audioHash),
    masking: await section(window.__masking),
    consistency: await consistency(canvasFont),
    battery: await section(async () => { const b = await navigator.getBattery(); return { charging: b.charging, level: b.level }; }),
    mediaDevices: await section(async () => (await navigator.mediaDevices.enumerateDevices()).map((d) => d.kind)),
    iframe: await section(() => iframeProbe(location.origin, families)),
    crossSiteIframe: other ? await section(() => iframeProbe(other, families)) : { error: "no cross-site origin" },
    dedicatedWorker: await section(() => dedicatedWorker(families, canvasFont)),
    sharedWorker: await section(sharedWorker),
    serviceWorker: await section(serviceWorker),
  };
  result.voices = await voices;
  result.speak = await speak;
  result.headers = await section(headers);
  return result;
};
