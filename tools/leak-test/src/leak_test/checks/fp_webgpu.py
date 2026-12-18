"""C10: browserleaks WebGPU. The adapter vendor and architecture equal the config, or no adapter
shows when the config has no webgpu block (hardware-leaks D13)."""

from __future__ import annotations

from typing import Any

from leak_test.checks.fp_page import poll, status_true
from leak_test.checks.fp_rows import compare
from leak_test.model import Check, Context, PageLike, Reading, Row, broken, row

ID = "C10"
URL = "https://browserleaks.com/webgpu"
NO_ADAPTER = "No adapters found"
# Each #gpu-info row is a label cell with the key as its title, then the value cell. Browserleaks
# prints "-" in every value cell when no adapter exists, and <i>empty</i> for an empty string.
# Before webgpu.js runs, #gpu-status holds only a .noscript "False (JavaScript disabled)" span and
# #gpu-supported-adapters is empty, so both read "".
WEBGPU_JS = """(() => {
  const cell = (id) => {
    const el = document.getElementById(id);
    if (!el) return null;
    const c = el.cloneNode(true);
    c.querySelectorAll(".noscript").forEach((x) => x.remove());
    return c.textContent.trim();
  };
  const value = (td) => {
    const only = td.children.length === 1 && td.firstElementChild.tagName === "I";
    return only && td.textContent.trim() === "empty" ? "" : td.textContent.trim();
  };
  const info = {};
  document.querySelectorAll("#gpu-info tr").forEach((tr) => {
    const key = tr.cells[0] && tr.cells[0].title;
    if (key && tr.cells[1]) info[key] = value(tr.cells[1]);
  });
  return { status: cell("gpu-status"), adapters: cell("gpu-supported-adapters"), info };
})()"""
# webgpu.js awaits requestAdapter and requestDevice before it fills the cells.
TIMEOUT_S = 30.0


def collect(page: PageLike, ctx: Context) -> Reading | None:
    return poll(page, WEBGPU_JS, None, _settled, TIMEOUT_S)


def _settled(value: dict[str, Any]) -> bool:
    return status_true(value.get("status")) is False or bool(value.get("adapters"))


def judge(reading: Reading | None, ctx: Context) -> list[Row]:
    if not reading or not reading.get("status"):
        return [broken(ID, "WebGPU adapter", "#gpu-status and #gpu-supported-adapters")]
    info = reading.get("info") or {}
    present = status_true(reading["status"]) and NO_ADAPTER not in (reading.get("adapters") or "")
    want = ctx.config.get("webgpu")
    if not want:
        observed = f"{info.get('vendor')} {info.get('architecture')}" if present else "no adapter"
        return [row(ID, "WebGPU adapter (no webgpu block: none)", "no adapter", observed,
                    "fail" if present else "pass")]
    if not present:
        return [row(ID, "WebGPU adapter", "an adapter", "no adapter", "fail")]
    claimed = want.get("info", {})
    return [compare(ID, f"adapter {key}", claimed.get(key), info.get(key), f"#gpu-info {key}")
            for key in ("vendor", "architecture")]


CHECK = Check(id=ID, name="browserleaks WebGPU", group="fp", url=URL, collect=collect, judge=judge)
