"""Design boards for the automation port spec (2026-11-22-automation-port.md, section 2.10).

Colours come from app/ui/src/styles/tokens.css, sizes from app/ui/src/ui/kit.css, icons from
app/ui/src/ui/icons.tsx. Run: python3 docs/specs/assets/2026-11-22-automation-port-boards.py
It writes the SVGs only. Render them with boards.render() and look at each PNG before a commit.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / ".claude/skills/lw-spec-mockup"))

from boards import GUTTER, ICON_LOADERS, Board, Frame, _main_checkout, text_width, wrap  # noqa: E402
from boards import tokens as load_tokens  # noqa: E402

OUT = Path(__file__).resolve().parent / "2026-11-22-automation-port"
UI = ROOT / "app/ui/src"
T = load_tokens(str(UI / "styles/tokens.css"), "light")

FORM_W = 760
TILE_W, TILE_H = 370, 159
# Profile data of the Today capture: its colour and its locale flag.
PROFILE_COLOR = "#4fd1a5"
# A worktree has no app/ui/node_modules; the main checkout's serves.
FLAG_GB = next(
    base / "app/ui/node_modules/country-flag-icons/3x2/GB.svg"
    for base in (ROOT, _main_checkout())
    if base and (base / "app/ui/node_modules/country-flag-icons/3x2/GB.svg").exists()
)
ENDPOINT = "ws://127.0.0.1:4765/cdp/00000000-0000-4000-8000-000000000001/q3Zk8vWb1nR0xT2eLmYp"
WARNING = (
    "Pages can detect a connected script. Playwright and Puppeteer call Runtime.enable on every "
    "page, and their own clicks and typing have no human timing. Keep human input on. Connect "
    "with noDefaults: true (Playwright) or defaultViewport: null (Puppeteer)."
)


def app_icon(source: Path, name: str) -> tuple[str, str, bool]:
    """One entry of the PATHS table of icons.tsx as SVG nodes on its 16-unit grid."""
    table = source.read_text()
    found = re.search(rf"^  {name}: (.*?)(?=^  \w+: |^\}} satisfies)", table, re.S | re.M)
    if not found:
        raise KeyError(f"no icon {name!r} in {source}")
    jsx = found.group(1).replace("{...FILL}", 'fill="currentColor" stroke="none"')
    return "".join(re.findall(r"<(?:path|circle|rect)\b[^>]*/>", jsx)), "0 0 16 16", False


ICON_LOADERS["app-tsx"] = app_icon


def today_gap(b: Board, x: float, y: float, w: float, h: float) -> None:
    """A plain box in the Today column: the repository keeps no capture of a live install."""
    b.rect(x, y, w, h, T["surface"], r=8, stroke=T["line"], dash="6 6")
    b.text(x + w / 2, y + h / 2, "Capture of the shipped screen: not kept in the repository", 13,
           T["ink-2"], 500, "middle")


def new_board(w: float, h: float, head: str, sub: str) -> Board:
    b = Board(int(w), int(h), icons=str(UI / "ui/icons.tsx"), icon_source="app-tsx")
    plex = b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-400.woff2", "400")
    b.font = f"{plex}, system-ui, sans-serif"
    b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-500.woff2", "500")
    b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-600.woff2", "600")
    b.embed_font("IBM Plex Mono", UI / "fonts/ibm-plex-mono-latin-400.woff2", "400")
    b.title(head, sub)
    return b


def chip(b: Board, x: float, y: float, label: str, tone: str) -> float:
    """A kit status chip: a dot and a word. Gives its width."""
    fill, ink, dot = {
        "ok": (T["accent-wash"], T["accent-ink"], T["accent"]),
        "warn": (T["warn-wash"], T["warn"], T["warn"]),
        "neutral": (T["sunken"], T["ink-2"], T["ink-3"]),
    }[tone]
    w = 7 + 6 + 6 + text_width(label, 12, 500) + 7
    b.rect(x, y, w, 20, fill, r=6)
    b.circle(x + 10, y + 10, 3, dot)
    b.text(x + 19, y + 14, label, 12, ink, 500)
    return w


def button(b: Board, x: float, y: float, label: str, icon: str | None, h: float = 28) -> float:
    """A secondary kit button, with a leading icon when one is named. Gives its width."""
    lead = 22 if icon else 0
    w = 12 + lead + text_width(label, 13, 500) + 12
    b.rect(x, y, w, h, T["surface"], r=6, stroke=T["line-strong"])
    if icon:
        b.icon(icon, x + 12, y + (h - 16) / 2, 16, T["ink"], sw=1.5)
    b.text(x + 12 + lead, y + h / 2 + 4.5, label, 13, T["ink"], 500)
    return w


def switch(b: Board, x: float, y: float, on: bool) -> None:
    """The kit switch: 32 x 18, accent track when on."""
    b.rect(x, y, 32, 18, T["accent"] if on else T["line-strong"], r=9)
    b.circle(x + (23 if on else 9), y + 9, 7, T["surface"])


def setting_row(b: Board, x: float, y: float, label: str, help_text: str, top_line: bool) -> float:
    """A kit setting row of the form width: label, one help line and a bottom rule. Gives its
    bottom."""
    if top_line:
        b.line(x, y, x + FORM_W, y, T["line"])
    b.text(x, y + 26, label, 14, T["ink"], 600)
    b.text(x, y + 47, help_text, 14, T["ink-2"], max_w=FORM_W - 120)
    b.line(x, y + 68, x + FORM_W, y + 68, T["line"])
    return y + 68


def banner(b: Board, x: float, y: float, w: float, body: str) -> float:
    """The kit warn banner: info icon, wrapped body. Gives its bottom."""
    rows = wrap(body, w - 14 - 26 - 14, 14)
    h = 10 + 20 * len(rows) + 10
    b.rect(x, y, w, h, T["warn-wash"], r=8)
    b.icon("info", x + 14, y + 12, 16, T["warn"], sw=1.5)
    for i, row in enumerate(rows):
        b.text(x + 40, y + 25 + 20 * i, row, 14, T["ink"])
    return y + h


def section_head(b: Board, x: float, y: float, title: str, note: str) -> float:
    b.text(x, y + 18, title, 16, T["ink"], 600)
    b.text(x, y + 42, note, 14, T["ink-2"])
    return y + 42 + 20


def form_frame(b: Board, frame: Frame) -> None:
    b.rect(frame.x - 24, frame.y, frame.w + 48, frame.h, T["surface"], r=8, stroke=T["line"])


def automation_target(b: Board, x: float, y: float, state: str) -> dict[str, tuple[float, float]]:
    """The Automation group of the editor from the last connector down. state is off, stopped or
    running. Gives the anchor of each pinned element."""
    pins: dict[str, tuple[float, float]] = {}
    y = setting_row(b, x, y + 16, "Custom HTTP API", "REST calls to the local endpoint.", True)
    switch(b, x + FORM_W - 32, y - 43, False)

    y = section_head(b, x, y + 32, "Playwright and Puppeteer", "Scripts connect over the Chrome DevTools Protocol (CDP).")
    pins["section"] = (x + text_width("Playwright and Puppeteer", 16, 600) + 18, y - 52)
    y += 16
    on = state != "off"
    help_text = (
        "Each launch opens a local endpoint with a new secret."
        if on
        else "Off: a launch opens no endpoint and the browser runs no CDP."
    )
    y = setting_row(b, x, y, "Open a CDP endpoint at launch", help_text, True)
    switch(b, x + FORM_W - 32, y - 43, on)
    pins["switch"] = (x + FORM_W + 14, y - 34)
    if not on:
        return pins

    bottom = banner(b, x, y + 12, FORM_W, WARNING)
    pins["warning"] = (x + FORM_W + 14, y + 26)
    y = bottom + 12
    y = setting_row(
        b, x, y, "Human input for script clicks and typing",
        "Script mouse, wheel and key events go through the human input planner.", True,
    )
    switch(b, x + FORM_W - 32, y - 43, True)
    pins["human"] = (x + FORM_W + 14, y - 34)

    b.text(x, y + 26, "Endpoint", 14, T["ink"], 600)
    if state == "stopped":
        b.text(x, y + 47, "Launch the profile to open its endpoint.", 14, T["ink-2"])
        b.line(x, y + 68, x + FORM_W, y + 68, T["line"])
        pins["endpoint"] = (x + FORM_W + 14, y + 34)
        return pins
    b.text(x, y + 47, ENDPOINT, 13, T["ink"], font="'IBM Plex Mono', monospace", max_w=FORM_W - 230)
    cw = chip(b, x + text_width("Endpoint", 14, 600) + 10, y + 11, "script connected", "warn")
    copy_w = text_width("Copy", 13, 500) + 24
    button(b, x + FORM_W - copy_w, y + 20, "Copy", None)
    b.line(x, y + 68, x + FORM_W, y + 68, T["line"])
    pins["endpoint"] = (x + FORM_W + 14, y + 34)
    pins["connected"] = (x + text_width("Endpoint", 14, 600) + 10 + cw + 14, y + 10)
    return pins


def board_editor() -> Board:
    col_w = FORM_W + 48
    width = 2 * col_w + 72
    b = new_board(
        width + 2 * GUTTER, 1560,
        "Profile editor: Automation group",
        "The new Playwright and Puppeteer section sits under Connectors. Off by default.",
    )
    top, frame_h = 150, 470
    x1 = GUTTER + 24
    x2 = GUTTER + col_w + 72 + 24

    today = Frame(x1, top, FORM_W, frame_h, top, top + frame_h)
    b.column_head(Frame(GUTTER, top, col_w, frame_h, top, top + frame_h), "Today")
    b.rect(GUTTER, top, col_w, frame_h, T["surface"], r=8, stroke=T["line"])
    today_gap(b, x1, top + 20, FORM_W, 430)
    b.caption(Frame(GUTTER, top, col_w, frame_h, top, top + frame_h),
              "Shipped: Agent control and Connectors", "Captured 2026-11-22, fake engine, headless Chrome.")

    off = Frame(x2, top, FORM_W, frame_h, top, top + frame_h)
    b.column_head(Frame(x2 - 24, top, col_w, frame_h, top, top + frame_h), "Target: setting off (default)")
    form_frame(b, off)
    p_off = automation_target(b, x2, top, "off")
    b.caption(Frame(x2 - 24, top, col_w, frame_h, top, top + frame_h),
              "Off: no endpoint, no CDP switch", "The switch is the only new control.")

    top2, frame_h2 = top + frame_h + 120, 540
    stopped = Frame(x1, top2, FORM_W, frame_h2, top2, top2 + frame_h2)
    b.column_head(Frame(GUTTER, top2, col_w, frame_h2, top2, top2 + frame_h2), "Target: on, profile stopped")
    form_frame(b, stopped)
    p_stop = automation_target(b, x1, top2, "stopped")
    b.caption(Frame(GUTTER, top2, col_w, frame_h2, top2, top2 + frame_h2),
              "On: the warning and human input appear", "No endpoint until a launch.")

    running = Frame(x2, top2, FORM_W, frame_h2, top2, top2 + frame_h2)
    b.column_head(Frame(x2 - 24, top2, col_w, frame_h2, top2, top2 + frame_h2), "Target: on, running, script connected")
    form_frame(b, running)
    p_run = automation_target(b, x2, top2, "running")
    b.caption(Frame(x2 - 24, top2, col_w, frame_h2, top2, top2 + frame_h2),
              "Running: the endpoint and its Copy button", "A stop ends the endpoint and its secret.")

    b.pin(*p_off["section"], 1)
    b.pin(*p_off["switch"], 2)
    b.pin(*p_stop["warning"], 3)
    b.pin(*p_stop["human"], 4)
    b.pin(*p_run["endpoint"], 5)
    b.pin(*p_run["connected"], 6)

    b.legend(
        GUTTER,
        top2 + frame_h2 + 90,
        [
            (1, "New section", "Playwright and Puppeteer, under Connectors. Independent of Allow agents.", "D9"),
            (2, "Endpoint switch", "Off by default. Off opens no endpoint and adds no CDP switch.", "D1, R1"),
            (3, "Detection warning", "Shown while the switch is on. Names Runtime.enable and the connect options.", "D13, R12"),
            (4, "Human input", "On by default. Routes script mouse, wheel and keys to the planner.", "D6, R9"),
            (5, "Endpoint and Copy", "The ws URL of this launch, with its secret. Copy puts it on the clipboard.", "D3, R4"),
            (6, "Connection chip", "script connected while a client holds the endpoint.", "D7, R13"),
        ],
        width,
        cols=3,
    )
    b.save(OUT / "editor-automation.svg")
    return b


def tile(b: Board, x: float, y: float, cdp: str | None) -> tuple[float, float, float] | None:
    """A running profile tile with the Today capture's data. cdp is None, open or in use. Gives
    the box of the CDP chip."""
    b.rect(x, y, TILE_W, TILE_H, T["surface"], r=8, stroke=T["accent"], sw=2)
    b.clip(x, y, TILE_W, TILE_H, 8)
    b.rect(x, y, 4, TILE_H, PROFILE_COLOR)
    b.clip_end()
    cx = x + 20
    b.circle(cx + 18, y + 35, 18, PROFILE_COLOR)
    b.text(cx + 18, y + 40, "SU", 14, T["on-accent"], 600, anchor="middle")
    b.text(cx + 48, y + 32, "Shopper-US-01", 14, T["ink"], 600)
    flag_x = cx + 48 + text_width("Shopper-US-01", 14, 600) + 8
    b.image(FLAG_GB, flag_x, y + 21, 18, 12, r=2)
    b.text(cx + 48, y + 49, "Android, Chrome 141", 12, T["ink-2"])
    chip_x, chip_y = cx, y + 67
    box = None
    chips = [("running", "ok"), ("no proxy", "warn"), ("trust n/a", "neutral")]
    if cdp:
        chips.append((f"CDP {cdp}", "warn"))
    for label, tone in chips:
        w = chip(b, chip_x, chip_y, label, tone)
        if label.startswith("CDP"):
            box = (chip_x, chip_y, w)
        chip_x += w + 6
    b.line(cx, y + 101, x + TILE_W - 17, y + 101, T["line"])
    button(b, cx, y + 114, "Stop", "stop")
    b.icon("more", x + TILE_W - 17 - 22, y + 120, 16, T["ink-2"], sw=1.5)
    return box


def board_tile() -> Board:
    width = 3 * TILE_W + 2 * 56
    b = new_board(width + 2 * GUTTER, 470, "Home tile: a running profile with a CDP endpoint",
                  "The chip shows while the endpoint is open. It turns to in use while a script holds it.")
    top = 150
    frames = [Frame(GUTTER + i * (TILE_W + 56), top, TILE_W, TILE_H, top, top + TILE_H) for i in range(3)]
    b.column_head(frames[0], "Today: running")
    b.column_head(frames[1], "Target: endpoint open")
    b.column_head(frames[2], "Target: script connected")
    b.image(UI.parents[2] / "docs/specs/assets/2026-11-22-automation-port/today-tile-running.png",
            frames[0].x, top, TILE_W, TILE_H, r=8, fit="meet")
    ox, oy, ow = tile(b, frames[1].x, top, "open")
    ux, uy, uw = tile(b, frames[2].x, top, "in use")
    b.pin(ox + ow + 4, oy - 4, 1)
    b.pin(ux + uw + 4, uy - 4, 2)
    b.legend(
        GUTTER,
        top + TILE_H + 56,
        [
            (1, "CDP open", "A warn chip while this launch holds a CDP endpoint. A profile with the setting off never shows it.", "D7, R13"),
            (2, "CDP in use", "The same chip while a script is connected to the endpoint.", "D7, R13"),
        ],
        width,
        cols=2,
    )
    b.save(OUT / "tile-cdp.svg")
    return b


if __name__ == "__main__":
    board_editor()
    board_tile()
