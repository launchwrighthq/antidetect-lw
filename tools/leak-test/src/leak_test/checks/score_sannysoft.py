"""C18: the Sannysoft bot page. Every row of its tables is in the passed state, and a failed row
is a fail that names it (spec 2.4). On a phone the plugin rows pass: Chrome on Android has
navigator.plugins.length 0."""

from __future__ import annotations

from leak_test.checks.fp_page import poll
from leak_test.model import Check, Context, PageLike, Reading, Row, broken, row

ID = "C18"
URL = "https://bot.sannysoft.com/"
TIMEOUT_S = 30.0

# A result cell carries the class passed, failed or warn. The fpscanner table (#fp2) fills after
# the load, so the reading is ready once it has rows.
SANNYSOFT_JS = """(() => {
  const rows = [];
  for (const tr of document.querySelectorAll("table tr")) {
    const cells = tr.querySelectorAll("td");
    if (cells.length < 2) continue;
    const cls = cells[1].classList;
    const state = ["passed", "failed", "warn"].find((c) => cls.contains(c));
    if (!state) continue;
    const name = cells[0].cloneNode(true);
    name.querySelectorAll(".age").forEach((e) => e.remove());
    rows.push({ name: name.textContent.trim(), state,
                value: cells[1].textContent.trim().replace(/\\s+/g, " ").slice(0, 200) });
  }
  return { rows, fpScannerRows: document.querySelectorAll("#fp2 tr").length };
})()"""

VERDICT = {"failed": "fail", "warn": "warn"}
# The rows that need at least one plugin. A phone fails or warns them by design.
PLUGIN_ROWS = {"Plugins Length", "Plugins is of type PluginArray", "HEADCHR_PLUGINS"}
NO_PLUGINS_NOTE = "a phone has no plugins"


def collect(page: PageLike, ctx: Context) -> Reading | None:
    return poll(page, SANNYSOFT_JS, None, lambda v: bool(v.get("fpScannerRows")), TIMEOUT_S)


def judge(reading: Reading | None, ctx: Context) -> list[Row]:
    rows = (reading or {}).get("rows")
    if not rows:
        return [broken(ID, "rows passed", "the result rows of the Sannysoft tables")]
    not_passed = [r for r in rows if r.get("state") != "passed"]
    excused = [r for r in not_passed if _no_plugins(ctx) and r.get("name") in PLUGIN_ROWS]
    bad = [r for r in not_passed if r not in excused]
    named = [_named_row(r, r in excused) for r in not_passed]
    found = {r.verdict for r in named}
    worst = "fail" if "fail" in found else "warn" if "warn" in found else "pass"
    note = f"{len(excused)} plugin rows pass: {NO_PLUGINS_NOTE}" if excused else ""
    summary = row(ID, "rows passed", f"all {len(rows)}", len(rows) - len(bad), worst, note=note)
    return [summary, *named]


def _no_plugins(ctx: Context) -> bool:
    """A phone launch, or a config that claims an empty plugin list."""
    return ctx.kind == "phone" or ctx.config.get("plugins") == []


def _named_row(r: Reading, excused: bool) -> Row:
    observed = f"{r.get('state')}: {r.get('value')}"
    if excused:
        return row(ID, f"row {r.get('name')}", "passed", observed, "pass", note=NO_PLUGINS_NOTE)
    return row(ID, f"row {r.get('name')}", "passed", observed, VERDICT.get(r.get("state"), "fail"))


CHECK = Check(id=ID, name="Sannysoft bot page", group="score", url=URL, collect=collect,
              judge=judge)
