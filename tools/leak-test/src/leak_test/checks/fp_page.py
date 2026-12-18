"""Reading rendered values from a browserleaks page in the page main world."""

from __future__ import annotations

import time
from collections.abc import Callable, Sequence
from typing import Any

from leak_test.model import PageLike

POLL_INTERVAL_S = 0.5
DEFAULT_TIMEOUT_S = 20.0

# The text of each element by id. A cell that browserleaks fills with <i>empty</i> reads "", one
# with <i>undefined</i> reads "undefined", and a missing element reads null. A <br> reads "\n".
CELLS_JS = """(ids) => {
  const text = (el) => {
    if (!el) return null;
    const c = el.cloneNode(true);
    c.querySelectorAll("br").forEach((b) => b.replaceWith("\\n"));
    c.querySelectorAll(".exclaim, input, button").forEach((x) => x.remove());
    const only = c.children.length === 1 && c.firstElementChild.tagName === "I";
    if (only && c.textContent.trim() === "empty") return "";
    return c.textContent.trim();
  };
  return Object.fromEntries(ids.map((id) => [id, text(document.getElementById(id))]));
}"""


def poll(
    page: PageLike,
    script: str,
    arg: Any,
    ready: Callable[[dict[str, Any]], bool],
    timeout_s: float = DEFAULT_TIMEOUT_S,
) -> dict[str, Any] | None:
    """Evaluate script until ready holds or the time runs out.

    With arg, script is a function expression that gets arg. With no arg the client evaluates
    script as it is, so write it as a call, "(() => {...})()", or the value is a function.
    At the deadline the last value comes back when it holds any value, else None (spec D5).
    """
    deadline = time.monotonic() + timeout_s
    while True:
        value = page.evaluate(script, arg, world="main")
        if isinstance(value, dict) and ready(value):
            return value
        if time.monotonic() >= deadline:
            return value if isinstance(value, dict) and _has_value(value) else None
        time.sleep(POLL_INTERVAL_S)


def read_cells(
    page: PageLike,
    ids: Sequence[str],
    ready_ids: Sequence[str],
    timeout_s: float = DEFAULT_TIMEOUT_S,
) -> dict[str, Any] | None:
    return poll(page, CELLS_JS, list(ids), lambda v: all(v.get(i) for i in ready_ids), timeout_s)


def status_true(text: str | None) -> bool | None:
    """A browserleaks status cell such as "✔ True" or "✖ False (disabled)"."""
    if not text:
        return None
    return "True" in text


def _has_value(value: dict[str, Any]) -> bool:
    return any(v not in (None, "", [], {}) for v in value.values())
