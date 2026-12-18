"""Design boards for the home layout spec (2026-12-14-home-layout.md).

Colours come from app/ui/src/styles/tokens.css, icons from app/ui/src/ui/icons.tsx, the kit pieces
from the bulk-actions board script. Profile names are invented: a capture of a real install holds
account names, and this repository is public, so the Today column redraws the measured geometry
of 2026-12-14. Run: python3 docs/specs/assets/2026-12-14-home-layout-boards.py
"""

from __future__ import annotations

import importlib.util
from pathlib import Path

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("bulk_boards", HERE / "2026-11-22-bulk-actions-boards.py")
kit = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(kit)

from boards import GUTTER, Frame, text_width, wrap  # noqa: E402

T, UI = kit.T, kit.UI
chip, btn, btn_w, checkbox, menu, flag, new_board = kit.chip, kit.btn, kit.btn_w, kit.checkbox, kit.menu, kit.flag, kit.new_board
OUT = HERE / "2026-12-14-home-layout"

APP_W, APP_H = 1180, 760
RAIL = 232
TILE_H = 184
GRID_ICON = "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"
TABLE_ICON = "M3 4h18M3 9.5h18M3 15h18M3 20.5h18"

# Profile colours are profile data: PROFILE_PALETTE of contracts/src/profileIdentity.ts.
BLUE, RED, AMBER, PURPLE, PINK, ORANGE = "#2563EB", "#BE123C", "#CA8A04", "#9333EA", "#DB2777", "#EA580C"


def p(name, color, device, country, status="idle", chips=(), group=None, mismatch=False):
    initials = "".join(part[0] for part in name.replace(".", "-").replace("@", "-").split("-")[:2]).upper()
    return dict(name=name, initials=initials, color=color, device=device, country=country,
                status=status, chips=list(chips), group=group, mismatch=mismatch)


PROFILES = [
    p("shopper-gb-01@example.com", PINK, "Windows, Chrome 159", "GB", "running",
      [("New", "dot-blue"), ("behind stable", "warn"), ("US 1104 ms", "ok"), ("trust n/a", "neutral"),
       ("CDP open", "warn")], mismatch=True),
    p("test-buyer", RED, "Windows, Chrome 159", "GB", "idle",
      [("New", "dot-blue"), ("behind stable", "warn"), ("no proxy", "warn"), ("trust n/a", "neutral")]),
    p("support-desk-eu-operations", AMBER, "Linux, Chrome 159", "GB", "idle",
      [("New", "dot-blue"), ("no proxy", "warn"), ("trust n/a", "neutral")], group="Team B"),
    p("store-admin", BLUE, "Windows, Chrome 159", "GB", "idle",
      [("New", "dot-blue"), ("no proxy", "warn"), ("trust n/a", "neutral")], group="Team B"),
    p("orders-a", AMBER, "Windows, Chrome 159", "FR", "idle",
      [("New", "dot-blue"), ("FR 950 ms", "ok"), ("trust n/a", "neutral")], group="Shop"),
    p("mailbox-research-team", PURPLE, "Windows, Chrome 159", "GB", "idle",
      [("New", "dot-blue"), ("no proxy", "warn"), ("trust 100", "ok")], group="Team B"),
]


# ---------- pieces ----------

def chip_any(b, x, y, label, tone) -> float:
    if tone == "dot-blue":
        w = kit.chip(b, x, y, label, "neutral")
        b.circle(x + 10, y + 10, 3, BLUE)
        return w
    return kit.chip(b, x, y, label, tone)


def chip_w(label) -> float:
    return 7 + 6 + 6 + text_width(label, 12, 500) + 7


def locale_badge(b, x, y, country, mismatch) -> None:
    flag(b, x, y, country)
    if mismatch:
        b.icon("warn", x + 22, y - 1, 14, T["warn"], sw=1.5)


def shell(b, x, y, w=APP_W, h=APP_H, active="All", group_counts=(("Team B", 3), ("Shop", 1))) -> Frame:
    """The shipped app shell: the sidebar, the main column and the status bar."""
    b.rect(x - 1, y - 1, w + 2, h + 2, T["line-strong"], r=4)
    b.rect(x, y, w, h, T["surface"])
    b.rect(x, y, RAIL, h - 28, T["sunken"])
    b.line(x + RAIL, y, x + RAIL, y + h - 28, T["line"])
    b.line(x, y + h - 28, x + w, y + h - 28, T["line"])
    b.text(x + w - 24, y + h - 10, "Engine Chrome/159.0.8154.58", 12, T["ink-2"], anchor="end")
    b.image(UI / "brand/app-icon.png", x + 22, y + 16, 28, 28, r=6)
    b.text(x + 60, y + 35, "Antidetect LW", 14, T["ink"], 600)
    b.rect(x + 12, y + 64, RAIL - 24, 36, T["accent-wash"], r=6)
    b.icon("user", x + 24, y + 74, 16, T["accent-ink"], sw=1.5)
    b.text(x + 48, y + 87, "Profiles", 14, T["accent-ink"], 600)
    rows = [("All", "9"), ("Running", "1"), ("Trash", "12")]
    for i, (label, count) in enumerate(rows):
        ry = y + 104 + 31 * i
        if label == active:
            b.rect(x + 38, ry, RAIL - 50, 30, T["surface"], r=6, stroke=T["line"])
        b.text(x + 48, ry + 20, label, 13, T["ink"], 600 if label == active else 500)
        b.rect(x + RAIL - 46, ry + 6, 26, 18, T["hover"], r=9)
        b.text(x + RAIL - 33, ry + 19, count, 11, T["ink-2"], anchor="middle")
    b.icon("folder", x + 24, y + 216, 16, T["ink-2"], sw=1.5)
    b.text(x + 48, y + 229, "Groups", 14, T["ink-2"], 500)
    b.icon("plus", x + RAIL - 34, y + 216, 16, T["ink-2"], sw=1.5)
    for i, (label, count) in enumerate(group_counts):
        ry = y + 244 + 31 * i
        if label == active:
            b.rect(x + 38, ry, RAIL - 50, 30, T["surface"], r=6, stroke=T["line"])
        b.text(x + 48, ry + 20, label, 13, T["ink"], 600 if label == active else 500)
        b.rect(x + RAIL - 46, ry + 6, 26, 18, T["hover"], r=9)
        b.text(x + RAIL - 33, ry + 19, str(count), 11, T["ink-2"], anchor="middle")
    for i, (label, icon) in enumerate([("Devices", "laptop"), ("Proxy", "code"), ("Extensions", "puzzle"),
                                       ("Solvers", "check"), ("Sync", "sync")]):
        ry = y + 330 + 38 * i
        b.icon(icon, x + 24, ry, 16, T["ink-2"], sw=1.5)
        b.text(x + 48, ry + 13, label, 14, T["ink"], 500)
    b.icon("settings", x + 24, y + h - 70, 16, T["ink-2"], sw=1.5)
    b.text(x + 48, y + h - 57, "Settings", 14, T["ink"], 500)
    return Frame(x, y, w, h, y, y + h)


def head(b, x, y, right, title, count) -> None:
    b.text(x, y + 26, title, 22, T["ink"], 600)
    b.text(x + text_width(title, 22, 600) + 14, y + 25, count, 12, T["ink-2"])
    nw = btn_w("New profile", "plus")
    b.rect(right - 32, y + 2, 32, 32, T["accent"], r=6)
    b.icon("chevron", right - 22, y + 12, 12, T["on-accent"], sw=1.5)
    btn(b, right - 36 - nw, y + 2, "New profile", "plus", "primary")
    iw = btn_w("Import", "download", caret=True)
    btn(b, right - 44 - nw - iw, y + 2, "Import", "download", caret=True)


def view_switch(b, x, y, view) -> float:
    """The grid and table buttons: one 32 px group of two icon buttons. Gives its width."""
    b.rect(x, y, 64, 32, T["surface"], r=6, stroke=T["line-strong"])
    b.line(x + 32, y, x + 32, y + 32, T["line-strong"])
    for i, (name, d) in enumerate([("grid", GRID_ICON), ("table", TABLE_ICON)]):
        on = name == view
        bx = x + 32 * i
        if on:
            b.rect(bx + 2, y + 2, 28, 28, T["accent-wash"], r=5)
        b.glyph(d, bx + 8, y + 8, 16, T["accent-ink"] if on else T["ink-2"], sw=1.8)
    return 64


def toolbar(b, x, y, right, view) -> tuple[float, float]:
    b.rect(x, y, 360, 32, T["surface"], r=6, stroke=T["line-strong"])
    b.icon("search", x + 10, y + 8, 16, T["ink-3"], sw=1.5)
    b.text(x + 34, y + 21, "Search name, notes, tags, proxy, device", 13, T["ink-3"])
    fx = x + 372
    fw = btn(b, fx, y, "Filters", "filter")
    b.text(fx + fw + 12, y + 21, "Sort", 13, T["ink-2"], 500)
    kit.box(b, fx + fw + 46, y, 120, "Recent", select=True)
    vx = right - 64
    view_switch(b, vx, y, view)
    return vx, y


# ---------- the tile ----------

def tile_today(b, x, y, w, h, pr) -> None:
    """The shipped tile: the name wraps, the flag follows the last line, the chips wrap and the
    foot follows the content, so it moves with them (measured 2026-12-14)."""
    stroke, sw = (T["accent"], 2) if pr["status"] == "running" else (T["line"], 1)
    b.rect(x, y, w, h, T["surface"], r=8, stroke=stroke, sw=sw)
    b.clip(x, y, w, h, 8)
    b.rect(x, y, 4, h, pr["color"])
    b.clip_end()
    ax = x + 20 + 26
    b.circle(ax + 18, y + 34, 18, pr["color"])
    b.text(ax + 18, y + 39, pr["initials"], 14, T["on-accent"], 600, anchor="middle")
    nx = ax + 48
    room = x + w - 16 - nx
    lines = wrap(pr["name"], room, 14, 600) if text_width(pr["name"], 14, 600) + 26 > room else [pr["name"]]
    if len(lines) == 1 and text_width(pr["name"], 14, 600) + 26 > room:
        lines = [pr["name"]]
    if len(lines) == 1 and text_width(pr["name"], 14, 600) > room:
        cut = len(pr["name"]) - 2
        lines = [pr["name"][:cut], pr["name"][cut:]]
    ty = y + 32
    for line in lines:
        b.text(nx, ty, line, 14, T["ink"], 600)
        ty += 20
    last = lines[-1]
    if len(lines) == 1:
        locale_badge(b, nx + text_width(last, 14, 600) + 8, y + 21, pr["country"], pr["mismatch"])
        dy = ty - 2
    else:
        locale_badge(b, nx, ty - 13, pr["country"], pr["mismatch"])
        dy = ty + 14
    b.icon("monitor", nx, dy - 11, 12, T["ink-2"], sw=1.5)
    b.text(nx + 16, dy, pr["device"], 12, T["ink-2"])
    cy, cx = dy + 18, x + 20
    for label, tone in [(pr["status"], "ok" if pr["status"] == "running" else "neutral")] + pr["chips"]:
        cw = chip_w(label)
        if cx + cw > x + w - 16:
            cx, cy = x + 20, cy + 26
        chip_any(b, cx, cy, label, tone)
        cx += cw + 6
    fy = cy + 34
    b.line(x + 20, fy, x + w - 17, fy, T["line"])
    if pr["status"] == "running":
        btn(b, x + 20, fy + 13, "Stop", "stop", h=28)
    else:
        btn(b, x + 20, fy + 13, "Launch", "play", "primary", h=28)
    b.icon("more", x + w - 39, fy + 19, 16, T["ink-2"], sw=1.5)


def tile_target(b, x, y, w, pr, *, hover=False, selected=False, menu_open=False) -> dict:
    """The target tile: fixed height, the name on one line, the locale in a fixed slot, a chip
    area of two lines with +N, and the foot pinned to the bottom. Gives anchor points."""
    h = TILE_H
    running = pr["status"] == "running"
    stroke, sw = (T["accent"], 2) if running else (T["line"], 1)
    b.rect(x, y, w, h, T["accent-wash"] if selected else T["surface"], r=8, stroke=stroke, sw=sw)
    if selected:
        b.rect(x - 3, y - 3, w + 6, h + 6, "none", r=10, stroke=T["accent"], sw=2)
    b.clip(x, y, w, h, 8)
    b.rect(x, y, 4, h, pr["color"])
    b.clip_end()
    ax = x + 20
    if hover or selected:
        b.circle(ax + 18, y + 34, 18, T["surface"], stroke=T["line-strong"], sw=1)
        checkbox(b, ax + 9, y + 25, selected, size=18)
    else:
        b.circle(ax + 18, y + 34, 18, pr["color"])
        b.text(ax + 18, y + 39, pr["initials"], 14, T["on-accent"], 600, anchor="middle")
    slot = x + w - 16 - 36
    nx = ax + 48
    b.text(nx, y + 32, pr["name"], 14, T["ink"], 600, max_w=slot - 8 - nx)
    locale_badge(b, slot + (18 if not pr["mismatch"] else 0), y + 21, pr["country"], pr["mismatch"])
    b.icon("monitor", nx, y + 39, 12, T["ink-2"], sw=1.5)
    b.text(nx + 16, y + 50, pr["device"], 12, T["ink-2"])
    items = [(pr["status"], "ok" if running else "neutral")] + pr["chips"]
    cx, line, right = x + 20, 0, x + w - 16
    shown = 0
    for i, (label, tone) in enumerate(items):
        cw = chip_w(label)
        rest = len(items) - i - 1
        plus = chip_w(f"+{rest}") + 6 if rest else 0
        need = cw + (plus if line == 1 else 0)
        if cx + need > right:
            if line == 1:
                break
            cx, line = x + 20, 1
            if cx + cw + plus > right:
                break
        chip_any(b, cx, y + 68 + 26 * line, label, tone)
        cx += cw + 6
        shown += 1
    hidden = len(items) - shown
    if hidden:
        chip_any(b, cx, y + 68 + 26 * line, f"+{hidden}", "neutral")
    fy = y + h - 56
    b.line(x + 20, fy, x + w - 17, fy, T["line"])
    if running:
        btn(b, x + 20, fy + 12, "Stop", "stop", h=28)
    else:
        btn(b, x + 20, fy + 12, "Launch", "play", "primary", h=28)
    if menu_open:
        b.rect(x + w - 45, fy + 12, 28, 28, T["hover"], r=6)
    b.icon("more", x + w - 39, fy + 18, 16, T["ink-2"], sw=1.5)
    return {"slot": (slot, y + 21), "name": (nx, y + 20), "chips": (x + 20, y + 68), "plus": (cx, y + 94),
            "foot": (x + 20, fy + 12), "avatar": (ax, y + 16), "more": (x + w - 31, fy + 26)}


def board_tiles() -> None:
    gap = 64
    col_w = 3 * 289 + 2 * 16
    width = 2 * col_w + gap
    b = new_board(width + 2 * GUTTER, 1060, "Home grid: one tile layout at every width",
                  "Measured on 2026-12-14 at a 1180 x 760 window: tiles of 289 px in 3 columns. Names invented.")
    top = 170
    tx = GUTTER
    gx = GUTTER + col_w + gap
    today = Frame(tx, top, col_w, 260, top, top + 260)
    b.column_head(today, "Today: a long name wraps, the chips wrap, the foot follows them")
    b.column_head(Frame(gx, top, col_w, 260, top, top + 260), "Target: 184 px, every row and width")
    heights = [250, 250, 250]
    for i in range(3):
        tile_today(b, tx + i * (289 + 16), top, 289, heights[i], PROFILES[i])
    anchors = [tile_target(b, gx + i * (289 + 16), top, 289, PROFILES[i]) for i in range(3)]
    b.pin(tx + 20, top - 2, 1)
    b.pin(tx + 289 + 16 + 8, top + 168, 2)
    sx, sy = anchors[2]["slot"]
    b.pin(sx + 8, sy - 10, 3)
    nx, ny = anchors[0]["name"]
    b.pin(nx + 60, ny - 10, 4)
    px_, py_ = anchors[0]["plus"]
    b.pin(px_ + 20, py_ + 24, 5)
    fx, fy = anchors[1]["foot"]
    b.pin(fx - 14, fy + 14, 6)

    row2 = top + 330
    b.row_label(GUTTER, row2 - 24, "Target: hover and selected, and the narrowest tile (280 px, a 900 px window)")
    hv = tile_target(b, gx - col_w - gap, row2, 289, PROFILES[3], hover=True)
    tile_target(b, gx - col_w - gap + 305, row2, 289, PROFILES[4], selected=True)
    tile_target(b, gx, row2, 280, PROFILES[0])
    tile_target(b, gx + 296, row2, 280, PROFILES[5])
    ax, ay = hv["avatar"]
    b.pin(ax + 18, ay - 12, 7)
    b.caption(Frame(gx, row2, 576, TILE_H, row2, row2 + TILE_H), "280 px: the same rows",
              "The chip area keeps two lines. The rest goes into +N.")

    b.legend(
        GUTTER,
        row2 + TILE_H + 110,
        [
            (1, "Name wraps today", "A long name breaks anywhere and pushes every row under it down.", "T1"),
            (2, "Foot moves today", "Tiles of one row stretch, but Launch follows the content.", "T2"),
            (3, "Fixed locale slot", "The flag and its mismatch mark sit at the right of the head.", "T4"),
            (4, "One line name", "The name ends in an ellipsis. Hover shows the full name.", "T3"),
            (5, "Two chip lines, then +N", "Chips that do not fit go into +N. Its tooltip lists them.", "T5"),
            (6, "Foot pinned", "Launch, Stop and the menu sit 56 px over the bottom edge.", "T2"),
            (7, "Select on the avatar", "Hover or a selection turns the avatar into the select box.", "T6"),
        ],
        width,
        cols=4,
    )
    b.save(OUT / "tile-grid.svg")


# ---------- the table view ----------

COLS = [("", 36), ("Name", 200), ("Locale", 60), ("Group", 100), ("State", 88), ("Proxy", 108),
        ("Device", 140), ("Trust", 56), ("", 0)]


def board_table() -> None:
    width = APP_W
    b = new_board(width + 2 * GUTTER, 150 + APP_H + 300, "Home: the table view",
                  "The view switch at the right of the toolbar. Grid stays the default. Window 1180 x 760.")
    top = 150
    x0 = GUTTER
    f = shell(b, x0, top)
    b.column_head(f, "Target: table view, one profile selected")
    mx, right = x0 + RAIL + 24, x0 + APP_W - 24
    head(b, mx, top + 20, right, "All profiles", "9 profiles")
    vx, vy = toolbar(b, mx, top + 72, right, "table")
    ty = top + 124
    cw = right - mx
    b.rect(mx, ty, cw, 36, T["sunken"], r=0)
    b.line(mx, ty + 36, right, ty + 36, T["line"])
    xs, cx = [], mx
    for label, w in COLS:
        xs.append(cx)
        if label:
            b.text(cx + 8, ty + 23, label.upper(), 11, T["ink-2"], 600)
        cx += w
    checkbox(b, xs[0] + 10, ty + 10, False)
    rows = PROFILES + PROFILES[:2]
    for i, pr in enumerate(PROFILES):
        ry = ty + 36 + 48 * i
        sel = i == 2
        if sel:
            b.rect(mx, ry, cw, 48, T["accent-wash"])
        b.line(mx, ry + 48, right, ry + 48, T["line"])
        b.rect(mx, ry + 8, 3, 32, pr["color"], r=1.5)
        checkbox(b, xs[0] + 10, ry + 16, sel)
        b.circle(xs[1] + 22, ry + 24, 14, pr["color"])
        b.text(xs[1] + 22, ry + 28, pr["initials"], 11, T["on-accent"], 600, anchor="middle")
        b.text(xs[1] + 44, ry + 29, pr["name"], 13, T["ink"], 600, max_w=COLS[1][1] - 52)
        locale_badge(b, xs[2] + 8, ry + 18, pr["country"], pr["mismatch"])
        b.text(xs[3] + 8, ry + 29, pr["group"] or "No group", 13, T["ink"] if pr["group"] else T["ink-3"])
        running = pr["status"] == "running"
        chip(b, xs[4] + 8, ry + 14, pr["status"], "ok" if running else "neutral")
        proxy = next(lbl for lbl, tone in pr["chips"] if "ms" in lbl or "proxy" in lbl)
        ptone = next(tone for lbl, tone in pr["chips"] if lbl == proxy)
        chip(b, xs[5] + 8, ry + 14, proxy, ptone)
        b.text(xs[6] + 8, ry + 29, pr["device"], 13, T["ink-2"], max_w=COLS[6][1] - 12)
        trust = next(lbl for lbl, _ in pr["chips"] if lbl.startswith("trust")).replace("trust ", "")
        b.text(xs[7] + 8, ry + 29, trust, 13, T["ink-2"])
        if running:
            btn(b, right - 44 - btn_w("Stop", "stop", h=28), ry + 10, "Stop", "stop", h=28)
        else:
            btn(b, right - 44 - btn_w("Launch", "play", h=28), ry + 10, "Launch", "play", "primary", h=28)
        b.icon("more", right - 28, ry + 16, 16, T["ink-2"], sw=1.5)
    del rows
    b.pin(vx + 32, vy - 8, 1)
    b.pin(xs[1] + 60, ty - 4, 2)
    b.pin(xs[2] + 30, ty + 36 + 48 * 0 + 4, 3)
    b.pin(xs[3] + 60, ty + 36 + 48 * 3 + 4, 4)
    b.pin(xs[0] + 18, ty + 36 + 48 * 2 + 4, 5)
    b.pin(right - 60, ty + 36 + 4, 6)
    b.legend(
        GUTTER,
        top + APP_H + 60,
        [
            (1, "View switch", "Grid or table. The choice stays on this machine. Grid is the default.", "V1, V2"),
            (2, "Sortable heads", "Name, State and Trust sort with the existing sort values.", "V4"),
            (3, "Locale column", "The flag has its own column, so it never moves.", "V3"),
            (4, "Group column", "\"No group\" in the muted ink for a profile outside every group.", "V3"),
            (5, "Same selection", "The select box, shift-click, Escape and the selection bar of the grid.", "V5"),
            (6, "Same actions", "Launch or Stop and the same menu as the tile.", "V6"),
        ],
        width,
        cols=3,
    )
    b.save(OUT / "table-view.svg")


# ---------- move out of a group ----------

def selection_bar(b, x, y, right, n, total, group) -> dict:
    b.rect(x - 6, y - 4, right - x + 12, 40, T["surface"])
    b.text(x, y + 21, f"{n} selected", 13, T["ink"], 600)
    sa = x + text_width(f"{n} selected", 13, 600) + 12
    btn(b, sa, y, f"Select all {total}", variant="quiet")
    cl = sa + btn_w(f"Select all {total}") + 4
    btn(b, cl, y, "Clear", variant="quiet")
    parts = [("Launch", "play", "primary", True), ("Stop", "stop", "secondary", False),
             ("Proxy", None, "secondary", False), ("Move to group", None, "secondary", True),
             ("Tags", None, "secondary", True), ("Warm up", None, "secondary", False),
             ("More", None, "secondary", True)]
    widths = [btn_w(t, i, c) for t, i, _, c in parts]
    bx = right - sum(widths) - 8 * (len(parts) - 1)
    boxes = {}
    for (text, icon, variant, caret), bw in zip(parts, widths):
        btn(b, bx, y, text, icon, variant, caret=caret)
        boxes[text] = (bx, y, bw)
        bx += bw + 8
    return boxes


def group_menu(b, x, y, w, group) -> float:
    """The Move to group menu with Remove from group on top and the current group checked."""
    rows = [("Remove from group", "close", False, False), None,
            ("Team B", "check" if group == "Team B" else None, True if group == "Team B" else False, False),
            ("Shop", None, False, False), None, ("New group", "plus", False, False)]
    h = 8 + sum(32 if r else 9 for r in rows)
    b.rect(x + 1, y + 3, w, h, T["line"], r=8)
    b.rect(x, y, w, h, T["surface"], r=8, stroke=T["line"])
    ry = y + 4
    for r in rows:
        if r is None:
            b.line(x + 8, ry + 4.5, x + w - 8, ry + 4.5, T["line"])
            ry += 9
            continue
        text, icon, disabled, _ = r
        if text == "Remove from group":
            b.rect(x + 4, ry, w - 8, 32, T["hover"], r=6)
        ink = T["ink-3"] if disabled else T["ink"]
        if icon:
            b.icon(icon, x + 14, ry + 8, 16, ink, sw=1.5)
        b.text(x + 38, ry + 20.5, text, 13, ink, 400)
        if disabled:
            b.text(x + w - 14, ry + 20.5, "current", 12, T["ink-3"], anchor="end")
        ry += 32
    return h


def toast_box(b, x, y, w, tone, text, action=None, close=True, progress=None) -> float:
    """A kit toast: the banner tones of layout.tsx, an optional action and close. Gives its height."""
    fill, ink, icon = {
        "ok": (T["accent-wash"], T["accent-ink"], "check"),
        "info": (T["surface"], T["ink"], "info"),
        "warn": (T["warn-wash"], T["warn"], "info"),
        "danger": (T["danger-wash"], T["danger"], "warn"),
    }[tone]
    room = w - 40 - (btn_w(action, h=28) + 8 if action else 0) - (32 if close else 12)
    rows = wrap(text, room, 13, 500)
    if len(rows) > 2:
        raise ValueError(f"toast text runs to {len(rows)} lines: {text!r}")
    h = 28 + 20 * len(rows) + (12 if progress is not None else 0)
    b.rect(x + 1, y + 4, w, h, T["line"], r=8)
    b.rect(x, y, w, h, fill, r=8, stroke=T["line"])
    b.icon(icon, x + 14, y + 16, 16, ink, sw=1.5)
    for i, row in enumerate(rows):
        b.text(x + 40, y + 29 + 20 * i, row, 13, T["ink"], 500)
    if action:
        ax = x + w - (36 if close else 12) - btn_w(action, h=28)
        btn(b, ax, y + 10, action, h=28)
    if close:
        b.icon("close", x + w - 28, y + 16, 16, T["ink-2"], sw=1.5)
    if progress is not None:
        b.rect(x + 40, y + h - 16, w - 56, 4, T["line"], r=2)
        b.rect(x + 40, y + h - 16, (w - 56) * progress, 4, T["accent"], r=2)
    return h


ITEM_LINE = 24


def batch_toast_h(items, live) -> float:
    errors = sum(1 for _, _, err in items if err)
    return 44 + (14 if live else 0) + ITEM_LINE * len(items) + 18 * errors + 48


def batch_toast(b, x, y, w, title, count, items, *, live, actions, tone="info") -> float:
    """A batch toast of N7: head, bar while live, item lines, actions. Gives its height."""
    fill = {"info": T["surface"], "ok": T["accent-wash"], "danger": T["danger-wash"]}[tone]
    h = batch_toast_h(items, live)
    b.rect(x + 1, y + 4, w, h, T["line"], r=8)
    b.rect(x, y, w, h, fill, r=8, stroke=T["line"])
    if live:
        b.spinner(x + 22, y + 22, 7, T)
    else:
        b.icon("warn", x + 14, y + 14, 16, T["danger"], sw=1.5)
    b.text(x + 40, y + 27, title, 13, T["ink"], 600)
    if count:
        b.text(x + w - 40, y + 27, count, 12, T["ink-2"], anchor="end")
    b.icon("close", x + w - 28, y + 14, 16, T["ink-2"], sw=1.5)
    ry = y + 44
    if live:
        done = sum(1 for _, state, _ in items if state == "done")
        b.rect(x + 40, ry - 6, w - 56, 4, T["line"], r=2)
        b.rect(x + 40, ry - 6, (w - 56) * done / len(items), 4, T["accent"], r=2)
        ry += 14
    for name, state, err in items:
        cy = ry + ITEM_LINE / 2
        if state == "running":
            b.spinner(x + 47, cy, 5, T, sw=2)
        elif state == "done":
            b.icon("check", x + 40, cy - 7, 14, T["accent"], sw=2)
        elif state == "failed":
            b.icon("close", x + 40, cy - 7, 14, T["danger"], sw=2)
        else:
            b.circle(x + 47, cy, 3, T["ink-3"])
        b.text(x + 62, cy + 4.5, name, 13, T["ink"], max_w=w - 140)
        b.text(x + w - 16, cy + 4.5, state, 12, T["ink-2"], anchor="end")
        ry += ITEM_LINE
        if err:
            b.text(x + 62, ry + 8, err, 12, T["danger"], max_w=w - 78)
            ry += 18
    ax = x + 40
    for i, label in enumerate(actions):
        ax += btn(b, ax, y + h - 40, label, variant="primary" if i == 0 and not live else "secondary", h=28) + 8
    return h


def grid_target(b, mx, y, right, profiles, selected=(), cols=3):
    w = (right - mx - 16 * (cols - 1)) / cols
    anchors = []
    for i, pr in enumerate(profiles):
        anchors.append(tile_target(b, mx + (i % cols) * (w + 16), y + (i // cols) * (TILE_H + 16), w, pr,
                                   selected=i in selected, hover=bool(selected)))
    return anchors, w


def board_move() -> None:
    width = 2 * APP_W + 64
    b = new_board(width + 2 * GUTTER, 150 + APP_H + 300, "Move a profile out of a group",
                  "The Team B group, one profile selected. Left: the menu. Right: the tile menu and the toast after the move.")
    top = 150
    group_profiles = [PROFILES[3], PROFILES[2], PROFILES[5]]
    for col, x0 in enumerate((GUTTER, GUTTER + APP_W + 64)):
        f = shell(b, x0, top, active="Team B", group_counts=(("Team B", 3 if col == 0 else 2), ("Shop", 1)))
        mx, right = x0 + RAIL + 24, x0 + APP_W - 24
        head(b, mx, top + 20, right, "Team B", "3 of 9" if col == 0 else "2 of 9")
        if col == 0:
            b.column_head(f, "Target: Move to group, Remove from group")
            boxes = selection_bar(b, mx, top + 72, right, 1, 3, "Team B")
            anchors, _ = grid_target(b, mx, top + 124, right, group_profiles, selected=(2,))
            gx, gy, gw = boxes["Move to group"]
            group_menu(b, gx, gy + 38, 220, "Team B")
            b.pin(gx - 12, gy + 54, 1)
            b.pin(gx + 200, gy + 120, 2)
        else:
            b.column_head(f, "Target: the tile menu, and the toast after the move")
            toolbar(b, mx, top + 72, right, "grid")
            anchors, w = grid_target(b, mx, top + 124, right, group_profiles[:2])
            ox, oy = anchors[1]["more"]
            items = [("Edit", None, False), ("Clone", None, False), ("Move to group", None, False),
                     ("Check proxy", None, False)]
            mh = 8 + 32 * len(items)
            menu_x, menu_y = ox - 200 + 12, oy + 18
            b.rect(menu_x + 1, menu_y + 3, 200, mh, T["line"], r=8)
            b.rect(menu_x, menu_y, 200, mh, T["surface"], r=8, stroke=T["line"])
            for i, (text, _, _) in enumerate(items):
                ry = menu_y + 4 + 32 * i
                if text == "Move to group":
                    b.rect(menu_x + 4, ry, 192, 32, T["hover"], r=6)
                    b.add(f'<g transform="rotate(-90 {menu_x + 180} {ry + 16})">')
                    b.icon("chevron", menu_x + 174, ry + 10, 12, T["ink-2"], sw=1.5)
                    b.add("</g>")
                b.text(menu_x + 14, ry + 20.5, text, 13, T["ink"], 400)
            group_menu(b, menu_x + 204, menu_y + 68, 220, "Team B")
            b.pin(menu_x - 10, menu_y + 84, 3)
            tw = 380
            tx_, ty_ = right - tw, top + APP_H - 28 - 12 - 48
            toast_box(b, tx_, ty_, tw, "ok", "Moved store-admin out of Team B", action="Undo")
            b.pin(tx_ - 10, ty_ + 24, 4)
    b.legend(
        GUTTER,
        top + APP_H + 60,
        [
            (1, "Remove from group", "Moves the selection to no group. Shown when one profile has a group.", "G1"),
            (2, "Current group", "Checked and disabled in a group view: a move to it changes nothing.", "G2"),
            (3, "Tile and row menu", "Move to group opens the same list for one profile.", "G3"),
            (4, "Toast with Undo", "No progress panel for a move. Undo puts each profile back.", "G4, N5"),
        ],
        width,
        cols=4,
    )
    b.save(OUT / "move-group.svg")


# ---------- batch feedback ----------

def board_feedback() -> None:
    width = 2 * APP_W + 64
    b = new_board(width + 2 * GUTTER, 150 + APP_H + 300, "Batch feedback at a 1180 px window",
                  "Today: a move of 1 profile docks the 400 px panel and the grid drops to one column. "
                  "Target: no panel, and a batch toast with a spinner and its item lines.")
    top = 150
    x0 = GUTTER
    f = shell(b, x0, top)
    b.column_head(f, "Today: Move 1 profile")
    mx = x0 + RAIL + 24
    panel_x = x0 + APP_W - 400
    right = panel_x - 24
    b.text(mx, top + 46, "All profiles", 22, T["ink"], 600)
    b.text(mx, top + 90, "1 selected", 13, T["ink"], 600)
    bx = mx + 90
    for label, icon, variant, caret in [("Launch", "play", "primary", True), ("Stop", "stop", "secondary", False),
                                        ("Proxy", None, "secondary", False)]:
        bx += btn(b, bx, top + 72, label, icon, variant, caret=caret) + 8
    bx = mx
    for label in ("Move to group", "Tags", "Warm up", "More"):
        bx += btn(b, bx, top + 112, label, caret=label != "Warm up") + 8
    w1 = right - mx
    for i, pr in enumerate(PROFILES[:3]):
        tile_today(b, mx, top + 160 + 200 * i, w1, 184, pr)
    b.clip(x0, top, APP_W, APP_H - 28)
    b.rect(panel_x, top, 400, APP_H - 28, T["surface"])
    b.line(panel_x, top, panel_x, top + APP_H - 28, T["line"])
    b.text(panel_x + 20, top + 40, "Move 1 profile", 16, T["ink"], 600)
    b.icon("close", panel_x + 364, top + 26, 16, T["ink-2"], sw=1.5)
    b.rect(panel_x + 20, top + 60, 360, 8, T["accent"], r=4)
    b.text(panel_x + 20, top + 92, "1 done", 12, T["ink-2"])
    b.line(panel_x + 20, top + 106, panel_x + 380, top + 106, T["line"])
    b.text(panel_x + 20, top + 132, "support-desk-eu-operations", 13, T["ink"])
    chip(b, panel_x + 330, top + 118, "done", "ok")
    btn(b, panel_x + 20, top + APP_H - 90, "Close")
    b.clip_end()
    b.pin(mx + 40, top + 180, 1)
    b.pin(panel_x + 200, top + 20, 2)
    b.pin(mx - 12, top + 124, 3)

    x1 = GUTTER + APP_W + 64
    f2 = shell(b, x1, top)
    b.column_head(f2, "Target: no panel, every batch in a batch toast")
    mx2, right2 = x1 + RAIL + 24, x1 + APP_W - 24
    head(b, mx2, top + 20, right2, "All profiles", "9 profiles")
    toolbar(b, mx2, top + 72, right2, "grid")
    grid_target(b, mx2, top + 124, right2, PROFILES[:6])
    tw = 380
    tx_ = right2 - tw
    live = [("shopper-gb-01@example.com", "done", None), ("test-buyer", "running", None),
            ("orders-a", "queued", None)]
    live_h = batch_toast_h(live, live=True)
    ty_ = top + APP_H - 28 - 12 - live_h
    batch_toast(b, tx_, ty_, tw, "Launching 3 profiles", "1 of 3", live, live=True, actions=("Cancel",))
    b.pin(tx_ - 10, ty_ + 22, 4)
    b.pin(tx_ - 10, ty_ + 82, 5)
    ended = [("Row 7 shop-us-09", "failed", "The proxy refused the credentials.")]
    ended_h = batch_toast_h(ended, live=False)
    ty_ -= 8 + ended_h
    batch_toast(b, tx_, ty_, tw, "Created 11 of 12 profiles", None, ended, live=False,
                actions=("Retry failed",), tone="danger")
    b.pin(tx_ - 10, ty_ + 22, 6)
    b.pin(mx2 - 12, top + 140, 7)
    b.legend(
        GUTTER,
        top + APP_H + 60,
        [
            (1, "One wide column today", "The list keeps 548 px, so auto-fill gives one 500 px tile.", "M1"),
            (2, "The panel goes", "The right batch panel is removed. No batch takes width from the grid.", "A1, M1"),
            (3, "Bar wraps today", "The selection bar takes three lines at this width.", "M3"),
            (4, "Live batch toast", "A spinner, the title and 1 of 3, the bar, and Cancel.", "N5, N7"),
            (5, "One line per item", "Done, running or queued. Four lines show, the rest scroll.", "N7"),
            (6, "Ended with a failure", "Danger tone, stays. The failed rows with their errors, and Retry failed.", "N4, N7"),
            (7, "Grid keeps its columns", "The tiles keep 3 columns and 184 px during a batch.", "M1, T2"),
        ],
        width,
        cols=4,
    )
    b.save(OUT / "batch-feedback.svg")


if __name__ == "__main__":
    board_tiles()
    board_table()
    board_move()
    board_feedback()
