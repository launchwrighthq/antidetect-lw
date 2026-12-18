"""Design boards for the spec 2026-12-17-one-window-in-engine.md.

The bar, the tabs, the page art and the desktop panel come from the board script of the earlier
one-window spec, which takes its colours from app/ui/src/styles/tokens.css. The window frame, the
desktop and the tray are art that the token file does not hold. Profile names are invented.
Run: python3 docs/specs/assets/2026-12-17-one-window-in-engine-boards.py
"""

from __future__ import annotations

import importlib.util
from pathlib import Path

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("bar_boards", HERE / "2026-12-16-profile-tab-bar-boards.py")
old = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(old)

from boards import GUTTER, Frame  # noqa: E402

T, UI, kit, home = old.T, old.UI, old.kit, old.home
RUNNING, BAR_H, PANEL_H = old.RUNNING, old.BAR_H, old.PANEL_H
FRAME_BG, FRAME_TAB = old.FRAME_BG, old.FRAME_TAB
PANEL_BG, PANEL_INK, PANEL_ON = old.PANEL_BG, old.PANEL_INK, old.PANEL_ON
OUT = HERE / "2026-12-17-one-window-in-engine"

SCREEN_W, SCREEN_H = 1440, 900
SIDE_W = 200
DESK = "#3a4652"
CHROME_H = 81


# ---------- pieces ----------

def caption_buttons(b, right, y, ink=T["ink-2"]) -> float:
    """Chrome's own minimize, maximize and close buttons. Gives the x of the first one."""
    x = right - 138
    b.line(x + 17, y + 17, x + 29, y + 17, ink, sw=1.2)
    b.rect(x + 63, y + 11, 11, 11, "none", stroke=ink)
    b.icon("close", x + 108, y + 10, 12, ink, sw=1.5)
    return x


def theme_buttons(b, right, y, ink="#31363b") -> None:
    """The buttons of a desktop theme with the system title bar: down, up and close."""
    x = right - 110
    b.path(f"M{x + 8} {y + 13} L{x + 14} {y + 19} L{x + 20} {y + 13}", stroke=ink, sw=1.5)
    b.path(f"M{x + 44} {y + 19} L{x + 50} {y + 13} L{x + 56} {y + 19}", stroke=ink, sw=1.5)
    b.icon("close", x + 80, y + 10, 12, ink, sw=1.5)


def window_chrome(b, x, y, w, title, *, buttons="chrome") -> None:
    """Tab strip and toolbar of an engine window."""
    b.rect(x, y, w, 40, FRAME_BG)
    b.rect(x + 8, y + 6, min(230, w - 160), 34, FRAME_TAB, r=8)
    b.text(x + 22, y + 28, title, 12, T["ink"], max_w=min(190, w - 200))
    if buttons == "chrome":
        caption_buttons(b, x + w, y + 4)
    else:
        theme_buttons(b, x + w, y + 4)
    b.rect(x, y + 40, w, 40, FRAME_TAB)
    b.rect(x + 80, y + 46, max(w - 160, 60), 28, FRAME_BG, r=14)
    b.text(x + 100, y + 65, "admin.shop-a.example/orders", 13, T["ink"], max_w=max(w - 200, 40))
    b.line(x, y + 80, x + w, y + 80, T["line"])


def page_blocks(b, x, y, w, h) -> None:
    """A page drawn as text lines, for small windows."""
    b.rect(x, y, w, h, T["surface"])
    b.rect(x + 24, y + 24, min(160, w - 48), 16, T["line-strong"], r=4)
    for i in range(int((h - 70) // 28)):
        b.rect(x + 24, y + 62 + 28 * i, (w - 48) * (0.9 if i % 3 else 0.6), 10, T["line"], r=3)


def side_bar(b, x, y, h, profiles, active=0) -> None:
    """The bar on the left or the right: a column 200 px wide."""
    b.rect(x, y, SIDE_W, h, T["sunken"])
    b.line(x, y, x, y + h, T["line"])
    b.rect(x + 8, y + 8, 30, 30, T["surface"], r=6, stroke=T["line"])
    b.image(UI / "brand/app-icon.png", x + 13, y + 13, 20, 20, r=4)
    for i, pr in enumerate(profiles):
        ty = y + 48 + 36 * i
        if i == active:
            b.rect(x + 6, ty, SIDE_W - 12, 32, T["surface"], r=6, stroke=T["line-strong"])
            b.rect(x + 6, ty + 6, 3, 20, pr["color"], r=1.5)
        old.avatar(b, x + 26, ty + 16, pr)
        b.text(x + 42, ty + 20, pr["name"], 12, T["ink"] if i == active else T["ink-2"],
               600 if i == active else 500, max_w=SIDE_W - 80)
        kit.flag(b, x + SIDE_W - 34, ty + 10, pr["country"])
    py = y + 48 + 36 * len(profiles) + 6
    b.icon("plus", x + 18, py, 16, T["ink-2"], sw=1.5)
    b.text(x + 14, y + h - 16, f"{len(profiles)} profiles", 12, T["ink-2"])
    b.icon("more", x + SIDE_W - 30, y + h - 28, 16, T["ink-2"], sw=1.5)


def member_window(b, x, y, w, h, dock, active=1, title="Orders - Shop admin", buttons="chrome") -> dict:
    """A profile window of the group with the bar inside, on the dock side of the page area."""
    b.rect(x - 1, y - 1, w + 2, h + 2, T["line-strong"], r=2)
    window_chrome(b, x, y, w, title, buttons=buttons)
    top = y + CHROME_H
    ph = h - CHROME_H
    anchors = {}
    if dock == "bottom":
        page_blocks(b, x, top, w, ph - BAR_H)
        anchors = old.bar(b, x, y + h - BAR_H, w, RUNNING[:4] if w < 1000 else RUNNING, active=active)
    elif dock == "top":
        anchors = old.bar(b, x, top, w, RUNNING[:4] if w < 1000 else RUNNING, active=active)
        page_blocks(b, x, top + BAR_H, w, ph - BAR_H)
    elif dock == "left":
        side_bar(b, x, top, ph, RUNNING, active)
        page_blocks(b, x + SIDE_W, top, w - SIDE_W, ph)
    else:
        page_blocks(b, x, top, w - SIDE_W, ph)
        side_bar(b, x + w - SIDE_W, top, ph, RUNNING, active)
    return anchors


def panel(b, x, y, w, title, *, today=False) -> dict:
    """The desktop panel: the main app, then the one entry of the group."""
    b.rect(x, y, w, PANEL_H, PANEL_BG)
    ex = x + 60
    b.image(UI / "brand/app-icon.png", ex, y + 12, 20, 20, r=4)
    b.text(ex + 28, y + 27, "Antidetect LW", 12, PANEL_INK, max_w=136)
    if today:
        b.rect(ex + 120, y + 8, 22, 16, "#c0392b", r=8)
        b.text(ex + 131, y + 20, "3", 11, "#ffffff", 600, anchor="middle")
    anchors = {"app": (ex + 10, y)}
    if title:
        ex += 184
        b.rect(ex - 6, y + 4, 196, PANEL_H - 8, PANEL_ON, r=4)
        b.image(UI / "brand/app-icon.png", ex, y + 12, 20, 20, r=4)
        b.text(ex + 28, y + 27, title, 12, PANEL_INK, max_w=150)
        anchors["entry"] = (ex + 90, y)
    b.icon("eye", x + w - 90, y + 14, 16, PANEL_INK, sw=1.5)
    anchors["tray"] = (x + w - 82, y)
    b.text(x + w - 24, y + 27, "14:05", 12, PANEL_INK, anchor="end")
    return anchors


def off_desktop(b, x, y, w, names) -> float:
    """The members off the desktop, drawn as dashed cards. Gives the height."""
    b.text(x, y, "Off the desktop, still running", 13, T["ink-2"], 600)
    for i, (name, note) in enumerate(names):
        cy = y + 16 + 64 * i
        b.rect(x, cy, w, 54, "none", r=8, stroke=T["line-strong"], dash="6 4")
        b.text(x + 14, cy + 22, name, 13, T["ink"], 500, max_w=w - 28)
        b.text(x + 14, cy + 42, note, 12, T["ink-3"], max_w=w - 28)
    return 16 + 64 * len(names)


def bubble(b, x, y, w) -> float:
    """The launch menu in a bubble over the page. Gives its height."""
    h = 200
    b.rect(x + 2, y + 3, w, h, T["line"], r=8)
    b.rect(x, y, w, h, T["surface"], r=8, stroke=T["line"])
    kit.box(b, x + 8, y + 8, w - 16, placeholder="Search stopped profiles")
    stopped = [old.prof("support-desk-eu-operations", home.AMBER, "GB", "idle"),
               old.prof("shopper-us-02", home.RED, "US", "idle"),
               old.prof("research-de", home.ORANGE, "DE", "idle")]
    for i, pr in enumerate(stopped):
        ry = y + 48 + 36 * i
        if i == 0:
            b.rect(x + 4, ry, w - 8, 34, T["hover"], r=6)
        old.avatar(b, x + 22, ry + 17, pr)
        b.text(x + 40, ry + 22, pr["name"], 13, T["ink"], max_w=w - 90)
        kit.flag(b, x + w - 34, ry + 11, pr["country"])
    b.text(x + 14, y + h - 14, "12 more in the app", 12, T["ink-3"])
    return h


def screen(b, x, y) -> None:
    b.rect(x - 1, y - 1, SCREEN_W + 2, SCREEN_H + 2, T["line-strong"], r=4)
    b.rect(x, y, SCREEN_W, SCREEN_H, DESK)


# ---------- boards ----------

def board_window() -> None:
    side = 340
    b = kit.new_board(SCREEN_W + side + 3 * GUTTER, SCREEN_H + 420, "One window: the bar inside the profile window",
                      "A 1440 x 900 screen. One profile window is on the desktop, with the bar at the bottom of "
                      "its page area. The other profiles run off the desktop.")
    x, y = GUTTER, 170
    b.column_head(Frame(x, y, SCREEN_W, 40, y, y + 40), "Target: orders-a in front, the launch menu open")
    y += 48
    screen(b, x, y)
    wx, wy, ww, wh = x + 110, y + 50, 1220, SCREEN_H - PANEL_H - 100
    b.rect(wx - 1, wy - 1, ww + 2, wh + 2, T["line-strong"], r=2)
    old.engine_window(b, wx, wy, ww, wh - BAR_H)
    b.rect(wx + ww - 150, wy, 150, 40, FRAME_BG)
    caption_buttons(b, wx + ww, wy + 4)
    anchors = old.bar(b, wx, wy + wh - BAR_H, ww, RUNNING, active=1, hidden=3)
    px, _ = anchors["plus"]
    bh = bubble(b, px - 20, wy + wh - BAR_H - 6 - 200, 300)
    pa = panel(b, x, y + SCREEN_H - PANEL_H, SCREEN_W, "Orders - Shop admin")

    sx = x + SCREEN_W + GUTTER
    b.column_head(Frame(sx, 170, side, 40, 170, 210), "Behind the window")
    off_desktop(b, sx, y + 20, side, [
        ("shopper-gb-01@example.com", "Person profile, page kept"),
        ("store-admin", "Agent at work, screenshots work"),
        ("mailbox-research-team", "Person profile, page kept"),
        ("test-buyer", "Agent at work"),
    ])

    b.pin(wx + 40, wy + wh - BAR_H - 4, 1)
    b.pin(wx + ww / 2, wy + wh - 60, 2)
    b.pin(wx + ww - 90, wy + 2, 3)
    b.pin(px + 290, wy + wh - BAR_H - 6 - bh - 4, 4)
    b.pin(pa["entry"][0], pa["entry"][1] + 2, 5)
    b.pin(sx + side - 14, y + 40, 6)
    b.pin(pa["tray"][0], pa["tray"][1] + 2, 7)
    b.legend(
        GUTTER,
        y + SCREEN_H + 40,
        [
            (1, "Bar in the window", "A view of the profile window on its dock side, below the page.", "D1"),
            (2, "The page", "Its size and outer size leave the bar out.", "D9"),
            (3, "Own buttons", "Chrome's frame on every member. Close hides the group.", "D5, D6, D7"),
            (4, "Launch menu", "A bubble over the page. The page gets no resize.", "D8"),
            (5, "One entry", "The app id antidetect-lw-profiles. The title is the page title.", "D4, A1"),
            (6, "Off the desktop", "The other members keep running and drawing, with no entry.", "D2, D11"),
            (7, "Tray", "Show profiles brings a hidden group back.", "D6"),
        ],
        SCREEN_W + side + GUTTER,
        cols=4,
    )
    b.save(OUT / "window.svg")


def board_docks() -> None:
    w, h = 680, 420
    b = kit.new_board(2 * w + 3 * GUTTER, 2 * h + 420, "One window: the four dock sides",
                      "The bar sits on the dock side of the page area, inside the tab strip and the toolbar. "
                      "40 px high at the bottom or the top, 200 px wide at the left or the right.")
    cells = [("bottom", "Bottom, the default"), ("top", "Top"), ("left", "Left"), ("right", "Right")]
    for i, (dock, label) in enumerate(cells):
        cx = GUTTER + (i % 2) * (w + GUTTER)
        cy = 170 + (i // 2) * (h + 90)
        b.column_head(Frame(cx, cy, w, 40, cy, cy + 40), label)
        member_window(b, cx, cy + 48, w, h, dock)
    b.pin(GUTTER + w - 200, 170 + 48 + h - BAR_H - 10, 1)
    b.pin(GUTTER + w + GUTTER + w - 40, 170 + 48 + 60, 2)
    b.pin(GUTTER + SIDE_W - 20, 170 + 48 + h + 90 + 48 + CHROME_H + 270, 3)
    b.legend(
        GUTTER,
        170 + 2 * (h + 90) + 20,
        [
            (1, "Bottom and top", "A row of tabs, 40 px high, the full width of the page area.", "D1, D12"),
            (2, "Inside the toolbar", "The tab strip and the toolbar stay above the bar.", "D1"),
            (3, "Left and right", "A column of tabs, 200 px wide. The page keeps its outer size.", "D1, D9"),
        ],
        2 * w + GUTTER,
        cols=3,
    )
    b.save(OUT / "docks.svg")


def mini_screen(b, x, y, scale, draw) -> None:
    b.add(f'<g transform="translate({x} {y}) scale({scale})">')
    screen(b, 0, 0)
    draw(b)
    b.add("</g>")


def board_switch() -> None:
    scale = 0.6
    cw, ch = SCREEN_W * scale, SCREEN_H * scale
    b = kit.new_board(2 * cw + 3 * GUTTER, 2 * ch + 2 * 90 + 330, "One window: today, a switch, a close and a show",
                      "Each screen is drawn at 60 percent. The panel at the bottom is the KDE panel.")
    top = 170
    wx, wy, ww, wh = 110, 50, 1220, SCREEN_H - PANEL_H - 100

    def today(b):
        for i, (ox, oy, bt) in enumerate([(70, 60, "chrome"), (420, 150, "theme")]):
            b.rect(ox, oy, 860, 560, T["surface"], stroke=T["line-strong"])
            window_chrome(b, ox, oy, 860, RUNNING[i]["name"], buttons=bt)
            page_blocks(b, ox, oy + CHROME_H, 860, 560 - CHROME_H)
        panel(b, 0, SCREEN_H - PANEL_H, SCREEN_W, None, today=True)

    def before(b):
        member_window(b, wx, wy, ww, wh, "bottom", active=1)
        panel(b, 0, SCREEN_H - PANEL_H, SCREEN_W, "Orders - Shop admin")

    def after(b):
        member_window(b, wx, wy, ww, wh, "bottom", active=2, title="Store settings")
        panel(b, 0, SCREEN_H - PANEL_H, SCREEN_W, "Store settings")

    def closed(b):
        p = panel(b, 0, SCREEN_H - PANEL_H, SCREEN_W, None)
        tx = p["tray"][0]
        kit.menu(b, tx - 240, SCREEN_H - PANEL_H - 150, 250,
                 [("Show profiles", None, False), ("Open home", None, False), ("Stop all", "stop", False)])

    cols = [
        ("Today, 2026-12-17: two button styles, members under the app", today),
        ("Target: orders-a in front, a click on store-admin", before),
        ("Target: store-admin at the same place", after),
        ("Target: after a close, the tray menu", closed),
    ]
    origin = []
    for i, (label, draw) in enumerate(cols):
        cx = GUTTER + (i % 2) * (cw + GUTTER)
        cy = top + (i // 2) * (ch + 90)
        b.column_head(Frame(cx, cy, cw, 40, cy, cy + 40), label)
        mini_screen(b, cx, cy + 48, scale, draw)
        origin.append((cx, cy + 48))

    def at(i, sx, sy):
        return origin[i][0] + sx * scale, origin[i][1] + sy * scale

    b.pin(*at(0, 420 + 680, 150 + 20), 1)
    b.pin(*at(0, 100, SCREEN_H - PANEL_H - 14), 2)
    b.pin(*at(1, wx + 46 + 204 * 2 + 100, wy + wh - BAR_H - 14), 3)
    b.pin(*at(2, wx + ww / 2, wy + 200), 4)
    b.pin(*at(2, 244 + 200, SCREEN_H - PANEL_H - 14), 5)
    b.pin(*at(3, SCREEN_W - 340, SCREEN_H - PANEL_H - 150), 6)
    b.legend(
        GUTTER,
        top + 2 * (ch + 90) - 20,
        [
            (1, "Two looks", "One member has Chrome's buttons, one the theme's buttons.", "A4"),
            (2, "Members under the app", "After a minimize the members lost their own entry.", "A3"),
            (3, "A click on a tab", "The token of the click goes with the show.", "D3"),
            (4, "Same place", "store-admin takes the bounds of orders-a, which goes off.", "D2, D3"),
            (5, "Same entry", "One entry with the same icon. Only the title changes.", "D4, A1"),
            (6, "Hidden group", "A close keeps every profile running. Show profiles brings it back.", "D6"),
        ],
        2 * cw + GUTTER,
        cols=3,
    )
    b.save(OUT / "switch.svg")


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    board_window()
    board_docks()
    board_switch()
