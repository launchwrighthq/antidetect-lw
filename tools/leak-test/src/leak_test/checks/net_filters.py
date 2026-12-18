"""C6: browserleaks content filters. No detector fires when the clone has no blocking
extension, and a detector that fires is warn with its name (spec 2.4). Subscriptions that a slow
proxy causes are info and name the proxy (spec 2026-11-30-leak-test-fixes D6)."""

from __future__ import annotations

from typing import Any

from leak_test.checks.fp_page import poll
from leak_test.model import Check, Context, PageLike, Reading, Row, broken, row

ID = "C6"
# The browserleaks menu calls this page "Content Filters".
URL = "https://browserleaks.com/proxy"
TIMEOUT_S = 15.0

# The static HTML already says "not detected", so the reading waits for proxy.js: it removes the
# noscript span and the load-td class of #ab-count when its filter probes end. A filter list
# that fires adds a one-cell row under the Subscriptions row. Class "n" hides an element.
READ_JS = """(() => {
  const rows = [], lists = [];
  document.querySelectorAll("#proxy-table tr:not(.thead)").forEach((tr) => {
    const td = tr.querySelectorAll("td");
    const cell = (i) => {
      const c = td[i].cloneNode(true);
      c.querySelectorAll(".n").forEach((x) => x.remove());
      return c.textContent.trim();
    };
    if (td.length === 2) rows.push({ name: cell(0), status: cell(1) });
    else if (td.length === 1) lists.push(cell(0));
  });
  const ab = document.getElementById("ab-count");
  const csp = document.getElementById("unsafe-inline");
  return {
    rows, lists,
    cspWarning: !!csp && csp.offsetParent !== null,
    done: !!window.proxy_js && !!ab && !ab.classList.contains("load-td") &&
      !ab.querySelector(".noscript"),
  };
})()"""

# proxy.js counts a probe image that still loads at its 5000 ms cut-off as hidden by a filter
# list. 62 probes name hosts that cannot resolve, and Chrome starts 10 low-priority requests at a
# time (kDefaultMaxNumDelayableRequestsPerClient), so the probes need 7 rounds. A round slower
# than 5000 / 7 ms leaves probes loading at the cut-off. Spec 2026-11-30-leak-test-fixes D6
# measured 1 to 2 s for each refusal through the upstream proxy, and 25 ms on a direct line.
SUBSCRIPTIONS = "Subscriptions"
SLOW_ROUND_MS = 5000 // 7
# The time in ms until 10 images of hosts that cannot resolve have all failed, 8000 at most.
ROUND_JS = """(() => new Promise((resolve) => {
  const start = performance.now(), tag = String(Math.random()).slice(2);
  const done = () => resolve(Math.round(performance.now() - start));
  const timer = setTimeout(done, 8000);
  let left = 10;
  for (let i = 0; i < 10; i++) {
    const img = new Image();
    img.onload = img.onerror = () => { if (--left === 0) { clearTimeout(timer); done(); } };
    img.src = `https://s_a_f_e..0verflow.${tag}${i}.example.com/`;
  }
}))()"""

# Words in an extension name that make a content filter detection expected.
BLOCKER_WORDS = ("adblock", "ublock", "adguard", "ghostery", "privacy badger", "dark reader",
                 "noscript", "disconnect")


def collect(page: PageLike, ctx: Context) -> Reading | None:
    reading = poll(page, READ_JS, None, lambda v: bool(v.get("done")), TIMEOUT_S)
    if reading is not None:
        reading["roundMs"] = page.evaluate(ROUND_JS, world="main")
    return reading


def detected(status: str) -> bool:
    text = status.lower()
    return bool(text) and "not detected" not in text


def blockers(extensions: tuple[dict[str, Any], ...]) -> list[str]:
    names = [str(e.get("name") or "") for e in extensions]
    return [n for n in names if any(word in n.lower() for word in BLOCKER_WORDS)]


def judge(reading: Reading | None, ctx: Context) -> list[Row]:
    found = [r for r in (reading or {}).get("rows") or [] if r.get("name")]
    if not found:
        return [broken(ID, "content filter detectors", "the rows of #proxy-table")]
    own = blockers(ctx.extensions)
    round_ms = (reading or {}).get("roundMs")
    rows = [_detector_row(r, own, round_ms) for r in found]
    if isinstance(round_ms, int):
        rows.append(row(ID, "probe round time", f"under {SLOW_ROUND_MS} ms", f"{round_ms} ms",
                        "info", note="10 images of hosts that cannot resolve, through the proxy"))
    if (reading or {}).get("lists"):
        rows.append(row(ID, "filter lists", "none", reading["lists"], "info"))
    if (reading or {}).get("cspWarning"):
        rows.append(row(ID, "page script blocked by CSP", "no", "yes", "warn"))
    if not (reading or {}).get("done"):
        rows.append(row(ID, "detector run", "finished", "timed out", "warn",
                        note="the filter probes did not end in time"))
    return rows


def _detector_row(found: dict[str, str], own: list[str], round_ms: Any) -> Row:
    name, status = found["name"], found.get("status") or ""
    if not detected(status):
        return row(ID, name, "not detected", status, "pass")
    if own:
        return row(ID, name, "not detected", status, "info", note=f"extension: {', '.join(own)}")
    if name == SUBSCRIPTIONS and isinstance(round_ms, int) and round_ms >= SLOW_ROUND_MS:
        note = (f"the upstream proxy: a probe round takes {round_ms} ms, so probes still load at "
                "the 5 s cut-off; stock Chrome reads the same through this proxy")
        return row(ID, name, "not detected", status, "info", note=note)
    return row(ID, name, "not detected", status, "warn", note=f"{name} shows with no blocker")


CHECK = Check(id=ID, name="browserleaks content filters", group="net", url=URL, collect=collect,
              judge=judge)
