#!/usr/bin/env node
// The real-engine cases of automation-port spec 3.3 and of extension-automation
// spec D16. verify-cdp-port.sh runs it
// with a fresh work folder. It owns every process it starts: a private Xvfb
// desktop (private_desktop.py), the probe page server and a core on port 5210.
// It stops them all at the end. Each case prints PASS or FAIL with its reading.

import { spawn, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { createWriteStream, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import http from "node:http";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

const HERE = dirname(fileURLToPath(import.meta.url));
const CORE_PORT = 5210;
const MCP_PORT = 5211;
const PROBE_PORT = 5212;
const PROBE_URL = `http://127.0.0.1:${PROBE_PORT}/cdp-probe.html`;
const DEFAULT_DEVICE = "dell-xps-15-9530-win11";
const DEFAULT_ENGINE_ARGS = ["--no-sandbox", "--ozone-platform=x11", "--password-store=basic"];
const PLAYWRIGHT_VERSION = "1.65.1";
const ACTION_TIMEOUT_MS = 60_000;
const SETTLE_MS = 1_500;

const CASES = {
  "off-launch": "Off launch",
  "off-probe": "Off probe",
  "on-no-client": "On, no client",
  "playwright-connect": "Playwright connect",
  "puppeteer-connect": "Puppeteer connect",
  "http-endpoint": "HTTP endpoint",
  guards: "Guards",
  "human-input-on": "Human input on",
  "human-input-off": "Human input off",
  "lane-order": "Lane order",
  "disconnect-reset": "Disconnect reset",
  "fingerprint-guard": "Fingerprint guard",
  "token-lifetime": "Token lifetime",
  "hidden-display": "Hidden display",
  "api-surfaces": "API surfaces",
  "extension-input-on": "Extension input on",
  "extension-input-off": "Extension input off",
};

const options = parseArgs(process.argv.slice(2));
const dataDir = join(options.work, "data");
const coreLogPath = join(options.work, "core.log");
const coreRequire = createRequire(join(options.repo, "app/core/package.json"));
const { chromium } = coreRequire("playwright-core");
const puppeteer = coreRequire("puppeteer-core");
const WebSocket = createRequire(coreRequire.resolve("puppeteer-core"))("ws");
const results = [];
const state = {};

function parseArgs(argv) {
  const parsed = { engineArgs: [], only: null, baseline: null, keep: null, device: DEFAULT_DEVICE };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => {
      i += 1;
      if (argv[i] === undefined) throw new Error(`${arg} needs a value`);
      return argv[i];
    };
    if (arg === "--chrome") parsed.chrome = value();
    else if (arg === "--repo") parsed.repo = value();
    else if (arg === "--work") parsed.work = value();
    else if (arg === "--device") parsed.device = value();
    else if (arg === "--engine-arg") parsed.engineArgs.push(value());
    else if (arg.startsWith("--engine-arg=")) parsed.engineArgs.push(arg.slice("--engine-arg=".length));
    else if (arg === "--only") parsed.only = new Set(value().split(",").map((id) => id.trim()));
    else if (arg === "--baseline") parsed.baseline = value();
    else if (arg === "--keep") parsed.keep = value();
    else throw new Error(`unknown argument: ${arg}`);
  }
  for (const key of ["chrome", "repo", "work"]) {
    if (!parsed[key]) throw new Error(`--${key} is required`);
  }
  for (const id of parsed.only ?? []) {
    if (!(id in CASES)) throw new Error(`unknown case "${id}"; the cases are ${Object.keys(CASES).join(", ")}`);
  }
  return parsed;
}

function check(condition, message) {
  if (!condition) throw new Error(message);
}

async function runCase(id, body) {
  if (options.only && !options.only.has(id)) return;
  try {
    const detail = await body();
    results.push({ id, ok: true });
    console.log(`PASS ${CASES[id]}: ${detail}`);
  } catch (error) {
    results.push({ id, ok: false });
    console.log(`FAIL ${CASES[id]}: ${error.message}`);
  }
}

function keep(name, value) {
  if (!options.keep) return;
  mkdirSync(options.keep, { recursive: true });
  writeFileSync(join(options.keep, name), typeof value === "string" ? value : JSON.stringify(value, null, 2));
}

// The first stdout line of a child, or an error when it exits or times out.
function firstLine(child, timeoutMs, what) {
  return new Promise((resolve, reject) => {
    let text = "";
    const timer = setTimeout(() => reject(new Error(`${what} gave no line in ${timeoutMs} ms`)), timeoutMs);
    child.stdout.on("data", (chunk) => {
      text += chunk.toString("utf8");
      const end = text.indexOf("\n");
      if (end === -1) return;
      clearTimeout(timer);
      resolve(text.slice(0, end));
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`${what} exited with code ${code} at start`));
    });
  });
}

function exitWithin(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return Promise.race([
    new Promise((resolve) => child.once("exit", () => resolve(true))),
    sleep(timeoutMs).then(() => false),
  ]);
}

async function startDesktop() {
  const code = [
    "import json, sys",
    `sys.path.insert(0, ${JSON.stringify(HERE)})`,
    "from private_desktop import PrivateDesktop",
    "desktop = PrivateDesktop()",
    "desktop.start()",
    "print(json.dumps(desktop.env), flush=True)",
    "sys.stdin.read()",
    "desktop.stop()",
  ].join("\n");
  const child = spawn("python3", ["-I", "-c", code], { stdio: ["pipe", "pipe", "inherit"] });
  const env = JSON.parse(await firstLine(child, 30_000, "the private desktop"));
  return {
    env,
    stop: async () => {
      child.stdin.end();
      if (!(await exitWithin(child, 15_000))) child.kill("SIGKILL");
    },
  };
}

function startProbeServer() {
  const page = readFileSync(join(HERE, "cdp-probe.html"));
  const server = http.createServer((request, response) => {
    if (request.url !== "/cdp-probe.html") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(page);
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(PROBE_PORT, "127.0.0.1", () =>
      resolve({ stop: () => new Promise((done) => server.close(() => done())) }),
    );
  });
}

async function startCore(desktopEnv) {
  const env = {
    ...process.env,
    ...desktopEnv,
    ANTIDETECT_DATA_DIR: dataDir,
    ANTIDETECT_PORT: String(CORE_PORT),
    ANTIDETECT_ENGINE_PATH: options.chrome,
    ANTIDETECT_ENGINE_ARGS: [...DEFAULT_ENGINE_ARGS, ...options.engineArgs].join(" "),
    ANTIDETECT_MCP_ENABLED: "true",
    ANTIDETECT_MCP_PORT: String(MCP_PORT),
  };
  delete env.WAYLAND_DISPLAY;
  delete env.WAYLAND_SOCKET;
  const log = createWriteStream(coreLogPath);
  const tsx = join(options.repo, "app/core/node_modules/.bin/tsx");
  const child = spawn(tsx, [join(options.repo, "app/core/src/main.ts")], {
    env,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  const stop = async () => {
    if (child.exitCode === null && child.signalCode === null) process.kill(-child.pid, "SIGTERM");
    if (!(await exitWithin(child, 30_000))) process.kill(-child.pid, "SIGKILL");
    await new Promise((resolve) => log.end(resolve));
  };
  for (const deadline = Date.now() + 90_000; Date.now() < deadline; await sleep(500)) {
    if (child.exitCode !== null) throw new Error(`the core exited with code ${child.exitCode}; see ${coreLogPath}`);
    const health = await request("GET", "/api/health").catch((error) => {
      if (error.code === "ECONNREFUSED") return null;
      throw error;
    });
    if (health?.status === 200) return { stop };
  }
  await stop();
  throw new Error(`the core did not answer /api/health in 90 s; see ${coreLogPath}`);
}

function request(method, path, { body, headers = {}, port = CORE_PORT, timeoutMs = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const sent = payload ? { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } : {};
    const req = http.request(
      { host: "127.0.0.1", port, method, path, headers: { ...sent, ...headers } },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          const json = /^\s*[[{]/.test(text) ? JSON.parse(text) : null;
          resolve({ status: res.statusCode, text, json });
        });
      },
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`${method} ${path} took over ${timeoutMs} ms`)));
    req.on("error", reject);
    req.end(payload);
  });
}

async function api(method, path, body) {
  const res = await request(method, path, body === undefined ? {} : { body });
  check(res.status >= 200 && res.status < 300, `${method} ${path} answered ${res.status}: ${res.text}`);
  return res.json;
}

async function mcp(name, args) {
  const res = await request("POST", "/", {
    port: MCP_PORT,
    headers: { accept: "application/json, text/event-stream" },
    body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
  });
  const result = res.json?.result;
  check(res.status === 200 && result, `MCP ${name} answered ${res.status}: ${res.text}`);
  check(!result.isError, `MCP ${name} failed: ${result.content?.[0]?.text}`);
  return result.structuredContent ?? JSON.parse(result.content[0].text);
}

// The save route of the editor, which also sends the extension switch to a
// running engine.
async function patchAutomation(id, fields) {
  const detail = await api("GET", `/api/profiles/${id}`);
  const profileOptions = structuredClone(detail.options);
  Object.assign(profileOptions.automation, fields);
  await api("PATCH", `/api/profiles/${id}`, { options: profileOptions });
}

async function createProfile(name, cdp, automation = {}) {
  const created = await api("POST", "/api/profiles", { name, deviceProfileId: options.device });
  // The MCP calls below need the Allow agents switch (app spec D26).
  await patchAutomation(created.id, { cdp, allowAgents: true, ...automation });
  return created.id;
}

const running = new Set();

async function launch(id, display = "visible") {
  const ack = await api("POST", `/api/profiles/${id}/launch`, { display });
  running.add(id);
  return ack;
}

async function stopProfile(id) {
  await api("POST", `/api/profiles/${id}/stop`, {});
  running.delete(id);
}
const tool = (id, name, args = {}) => api("POST", `/api/profiles/${id}/tools/${name}`, args);

async function navigateProbe(id) {
  await tool(id, "navigate", { url: PROBE_URL });
  await sleep(SETTLE_MS);
}

// The report through the isolated world of the private endpoint, which the
// page cannot observe.
async function readProbe(id) {
  const result = await tool(id, "evaluate", { script: "document.getElementById('report').textContent" });
  check(result.ok, `evaluate failed: ${result.error}`);
  return JSON.parse(result.json);
}

async function readProbeInPage(page) {
  return JSON.parse(await page.evaluate(() => document.getElementById("report").textContent));
}

function probeVerdict(report) {
  return { webdriver: report.webdriver, stackGetterCalled: report.stackGetterCalled, automationGlobals: report.automationGlobals };
}

// Chromium rewrites its process title (SetProcessTitleFromCommandLine), so
// cmdline holds one string with the switches joined by spaces. The work folder
// of verify-cdp-port.sh comes from mktemp and holds no space.
function readProcessArgs(pid) {
  const args = readFileSync(`/proc/${pid}/cmdline`, "utf8").split("\0").filter(Boolean);
  return args.length === 1 ? args[0].split(" ").filter(Boolean) : args;
}

function readParent(pid) {
  const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
  return Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
}

function livePids() {
  return readdirSync("/proc").filter((name) => /^\d+$/.test(name)).map(Number);
}

// The browser process of a profile: the engine binary with the profile's
// user-data-dir and no --type switch.
function browserPid(profileId) {
  for (const pid of livePids()) {
    let args;
    try {
      args = readProcessArgs(pid);
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "ESRCH" || error.code === "EACCES") continue;
      throw error;
    }
    const ownsProfile = args.some((arg) => arg.startsWith("--user-data-dir=") && arg.includes(profileId));
    if (args[0] === options.chrome && ownsProfile && !args.some((arg) => arg.startsWith("--type="))) return pid;
  }
  throw new Error(`no browser process of profile ${profileId}`);
}

function processTree(root) {
  const parents = new Map();
  for (const pid of livePids()) {
    try {
      parents.set(pid, readParent(pid));
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ESRCH") throw error;
    }
  }
  const tree = new Set([root]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const [pid, parent] of parents) {
      if (tree.has(parent) && !tree.has(pid)) {
        tree.add(pid);
        grew = true;
      }
    }
  }
  return tree;
}

// The listening TCP sockets that a process of the engine tree holds.
function engineListeners(pid) {
  const tree = processTree(pid);
  const lines = execFileSync("ss", ["-ltnpH"], { encoding: "utf8" }).split("\n");
  return lines.filter((line) => [...line.matchAll(/pid=(\d+),/g)].some((match) => tree.has(Number(match[1]))));
}

function devtoolsArgs(pid) {
  return readProcessArgs(pid).filter((arg) => arg.startsWith("--remote-debugging-"));
}

const endpointPath = (url) => new URL(url).pathname;
const tokenOf = (cdp) => endpointPath(cdp.wsEndpoint).split("/")[3];

function openCdp(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, { perMessageDeflate: false });
    socket.once("open", () => resolve(cdpClient(socket)));
    socket.once("error", reject);
    socket.once("unexpected-response", (req, res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        reject(Object.assign(new Error(`the upgrade answered ${res.statusCode}: ${body}`), { status: res.statusCode, body }));
        req.destroy();
      });
    });
  });
}

function cdpClient(socket) {
  let next = 1;
  const waiting = new Map();
  socket.on("message", (data) => {
    const message = JSON.parse(String(data));
    const pending = waiting.get(message.id);
    if (!pending) return;
    waiting.delete(message.id);
    if (message.error) pending.reject(new Error(message.error.message));
    else pending.resolve(message.result);
  });
  return {
    send(method, params = {}) {
      const id = next;
      next += 1;
      socket.send(JSON.stringify({ id, method, params }));
      return new Promise((resolve, reject) => waiting.set(id, { resolve, reject }));
    },
    close() {
      const closed = new Promise((resolve) => socket.once("close", resolve));
      socket.close();
      return closed;
    },
  };
}

async function connectPlaywright(endpoint) {
  const browser = await chromium.connectOverCDP(endpoint, { noDefaults: true, timeout: ACTION_TIMEOUT_MS });
  for (const deadline = Date.now() + 10_000; Date.now() < deadline; await sleep(200)) {
    const page = browser.contexts()[0]?.pages()[0];
    if (page) return { browser, page };
  }
  await browser.close();
  throw new Error("the default context has no page");
}

// A client close can return before the close frame reaches the core (Puppeteer's
// disconnect() does), and the core then runs the reset of spec 2.7. Until both
// end, the endpoint answers 409 cdp_busy, so the next case waits for it.
async function waitForRelease(endpoint) {
  const path = `${endpointPath(endpoint)}/json/version`;
  let last;
  for (const deadline = Date.now() + 10_000; Date.now() < deadline; await sleep(100)) {
    last = await request("GET", path);
    if (last.status !== 409) return;
  }
  throw new Error(`the endpoint stayed busy 10 s after the client left: ${last.status} ${last.text}`);
}

// Connect, run body on the profile's first page, then disconnect.
async function withPlaywright(endpoint, body) {
  const { browser, page } = await connectPlaywright(endpoint);
  try {
    return await body(page, browser);
  } finally {
    await browser.close();
    await waitForRelease(endpoint);
  }
}

// A page that loads under the pointer of an earlier case gets one trusted
// mousemove at load (seen on the 159 engine), so the counts start at scriptStart.
async function scriptedInput(page) {
  await page.goto(PROBE_URL, { timeout: ACTION_TIMEOUT_MS });
  const scriptStart = (await readProbeInPage(page)).events.length;
  await page.click("#target", { timeout: ACTION_TIMEOUT_MS });
  await page.fill("#field", "abc", { timeout: ACTION_TIMEOUT_MS });
  await sleep(300);
  return { ...(await readProbeInPage(page)), scriptStart };
}

function inputStats(report) {
  const events = report.events.slice(report.scriptStart);
  const down = events.findIndex((event) => event.type === "mousedown");
  check(down !== -1, "the probe saw no mousedown");
  const up = events.findIndex((event, index) => index > down && event.type === "mouseup");
  check(up !== -1, "the probe saw no mouseup after the mousedown");
  return {
    movesBeforeDown: events.slice(0, down).filter((event) => event.type === "mousemove").length,
    dwellMs: Math.round(events[up].t - events[down].t),
    keydowns: events.filter((event) => event.type === "keydown").length,
    keyups: events.filter((event) => event.type === "keyup").length,
  };
}

function filesHolding(root, needles) {
  const hits = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      const stat = lstatSync(path);
      if (stat.isDirectory()) walk(path);
      else if (stat.isFile() && needles.some((needle) => readFileSync(path).includes(needle))) hits.push(path);
    }
  };
  walk(root);
  return hits;
}

async function offGroup() {
  await runCase("off-launch", async () => {
    state.offId = await createProfile("cdp-off", { enabled: false, humanInput: true });
    state.offAck = await launch(state.offId);
    const pid = browserPid(state.offId);
    check(devtoolsArgs(pid).length === 0, `the engine has ${devtoolsArgs(pid).join(" ")}`);
    const listeners = engineListeners(pid);
    check(listeners.length === 0, `ss lists engine sockets: ${listeners.join(" | ")}`);
    const route = await request("GET", `/cdp/${state.offId}/x/json/version`);
    check(route.status === 404 && route.text.includes("cdp_off"), `the CDP route answered ${route.status}: ${route.text}`);
    check(state.offAck.cdp === null, `the launch reply carries cdp ${JSON.stringify(state.offAck.cdp)}`);
    return `pid ${pid}, no DevTools switch, no listening socket, 404 cdp_off`;
  });
  await runCase("off-probe", async () => {
    check(state.offId, "the profile with the switch off did not launch");
    await navigateProbe(state.offId);
    state.offReport = probeVerdict(await readProbe(state.offId));
    keep("off-probe.json", state.offReport);
    const expected = options.baseline
      ? probeVerdict(JSON.parse(readFileSync(options.baseline, "utf8")))
      : { webdriver: false, stackGetterCalled: false, automationGlobals: [] };
    check(isDeepStrictEqual(state.offReport, expected), `read ${JSON.stringify(state.offReport)}, want ${JSON.stringify(expected)}`);
    return `${JSON.stringify(state.offReport)}, ${options.baseline ? "equal to the baseline" : "the R2 values (no baseline file given)"}`;
  });
  if (state.offId) {
    state.offSurfaces = await surfaces(state.offId, state.offAck);
    await stopProfile(state.offId);
  }
}

// The cdp of every surface that lists a running profile (spec 2.9).
async function surfaces(id, ack) {
  const list = await api("GET", "/api/profiles");
  const detail = await api("GET", `/api/profiles/${id}`);
  const listed = await mcp("list_profiles", {});
  const infos = Array.isArray(listed) ? listed : listed.profiles;
  return {
    launch: ack.cdp,
    summary: list.find((profile) => profile.id === id)?.cdp,
    detail: detail.cdp,
    mcp: infos.find((profile) => profile.id === id)?.cdp,
  };
}

async function onGroup() {
  await runCase("on-no-client", async () => {
    state.onId = await createProfile("cdp-on", { enabled: true, humanInput: true });
    state.onAck = await launch(state.onId);
    const cdp = state.onAck.cdp;
    check(cdp?.wsEndpoint && cdp?.httpEndpoint, `the launch reply carries cdp ${JSON.stringify(cdp)}`);
    const pid = browserPid(state.onId);
    check(isDeepStrictEqual(devtoolsArgs(pid), ["--remote-debugging-pipe"]), `the engine has ${devtoolsArgs(pid).join(" ")}`);
    check(engineListeners(pid).length === 0, `ss lists engine sockets: ${engineListeners(pid).join(" | ")}`);
    state.onSurfaces = await surfaces(state.onId, state.onAck);
    await navigateProbe(state.onId);
    const report = probeVerdict(await readProbe(state.onId));
    keep("on-no-client-probe.json", report);
    const offReading = state.offReport ?? { webdriver: false, stackGetterCalled: false, automationGlobals: [] };
    check(isDeepStrictEqual(report, offReading), `read ${JSON.stringify(report)}, the off probe read ${JSON.stringify(offReading)}`);
    const version = await request("GET", `${endpointPath(cdp.httpEndpoint)}/json/version`);
    // The launch binds the device to the engine's release, so the page's
    // navigator.userAgent is the device User-Agent of this launch.
    const read = await tool(state.onId, "evaluate", { script: "JSON.stringify(navigator.userAgent)" });
    check(read.ok, `evaluate failed: ${read.error}`);
    const pageAgent = JSON.parse(read.json);
    check(version.status === 200, `/json/version answered ${version.status}: ${version.text}`);
    check(version.json["User-Agent"] === pageAgent, `/json/version User-Agent is ${version.json["User-Agent"]}, the page reads ${pageAgent}`);
    return `pipe switch only, no socket, probe ${JSON.stringify(report)}, /json/version 200 with the page User-Agent ${pageAgent}`;
  });
  const cdp = state.onAck?.cdp;
  const needOn = () => check(cdp, "the profile with the switch on did not launch with an endpoint");

  await runCase("api-surfaces", async () => {
    needOn();
    const on = state.onSurfaces;
    for (const surface of ["summary", "detail", "mcp"]) {
      check(isDeepStrictEqual(on[surface], on.launch), `${surface} cdp ${JSON.stringify(on[surface])} differs from the launch reply`);
    }
    const off = state.offSurfaces;
    check(off, "the profile with the switch off did not launch");
    for (const [surface, value] of Object.entries(off)) check(value === null, `${surface} cdp is ${JSON.stringify(value)} with the switch off`);
    return "launch reply, summary, detail and list_profiles carry the same cdp; all null with the switch off; the fake engine part is the core API test";
  });

  await runCase("guards", async () => {
    needOn();
    const path = endpointPath(cdp.httpEndpoint);
    const wrong = await request("GET", `/cdp/${state.onId}/${"A".repeat(43)}/json/version`);
    check(wrong.status === 404 && wrong.text.includes("cdp_off"), `a wrong token got ${wrong.status}: ${wrong.text}`);
    const origin = await request("GET", `${path}/json/version`, { headers: { origin: "https://example.com" } });
    check(origin.status === 403 && origin.text.includes("cdp_origin_refused"), `an Origin got ${origin.status}: ${origin.text}`);
    const host = await request("GET", `${path}/json/version`, { headers: { host: `evil.test:${CORE_PORT}` } });
    check(host.status === 403 && host.text.includes("cdp_bad_host"), `a foreign Host got ${host.status}: ${host.text}`);
    const holder = await openCdp(cdp.wsEndpoint);
    try {
      const second = await openCdp(cdp.wsEndpoint).then(
        (client) => client.close().then(() => ({ status: 101, body: "" })),
        (error) => error,
      );
      check(second.status === 409 && String(second.body).includes("cdp_busy"), `a second client got ${second.status}: ${second.body ?? second.message}`);
    } finally {
      await holder.close();
      await waitForRelease(cdp.wsEndpoint);
    }
    return "404 cdp_off, 403 cdp_origin_refused, 403 cdp_bad_host, 409 cdp_busy";
  });

  await runCase("playwright-connect", async () => {
    needOn();
    const report = await withPlaywright(cdp.wsEndpoint, async (page) => {
      await scriptedInput(page);
      await sleep(SETTLE_MS);
      return readProbeInPage(page);
    });
    keep("playwright-probe.json", probeVerdict(report));
    check(report.stackGetterCalled === true, "the probe did not see the Runtime.enable stack getter call");
    return `goto, click and fill passed; stack getter called (D13); webdriver ${report.webdriver}`;
  });

  await runCase("disconnect-reset", async () => {
    needOn();
    await withPlaywright(cdp.wsEndpoint, (page) => page.goto(PROBE_URL, { timeout: ACTION_TIMEOUT_MS }));
    await sleep(SETTLE_MS);
    const client = await openCdp(cdp.wsEndpoint);
    try {
      const { targetInfos } = await client.send("Target.getTargets");
      const pages = targetInfos.filter((target) => target.type === "page");
      check(pages.length > 0, "Target.getTargets lists no page");
      const attached = pages.filter((target) => target.attached);
      check(attached.length === 0, `attached pages after the disconnect: ${attached.map((target) => target.url).join(", ")}`);
      return `${pages.length} page targets, none attached`;
    } finally {
      await client.close();
      await waitForRelease(cdp.wsEndpoint);
    }
  });

  await runCase("http-endpoint", async () => {
    needOn();
    const pages = await withPlaywright(cdp.httpEndpoint, async (page, browser) => browser.contexts()[0].pages().length);
    return `connectOverCDP(httpEndpoint) found ${pages} page(s) through /json/version`;
  });

  await runCase("puppeteer-connect", async () => {
    needOn();
    const browser = await puppeteer.connect({ browserWSEndpoint: cdp.wsEndpoint, defaultViewport: null, protocolTimeout: ACTION_TIMEOUT_MS });
    try {
      const [page] = await browser.pages();
      check(page, "puppeteer found no page");
      await page.goto(PROBE_URL, { timeout: ACTION_TIMEOUT_MS });
      await page.click("#target");
      await page.type("#field", "abc");
      const value = await page.$eval("#field", (field) => field.value);
      check(value === "abc", `the field holds "${value}"`);
    } finally {
      await browser.disconnect();
      await waitForRelease(cdp.wsEndpoint);
    }
    return "goto, click and type passed";
  });

  await runCase("human-input-on", async () => {
    needOn();
    // The Puppeteer case left the pointer on #target, and a path to the point
    // where it rests is one move. The move away lands before goto resets the probe.
    const report = await withPlaywright(cdp.wsEndpoint, async (page) => {
      await page.mouse.move(10, 10);
      return scriptedInput(page);
    });
    const stats = inputStats(report);
    check(stats.movesBeforeDown > 5, `${stats.movesBeforeDown} mousemove events before mousedown`);
    check(stats.dwellMs >= 30, `mouseup ${stats.dwellMs} ms after mousedown`);
    check(stats.keydowns === 3 && stats.keyups === 3, `${stats.keydowns} keydown and ${stats.keyups} keyup events`);
    return JSON.stringify(stats);
  });

  await runCase("lane-order", async () => {
    needOn();
    const presses = await withPlaywright(cdp.wsEndpoint, async (page) => {
      await page.goto(PROBE_URL, { timeout: ACTION_TIMEOUT_MS });
      const centre = (id) =>
        page.evaluate((element) => {
          const rect = document.getElementById(element).getBoundingClientRect();
          return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
        }, id);
      const [target, second] = [await centre("target"), await centre("second")];
      // page.click arms Playwright's hit target check, which stops the mousedown
      // and mouseup of any other element until the click ends, so the probe
      // never sees the MCP press. page.mouse.click sends the same Input.* calls.
      const [scripted, agent] = await Promise.allSettled([
        page.mouse.click(target.x, target.y),
        mcp("click_at", { profile: state.onId, x: second.x, y: second.y }),
      ]);
      check(scripted.status === "fulfilled", `the CDP click failed: ${scripted.reason?.message}`);
      check(agent.status === "fulfilled", `the MCP click failed: ${agent.reason?.message}`);
      const report = await readProbeInPage(page);
      keep("lane-order-events.json", report.events);
      return report.events.filter((event) => event.type === "mousedown" || event.type === "mouseup").map((event) => `${event.type}:${event.target}`);
    });
    const one = ["mousedown:target", "mouseup:target", "mousedown:second", "mouseup:second"];
    const other = [...one.slice(2), ...one.slice(0, 2)];
    check(isDeepStrictEqual(presses, one) || isDeepStrictEqual(presses, other), `the presses interleave: ${presses.join(", ")}`);
    return presses.join(", ");
  });

  await runCase("fingerprint-guard", async () => {
    needOn();
    const contextError = await withPlaywright(cdp.wsEndpoint, (page, browser) =>
      browser.newContext().then(
        () => null,
        (error) => error,
      ),
    );
    check(contextError?.message.includes("browser.contexts()[0]"), `newContext gave: ${contextError?.message ?? "a context"}`);
    const viewportError = await puppeteerDefaultViewportError(cdp.wsEndpoint);
    check(viewportError.includes("defaultViewport: null"), `the default Puppeteer connect gave: ${viewportError}`);
    return "newContext names browser.contexts()[0]; the 800 x 600 viewport names defaultViewport: null";
  });

  await runCase("token-lifetime", async () => {
    needOn();
    await stopProfile(state.onId);
    const relaunched = await launch(state.onId);
    check(relaunched.cdp, "the new launch carries no cdp");
    const old = await request("GET", `${endpointPath(cdp.httpEndpoint)}/json/version`);
    check(old.status === 404, `the old endpoint answered ${old.status}: ${old.text}`);
    const tokens = [tokenOf(cdp), tokenOf(relaunched.cdp)];
    check(tokens[0] !== tokens[1], "the new launch reuses the old token");
    const files = filesHolding(dataDir, tokens);
    check(files.length === 0, `files hold a token: ${files.join(", ")}`);
    const logged = tokens.filter((token) => readFileSync(coreLogPath, "utf8").includes(token));
    check(logged.length === 0, "the core log holds a token");
    await stopProfile(state.onId);
    return "the old URL gets 404, the new token differs, no file and no log line holds either";
  });
}

// The Puppeteer default (800 x 600) sends Emulation.setDeviceMetricsOverride.
// When Puppeteer hides the refusal at connect, an explicit setViewport reads it.
async function puppeteerDefaultViewportError(endpoint) {
  let browser;
  try {
    browser = await puppeteer.connect({ browserWSEndpoint: endpoint, protocolTimeout: 30_000 });
    const [page] = await browser.pages();
    await page.setViewport({ width: 800, height: 600 });
    return "connect and setViewport succeeded";
  } catch (error) {
    return error.message;
  } finally {
    await browser?.disconnect();
    await waitForRelease(endpoint);
  }
}

async function rawInputGroup() {
  await runCase("human-input-off", async () => {
    const id = await createProfile("cdp-on-raw-input", { enabled: true, humanInput: false });
    const ack = await launch(id);
    try {
      check(ack.cdp, "the launch carries no cdp");
      const stats = inputStats(await withPlaywright(ack.cdp.wsEndpoint, scriptedInput));
      check(stats.movesBeforeDown === 1, `${stats.movesBeforeDown} mousemove events before mousedown`);
      check(stats.keydowns === 0 && stats.keyups === 0, `${stats.keydowns} keydown and ${stats.keyups} keyup events`);
      return JSON.stringify(stats);
    } finally {
      await stopProfile(id);
    }
  });
}

// An MV3 extension whose options page records the mouse events of the probe
// page format. Manifest V3 refuses inline script, so the recorder is a file.
const EXTENSION_FILES = {
  "manifest.json": JSON.stringify({ manifest_version: 3, name: "CDP input probe", version: "1.0.0", options_page: "options.html" }),
  "options.html": [
    "<!doctype html><meta charset='utf-8'><title>extension probe</title>",
    "<body style='margin:0;height:600px'>",
    "<div id='target' style='position:absolute;left:300px;top:200px;width:140px;height:60px;background:#2e8b57'></div>",
    "<pre id='report'></pre><script src='options.js'></script></body>",
  ].join("\n"),
  "options.js": [
    "const events = [];",
    "const report = document.getElementById('report');",
    "const record = (event) => {",
    "  events.push({ type: event.type, t: event.timeStamp, trusted: event.isTrusted, target: event.target.id || 'page' });",
    "  report.textContent = JSON.stringify({ events });",
    "};",
    "for (const type of ['mousemove', 'mousedown', 'mouseup']) window.addEventListener(type, record, true);",
    "report.textContent = JSON.stringify({ events });",
  ].join("\n"),
};

function writeExtension() {
  const folder = join(options.work, "extension-probe");
  mkdirSync(folder, { recursive: true });
  for (const [name, text] of Object.entries(EXTENSION_FILES)) writeFileSync(join(folder, name), text);
  return folder;
}

async function extensionPage(browser) {
  for (const deadline = Date.now() + 10_000; Date.now() < deadline; await sleep(200)) {
    const page = browser.contexts()[0]?.pages().find((candidate) => candidate.url().startsWith("chrome-extension://"));
    if (page) return page;
  }
  throw new Error("Playwright lists no chrome-extension:// page");
}

// Spec D16: human input reaches an extension page with the switch on, and the
// router refuses it with extension_automation_off once the switch is off.
async function extensionGroup() {
  const session = {};
  await runCase("extension-input-on", async () => {
    session.id = await createProfile("cdp-on-extensions", { enabled: true, humanInput: true }, { extensions: true });
    const installed = await mcp("install_extension", { profile: session.id, source: writeExtension() });
    const ack = await launch(session.id);
    check(ack.cdp, "the launch carries no cdp");
    const opened = await mcp("open_extension_page", { profile: session.id, extension: installed.entry.id });
    await sleep(SETTLE_MS);
    session.browser = (await connectPlaywright(ack.cdp.wsEndpoint)).browser;
    session.endpoint = ack.cdp.wsEndpoint;
    session.page = await extensionPage(session.browser);
    await session.page.mouse.move(10, 10);
    const scriptStart = (await readProbeInPage(session.page)).events.length;
    await session.page.click("#target", { timeout: ACTION_TIMEOUT_MS });
    await sleep(300);
    const report = { ...(await readProbeInPage(session.page)), scriptStart };
    keep("extension-input-on-events.json", report.events);
    const untrusted = report.events.filter((event) => !event.trusted);
    check(untrusted.length === 0, `${untrusted.length} untrusted events`);
    const presses = report.events.filter((event) => event.type !== "mousemove").map((event) => `${event.type}:${event.target}`);
    check(isDeepStrictEqual(presses, ["mousedown:target", "mouseup:target"]), `the presses are ${presses.join(", ")}`);
    const stats = inputStats(report);
    check(stats.movesBeforeDown > 5, `${stats.movesBeforeDown} mousemove events before mousedown`);
    check(stats.dwellMs >= 30, `mouseup ${stats.dwellMs} ms after mousedown`);
    return `${opened.tab} ${session.page.url()}: trusted press on #target, movesBeforeDown ${stats.movesBeforeDown}, dwellMs ${stats.dwellMs}`;
  });
  await runCase("extension-input-off", async () => {
    check(session.page, "the extension page of the case with the switch on did not open");
    await patchAutomation(session.id, { extensions: false });
    const before = (await readProbeInPage(session.page)).events.length;
    const refusal = await session.page.mouse.click(350, 230).then(
      () => null,
      (error) => error,
    );
    check(refusal?.message.includes("extension_automation_off"), `the click gave: ${refusal?.message ?? "no error"}`);
    await sleep(SETTLE_MS);
    const after = (await readProbeInPage(session.page)).events.slice(before);
    check(after.length === 0, `the page got ${after.length} events: ${after.map((event) => event.type).join(", ")}`);
    return `page.mouse.click refused with extension_automation_off, no event reached the page`;
  });
  if (session.browser) {
    await session.browser.close();
    await waitForRelease(session.endpoint);
  }
  if (session.id && running.has(session.id)) await stopProfile(session.id);
}

async function hiddenGroup() {
  await runCase("hidden-display", async () => {
    check(state.onId, "the profile with the switch on was not created");
    if (running.has(state.onId)) await stopProfile(state.onId);
    const ack = await launch(state.onId, "hidden");
    try {
      check(ack.display === "hidden" && ack.cdp, `the hidden launch replied ${JSON.stringify(ack)}`);
      await withPlaywright(ack.cdp.wsEndpoint, scriptedInput);
      return "the hidden launch serves the endpoint; goto, click and fill passed";
    } finally {
      await stopProfile(state.onId);
    }
  });
}

async function main() {
  const version = coreRequire("playwright-core/package.json").version;
  check(version === PLAYWRIGHT_VERSION, `playwright-core is ${version}, the checks pin ${PLAYWRIGHT_VERSION}`);
  const stops = [];
  try {
    const desktop = await startDesktop();
    stops.push(desktop.stop);
    stops.push((await startProbeServer()).stop);
    stops.push((await startCore(desktop.env)).stop);
    console.log(`verify-cdp-port: engine ${options.chrome}, core on ${CORE_PORT}, display ${desktop.env.DISPLAY}`);
    await offGroup();
    await onGroup();
    await rawInputGroup();
    await extensionGroup();
    await hiddenGroup();
  } finally {
    for (const id of running) {
      await stopProfile(id).catch((error) => console.error(`verify-cdp-port: stop of ${id} failed: ${error.message}`));
    }
    for (const stop of stops.reverse()) {
      await stop().catch((error) => console.error(`verify-cdp-port: cleanup failed: ${error.message}`));
    }
    if (existsSync(coreLogPath)) keep("core.log", readFileSync(coreLogPath, "utf8"));
  }
  const failed = results.filter((result) => !result.ok);
  console.log(`verify-cdp-port: ${results.length - failed.length} passed, ${failed.length} failed`);
  return failed.length === 0 ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(`verify-cdp-port: ${error.stack ?? error.message}`);
    process.exit(1);
  },
);
