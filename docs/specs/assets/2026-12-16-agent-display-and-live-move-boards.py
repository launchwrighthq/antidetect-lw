"""Design board for the agent display spec (2026-12-16-agent-display-and-live-move.md, 2.2 and 2.7).

Colours come from app/ui/src/styles/tokens.css, the tile and the kit pieces from the home layout
board script. The Today card is a headless capture of the shipped screen with sample data, and the
Target card redraws it at the measured geometry. Profile names are invented. Run:
python3 docs/specs/assets/2026-12-16-agent-display-and-live-move-boards.py
"""

from __future__ import annotations

import importlib.util
import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("home_boards", HERE / "2026-12-14-home-layout-boards.py")
home = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(home)

from boards import GUTTER, ICON_LOADERS, Frame, text_width, wrap  # noqa: E402


def app_icon(source: Path, name: str) -> tuple[str, str, bool]:
    """One entry of the PATHS table of icons.tsx. The kit loader reads past a quoted key such as
    "eye-off", so eye drew both glyphs."""
    key = r'"?[\w-]+"?: '
    found = re.search(rf'^  "?{re.escape(name)}"?: (.*?)(?=^  {key}|^\}} satisfies)', source.read_text(), re.S | re.M)
    if not found:
        raise KeyError(f"no icon {name!r} in {source}")
    jsx = found.group(1).replace("{...FILL}", 'fill="currentColor" stroke="none"')
    return "".join(re.findall(r"<(?:path|circle|rect)\b[^>]*/>", jsx)), "0 0 16 16", False


ICON_LOADERS["app-tsx"] = app_icon

T, btn, btn_w, new_board = home.T, home.btn, home.btn_w, home.new_board
MONO = home.kit.MONO
OUT = HERE / "2026-12-16-agent-display-and-live-move"
TODAY = OUT / "today-settings-general.png"

CARD_W, TODAY_H = 760, 512
PAD = 25
GAP = 64
SELECT_W = 200
LABEL = "Agent browser window"
OPTIONS = {
    "Hidden": "Agents work off screen. Press Show to see a profile.",
    "Auto": "Agents work off screen and show the window when they need you.",
    "Visible": "Agents open a window on your desktop.",
}
REASON = "Agent windows open on your desktop, because a hidden display is not available: no kwin_wayland on PATH."
TILE_W = 344

VISIBLE = home.p("orders-a", home.AMBER, "Windows, Chrome 159", "FR", "running",
                 [("FR 950 ms", "ok"), ("trust 98", "ok")])
HIDDEN = home.p("store-admin", home.BLUE, "Windows, Chrome 159", "GB", "running",
                [("GB 88 ms", "ok"), ("trust 98", "ok"), ("Hidden", "neutral")])


# ---------- settings rows ----------

def setting_row(b, x, y, w, label, hint, control, warn=None) -> float:
    """One setting row: the label, its help, the reason in the warn ink and the control. Gives its height."""
    room = w - SELECT_W - 24
    rows = wrap(hint, room, 14)
    warn_rows = wrap(warn, room, 14) if warn else []
    h = 12 + 22 + 20 * (len(rows) + len(warn_rows)) + 12
    b.text(x, y + 27, label, 14, T["ink"], 600)
    for i, line in enumerate(rows + warn_rows):
        b.text(x, y + 49 + 20 * i, line, 14, T["ink-2"] if i < len(rows) else T["warn"])
    control(x + w, y + h / 2)
    b.line(x, y + h, x + w, y + h, T["line"])
    return h


def switch(b, on):
    def draw(right, cy):
        b.rect(right - 32, cy - 9, 32, 18, T["accent"] if on else T["line-strong"], r=9)
        b.circle(right - (9 if on else 23), cy, 7, T["surface"])
    return draw


def field(b, w, value, placeholder=False, unit=None, mono=True):
    def draw(right, cy):
        edge = right - (text_width(unit, 13, 400) + 8 if unit else 0)
        b.rect(edge - w, cy - 16, w, 32, T["surface"], r=6, stroke=T["line-strong"])
        b.text(edge - w + 11, cy + 5, value, 14, T["ink-3"] if placeholder else T["ink"], font=MONO if mono else None)
        if unit:
            b.text(right, cy + 4.5, unit, 13, T["ink-2"], anchor="end")
    return draw


def select(b, value):
    def draw(right, cy):
        b.rect(right - SELECT_W, cy - 16, SELECT_W, 32, T["surface"], r=6, stroke=T["line-strong"])
        b.text(right - SELECT_W + 11, cy + 5, value, 14, T["ink"])
        b.icon("chevron", right - 22, cy - 6, 12, T["ink-2"], sw=1.5)
    return draw


def fold(b):
    def draw(right, cy):
        b.text(right - 35, cy + 4.5, "Show", 13, T["ink-2"], 500, anchor="end")
        b.icon("chevron", right - 27, cy - 6, 12, T["ink-2"], sw=1.5)
    return draw


def general_card(b, x, y) -> dict:
    """The General card with the new row below Listen address. Gives the card height and the pin points."""
    rows = [
        ("Start at login", "Profiles keep running when the window is closed.", switch(b, False)),
        ("MCP server", "Lets an AI agent drive a profile over the Model Context Protocol.", switch(b, True)),
        ("Listen address", "Keep it on 127.0.0.1 unless the agent runs on another host.", field(b, 220, "127.0.0.1:4776")),
        (LABEL, OPTIONS["Hidden"], select(b, "Hidden")),
        ("TOR SOCKS endpoint", "The local tor daemon that a profile with the TOR flag routes over, such as "
         "127.0.0.1:9050. Empty, a TOR launch fails.", field(b, 220, "127.0.0.1:9050", placeholder=True)),
        ("Device freshness", "A device older than this many days shows as stale.", field(b, 88, "90", unit="days", mono=False)),
        ("Data locations", "The data directory and the device database.", fold(b)),
    ]
    card_h = TODAY_H + 67
    b.rect(x, y, CARD_W, card_h, T["surface"], r=12, stroke=T["line"])
    b.text(x + PAD, y + 39, "General", 16, T["ink"], 600)
    b.text(x + PAD, y + 64, "How the app starts, how an AI agent connects and where the data lives.", 14, T["ink-2"])
    inner = CARD_W - 2 * PAD
    b.line(x + PAD, y + 83, x + PAD + inner, y + 83, T["line"])
    ry, pins = y + 83, {}
    for label, hint, control in rows:
        pins[label] = (x + PAD, ry)
        ry += setting_row(b, x + PAD, ry, inner, label, hint, control)
    b.line(x + PAD, ry, x + PAD + inner, ry, T["surface"], sw=3)
    return {"h": card_h, **pins}


def row_strip(b, x, y, head, value, warn=None) -> float:
    """The new row alone, in one state. Gives its height."""
    b.column_head(Frame(x, y, CARD_W, 67, y, y + 67), head)
    h = 12 + 22 + 20 * (1 + (len(wrap(warn, CARD_W - 2 * PAD - SELECT_W - 24, 14)) if warn else 0)) + 12
    b.rect(x, y, CARD_W, h + 8, T["surface"], r=12, stroke=T["line"])
    setting_row(b, x + PAD, y + 4, CARD_W - 2 * PAD, LABEL, OPTIONS[value], select(b, value), warn)
    b.line(x + PAD, y + 4 + h, x + CARD_W - PAD, y + 4 + h, T["surface"], sw=3)
    return h


# ---------- tiles and the menu ----------

def profile_menu(b, right, y) -> tuple[float, float]:
    """The tile menu of a visible running profile, with Hide first. Gives its left edge and height."""
    groups = [["Hide"], ["Edit", "Clone", "Move to group", "Check proxy", "Self-test", "Warm up"],
              ["Export", "Back up now", "Backups", "Import cookies", "Export cookies"], ["Move to trash"]]
    w = 182
    h = 8 + sum(32 * len(group) for group in groups) + 9 * (len(groups) - 1)
    x = right - w
    b.rect(x + 1, y + 3, w, h, T["line"], r=8)
    b.rect(x, y, w, h, T["surface"], r=8, stroke=T["line"])
    ry = y + 4
    for i, group in enumerate(groups):
        if i:
            b.line(x + 11, ry + 4.5, x + w - 11, ry + 4.5, T["line"])
            ry += 9
        for label in group:
            if label == "Hide":
                b.rect(x + 4, ry, w - 8, 32, T["hover"], r=6)
            b.text(x + 14, ry + 21, label, 14, T["danger"] if label == "Move to trash" else T["ink"])
            if label == "Move to group":
                b.add(f'<g transform="rotate(-90 {x + w - 20} {ry + 16})">')
                b.icon("chevron", x + w - 26, ry + 10, 12, T["ink-2"], sw=1.5)
                b.add("</g>")
            ry += 32
    return x, h


def table_row(b, x, y, w, pr, shown) -> None:
    """One 48 px table row of a running profile with its menu button."""
    b.rect(x, y, w, 48, T["surface"], stroke=T["line"])
    b.rect(x, y + 8, 3, 32, pr["color"], r=1.5)
    b.circle(x + 30, y + 24, 14, pr["color"])
    b.text(x + 30, y + 28, pr["initials"], 11, T["on-accent"], 600, anchor="middle")
    b.text(x + 54, y + 29, pr["name"], 13, T["ink"], 600)
    home.locale_badge(b, x + 215, y + 18, pr["country"], False)
    home.chip(b, x + 250, y + 14, "running", "ok")
    home.chip(b, x + 345, y + 14, *pr["chips"][0])
    b.text(x + 470, y + 29, pr["device"], 13, T["ink-2"], max_w=120)
    btn(b, x + w - 46 - btn_w("Stop", "stop", h=28), y + 10, "Stop", "stop", h=28)
    b.icon("more", x + w - 32, y + 16, 16, T["ink-2"], sw=1.5)
    b.text(x + w + 16, y + 29, f"Menu: {shown} first", 13, T["ink-2"])


def running_tiles(b, x, y) -> None:
    b.row_label(x, y - 24, "Home: a visible running profile with its menu open, and a hidden one")
    seen = home.tile_target(b, x, y, TILE_W, VISIBLE, menu_open=True)
    more_x, more_y = seen["more"]
    menu_x, _ = profile_menu(b, more_x + 14, more_y + 18)
    b.pin(menu_x - 4, more_y + 38, 4)
    hx = x + TILE_W + 16
    hidden = home.tile_target(b, hx, y, TILE_W, HIDDEN)
    fx, fy = hidden["foot"]
    sx = fx + btn_w("Stop", "stop", h=28) + 8
    show_w = btn(b, sx, fy, "Show", "eye", h=28)
    b.pin(sx + show_w + 14, fy + 14, 5)

    rx = x + CARD_W + GAP
    b.row_label(rx, y - 24, "The toast after each move")
    home.toast_box(b, rx, y, 380, "ok", "Moved orders-a off the desktop")
    home.toast_box(b, rx, y + 60, 380, "ok", "Opened store-admin on the desktop")
    b.pin(rx + 394, y + 24, 6)
    b.row_label(rx, y + 170, "Table rows: the same items, first in the row menu")
    table_row(b, rx, y + 190, 640, VISIBLE, "Hide")
    table_row(b, rx, y + 238, 640, HIDDEN, "Show")
    b.pin(rx + 614, y + 182, 7)


def board() -> None:
    width = 2 * CARD_W + GAP + 60
    b = new_board(width + 2 * GUTTER, 1990, "Agent browser window: the setting, Hide and Show",
                  "Settings, General at a 1180 px window, then the home tiles. Profile names invented.")
    top, x1 = 150, GUTTER + CARD_W + GAP
    b.column_head(Frame(GUTTER, top, CARD_W, TODAY_H, top, top + TODAY_H), "Today: no setting, an agent launch is visible")
    b.image(TODAY, GUTTER, top, CARD_W, TODAY_H, r=12)
    b.column_head(Frame(x1, top, CARD_W, TODAY_H, top, top + TODAY_H), "Target: the row below Listen address, default Hidden")
    card = general_card(b, x1, top)
    lx, ly = card[LABEL]
    b.pin(lx + text_width(LABEL, 14, 600) + 22, ly + 22, 1)

    ry = top + card["h"] + 70
    row_strip(b, GUTTER, ry, "Target: Auto", "Auto")
    row_strip(b, GUTTER, ry + 130, "Target: Visible", "Visible")
    b.pin(GUTTER + CARD_W - PAD - SELECT_W - 18, ry + 37, 2)
    row_strip(b, x1, ry, "Target: a host with no hidden display", "Hidden", REASON)
    b.pin(x1 + CARD_W - PAD - SELECT_W - 18, ry + 37, 3)

    ty = ry + 310
    running_tiles(b, GUTTER, ty)
    b.legend(GUTTER, ty + 690, [
        (1, "New select", "Saved with Save settings. Reuses the setting row and a native select.", "R2, D1"),
        (2, "Hint per value", "The help line follows the value that the select shows.", "R2, 2.2"),
        (3, "The reason", "A second line in the warn ink. The select stays active.", "R2, 2.2"),
        (4, "Hide", "First in the menu of a visible running profile. Never a foot button.", "R6, 2.7"),
        (5, "Show keeps its place", "The foot button of a hidden running tile, as shipped.", "R6"),
        (6, "Toast", "The tile keeps the running state during a move. Launching never flashes.", "R6, D3"),
        (7, "Table menu", "Hide or Show is the first item of the row menu.", "R6"),
    ], width, cols=4)
    b.save(OUT / "settings-and-tiles.svg")


if __name__ == "__main__":
    board()
