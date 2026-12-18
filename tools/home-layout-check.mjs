#!/usr/bin/env node
// The headless layout check of docs/specs/2026-12-14-home-layout.md (3.3: tile height, locale
// slot, +N, no panel, no cut-off, toast place, and the table rows of V3). It starts a core on
// the fake engine in a temporary data folder with the built UI (app/ui/dist), seeds profiles,
// tags and groups through the HTTP API, and measures the home in headless Chromium at 900,
// 1180 and 1440 px. It never reaches the core at 127.0.0.1:4765 or the user's data.
//
// Usage: node tools/home-layout-check.mjs <screenshot folder>
// Build the UI first: pnpm --filter @antidetect/ui build. Exit 1 on any FAIL.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("../", import.meta.url));
const UI_DIR = join(REPO_ROOT, "app/ui/dist");
const PLAYWRIGHT_DIRS = [
  join(REPO_ROOT, "node_modules/.pnpm/playwright-core@1.65.1/node_modules/playwright-core/"),
];
const USER_CORE_PORT = "4765";
const READY_LINE = /core service on (http:\/\/\S+)/;
const START_TIMEOUT_MS = 90_000;
const STOP_TIMEOUT_MS = 15_000;
const SIZES = [
  { width: 900, height: 600, columns: 2 },
  { width: 1180, height: 760, columns: 3 },
  { width: 1440, height: 900, columns: 3 },
];
const TILE_HEIGHT = 184;
const FOOT_TOP = 128;
const TOAST_GAP = 12;
const ROW_HEIGHT = 48;
const DEVICE_MIN_LIST = 884;
const CHIP_TILE_CHIPS = 14;
const LONG_NAME = "Northwind marketing account for the spring launch campaign 01";
const SHORT_NAME = "Alice";

const results = [];

function record(ok, label, detail) {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? `: ${detail}` : ""}`);
}

function near(actual, expected, tolerance = 0.5) {
  return Math.abs(actual - expected) <= tolerance;
}

function loadPlaywright() {
  const dir = PLAYWRIGHT_DIRS.find((candidate) => existsSync(join(candidate, "package.json")));
  if (dir === undefined) throw new Error(`playwright-core 1.65.1 is not in ${PLAYWRIGHT_DIRS.join(" or ")}`);
  return createRequire(join(dir, "package.json"))(dir);
}

// The core with the fake engine, as packages/antidetect-client-node/tests/contract/daemon_process.ts.
function startCore(workdir) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("ANTIDETECT_") && !["DISPLAY", "WAYLAND_DISPLAY", "DBUS_SESSION_BUS_ADDRESS"].includes(key)),
  );
  const child = spawn("pnpm", ["--filter", "@antidetect/core", "start"], {
    cwd: REPO_ROOT,
    env: {
      ...env,
      ANTIDETECT_DATA_DIR: join(workdir, "data"),
      ANTIDETECT_PORT: "0",
      ANTIDETECT_EXIT_IP_URL: "",
      ANTIDETECT_GEO_URL: "",
      ANTIDETECT_UI_DIR: UI_DIR,
      XDG_DATA_HOME: join(workdir, "xdg-data"),
    },
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  const ready = new Promise((resolve, reject) => {
    const output = [];
    const timer = setTimeout(() => reject(new Error(`the core did not start within ${START_TIMEOUT_MS} ms:\n${output.join("\n")}`)), START_TIMEOUT_MS);
    for (const stream of [child.stdout, child.stderr]) {
      createInterface({ input: stream }).on("line", (line) => {
        output.push(line);
        const match = READY_LINE.exec(line);
        if (match === null) return;
        clearTimeout(timer);
        resolve(match[1]);
      });
    }
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      reject(new Error(`the core exited with ${code ?? signal} before it was ready:\n${output.join("\n")}`));
    });
  });
  return { child, ready };
}

async function stopCore(child) {
  if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  process.kill(-child.pid, "SIGTERM");
  const timer = setTimeout(() => process.kill(-child.pid, "SIGKILL"), STOP_TIMEOUT_MS);
  await exited;
  clearTimeout(timer);
}

function api(base) {
  return async (method, path, body) => {
    const response = await fetch(`${base}/api${path}`, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await response.text();
    if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}: ${text}`);
    return text.length === 0 ? null : JSON.parse(text);
  };
}

async function seed(call) {
  const north = await call("POST", "/groups", { name: "Northwind" });
  const south = await call("POST", "/groups", { name: "Southwind" });
  const tags = [];
  for (let index = 1; index <= 18; index++) tags.push(await call("POST", "/tags", { name: `tag-${String(index).padStart(2, "0")}` }));
  const long = await call("POST", "/profiles", { name: LONG_NAME, groupId: north.id, tagIds: tags.slice(0, 11).map((tag) => tag.id) });
  const short = await call("POST", "/profiles", { name: SHORT_NAME, groupId: south.id, tagIds: [tags[0].id] });
  for (let index = 1; index <= 14; index++) {
    await call("POST", "/profiles", { name: `Profile ${index}`, groupId: index % 2 ? north.id : null, tagIds: tags.slice(index, index + 3).map((tag) => tag.id) });
  }
  return { long, short, tags };
}

// The chip count of a tile reads the rendered chips, because the base chips depend on the state.
async function fitChipTile(page, call, seeded) {
  const base = await tileOf(page, LONG_NAME).locator("[data-fit-item]").count() - 11;
  const tagIds = seeded.tags.slice(0, CHIP_TILE_CHIPS - base).map((tag) => tag.id);
  await call("PATCH", `/profiles/${seeded.long.id}`, { tagIds });
  return tagIds.length;
}

function tileOf(page, name) {
  return page.locator(`article.profile-tile[aria-label="${name}"]`);
}

async function settle(page) {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.waitForTimeout(150);
}

async function openHome(browser, base, size) {
  const context = await browser.newContext({ viewport: { width: size.width, height: size.height } });
  const page = await context.newPage();
  await page.goto(base);
  await tileOf(page, SHORT_NAME).waitFor();
  await settle(page);
  return { context, page };
}

function checkTiles(page, prefix) {
  return page.evaluate(({ longName, shortName }) => {
    const tiles = Array.from(document.querySelectorAll("article.profile-tile"));
    const box = (element) => element.getBoundingClientRect();
    const oneLine = (element) => {
      const height = box(element).height;
      const line = parseFloat(getComputedStyle(element).lineHeight);
      return { height, line, ok: height <= line + 1 };
    };
    const tile = (name) => tiles.find((element) => element.getAttribute("aria-label") === name);
    const flagRight = (element) => {
      const flag = element.querySelector(".tile-locale > *");
      return flag === null ? null : box(element).right - box(flag).right;
    };
    const long = tile(longName);
    const short = tile(shortName);
    const grid = document.querySelector(".tile-grid");
    return {
      heights: tiles.map((element) => box(element).height),
      footTops: tiles.map((element) => box(element.querySelector(".tile-foot")).top - box(element).top),
      flagLong: flagRight(long),
      flagShort: flagRight(short),
      name: oneLine(long.querySelector(".tile-name")),
      nameTitle: long.querySelector(".tile-name").title,
      nameClipped: long.querySelector(".tile-name").scrollWidth > long.querySelector(".tile-name").clientWidth,
      device: oneLine(long.querySelector(".tile-device")),
      foots: tiles.map((element) => {
        const foot = element.querySelector(".tile-foot-buttons");
        return foot.scrollHeight <= foot.clientHeight + 1;
      }),
      columns: grid === null ? 0 : getComputedStyle(grid).gridTemplateColumns.split(" ").length,
      tileWidth: box(long).width,
    };
  }, { longName: LONG_NAME, shortName: SHORT_NAME }).then((tiles) => {
    const badHeights = tiles.heights.filter((height) => !near(height, TILE_HEIGHT));
    record(badHeights.length === 0, `${prefix} T2 every tile is ${TILE_HEIGHT} px high`, `${tiles.heights.length} tiles, off: [${badHeights.join(", ")}]`);
    const badFeet = tiles.footTops.filter((top) => !near(top, FOOT_TOP));
    record(badFeet.length === 0, `${prefix} T2 every foot top is ${FOOT_TOP} px from the tile top`, `off: [${badFeet.join(", ")}]`);
    record(
      tiles.flagLong !== null && tiles.flagShort !== null && near(tiles.flagLong, tiles.flagShort),
      `${prefix} T4 flag offset from the tile right edge is equal for the long and the short name`,
      `long ${tiles.flagLong}, short ${tiles.flagShort}`,
    );
    record(tiles.name.ok && tiles.nameClipped && tiles.nameTitle === LONG_NAME, `${prefix} T1 long name is one line with an ellipsis and a title`, `height ${tiles.name.height}, line ${tiles.name.line}, clipped ${tiles.nameClipped}`);
    record(tiles.device.ok, `${prefix} T3 device line is one line`, `height ${tiles.device.height}, line ${tiles.device.line}`);
    record(tiles.foots.every(Boolean), `${prefix} T7 every foot button row holds one line`);
    return tiles;
  });
}

function checkChips(page, prefix) {
  return tileOf(page, LONG_NAME).evaluate((tile) => {
    const items = Array.from(tile.querySelectorAll("[data-fit-item]"));
    const shown = items.filter((item) => !item.hasAttribute("data-fit-out"));
    const hidden = items.filter((item) => item.hasAttribute("data-fit-out"));
    const more = tile.querySelector(".chip-lines-more:not([data-fit-out])");
    const tops = new Set([...shown, ...(more ? [more] : [])].map((item) => Math.round(item.getBoundingClientRect().top)));
    return {
      total: items.length,
      lines: tops.size,
      hidden: hidden.map((item) => item.textContent.trim()),
      moreText: more ? more.textContent.trim() : null,
      moreTitle: more ? more.querySelector("[title]")?.title ?? null : null,
    };
  }).then((chips) => {
    record(chips.lines <= 2, `${prefix} T5 chips fill two lines at most`, `${chips.total} chips, ${chips.lines} lines`);
    if (chips.hidden.length === 0) {
      record(chips.moreText === null, `${prefix} T5 no +N chip when every chip fits`);
      return chips;
    }
    const titleOk = chips.moreTitle === chips.hidden.join(", ");
    record(chips.moreText === `+${chips.hidden.length}` && titleOk, `${prefix} T5 +N chip counts and lists the hidden chips`, `${chips.moreText}, title "${chips.moreTitle}"`);
    return chips;
  });
}

// Every control of the head, the toolbar and the selection bar ends inside the list content box.
function checkCutOff(page, prefix) {
  return page.evaluate(() => {
    const list = document.querySelector(".list-main");
    const style = getComputedStyle(list);
    const edge = list.getBoundingClientRect().right - parseFloat(style.paddingRight);
    const controls = document.querySelectorAll(
      ".list-head :is(h1, button, a, input, select, .list-count), .list-toolbar :is(button, input, select, label), .selection-bar :is(button, input, select, .selection-count)",
    );
    const past = [];
    for (const control of controls) {
      if (control.closest(".menu")) continue;
      const box = control.getBoundingClientRect();
      if (box.width === 0) continue;
      if (box.right > edge + 0.5) past.push(`${control.getAttribute("aria-label") ?? control.textContent.trim().slice(0, 24)} ${box.right.toFixed(1)}`);
    }
    return { edge, count: controls.length, past };
  }).then((cut) => record(cut.past.length === 0, `${prefix} M2 no control ends past the list edge`, `edge ${cut.edge}, ${cut.count} controls, past: [${cut.past.join("; ")}]`));
}

function checkSelectionBar(page, prefix) {
  return page.locator(".selection-bar").evaluate((bar) => {
    const style = getComputedStyle(bar);
    const inner = bar.getBoundingClientRect().height - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    const children = Array.from(bar.children).filter((child) => !child.classList.contains("selection-gap"));
    const tallest = Math.max(...children.map((child) => child.getBoundingClientRect().height));
    const tops = new Set(children.map((child) => Math.round(child.getBoundingClientRect().top + child.getBoundingClientRect().height / 2)));
    const labels = children.map((child) => child.textContent.trim().replace(/\s+/g, " ")).filter(Boolean);
    return { inner, tallest, centers: tops.size, labels };
  }).then((bar) => {
    record(bar.inner < 2 * bar.tallest && bar.centers === 1, `${prefix} M3 selection bar is one line`, `height ${bar.inner}, tallest ${bar.tallest}, shows [${bar.labels.join(" | ")}]`);
  });
}

async function checkToastPlace(page, prefix) {
  const place = await page.evaluate(() => {
    const toasts = Array.from(document.querySelectorAll(".toasts > .toast"));
    const status = document.querySelector(".statusbar");
    if (toasts.length === 0 || status === null) return null;
    return { gap: status.getBoundingClientRect().top - toasts.at(-1).getBoundingClientRect().bottom, count: toasts.length };
  });
  record(place !== null && near(place.gap, TOAST_GAP), `${prefix} N3 toast stack bottom is ${TOAST_GAP} px over the status bar`, place === null ? "no toast shown" : `gap ${place.gap}, ${place.count} toasts`);
}

async function checkTable(page, prefix) {
  await page.getByRole("button", { name: "Table view" }).click();
  await page.locator("table.profile-table").waitFor();
  await settle(page);
  const table = await page.evaluate(() => {
    const listWidth = document.querySelector(".profile-table-box").getBoundingClientRect().width;
    const rows = Array.from(document.querySelectorAll("table.profile-table tbody tr")).map((row) => row.getBoundingClientRect().height);
    const heads = Array.from(document.querySelectorAll("table.profile-table thead th"))
      .filter((head) => head.getBoundingClientRect().width > 0)
      .map((head) => head.textContent.trim() || (head.classList.contains("col-select") ? "Select" : "Actions"));
    const box = document.querySelector(".profile-table-box").getBoundingClientRect();
    const table = document.querySelector("table.profile-table").getBoundingClientRect();
    return { listWidth, rows, heads, overflow: table.right - box.right };
  });
  const badRows = table.rows.filter((height) => !near(height, ROW_HEIGHT));
  record(table.rows.length > 0 && badRows.length === 0, `${prefix} V3 table rows are ${ROW_HEIGHT} px high`, `${table.rows.length} rows, off: [${badRows.join(", ")}]`);
  const deviceShown = table.heads.includes("Device");
  record(deviceShown === table.listWidth >= DEVICE_MIN_LIST, `${prefix} V3 Device shows only from a ${DEVICE_MIN_LIST} px list`, `list ${table.listWidth} px, heads [${table.heads.join(", ")}]`);
  record(table.overflow <= 0.5, `${prefix} V3 the table ends inside the list`, `past the right edge by ${table.overflow} px`);

  await page.locator("table.profile-table tbody .table-check").first().check();
  await page.locator(".selection-bar").waitFor();
  await page.locator(".list-main").evaluate((list) => list.scrollTo(0, list.scrollHeight));
  await settle(page);
  const stuck = await page.evaluate(() => ({
    scrolled: document.querySelector(".list-main").scrollTop,
    gap: document.querySelector("table.profile-table thead th").getBoundingClientRect().top - document.querySelector(".selection-bar").getBoundingClientRect().bottom,
  }));
  record(stuck.scrolled > 100 && near(stuck.gap, 0), `${prefix} V3 sticky table head meets the sticky selection bar`, `scrolled ${stuck.scrolled} px, gap ${stuck.gap}`);
  await page.keyboard.press("Escape");
}

async function waitIdle(call) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const profiles = await call("GET", "/profiles");
    if (profiles.every((profile) => profile.tileStatus === "idle")) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("the profiles did not stop within 30 s");
}

async function checkSize(browser, base, call, size, out) {
  const prefix = `${size.width}x${size.height}`;
  const { context, page } = await openHome(browser, base, size);
  try {
    const tiles = await checkTiles(page, prefix);
    record(tiles.columns === size.columns, `${prefix} 2.6 grid has ${size.columns} columns`, `${tiles.columns} columns, tile ${tiles.tileWidth} px`);
    await checkChips(page, prefix);
    await checkCutOff(page, `${prefix} grid`);
    await page.screenshot({ path: join(out, `${prefix}-grid.png`) });

    const gridTop = () => page.locator(".tile-grid").evaluate((grid) => grid.getBoundingClientRect().top);
    const before = await gridTop();
    await tileOf(page, SHORT_NAME).locator(".tile-check").check();
    await tileOf(page, "Profile 1").locator(".tile-check").check();
    await page.locator(".selection-bar").waitFor();
    await settle(page);
    const after = await gridTop();
    record(near(before, after), `${prefix} M3 the grid keeps its place when the selection bar replaces the toolbar`, `grid top ${before} then ${after}`);
    await checkSelectionBar(page, prefix);
    await checkCutOff(page, `${prefix} selection`);
    await page.screenshot({ path: join(out, `${prefix}-selection.png`) });

    await page.locator(".selection-bar").getByRole("button", { name: "Launch" }).click();
    await page.getByRole("menuitem", { name: "Hidden" }).click();
    await page.locator(".toasts > .toast").first().waitFor();
    await settle(page);
    const during = await page.evaluate(() => ({
      panels: document.querySelectorAll(".batch-panel").length,
      columns: getComputedStyle(document.querySelector(".tile-grid")).gridTemplateColumns.split(" ").length,
    }));
    record(during.panels === 0 && during.columns === size.columns, `${prefix} M1 no batch panel and ${size.columns} columns while a batch runs`, `${during.panels} panels, ${during.columns} columns`);
    await checkToastPlace(page, prefix);
    await checkCutOff(page, `${prefix} batch`);
    await page.screenshot({ path: join(out, `${prefix}-batch.png`) });

    await page.keyboard.press("Escape");
    await page.waitForTimeout(1500);
    await settle(page);
    await checkTiles(page, `${prefix} after launch`);
    await page.screenshot({ path: join(out, `${prefix}-launched.png`) });

    await checkTable(page, prefix);
    await page.screenshot({ path: join(out, `${prefix}-table.png`) });
  } finally {
    await context.close();
    const profiles = await call("GET", "/profiles");
    const ids = profiles.map((profile) => profile.id);
    await call("POST", "/batches", { action: "stop", profileIds: ids });
    await waitIdle(call);
  }
}

// T2 and T5 at the 280 px minimum: the grid is pinned to 280 px columns for this one measure.
async function checkMinimumTile(browser, base, out) {
  const { context, page } = await openHome(browser, base, { width: 1180, height: 760 });
  try {
    await page.addStyleTag({ content: ".tile-grid { grid-template-columns: repeat(auto-fill, 280px) !important; }" });
    await settle(page);
    const width = await tileOf(page, LONG_NAME).evaluate((tile) => tile.getBoundingClientRect().width);
    const chips = await checkChips(page, "280px");
    record(near(width, 280) && chips.hidden.length > 0, "280px T5 the 14-chip tile shows a +N chip at 280 px", `tile ${width} px, ${chips.total} chips, ${chips.hidden.length} hidden`);
    await checkTiles(page, "280px");
    await tileOf(page, LONG_NAME).screenshot({ path: join(out, "280px-tile.png") });
  } finally {
    await context.close();
  }
}

async function main() {
  const out = process.argv[2];
  if (!out) throw new Error("usage: node tools/home-layout-check.mjs <screenshot folder>");
  if (!existsSync(join(UI_DIR, "index.html"))) throw new Error(`no built UI in ${UI_DIR}: run pnpm --filter @antidetect/ui build`);
  mkdirSync(out, { recursive: true });
  const { chromium } = loadPlaywright();
  const workdir = mkdtempSync(join(tmpdir(), "antidetect-lw-home-layout-"));
  const core = startCore(workdir);
  let browser = null;
  try {
    const base = await core.ready;
    if (new URL(base).port === USER_CORE_PORT) throw new Error(`the check core took port ${USER_CORE_PORT}, the user's core`);
    const call = api(base);
    const seeded = await seed(call);
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !["DISPLAY", "WAYLAND_DISPLAY"].includes(key)));
    browser = await chromium.launch({ headless: true, env });
    const { context, page } = await openHome(browser, base, SIZES[1]);
    const tagCount = await fitChipTile(page, call, seeded);
    await context.close();
    console.log(`INFO the long-name tile carries ${tagCount} tags for ${CHIP_TILE_CHIPS} chips`);
    for (const size of SIZES) await checkSize(browser, base, call, size, out);
    await checkMinimumTile(browser, base, out);
  } finally {
    await browser?.close();
    await stopCore(core.child);
    rmSync(workdir, { recursive: true, force: true });
  }
  const failed = results.filter((ok) => !ok).length;
  console.log(`${results.length - failed} PASS, ${failed} FAIL, screenshots in ${out}`);
  process.exitCode = failed > 0 ? 1 : 0;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack : error);
  process.exitCode = 1;
});
