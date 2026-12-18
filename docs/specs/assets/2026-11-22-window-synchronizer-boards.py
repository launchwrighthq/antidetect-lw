"""Design boards for the window synchronizer spec (2026-11-22-window-synchronizer.md, 2.14).

Colours come from app/ui/src/styles/tokens.css, sizes from ui/kit.css and styles.css, icons
from app/ui/src/ui/icons.tsx. The sync mark is the new icon that the spec adds.
Run: python3 docs/specs/assets/2026-11-22-window-synchronizer-boards.py [--render <dir>]
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / ".claude/skills/lw-spec-mockup"))

from boards import GUTTER, ICON_LOADERS, Board, Frame, render, text_width  # noqa: E402
from boards import tokens as load_tokens  # noqa: E402

OUT = Path(__file__).resolve().parent / "2026-11-22-window-synchronizer"
UI = ROOT / "app/ui/src"
T = load_tokens(str(UI / "styles/tokens.css"), "light")
APP_W, APP_H = 1440, 900
TILE_W, TILE_H = 372, 160
# Profile colours are profile data, as the Today capture shows them.
COLORS = {"US-01": "#e8590c", "US-02": "#d6336c", "US-03": "#c98a00", "US-04": "#1c7ed6",
          "US-05": "#7048e8", "DE-01": "#e8590c"}
# The new sync icon of icons.tsx, on the 24-unit grid of glyph().
SYNC = ("M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8M21 3v5h-5"
        "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16M8 16H3v5")


def app_icon(source: Path, name: str) -> tuple[str, str, bool]:
    """One entry of the PATHS table of icons.tsx as SVG nodes on its 16-unit grid."""
    table = source.read_text()
    found = re.search(rf"^  {name}: (.*?)(?=^  \w+: |^\}} satisfies)", table, re.S | re.M)
    if not found:
        raise KeyError(f"no icon {name!r} in {source}")
    jsx = found.group(1).replace("{...FILL}", 'fill="currentColor" stroke="none"')
    return "".join(re.findall(r"<(?:path|circle|rect)\b[^>]*/>", jsx)), "0 0 16 16", False


ICON_LOADERS["app-tsx"] = app_icon


def new_board(w: int, h: int, head: str, sub: str) -> Board:
    b = Board(w, h, icons=str(UI / "ui/icons.tsx"), icon_source="app-tsx")
    plex = b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-400.woff2", "400")
    b.font = f"{plex}, system-ui, sans-serif"
    b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-500.woff2", "500")
    b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-600.woff2", "600")
    b.title(head, sub)
    return b


def chip(b: Board, x: float, y: float, label: str, tone: str = "neutral") -> float:
    """A kit status chip: a dot and a word. Gives its width."""
    fill, ink, dot = {
        "ok": (T["accent-wash"], T["accent-ink"], T["accent"]),
        "warn": (T["warn-wash"], T["warn"], T["warn"]),
        "danger": (T["danger-wash"], T["danger"], T["danger"]),
        "neutral": (T["sunken"], T["ink-2"], T["ink-3"]),
    }[tone]
    w = 7 + 6 + 6 + text_width(label, 12, 500) + 7
    b.rect(x, y, w, 20, fill, r=6)
    b.circle(x + 10, y + 10, 3, dot)
    b.text(x + 19, y + 14, label, 12, ink, 500)
    return w


def btn(b: Board, x: float, y: float, label: str, icon: str | None = None,
        variant: str = "secondary", h: int = 28, sync_icon: bool = False) -> float:
    """A kit button (btn-sm by default). Gives its width."""
    fill, ink, line = {
        "secondary": (T["surface"], T["ink"], T["line-strong"]),
        "primary": (T["accent"], T["on-accent"], T["accent"]),
        "danger": (T["surface"], T["danger"], T["line-strong"]),
        "quiet": (T["surface"], T["ink-2"], T["surface"]),
    }[variant]
    pad = 10 if h == 28 else 12
    has_icon = icon is not None or sync_icon
    w = pad + (22 if has_icon else 0) + text_width(label, 13, 500) + pad
    b.rect(x, y, w, h, fill, r=6, stroke=line)
    tx = x + pad
    if icon:
        b.icon(icon, tx, y + (h - 16) / 2, 16, ink, sw=1.5)
    if sync_icon:
        b.glyph(SYNC, tx, y + (h - 16) / 2, 16, ink, sw=2)
    if has_icon:
        tx += 22
    b.text(tx, y + h / 2 + 4.5, label, 13, ink, 500)
    return w


def avatar(b: Board, cx: float, cy: float, r: float, initials: str, color: str) -> None:
    b.circle(cx, cy, r, color)
    b.text(cx, cy + r * 0.28, initials, r * 0.78, T["on-accent"], 600, anchor="middle")


def checkbox(b: Board, x: float, y: float, checked: bool, disabled: bool = False) -> None:
    if checked:
        b.rect(x, y, 16, 16, T["accent"], r=4)
        b.icon("check", x + 1, y + 1, 14, T["on-accent"], sw=2)
    else:
        b.rect(x, y, 16, 16, T["sunken"] if disabled else T["surface"], r=4, stroke=T["line-strong"])


def select(b: Board, x: float, y: float, w: float, value: str, h: int = 32) -> None:
    b.rect(x, y, w, h, T["surface"], r=6, stroke=T["line-strong"])
    b.text(x + 12, y + h / 2 + 5, value, 14, T["ink"], max_w=w - 44)
    b.icon("chevron", x + w - 26, y + (h - 16) / 2, 16, T["ink-2"], sw=1.5)


def number(b: Board, x: float, y: float, w: float, value: str, unit: str, ring: str | None = None) -> None:
    b.rect(x, y, w, 32, T["surface"], r=6, stroke=ring or T["line-strong"], sw=2 if ring else 1)
    b.text(x + 12, y + 21, value, 14, T["ink"])
    b.text(x + w - 12, y + 21, unit, 13, T["ink-3"], anchor="end")


def banner(b: Board, x: float, y: float, w: float, text: str, tone: str = "warn",
           action: str | None = None) -> float:
    """A kit banner with its icon, one line and an optional button. Gives its height."""
    fill, mark, icon = {
        "warn": (T["warn-wash"], T["warn"], "warn"),
        "danger": (T["danger-wash"], T["danger"], "warn"),
        "ok": (T["accent-wash"], T["accent"], "info"),
        "info": (T["sunken"], T["ink-2"], "info"),
    }[tone]
    h = 44
    b.rect(x, y, w, h, fill, r=8)
    b.icon(icon, x + 14, y + 14, 16, mark, sw=1.5)
    b.text(x + 40, y + 27, text, 14, T["ink"], max_w=w - 60 - (130 if action else 0))
    if action:
        aw = text_width(action, 13, 500) + 20
        btn(b, x + w - 8 - aw, y + 8, action)
    return h


def topbar(b: Board, x: float, y: float, active: str, sync_place: bool) -> dict[str, tuple]:
    """The app top bar. Gives the box of the Sync place."""
    b.rect(x, y, APP_W, 56, T["surface"])
    b.line(x, y + 56, x + APP_W, y + 56, T["line"])
    b.image(UI / "brand/app-icon.png", x + 32, y + 14, 28, 28, r=6)
    b.text(x + 70, y + 33, "Antidetect LW", 15, T["ink"], 600)
    places = [("Profiles", "user"), ("Devices", "laptop"), ("Proxy scripts", "code")]
    if sync_place:
        places.append(("Sync", None))
    places.append(("Settings", "settings"))
    px = x + 192
    boxes: dict[str, tuple] = {}
    for label, icon in places:
        w = 10 + 16 + 8 + text_width(label, 13, 500) + 10
        on = label == active
        if on:
            b.rect(px, y + 12, w, 32, T["accent-wash"], r=6)
        ink = T["accent-ink"] if on else T["ink-2"]
        if icon:
            b.icon(icon, px + 10, y + 20, 16, ink, sw=1.5)
        else:
            b.glyph(SYNC, px + 10, y + 20, 16, ink, sw=2)
        b.text(px + 34, y + 32.5, label, 13, ink, 500)
        boxes[label] = (px, y + 12, w)
        px += w + 4
    nw = 10 + 22 + text_width("New profile", 13, 500) + 12
    btn(b, x + APP_W - 32 - nw, y + 12, "New profile", "plus", "primary", h=32)
    iw = 12 + 22 + text_width("Import", 13, 500) + 12
    btn(b, x + APP_W - 32 - nw - 8 - iw, y + 12, "Import", "download", h=32)
    return boxes


def app_frame(b: Board, x: float, y: float, active: str) -> dict[str, tuple]:
    b.rect(x, y, APP_W, APP_H, T["surface"], r=12, stroke=T["line"])
    b.clip(x, y, APP_W, APP_H, 12)
    boxes = topbar(b, x, y, active, sync_place=True)
    return boxes


def tile(b: Board, x: float, y: float, name: str, device: str, key: str,
         chips: list[tuple[str, str]], hidden: bool) -> dict[str, tuple]:
    """A running profile tile. Gives the box of each chip."""
    color = COLORS[key]
    b.rect(x, y, TILE_W, TILE_H, T["surface"], r=8, stroke=T["accent"], sw=2)
    b.clip(x, y, TILE_W, TILE_H, 8)
    b.rect(x, y, 4, TILE_H, color)
    b.clip_end()
    cx = x + 20
    avatar(b, cx + 18, y + 35, 18, "SU" if key.startswith("US") else "SD", color)
    b.text(cx + 48, y + 31, name, 14, T["ink"], 600)
    b.text(cx + 48, y + 49, device, 12, T["ink-2"])
    boxes: dict[str, tuple] = {}
    chip_x = cx
    for label, tone in chips:
        w = chip(b, chip_x, y + 67, label, tone)
        boxes[label] = (chip_x, y + 67, w)
        chip_x += w + 6
    b.line(cx, y + 101, x + TILE_W - 17, y + 101, T["line"])
    sw = btn(b, cx, y + 114, "Stop", "stop")
    if hidden:
        btn(b, cx + sw + 8, y + 114, "Show", "eye")
    b.icon("more", x + TILE_W - 39, y + 120, 16, T["ink-2"], sw=1.5)
    return boxes


def board_home() -> Board:
    w = APP_W + 2 * GUTTER
    b = new_board(w, 1080, "Home: the Sync place and the sync chips",
                  "Today the home has no Sync place. Target adds one place and two chips.")
    top = 150
    today = Frame(GUTTER, top, APP_W, 360, top, top + 360)
    b.column_head(today, "Today")
    b.rect(GUTTER, top, APP_W, 360, T["surface"], r=12, stroke=T["line"])
    b.text(GUTTER + 32, top + 48, "The home before this spec: no Sync place and no sync chips on the tiles.", 14, T["ink-2"])

    ty = top + 360 + 70
    target = Frame(GUTTER, ty, APP_W, 360, ty, ty + 360)
    b.column_head(target, "Target")
    b.rect(GUTTER, ty, APP_W, 360, T["surface"], r=12, stroke=T["line"])
    b.clip(GUTTER, ty, APP_W, 360, 12)
    places = topbar(b, GUTTER, ty, "Profiles", sync_place=True)
    b.rect(GUTTER, ty + 57, 231, 303, T["canvas"])
    b.line(GUTTER + 231, ty + 57, GUTTER + 231, ty + 360, T["line"])
    b.rect(GUTTER + 11, ty + 76, 208, 32, T["surface"], r=6, stroke=T["line"])
    b.text(GUTTER + 20, ty + 96, "All", 13, T["ink"], 600)
    b.text(GUTTER + 210, ty + 96, "5", 13, T["ink-2"], anchor="end")
    b.text(GUTTER + 20, ty + 130, "Running", 13, T["ink"], 500)
    b.text(GUTTER + 210, ty + 130, "3", 13, T["ink-2"], anchor="end")
    mx = GUTTER + 264
    b.text(mx, ty + 106, "All profiles", 22, T["ink"], 600)
    b.text(mx + 122, ty + 106, "5 profiles", 12, T["ink-2"])
    b.rect(mx, ty + 132, 360, 32, T["surface"], r=6, stroke=T["line-strong"])
    b.icon("search", mx + 10, ty + 140, 16, T["ink-3"], sw=1.5)
    b.text(mx + 33, ty + 153, "Search profiles", 14, T["ink-3"])
    b.text(mx + 372, ty + 153, "Status", 13, T["ink-2"], 600)
    select(b, mx + 418, ty + 132, 120, "All")
    b.text(mx + 550, ty + 153, "Sort", 13, T["ink-2"], 600)
    select(b, mx + 583, ty + 132, 120, "Recent")
    row = ty + 184
    leader = tile(b, mx, row, "Shopper-US-01", "macOS, Chrome 141", "US-01",
                  [("running", "ok"), ("Leader", "neutral"), ("US 42 ms", "ok"), ("trust 98", "ok")], False)
    follower = tile(b, mx + TILE_W + 15, row, "Shopper-US-02", "Windows 11, Chrome 141", "US-02",
                    [("running", "ok"), ("Hidden", "neutral"), ("Follower", "neutral"), ("trust 96", "ok")], True)
    tile(b, mx + 2 * (TILE_W + 15), row, "Seller-DE-01", "Windows 10, Chrome 141", "DE-01",
         [("running", "ok"), ("Hidden", "neutral"), ("Follower", "neutral"), ("DE 61 ms", "ok")], True)
    b.clip_end()

    sx, sy, sw = places["Sync"]
    b.pin(sx + sw + 2, sy - 2, 1)
    lx, ly, lw = leader["Leader"]
    b.pin(lx + lw / 2, ly + 34, 2)
    fx, fy, fw = follower["Follower"]
    b.pin(fx + fw / 2, fy + 34, 3)
    b.legend(GUTTER, ty + 360 + 40, [
        (1, "Sync place", "A new place in the top bar. It opens the Sync screen.", "R1"),
        (2, "Leader chip", "A neutral chip on the tile of the sync leader while the sync runs.", "R1"),
        (3, "Follower chip", "A neutral chip on each follower tile, next to Hidden when it runs hidden.", "R1"),
    ], APP_W)
    b.save(OUT / "home-sync.svg")
    return b


def follower_check_row(b: Board, x: float, y: float, w: float, name: str, key: str, device: str,
                       chips: list[tuple[str, str]], checked: bool, note: str = "",
                       disabled: bool = False) -> None:
    b.line(x, y + 56, x + w, y + 56, T["line"])
    checkbox(b, x + 12, y + 20, checked, disabled)
    avatar(b, x + 56, y + 28, 15, "SU" if key.startswith("US") else "SD", COLORS[key])
    ink = T["ink-3"] if disabled else T["ink"]
    b.text(x + 80, y + 25, name, 14, ink, 600)
    b.text(x + 80, y + 43, device, 12, T["ink-3"] if disabled else T["ink-2"])
    cx = x + 300
    for label, tone in chips:
        cx += chip(b, cx, y + 18, label, tone) + 6
    if note:
        b.text(x + w - 12, y + 33, note, 12, T["danger"] if disabled else T["ink-2"], anchor="end")


def board_setup() -> Board:
    w = APP_W + 2 * GUTTER
    b = new_board(w, APP_H + 380, "Sync screen: setup",
                  "No sync runs. The person picks a running visible leader and the followers.")
    top = 140
    x0 = GUTTER
    app_frame(b, x0, top, "Sync")
    mx, my = x0 + 32, top + 56 + 32
    b.text(mx, my + 20, "Sync windows", 22, T["ink"], 600)
    b.text(mx, my + 46, "What you do in the leader window repeats in each follower, each with its own timing.",
           14, T["ink-2"])
    fw = 760
    y = my + 84
    b.text(mx, y, "Leader", 14, T["ink"], 600)
    b.text(mx, y + 20, "A running profile in a visible window.", 12, T["ink-2"])
    select(b, mx, y + 32, 420, "Shopper-US-01, macOS, Chrome 141")
    leader_pin = (mx + 420 + 14, y + 48)

    y += 96
    b.text(mx, y, "Followers", 14, T["ink"], 600)
    b.text(mx + fw, y, "3 of 20 selected", 12, T["ink-2"], anchor="end")
    ly = y + 14
    b.rect(mx, ly, fw, 5 * 57, T["surface"], r=8, stroke=T["line"])
    follower_check_row(b, mx, ly, fw, "Shopper-US-02", "US-02", "Windows 11, Chrome 141",
                       [("running", "ok"), ("Hidden", "neutral")], True)
    follower_check_row(b, mx, ly + 57, fw, "Shopper-US-04", "US-04", "Windows 11, Chrome 141",
                       [("running", "ok")], True)
    follower_check_row(b, mx, ly + 114, fw, "Seller-DE-01", "DE-01", "Windows 10, Chrome 141",
                       [("idle", "neutral")], True, "Launches hidden")
    follower_check_row(b, mx, ly + 171, fw, "Shopper-US-05", "US-05", "macOS, Chrome 141",
                       [("idle", "neutral")], False)
    follower_check_row(b, mx, ly + 228, fw, "Shopper-US-03", "US-03", "Android, Chrome 141",
                       [("running", "ok")], False, "Phone profile: the leader is a desktop", disabled=True)
    list_pin = (mx + fw + 14, ly + 228 + 28)

    y = ly + 5 * 57 + 34
    b.text(mx, y, "Delay per action", 14, T["ink"], 600)
    b.text(mx, y + 20, "Each follower waits a random time in this range before each action.", 12, T["ink-2"])
    number(b, mx, y + 32, 140, "400", "ms")
    b.text(mx + 152, y + 53, "to", 14, T["ink-2"])
    number(b, mx + 176, y + 32, 140, "2,500", "ms")
    delay_pin = (mx + 316 + 14, y + 48)
    b.text(mx + 380, y, "Launch stopped followers", 14, T["ink"], 600)
    b.text(mx + 380, y + 20, "Hidden followers show as pictures on this screen.", 12, T["ink-2"])
    select(b, mx + 380, y + 32, 220, "Hidden")
    launch_pin = (mx + 600 + 14, y + 48)

    y += 92
    sw = btn(b, mx, y, "Start sync", None, "primary", h=32, sync_icon=True)
    start_pin = (mx + sw + 14, y + 16)

    # The notes column.
    nx, ny, nw = mx + fw + 48, my + 84, APP_W - 32 - (fw + 48) - 32
    b.rect(nx, ny, nw, 196, T["sunken"], r=8)
    b.text(nx + 16, ny + 28, "Before you start", 14, T["ink"], 600)
    notes = [
        "Password typing is not mirrored.",
        "A follower that meets a captcha stops and waits for you.",
        "A site still sees the same steps in each account.",
        "Agent tools cannot click in sync profiles.",
    ]
    for i, note in enumerate(notes):
        b.icon("info", nx + 16, ny + 48 + i * 34, 16, T["ink-2"], sw=1.5)
        for j, part in enumerate(_wrap(note, nw - 60, 13)):
            b.text(nx + 40, ny + 60 + i * 34 + j * 17, part, 13, T["ink-2"])
    b.clip_end()

    b.pin(*leader_pin, 1)
    b.pin(*list_pin, 2)
    b.pin(*delay_pin, 3)
    b.pin(*launch_pin, 4)
    b.pin(*start_pin, 5)
    b.legend(GUTTER, top + APP_H + 40, [
        (1, "Leader picker", "Lists running visible profiles only. A hidden leader is refused.", "D13"),
        (2, "Form factor", "A phone profile beside a desktop leader is disabled with the reason.", "D4"),
        (3, "Delay range", "400 to 2,500 ms by default, drawn per follower and per action.", "D6"),
        (4, "Launch display", "Stopped followers launch hidden unless the person picks Visible.", "D13"),
        (5, "Start", "Starts the capture and opens the leader page in each follower.", "D1"),
    ], APP_W)
    b.save(OUT / "sync-setup.svg")
    return b


def _wrap(s: str, width: float, size: float) -> list[str]:
    from boards import wrap
    return wrap(s, width, size)


def page_picture(b: Board, x: float, y: float, w: float, h: float, kind: str) -> None:
    """The follower picture: a small view of a shop page, drawn from tokens."""
    b.rect(x, y, w, h, T["surface"], r=6, stroke=T["line"])
    if kind == "none":
        b.rect(x, y, w, h, T["sunken"], r=6, stroke=T["line"])
        b.text(x + w / 2, y + h / 2 + 4, "No picture", 12, T["ink-3"], anchor="middle")
        return
    b.clip(x, y, w, h, 6)
    b.rect(x, y, w, 14, T["sunken"])
    b.text(x + 6, y + 10, "shop.example", 8, T["ink-3"])
    b.text(x + 8, y + 32, "Wireless earbuds", 10, T["ink"], 600)
    b.text(x + 8, y + 46, "$49.00", 9, T["ink-2"])
    if kind == "challenge":
        b.rect(x + 8, y + 54, w - 16, 22, T["surface"], r=3, stroke=T["line-strong"])
        b.rect(x + 14, y + 60, 10, 10, T["surface"], r=2, stroke=T["ink-3"])
        b.text(x + 30, y + 68.5, "Verify you are human", 8, T["ink"])
    else:
        b.rect(x + 8, y + 56, 62, 16, T["accent"], r=3)
        b.text(x + 39, y + 67, "Add to cart", 8, T["on-accent"], 500, anchor="middle")
    b.clip_end()


def follower_row(b: Board, x: float, y: float, w: float, name: str, key: str, device: str,
                 hidden: bool, status: tuple[str, str], line1: str, line2: str,
                 actions: list[tuple[str, str | None, str]], picture: str) -> dict[str, tuple]:
    h = 104
    b.line(x, y + h, x + w, y + h, T["line"])
    page_picture(b, x + 12, y + 12, 128, 80, picture)
    avatar(b, x + 170, y + 32, 14, "SU" if key.startswith("US") else "SD", COLORS[key])
    b.text(x + 192, y + 30, name, 14, T["ink"], 600)
    b.text(x + 192, y + 47, device, 12, T["ink-2"])
    cx = x + 192
    boxes: dict[str, tuple] = {}
    label, tone = status
    sw = chip(b, cx, y + 58, label, tone)
    boxes["status"] = (cx, y + 58, sw)
    cx += sw + 6
    if hidden:
        cx += chip(b, cx, y + 58, "Hidden", "neutral") + 6
    tx = x + 440
    b.text(tx, y + 38, line1, 13, T["danger"] if tone == "danger" else T["ink"], max_w=300)
    b.text(tx, y + 57, line2, 12, T["ink-2"], max_w=300)
    ax = x + w - 12
    for alabel, icon, variant in reversed(actions):
        aw = (10 + (22 if icon else 0) + text_width(alabel, 13, 500) + 10)
        ax -= aw
        btn(b, ax, y + 38, alabel, icon, variant)
        boxes[alabel] = (ax, y + 38, aw)
        ax -= 8
    return boxes


def board_running() -> Board:
    w = APP_W + 2 * GUTTER
    b = new_board(w, APP_H + 430, "Sync screen: a running sync",
                  "One leader, four followers in each status, and the Send text box.")
    top = 140
    x0 = GUTTER
    app_frame(b, x0, top, "Sync")
    mx, my = x0 + 32, top + 56 + 28
    b.text(mx, my + 22, "Sync", 22, T["ink"], 600)
    cw = chip(b, mx + 64, my + 6, "running", "ok")
    b.text(mx + 64 + cw + 12, my + 20, "Leader: Shopper-US-01, delay 400 to 2,500 ms per action", 13, T["ink-2"])
    rx = x0 + APP_W - 32
    stop_w = text_width("Stop", 13, 500) + 20 + 22
    btn(b, rx - stop_w, my, "Stop", "stop", "danger", h=32)
    pause_w = text_width("Pause", 13, 500) + 24
    btn(b, rx - stop_w - 8 - pause_w, my, "Pause", None, h=32)
    arr_w = text_width("Arrange", 13, 500) + 24 + 22
    ax = rx - stop_w - 8 - pause_w - 8 - arr_w
    b.rect(ax, my, arr_w, 32, T["surface"], r=6, stroke=T["line-strong"])
    b.text(ax + 12, my + 20.5, "Arrange", 13, T["ink"], 500)
    b.icon("chevron", ax + arr_w - 26, my + 8, 16, T["ink-2"], sw=1.5)
    controls_pin = (ax - 16, my + 16)

    by = my + 52
    banner(b, mx, by, APP_W - 64, "Password typing is not mirrored. Type each follower's password in its own window.", "info")

    lw = 900
    ly = by + 64
    b.text(mx, ly, "Followers", 14, T["ink"], 600)
    b.text(mx + lw, ly, "4 followers, 1 needs you", 12, T["ink-2"], anchor="end")
    ly += 14
    b.rect(mx, ly, lw, 4 * 105, T["surface"], r=8, stroke=T["line"])
    r1 = follower_row(b, mx, ly, lw, "Shopper-US-02", "US-02", "Windows 11, Chrome 141", True,
                      ("In sync", "ok"), "Clicked button \"Add to cart\"", "0 waiting",
                      [("Show", "eye", "secondary"), ("Drop", None, "quiet")], "page")
    r2 = follower_row(b, mx, ly + 105, lw, "Shopper-US-04", "US-04", "Windows 11, Chrome 141", False,
                      ("Lagging", "warn"), "3 actions waiting, 6.2 s behind", "Typing in \"Search\"",
                      [("Focus", None, "secondary"), ("Drop", None, "quiet")], "page")
    r3 = follower_row(b, mx, ly + 210, lw, "Seller-DE-01", "DE-01", "Windows 10, Chrome 141", True,
                      ("Diverged", "danger"), "Captcha on this page", "Solve it, then Resume.",
                      [("Show", "eye", "secondary"), ("Resume", None, "secondary"),
                       ("Resync", None, "secondary"), ("Drop", None, "quiet")], "challenge")
    r4 = follower_row(b, mx, ly + 315, lw, "Shopper-US-05", "US-05", "macOS, Chrome 141", False,
                      ("Error", "danger"), "The profile stopped", "Retry launches it again.",
                      [("Retry", None, "secondary"), ("Drop", None, "quiet")], "none")
    add_y = ly + 4 * 105 + 16
    aw = btn(b, mx, add_y, "Add follower", "plus")

    # Send text.
    sx, sy, sw = mx + lw + 32, by + 64, APP_W - 64 - lw - 32
    b.text(sx, sy, "Send text", 14, T["ink"], 600)
    sy += 14
    b.rect(sx, sy, sw, 380, T["surface"], r=8, stroke=T["line"])
    b.rect(sx + 14, sy + 14, sw - 28, 64, T["surface"], r=6, stroke=T["accent"], sw=2)
    b.text(sx + 26, sy + 38, "{Hi|Hello}, is this still available?", 13, T["ink"])
    b.text(sx + 14, sy + 100, "Types into the focused field of each profile.", 12, T["ink-2"])
    b.text(sx + 14, sy + 116, "{a|b} picks one per profile. {profile} is its name.", 12, T["ink-2"])
    vy = sy + 140
    variants = [("Shopper-US-01", "Hello, is this still available?"),
                ("Shopper-US-02", "Hi, is this still available?"),
                ("Shopper-US-04", "Hello, is this still available?"),
                ("Seller-DE-01", "Hi, is this still available?")]
    for i, (name, text) in enumerate(variants):
        y = vy + i * 44
        b.line(sx + 14, y + 40, sx + sw - 14, y + 40, T["line"])
        b.text(sx + 14, y + 16, name, 12, T["ink-2"], 500)
        b.text(sx + 14, y + 33, text, 13, T["ink"], max_w=sw - 28)
    b.text(sx + 14, vy + 4 * 44 + 14, "Shopper-US-05 is skipped: it has an error.", 12, T["ink-3"])
    bw = text_width("Send", 13, 500) + 24
    btn(b, sx + sw - 14 - bw, sy + 380 - 46, "Send", None, "primary", h=32)
    dw = text_width("Draw again", 13, 500) + 24
    btn(b, sx + sw - 14 - bw - 8 - dw, sy + 380 - 46, "Draw again", None, h=32)
    send_pin = (sx + sw - 4, sy + 46)
    b.clip_end()

    b.pin(*controls_pin, 1)
    b.pin(mx + 152, ly + 16, 2)
    x, y, w = r1["status"]
    b.pin(x - 14, y + 10, 3)
    x, y, w = r2["status"]
    b.pin(x - 14, y + 10, 4)
    x, y, w = r3["Resume"]
    b.pin(x + w / 2, y - 12, 5)
    x, y, w = r4["Retry"]
    b.pin(x + w / 2, y - 12, 6)
    b.pin(*send_pin, 7)
    b.pin(mx + aw + 14, add_y + 14, 8)
    b.legend(GUTTER, top + APP_H + 40, [
        (1, "Run controls", "Arrange opens the layout menu. Pause drops actions. Stop keeps every profile running.", "D18"),
        (2, "Picture", "A screenshot of the follower tab every 2 s, at most 320 px wide.", "D13"),
        (3, "In sync", "The queue is empty or short, and the last check passed.", "D19"),
        (4, "Lagging", "The oldest action waits more than 5 s past its start, or more than 10 wait.", "D19"),
        (5, "Diverged", "The reason and the fix. Resume checks the page; Resync opens the leader page.", "D8"),
        (6, "Error", "The session stopped or a call failed. Retry, or Drop.", "D19"),
        (7, "Send text", "One variant per profile, shown before Send. Draw again picks new variants.", "D16"),
        (8, "Add follower", "Same checks as Start. The new follower opens the leader page.", "D21"),
    ], APP_W, cols=4)
    b.save(OUT / "sync-running.svg")
    return b


def state_frame(b: Board, x: float, y: float, w: float, h: float, label: str) -> None:
    b.row_label(x, y - 14, label)
    b.rect(x, y, w, h, T["surface"], r=12, stroke=T["line"])


def run_header(b: Board, x: float, y: float, state: tuple[str, str], buttons: list[tuple]) -> None:
    b.text(x, y + 22, "Sync", 22, T["ink"], 600)
    chip(b, x + 64, y + 6, *state)
    rx = x + 620
    for label, icon, variant in reversed(buttons):
        if label == "Arrange":
            bw = text_width(label, 13, 500) + 24 + 22
            rx -= bw
            b.rect(rx, y, bw, 32, T["surface"], r=6, stroke=T["line-strong"])
            b.text(rx + 12, y + 20.5, label, 13, T["ink"], 500)
            b.icon("chevron", rx + bw - 26, y + 8, 16, T["ink-2"], sw=1.5)
            rx -= 8
            continue
        bw = 12 + (22 if icon else 0) + text_width(label, 13, 500) + 12
        rx -= bw
        btn(b, rx, y, label, icon, variant, h=32)
        rx -= 8


def board_states() -> Board:
    fw, fh = 680, 200
    w = 2 * fw + 64 + 2 * GUTTER
    b = new_board(w, 1000, "Sync screen: other states",
                  "Paused, ended, the arrange menu, and the refusals of the setup.")
    x1, x2 = GUTTER, GUTTER + fw + 64
    y1 = 150
    state_frame(b, x1, y1, fw, fh, "Paused")
    run_header(b, x1 + 24, y1 + 24, ("paused", "warn"), [("Resume", "play", "primary"), ("Stop", "stop", "danger")])
    banner(b, x1 + 24, y1 + 76, fw - 48, "Sync paused. What you do in the leader is not mirrored.", "warn")
    b.text(x1 + 24, y1 + 150, "Resume checks that each follower is on the leader's page first.", 13, T["ink-2"])
    b.pin(x1 + fw - 20, y1 + 98, 1)

    state_frame(b, x2, y1, fw, fh, "Ended")
    b.text(x2 + 24, y1 + 46, "Sync", 22, T["ink"], 600)
    banner(b, x2 + 24, y1 + 76, fw - 48, "The sync ended: the leader stopped. Followers keep running.", "danger",
           action="New sync")
    b.text(x2 + 24, y1 + 150, "The setup opens with the same leader and followers.", 13, T["ink-2"])
    b.pin(x2 + fw - 20, y1 + 98, 2)

    y2 = y1 + fh + 70
    state_frame(b, x1, y2, fw, fh + 70, "Arrange menu")
    run_header(b, x1 + 24, y2 + 24, ("running", "ok"), [("Arrange", None, "secondary"),
                                                        ("Pause", None, "secondary"), ("Stop", "stop", "danger")])
    mx, my = x1 + 290, y2 + 62
    b.rect(mx, my, 230, 92, T["surface"], r=8, stroke=T["line"])
    b.rect(mx + 4, my + 4, 222, 40, T["hover"], r=6)
    b.text(mx + 14, my + 22, "Grid", 13, T["ink"], 500)
    b.text(mx + 14, my + 37, "Equal cells, leader first", 12, T["ink-2"])
    b.text(mx + 14, my + 66, "Leader left", 13, T["ink"], 500)
    b.text(mx + 14, my + 81, "Leader on the left half", 12, T["ink-2"])
    b.pin(mx + 230 + 14, my + 20, 3)
    banner(b, x1 + 24, y2 + 176, fw - 48, "This desktop does not let apps place windows. Windows were resized.",
           "info")
    b.text(x1 + 24, y2 + 246, "Hidden followers are never arranged.", 13, T["ink-2"])
    b.pin(x1 + fw - 20, y2 + 198, 4)

    state_frame(b, x2, y2, fw, fh + 70, "Start refused")
    b.text(x2 + 24, y2 + 46, "Sync windows", 22, T["ink"], 600)
    banner(b, x2 + 24, y2 + 70, fw - 48, "Shopper-US-03 is a phone profile and the leader is a desktop profile.",
           "danger")
    b.text(x2 + 24, y2 + 146, "Delay per action", 14, T["ink"], 600)
    number(b, x2 + 24, y2 + 158, 140, "0", "ms")
    b.text(x2 + 176, y2 + 179, "to", 14, T["ink-2"])
    number(b, x2 + 200, y2 + 158, 140, "150", "ms", ring=T["warn"])
    chip(b, x2 + 356, y2 + 164, "Lockstep", "warn")
    b.text(x2 + 24, y2 + 222, "Followers act at nearly the same time. Sites can link the accounts.", 13, T["warn"])
    b.pin(x2 + fw - 20, y2 + 92, 5)
    b.pin(x2 + 356 + 80, y2 + 160, 6)

    b.legend(GUTTER, y2 + fh + 120, [
        (1, "Paused", "Leader actions are dropped, not queued. Queued actions finish.", "D18"),
        (2, "Ended", "The leader stopped or crashed. Followers keep running.", "D18"),
        (3, "Arrange menu", "Grid or Leader left, in the work area of the leader's screen.", "D12"),
        (4, "No placement", "A Wayland desktop other than KDE only resizes, with this notice.", "D12"),
        (5, "Refusal", "Start names the profile and the rule, such as the form factor.", "D4"),
        (6, "Lockstep", "A delay range under 200 ms shows this warning. Start still works.", "D6"),
    ], 2 * fw + 64)
    b.save(OUT / "sync-states.svg")
    return b


if __name__ == "__main__":
    made = [board_home(), board_setup(), board_running(), board_states()]
    if len(sys.argv) == 3 and sys.argv[1] == "--render":
        names = ["home-sync", "sync-setup", "sync-running", "sync-states"]
        for name, board in zip(names, made):
            render(OUT / f"{name}.svg", Path(sys.argv[2]) / f"{name}.png", board.w, board.h)
