"""C17: BrowserScan. The authenticity percent of the home page, below 90 is warn, and the verdict
and the four test items of the bot detection page: anything but the human verdict or a flagged
item is fail (spec 2.4)."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

from antidetect_client_python import AntidetectError

from leak_test.checks.fp_page import poll
from leak_test.model import Check, Context, PageLike, Reading, Row, broken, row

ID = "C17"
URL = "https://www.browserscan.net/"
BOT_URL = "https://www.browserscan.net/bot-detection"
HOME_TIMEOUT_S = 40.0
BOT_TIMEOUT_S = 30.0
WARN_BELOW = 90
# The bot page prints "Normal" next to a success icon for a human visitor and "Robot" for a bot.
HUMAN = {"normal", "human"}

# The percent and the bot answer read by element and textContent: below 508 px wide the label span
# of the percent is display:none, so body.innerText of a phone launch has no label. The home bot
# answer is a span with a "Detection" link glued to it ("NoDetection"). Each deduction is a list
# item such as "Different time zones -10% Your IP timezone ...".
HOME_JS = """(() => {
  const text = (el) => (el ? el.textContent.trim().replace(/\\s+/g, " ") : "");
  const after = (selector, label) => {
    const el = [...document.querySelectorAll(selector)].find((e) => text(e).startsWith(label));
    return el ? el.nextElementSibling : null;
  };
  const pctText = text(after("span", "Browser fingerprint authenticity"));
  const pct = pctText.match(/^(\\d+(?:\\.\\d+)?)\\s*%$/);
  const botBox = after("h3", "Bot Detection:");
  const bot = text(botBox && botBox.querySelector("span")).match(/^(Yes|No)$/i);
  const deductions = [...document.querySelectorAll("li")]
    .map((li) => li.innerText.trim().replace(/\\s+/g, " "))
    .filter((t) => /-\\s?\\d+(\\.\\d+)?%/.test(t)).map((t) => t.slice(0, 160));
  return { authenticity: pct ? Number(pct[1]) : null, botSummary: bot ? bot[1] : null, deductions };
})()"""

# The verdict sits beside "Test Results:" with a status_success or status_fail icon. The list
# after it holds the four test items (Webdriver, User-Agent, CDP, Navigator): a flagged item gets
# the warning color, so its color differs from the white of its list item. Each test card holds
# an h3 name, an icon and a status word.
BOT_JS = """(() => {
  const icon = (el) => {
    const use = el && el.querySelector("use");
    return use ? (use.getAttribute("xlink:href") || use.getAttribute("href") || "") : null;
  };
  const label = [...document.querySelectorAll("strong")]
    .find((s) => s.textContent.trim() === "Test Results:");
  const box = label ? label.parentElement : null;
  const words = box ? [...box.querySelectorAll("strong")].filter((s) => s !== label)
    .map((s) => s.textContent.trim()).join(" ") : "";
  const list = box && box.nextElementSibling;
  const items = list && list.tagName === "UL" ? [...list.children].map((li) => {
    const name = li.querySelector("div");
    const flagged = !!name && getComputedStyle(name).color !== getComputedStyle(li).color;
    return { name: name ? name.textContent.trim() : "", flagged };
  }) : [];
  const tests = [];
  for (const h of document.querySelectorAll("h3")) {
    let card = h.parentElement;
    for (let i = 0; i < 4 && card && !icon(card); i++) card = card.parentElement;
    const span = card && card.querySelector("use") ? card.querySelector("span") : null;
    if (span) tests.push({ name: h.textContent.trim(), icon: icon(card),
                           status: span.textContent.trim() });
  }
  return { verdict: words || null, icon: icon(box), items, tests };
})()"""


def collect(page: PageLike, ctx: Context) -> Reading | None:
    reading: Reading = {"home": poll(page, HOME_JS, None, _settled(), HOME_TIMEOUT_S)}
    try:
        page.navigate(BOT_URL)
        reading["bot"] = poll(page, BOT_JS, None, _bot_ready, BOT_TIMEOUT_S)
    except AntidetectError as exc:
        reading["bot"] = {"error": f"{BOT_URL}: {exc}"}
    return reading


def _bot_ready(value: Reading) -> bool:
    return bool(value.get("verdict")) and bool(value.get("items"))


def _settled() -> Callable[[Reading], bool]:
    """Ready when the percent reads the same on two polls in a row (it climbs while tests run)
    and the home bot answer is there."""
    seen: list[Any] = []

    def ready(value: Reading) -> bool:
        pct = value.get("authenticity")
        same = pct is not None and seen[-1:] == [pct]
        seen.append(pct)
        return same and bool(value.get("botSummary"))

    return ready


def judge(reading: Reading | None, ctx: Context) -> list[Row]:
    reading = reading or {}
    home, bot = reading.get("home") or {}, reading.get("bot") or {}
    return [_authenticity_row(home), _bot_summary_row(home), _bot_row(bot), _items_row(bot)]


def _authenticity_row(home: dict[str, Any]) -> Row:
    pct = home.get("authenticity")
    if not isinstance(pct, (int, float)):
        return broken(ID, "authenticity percent", "Browser fingerprint authenticity: N%")
    note = "; ".join(home.get("deductions") or [])
    verdict = "warn" if pct < WARN_BELOW else "pass"
    return row(ID, "authenticity percent", f"{WARN_BELOW} or more", pct, verdict, note=note)


def _bot_summary_row(home: dict[str, Any]) -> Row:
    said = home.get("botSummary")
    if not said:
        return broken(ID, "bot detection (home)", "Bot Detection: Yes or No")
    return row(ID, "bot detection (home)", "No", said, "pass" if said.lower() == "no" else "fail")


def _bot_row(bot: dict[str, Any]) -> Row:
    verdict = bot.get("verdict")
    if not verdict:
        return broken(ID, "bot verdict", bot.get("error") or "the Test Results verdict")
    flagged = [f"{t.get('name')}: {t.get('status')}" for t in bot.get("tests") or []
               if "status_fail" in (t.get("icon") or "")]
    human = verdict.lower() in HUMAN and "status_fail" not in (bot.get("icon") or "")
    return row(ID, "bot verdict", "Normal", verdict, "pass" if human else "fail",
               note="; ".join(flagged))


def _items_row(bot: dict[str, Any]) -> Row:
    items = bot.get("items") or []
    if not items:
        return broken(ID, "bot test items", bot.get("error") or "the items under Test Results")
    names = [i.get("name") for i in items]
    flagged = [i.get("name") for i in items if i.get("flagged")]
    if flagged:
        return row(ID, "bot test items", "none flagged", f"flagged: {', '.join(flagged)}", "fail",
                   note=f"items: {', '.join(names)}")
    return row(ID, "bot test items", "none flagged", names, "pass")


CHECK = Check(id=ID, name="BrowserScan", group="score", url=URL, collect=collect, judge=judge)
