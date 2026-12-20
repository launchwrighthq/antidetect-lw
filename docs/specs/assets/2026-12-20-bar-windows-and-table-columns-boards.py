"""Design board for the tab order and table columns spec (2026-12-20-bar-windows-and-table-columns.md, 2.8).

Colours come from app/ui/src/styles/tokens.css, the kit pieces from the captcha solvers board script.
The profile names, groups and values are invented. Run:
python3 docs/specs/assets/2026-12-20-bar-windows-and-table-columns-boards.py [<png folder>]
It writes the SVG, and with a folder it renders a PNG there for the visual check.
"""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("solver_boards", HERE / "2026-12-02-captcha-solvers-boards.py")
kit = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(kit)

from boards import GUTTER, render  # noqa: E402

T = kit.T
OUT = HERE / "2026-12-20-bar-windows-and-table-columns"
WIDTH = 1440
TOP1, H1 = 150, 300
TOP2, H2 = TOP1 + H1 + 80, 430
# Avatar art: the profile colours of the app's palette, which the token file does not hold.
AVATARS = ["#2563eb", "#db2777", "#ea580c", "#16a34a", "#7c3aed"]
TABS = [("SU", "Shop US"), ("ME", "Mail EU"), ("AD", "Ads DE"), ("SR", "Support"), ("RE", "Research")]


def avatar(b, x, y, initials, color, size=22) -> None:
    b.circle(x + size / 2, y + size / 2, size / 2, color)
    b.text(x + size / 2, y + size / 2 + 4, initials, 10, T["on-accent"], 600, anchor="middle")


def bar_tab(b, x, y, w, initials, name, color, active=False, lifted=False) -> None:
    if lifted:
        b.rect(x + 2, y + 4, w, 32, T["line-strong"], r=6, opacity=0.5)
    fill = T["surface"] if active or lifted else T["sunken"]
    b.rect(x, y, w, 32, fill, r=6, stroke=T["accent"] if lifted else T["line"])
    avatar(b, x + 8, y + 5, initials, color)
    b.text(x + 38, y + 21, name, 13, T["ink"], 600 if active else 500)
    b.icon("close", x + w - 24, y + 8, 16, T["ink-3"], sw=1.5)


def page(b, x, y, w, h) -> None:
    b.rect(x, y, w, h, T["surface"], r=8, stroke=T["line"])
    b.rect(x, y, w, 34, T["sunken"], r=8)
    b.text(x + 16, y + 22, "shop.example.com/orders", 12, T["ink-3"])


def bottom_dock(b, x) -> dict[str, tuple[float, float]]:
    """A window with the bar at the bottom: tab 3 lifted between tabs 1 and 2."""
    kit.column_head(b, x, TOP1 - 16, "Bar at the bottom: a drag")
    w, h = 820, H1
    page(b, x, TOP1, w, h - 48)
    by = TOP1 + h - 44
    b.rect(x, by, w, 44, T["sunken"], r=8, stroke=T["line"])
    tw = 150
    tx = x + 8
    bar_tab(b, tx, by + 6, tw, *TABS[0], AVATARS[0], active=True)
    tx += tw + 6
    gap_x = tx
    b.rect(gap_x, by + 6, tw, 32, T["accent-wash"], r=6, stroke=T["accent"])
    tx += tw + 6
    bar_tab(b, tx, by + 6, tw, *TABS[1], AVATARS[1])
    tx += tw + 6
    bar_tab(b, tx, by + 6, tw, *TABS[3], AVATARS[3])
    tx += tw + 6
    b.rect(tx, by + 8, 28, 28, T["surface"], r=6, stroke=T["line"])
    b.icon("plus", tx + 6, by + 14, 16, T["ink-2"], sw=1.5)
    lift_x, lift_y = gap_x + 36, by - 22
    bar_tab(b, lift_x, lift_y, tw, *TABS[2], AVATARS[2], lifted=True)
    b.text(x + w, by - 30, "Escape puts the tab back", 12, T["ink-3"], anchor="end")
    return {"lift": (lift_x + tw, lift_y - 4), "gap": (gap_x + 14, by + 30)}


def left_dock(b, x) -> dict[str, tuple[float, float]]:
    """A window with the bar on the left: tab 4 lifted above tab 2."""
    kit.column_head(b, x, TOP1 - 16, "Bar on the left: a drag")
    w, h = 520, H1
    b.rect(x, TOP1, 200, h, T["sunken"], r=8, stroke=T["line"])
    page(b, x + 208, TOP1, w - 208, h)
    ry = TOP1 + 10
    rows = [0, "gap", 1, 2, 4]
    gap_y = 0.0
    for item in rows:
        if item == "gap":
            gap_y = ry
            b.rect(x + 8, ry, 184, 32, T["accent-wash"], r=6, stroke=T["accent"])
            ry += 40
            continue
        bar_tab(b, x + 8, ry, 184, *TABS[item], AVATARS[item], active=item == 0)
        ry += 40
    bar_tab(b, x + 24, gap_y - 3, 184, *TABS[3], AVATARS[3], lifted=True)
    return {"vertical": (x + 214, gap_y - 3)}


COLUMNS = [("Name", 236), ("Locale", 60), ("Group", 132), ("State", 88), ("Proxy", 120), ("Trust", 56)]
ROWS = [
    ("SU", "Shop US storefront account", "Retail", ("running", "ok"), ("US 182 ms", "ok"), "92"),
    ("ME", "Mail EU", "Mail", ("idle", "neutral"), ("DE 240 ms", "ok"), "n/a"),
    ("AD", "Ads DE", "No group", ("idle", "neutral"), ("no proxy", "warn"), "71"),
]


def table(b, x) -> dict[str, tuple[float, float]]:
    """The table with Device hidden, a handle on the Group edge in a drag, and the Columns menu open."""
    kit.column_head(b, x, TOP2 - 16, "Table: a column drag and the Columns menu")
    w = WIDTH
    b.rect(x, TOP2, w, 36 + 48 * len(ROWS), T["surface"], r=8, stroke=T["line"])
    b.rect(x, TOP2, w, 36, T["sunken"], r=8)
    cx = x + 36
    b.rect(x + 10, TOP2 + 10, 16, 16, T["surface"], r=3, stroke=T["line-strong"])
    edges = {}
    for label, cw in COLUMNS:
        b.text(cx + 8, TOP2 + 23, label.upper(), 11, T["ink-2"], 600)
        edges[label] = cx + cw
        if label not in ("Group",):
            b.rect(cx + cw - 1, TOP2 + 10, 1, 16, T["line"])
        cx += cw
    filler_end = x + w - 136
    gx = edges["Group"]
    b.rect(gx - 2, TOP2 + 2, 4, 36 + 48 * len(ROWS) - 4, T["accent"], r=2)
    b.text(gx + 8, TOP2 - 4, "132 px", 12, T["accent-ink"], 600)
    kit.button(b, x + w - 112, TOP2 + 4, "Columns", icon="settings")
    for i, (ini, name, group, state, proxy, trust) in enumerate(ROWS):
        ry = TOP2 + 36 + 48 * i
        if i:
            b.rect(x, ry, w, 1, T["line"])
        b.rect(x + 2, ry + 8, 3, 32, AVATARS[i], r=1.5)
        b.rect(x + 10, ry + 16, 16, 16, T["surface"], r=3, stroke=T["line-strong"])
        nx = x + 36
        avatar(b, nx + 8, ry + 13, ini, AVATARS[i])
        b.text(nx + 38, ry + 29, kit_ellipsis(name, 236 - 48), 14, T["ink"], 600)
        b.text(edges["Name"] + 8, ry + 29, "EN", 12, T["ink-2"], 500)
        b.text(edges["Locale"] + 8, ry + 29, group, 14, T["ink-3"] if group == "No group" else T["ink"])
        kit.chip(b, edges["Group"] + 8, ry + 14, *state)
        kit.chip(b, edges["State"] + 8, ry + 14, *proxy)
        b.text(edges["Proxy"] + 8, ry + 29, trust, 14, T["ink-2"])
        if state[0] == "running":
            kit.button(b, filler_end + 30, ry + 10, "Stop", icon="stop")
        else:
            kit.button(b, filler_end + 18, ry + 10, "Launch", icon="play", kind="primary")
        b.icon("more", x + w - 30, ry + 16, 16, T["ink-2"], sw=1.5)
    mx, my = x + w - 260, TOP2 + 40
    menu_items = [("Locale", True), ("Group", True), ("State", True), ("Proxy", True), ("Device", False), ("Trust", True)]
    mh = 12 + 32 * len(menu_items) + 9 + 34 + 8
    b.rect(mx + 2, my + 4, 240, mh, T["line-strong"], r=8, opacity=0.35)
    b.rect(mx, my, 240, mh, T["surface"], r=8, stroke=T["line"])
    iy = my + 8
    for label, on in menu_items:
        b.rect(mx + 14, iy + 8, 16, 16, T["accent"] if on else T["surface"], r=3, stroke=T["accent"] if on else T["line-strong"])
        if on:
            b.icon("check", mx + 14, iy + 8, 16, T["on-accent"], sw=2)
        b.text(mx + 40, iy + 21, label, 13, T["ink"])
        iy += 32
    b.rect(mx + 8, iy + 4, 224, 1, T["line"])
    b.text(mx + 16, iy + 30, "Reset to default", 13, T["ink"], 500)
    return {
        "handle": (gx + 4, TOP2 + 36 + 48 * len(ROWS) + 14),
        "columns": (x + w - 118, TOP2 + 6),
        "checks": (mx - 10, my + 30),
        "reset": (mx - 10, iy + 26),
        "device": (mx + 240, my + 8 + 32 * 4 + 16),
    }


def kit_ellipsis(text: str, width: float) -> str:
    if kit.text_width(text, 14, 600) <= width:
        return text
    while text and kit.text_width(text + "...", 14, 600) > width:
        text = text[:-1]
    return text.rstrip() + "..."


def main() -> None:
    height = TOP2 + H2 + 200
    b = kit.new_board(WIDTH + 2 * GUTTER, height, "One window and table view: tab order and columns",
                      "A drag moves a bar tab on each dock side. A drag on a header edge sets a width. Columns picks the columns.")
    p = bottom_dock(b, GUTTER)
    p.update(left_dock(b, GUTTER + 820 + 100))
    p.update(table(b, GUTTER))
    order = ["lift", "gap", "vertical", "handle", "columns", "checks", "device", "reset"]
    for n, name in enumerate(order, 1):
        b.pin(*p[name], n)
    b.legend(GUTTER, TOP2 + H2 - 120, [
        (1, "Lifted tab", "Past 4 px the tab follows the pointer. A shorter press is a click.", "D4"),
        (2, "Drop place", "The other tabs make room. A release sends the move to the core.", "D4"),
        (3, "Left dock", "The same drag up and down the vertical strip.", "D4"),
        (4, "Column handle", "A drag on the right edge sets the width. Left and Right move 16 px.", "D5"),
        (5, "Columns", "A quiet button over the actions opens the menu.", "D6"),
        (6, "Column checkboxes", "Each optional column shows or hides at once and stays so.", "D6"),
        (7, "A hidden column", "Device is off, so the table draws no Device column.", "D6, D7"),
        (8, "Reset to default", "Every column and default width comes back.", "D6"),
    ], WIDTH, cols=2)
    path = OUT / "screens.svg"
    b.save(path)
    if len(sys.argv) > 1:
        render(path, Path(sys.argv[1]) / "screens.png", WIDTH + 2 * GUTTER, height)


if __name__ == "__main__":
    main()
