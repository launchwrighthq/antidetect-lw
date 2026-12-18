#!/usr/bin/env node
// The curation check of the built-in warm-up site lists (spec
// docs/specs/2026-11-22-profile-warmup.md 2.4). It loads the search engine and
// each site of a list once: one GET with a generic browser User-Agent, no
// cookies and no user data. A list whose entries all answer 2xx, and land on no
// login path, gets checkedAt set to today (UTC). A list with a failure keeps
// its old checkedAt, and the check prints each failing entry. With
// --drop-failing, a failing site leaves its list, and the list gets checkedAt
// when it still has 20 sites over 4 themes and its search engine answered.
//
// Usage: node tools/warmup-sites-check.mjs [--drop-failing] [COUNTRY ...]
// No COUNTRY checks every list. It needs the network, so it is not in the gate.

import { readdirSync, readFileSync, writeFileSync } from "node:fs";

const DIR = new URL("../app/core/warmup-sites/", import.meta.url);
const PHRASES_FILE = "consent-phrases.json";
const TIMEOUT_MS = 20_000;
const PARALLEL = 12;
const MIN_SITES = 20;
const MIN_THEMES = 4;
const USER_AGENT = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36";  // publish-audit: allow version string
// A final URL on such a path means the page needs an account.
const LOGIN_PATH = /(^|[/_.-])(login|log-in|signin|sign-in|sign_in|register|account|anmelden|connexion|auth)([/_.?-]|$)/i;

function listFiles(filter) {
  const all = readdirSync(DIR).filter((name) => name.endsWith(".json") && name !== PHRASES_FILE).sort();
  if (filter.length === 0) return all;
  const wanted = new Set(filter.map((country) => `${country === "global" ? "global" : country.toUpperCase()}.json`));
  const missing = [...wanted].filter((name) => !all.includes(name));
  if (missing.length > 0) throw new Error(`no list file ${missing.join(", ")} in ${DIR.pathname}`);
  return all.filter((name) => wanted.has(name));
}

async function checkEntry(url, language) {
  try {
    const response = await fetch(url, {
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/xhtml+xml", "Accept-Language": `${language},en;q=0.5` },
    });
    await response.body?.cancel();
    if (!response.ok) return `HTTP ${response.status} at ${response.url}`;
    if (LOGIN_PATH.test(new URL(response.url).pathname)) return `lands on a login path ${response.url}`;
    return null;
  } catch (error) {
    const cause = error instanceof Error && error.cause instanceof Error ? `: ${error.cause.message}` : "";
    return `${error instanceof Error ? error.name : "Error"} ${error instanceof Error ? error.message : String(error)}${cause}`;
  }
}

// Runs task over items with at most PARALLEL calls at once.
async function pool(items, task) {
  let next = 0;
  const workers = Array.from({ length: Math.min(PARALLEL, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      await task(item);
    }
  });
  await Promise.all(workers);
}

// Removes the failing sites when the rest still meets the list minimums.
function dropFailing(list) {
  if (list.failures.some(({ url }) => url === list.data.searchEngine)) return false;
  const failing = new Set(list.failures.map(({ url }) => url));
  const kept = list.data.sites.filter((site) => !failing.has(site.url));
  if (kept.length < MIN_SITES || new Set(kept.map((site) => site.theme)).size < MIN_THEMES) return false;
  list.data.sites = kept;
  return true;
}

async function main() {
  const args = process.argv.slice(2);
  const drop = args.includes("--drop-failing");
  const files = listFiles(args.filter((arg) => arg !== "--drop-failing"));
  const lists = files.map((name) => ({ name, data: JSON.parse(readFileSync(new URL(name, DIR), "utf8")), failures: [] }));
  const entries = lists.flatMap((list) => [list.data.searchEngine, ...list.data.sites.map((site) => site.url)].map((url) => ({ list, url })));
  await pool(entries, async ({ list, url }) => {
    const failure = await checkEntry(url, list.data.language);
    if (failure !== null) list.failures.push({ url, failure });
  });
  const today = new Date().toISOString().slice(0, 10);
  let failed = 0;
  for (const list of lists) {
    for (const { url, failure } of list.failures) console.log(`FAIL ${list.name}: ${url}: ${failure}`);
    failed += list.failures.length;
    if (list.failures.length === 0 || (drop && dropFailing(list))) {
      list.data.checkedAt = today;
      writeFileSync(new URL(list.name, DIR), `${JSON.stringify(list.data, null, 2)}\n`);
      const dropped = list.failures.length === 0 ? "" : `, dropped ${list.failures.length}`;
      console.log(`ok   ${list.name}: ${list.data.sites.length} sites${dropped}, checkedAt ${today}`);
      continue;
    }
    console.log(`open ${list.name}: checkedAt stays ${list.data.checkedAt}`);
  }
  console.log(`${entries.length} entries in ${lists.length} lists, ${failed} failed`);
  process.exitCode = failed === 0 ? 0 : 1;
}

await main();
