"""Design boards for the one-window mode spec (2026-12-16-profile-tab-bar.md).

Colours, icons and the kit pieces come from the home layout board script, which takes them from
app/ui/src/styles/tokens.css and app/ui/src/ui/icons.tsx. The engine window frame, the web page
and the desktop panel are art that the token file does not hold. Profile names are invented.
Run: python3 docs/specs/assets/2026-12-16-profile-tab-bar-boards.py
"""

from __future__ import annotations

import importlib.util
from pathlib import Path

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("home_boards", HERE / "2026-12-14-home-layout-boards.py")
home = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(home)

from boards import GUTTER, Frame, text_width  # noqa: E402

kit, T, UI = home.kit, home.T, home.UI
flag, menu, new_board = kit.flag, kit.menu, kit.new_board
OUT = HERE / "2026-12-16-profile-tab-bar"

SCREEN_W, SCREEN_H = 1440, 900
BAR_H = 40
PANEL_H = 44
TAB_W, TAB_MIN = 200, 120

# Art of the engine window and the desktop: the stock Chromium light frame and a KDE panel.
FRAME_BG, FRAME_TAB, PANEL_BG, PANEL_INK, PANEL_ON = "#dee1e6", "#ffffff", "#20252a", "#e8eaed", "#343b42"


def prof(name, color, country, state="running", agent=False):
    initials = "".join(part[0] for part in name.replace(".", "-").replace("@", "-").split("-")[:2]).upper()
    return dict(name=name, initials=initials, color=color, country=country, state=state, agent=agent)


RUNNING = [
    prof("shopper-gb-01@example.com", home.PINK, "GB"),
    prof("orders-a", home.AMBER, "FR"),
    prof("store-admin", home.BLUE, "GB", agent=True),
    prof("mailbox-research-team", home.PURPLE, "GB"),
    prof("test-buyer", home.RED, "US", agent=True),
]


# ---------- pieces ----------

def avatar(b, cx, cy, pr, r=9) -> None:
    b.circle(cx, cy, r, pr["color"])
    b.text(cx, cy + 3, pr["initials"], 8 if r < 10 else 10, T["on-accent"], 600, anchor="middle")


AGENT_W = 44


def agent_mark(b, x, cy) -> None:
    """The mark of a profile that an agent drives: the same signal as the CDP chip of a tile."""
    b.rect(x, cy - 9, AGENT_W, 18, T["warn-wash"], r=5)
    b.text(x + AGENT_W / 2, cy + 4, "Agent", 10, T["warn"], 600, anchor="middle")


def tab(b, x, y, w, pr, *, active=False, hover=False) -> None:
    """One tab of the bar: avatar or state, name, agent mark, proxy flag, and the stop cross."""
    if active:
        b.rect(x, y + 5, w, BAR_H - 10, T["surface"], r=6, stroke=T["line-strong"])
        b.rect(x + 8, y + 4, w - 16, 3, pr["color"], r=1.5)
    elif hover:
        b.rect(x, y + 5, w, BAR_H - 10, T["hover"], r=6)
    cy = y + BAR_H / 2
    state = pr["state"]
    if state == "launching":
        b.spinner(x + 18, cy, 6, T, sw=2)
    elif state == "stopped":
        b.icon("warn", x + 10, cy - 8, 16, T["danger"], sw=1.5)
    else:
        avatar(b, x + 18, cy, pr)
    wide = w >= 150
    ink = T["danger"] if state == "stopped" else (T["ink"] if active else T["ink-2"])
    right = x + w - (28 if (active or hover) else 8)
    if wide:
        right -= 24
        flag(b, right + 4, cy - 6, pr["country"])
    if pr["agent"] and wide:
        right -= AGENT_W + 4
        agent_mark(b, right + 2, cy)
    b.text(x + 34, cy + 4.5, pr["name"], 13, ink, 600 if active else 500, max_w=right - x - 36)
    if active or hover:
        b.icon("close", x + w - 22, cy - 6, 12, T["ink-2"], sw=1.5)
    if not active:
        b.line(x + w + 2, y + 12, x + w + 2, y + BAR_H - 12, T["line"])


def bar(b, x, y, w, profiles, active=0, *, hover=None, tab_w=TAB_W, scroll=None, hidden=0) -> dict:
    """The profile bar: home button, tabs, the launch button, then the hidden count, count and menu."""
    b.rect(x, y, w, BAR_H, T["sunken"])
    b.line(x, y, x + w, y, T["line"])
    b.rect(x + 6, y + 5, 30, 30, T["surface"], r=6, stroke=T["line"])
    b.image(UI / "brand/app-icon.png", x + 11, y + 10, 20, 20, r=4)
    anchors = {"home": (x + 21, y + 20)}
    tx = x + 46
    if scroll:
        b.path(f"M{tx + 12} {y + 14} L{tx + 6} {y + 20} L{tx + 12} {y + 26}", stroke=T["ink-3"], sw=1.5)
        tx += 22
    right_room = 260 if hidden else 170
    for i, pr in enumerate(profiles):
        if tx + tab_w > x + w - right_room - 40:
            break
        tab(b, tx, y, tab_w, pr, active=i == active, hover=i == hover)
        anchors[f"tab{i}"] = (tx, y)
        tx += tab_w + 4
    if scroll:
        b.path(f"M{tx + 4} {y + 14} L{tx + 10} {y + 20} L{tx + 4} {y + 26}", stroke=T["ink"], sw=1.5)
        b.rect(tx + 18, y + 10, 26, 20, T["hover"], r=6)
        b.text(tx + 31, y + 24, f"+{scroll}", 11, T["ink-2"], 600, anchor="middle")
        tx += 50
    b.icon("plus", tx + 8, y + 12, 16, T["ink-2"], sw=1.5)
    anchors["plus"] = (tx + 16, y + 20)
    count = f"{len(profiles) + (scroll or 0)} on screen"
    cx = x + w - 52
    b.text(cx, y + 25, count, 12, T["ink-2"], anchor="end")
    if hidden:
        label = f"{hidden} hidden"
        hw = 8 + 16 + 6 + text_width(label, 12, 500) + 10
        hx = cx - text_width(count, 12) - 12 - hw
        b.rect(hx, y + 9, hw, 22, T["surface"], r=6, stroke=T["line"])
        b.icon("eye", hx + 8, y + 12, 16, T["ink-2"], sw=1.5)
        b.text(hx + 30, y + 24.5, label, 12, T["ink-2"], 500)
        anchors["hidden"] = (hx + hw / 2, y + 20)
    b.icon("more", x + w - 36, y + 12, 16, T["ink-2"], sw=1.5)
    anchors["more"] = (x + w - 28, y + 20)
    return anchors


def engine_window(b, x, y, w, h) -> None:
    """The engine window of the active profile, as it draws its own frame, tabs and a page."""
    b.rect(x, y, w, h, FRAME_BG)
    b.rect(x + 8, y + 6, 230, 34, FRAME_TAB, r=8)
    b.text(x + 22, y + 28, "Orders - Shop admin", 12, T["ink"], max_w=190)
    b.icon("close", x + 218, y + 17, 10, T["ink-2"], sw=1.5)
    b.text(x + 252, y + 28, "Inbox (3)", 12, T["ink-2"])
    b.icon("plus", x + 330, y + 16, 14, T["ink-2"], sw=1.5)
    b.rect(x, y + 40, w, 40, FRAME_TAB)
    b.rect(x + 100, y + 46, w - 200, 28, FRAME_BG, r=14)
    b.icon("lock", x + 114, y + 53, 14, T["ink-2"], sw=1.5)
    b.text(x + 136, y + 65, "admin.shop-a.example/orders", 13, T["ink"])
    b.line(x, y + 80, x + w, y + 80, T["line"])
    page_y = y + 81
    b.rect(x, page_y, w, h - 81, T["surface"])
    b.text(x + 48, page_y + 56, "Orders", 26, T["ink"], 600)
    b.text(x + 48, page_y + 84, "Shop A, last 7 days", 13, T["ink-2"])
    cols = [("Order", 48), ("Customer", 200), ("Date", 520), ("Status", 700), ("Total", 900)]
    rows = [
        ("#40312", "Customer 01", "16 Dec 2026", "Paid", "$20.00"),
        ("#40311", "Customer 02", "16 Dec 2026", "Shipped", "$100.00"),
        ("#40310", "Customer 03", "15 Dec 2026", "Paid", "$5.00"),
        ("#40309", "Customer 04", "15 Dec 2026", "Refund asked", "$30.00"),
        ("#40308", "Customer 05", "14 Dec 2026", "Shipped", "$15.00"),
    ]
    ty = page_y + 124
    b.rect(x + 40, ty - 22, w - 80, 34, T["sunken"], r=6)
    for label, cx in cols:
        b.text(x + cx, ty, label, 12, T["ink-2"], 600)
    for r_i, row in enumerate(rows):
        ry = ty + 44 + r_i * 44
        b.line(x + 40, ry - 26, x + w - 40, ry - 26, T["line"])
        for (label, cx), value in zip(cols, row):
            b.text(x + cx, ry, value, 13, T["ink"])


def desktop_panel(b, x, y, w, entries) -> None:
    b.rect(x, y, w, PANEL_H, PANEL_BG)
    ex = x + 60
    for icon_path, label, active in entries:
        if active:
            b.rect(ex - 6, y + 4, 176, PANEL_H - 8, PANEL_ON, r=4)
        if icon_path:
            b.image(icon_path, ex, y + 12, 20, 20, r=4)
        else:
            b.rect(ex, y + 12, 20, 20, "#5f6a74", r=10)
        b.text(ex + 28, y + 27, label, 12, PANEL_INK, max_w=136)
        ex += 184
    b.text(x + w - 24, y + 27, "14:05", 12, PANEL_INK, anchor="end")


def screen_frame(b, x, y, w=SCREEN_W, h=SCREEN_H) -> None:
    b.rect(x - 1, y - 1, w + 2, h + 2, T["line-strong"], r=4)


def panel_entries(active):
    return [(UI / "brand/app-icon.png", "Antidetect LW", False)] + [
        (None, pr["name"], i == active) for i, pr in enumerate(RUNNING)
    ]


# ---------- boards ----------

def board_screen() -> None:
    b = new_board(SCREEN_W + 2 * GUTTER, SCREEN_H + 440, "One window: the whole screen",
                  "A 1440 x 900 screen. The profile bar sits at the bottom, above the desktop panel. "
                  "The window of the active profile fills the rest.")
    x, y = GUTTER, 170
    b.column_head(Frame(x, y, SCREEN_W, 40, y, y + 40),
                  "Target: five profiles on screen, two driven by agents, three more on the hidden display")
    y += 48
    screen_frame(b, x, y)
    bar_y = y + SCREEN_H - PANEL_H - BAR_H
    engine_window(b, x, y, SCREEN_W, bar_y - y)
    anchors = bar(b, x, bar_y, SCREEN_W, RUNNING, active=1, hover=3, hidden=3)
    desktop_panel(b, x, y + SCREEN_H - PANEL_H, SCREEN_W, panel_entries(1))

    hx, hy = anchors["tab3"]
    card_w, card_h = 280, 150
    cy = hy - 6 - card_h
    b.rect(hx + 2, cy + 3, card_w, card_h, T["line"], r=8)
    b.rect(hx, cy, card_w, card_h, T["surface"], r=8, stroke=T["line"])
    avatar(b, hx + 26, cy + 28, RUNNING[3], r=12)
    b.text(hx + 46, cy + 33, "mailbox-research-team", 14, T["ink"], 600, max_w=card_w - 60)
    rows = [("Group", "Team B"), ("Proxy", "GB, 1104 ms"), ("Device", "Windows, Chrome 159"), ("Switch", "Ctrl+Alt+4")]
    for i, (k, v) in enumerate(rows):
        ry = cy + 66 + 22 * i
        b.text(hx + 16, ry, k, 12, T["ink-3"])
        b.text(hx + 80, ry, v, 12, T["ink"], 500, max_w=card_w - 96)

    pin_y = bar_y - 2
    ax, _ = anchors["tab1"]
    sx, _ = anchors["tab2"]
    b.pin(anchors["home"][0], pin_y, 1)
    b.pin(ax + 100, pin_y, 2)
    b.pin(sx + 136, bar_y - 2, 3)
    b.pin(hx + card_w - 20, cy + 20, 4)
    b.pin(anchors["plus"][0], pin_y, 5)
    b.pin(anchors["hidden"][0], pin_y, 6)
    b.pin(x + SCREEN_W - 300, y + 210, 7)
    b.pin(x + 30, y + SCREEN_H - PANEL_H / 2, 8)

    b.legend(
        GUTTER,
        y + SCREEN_H + 40,
        [
            (1, "Home", "Brings the app window to the front.", "D7"),
            (2, "Active tab", "The profile in front. The line has the profile colour. The cross stops it.", "D3, D5"),
            (3, "Agent at work", "An agent drives this profile. It keeps running behind the active one.", "D6"),
            (4, "Hover card", "Group, proxy, device and the switch shortcut of the profile.", "D3"),
            (5, "Launch", "Stopped profiles with search. The new profile opens as the active tab.", "D8"),
            (6, "Hidden profiles", "Agent runs on the hidden display. No tab; the menu lists them.", "D6"),
            (7, "One place", "All profile windows share the space above the bar. A switch raises one.", "D4, D5"),
            (8, "Desktop panel", "Each profile window keeps its own panel entry.", "D10"),
        ],
        SCREEN_W,
        cols=4,
    )
    b.save(OUT / "screen.svg")


def today_screen(b, x, y, scale) -> None:
    """Today, and the Separate windows mode: each profile is a free window."""
    b.add(f'<g transform="translate({x} {y}) scale({scale})">')
    screen_frame(b, 0, 0)
    b.rect(0, 0, SCREEN_W, SCREEN_H, "#3a4652")
    offsets = [(60, 40), (240, 110), (420, 180), (600, 250), (780, 320)]
    for (ox, oy), pr in zip(offsets, RUNNING):
        w, h = 620, 440
        b.rect(ox, oy, w, h, FRAME_BG, r=8, stroke=T["line-strong"])
        b.rect(ox + 8, oy + 6, 200, 30, FRAME_TAB, r=8)
        avatar(b, ox + 24, oy + 21, pr)
        b.text(ox + 40, oy + 26, pr["name"], 13, T["ink"], max_w=160)
        b.rect(ox, oy + 40, w, h - 40, T["surface"])
    desktop_panel(b, 0, SCREEN_H - PANEL_H, SCREEN_W, panel_entries(4))
    b.add("</g>")


def setting_card(b, x, y, w) -> float:
    """Settings, Profiles: the window mode choice. Gives its height."""
    h = 176
    b.rect(x, y, w, h, T["surface"], r=8, stroke=T["line"])
    b.text(x + 16, y + 30, "Window mode", 14, T["ink"], 600)
    options = [
        (False, "Separate windows", "Each profile opens its own window, as before."),
        (True, "One window", "Profiles open as tabs of a bar at the bottom of the screen."),
    ]
    for i, (on, label, hint) in enumerate(options):
        oy = y + 52 + i * 58
        kit.radio(b, x + 16, oy, on)
        b.text(x + 42, oy + 13, label, 13, T["ink"], 500)
        b.text(x + 42, oy + 33, hint, 12, T["ink-2"], max_w=w - 58)
    return h


def board_states() -> None:
    width = SCREEN_W
    b = new_board(width + 2 * GUTTER, 1310, "One window: today, the setting, the menus and the bar states",
                  "Bars are drawn at 1200 px. A menu opens above its button.")
    x, top = GUTTER, 170
    b.column_head(Frame(x, top, 720, 40, top, top + 40),
                  "Today, and the Separate windows mode: five windows")
    today_screen(b, x, top + 48, 0.5)
    b.pin(x + 720 - 24, top + 48 + 24, 1)

    sx = x + 720 + 64
    b.column_head(Frame(sx, top, width - 784, 40, top, top + 40), "Target: Settings, Profiles")
    setting_card(b, sx, top + 56, 440)
    b.pin(sx - 12, top + 86, 2)

    mt = top + 300
    b.column_head(Frame(sx, mt - 30, width - 784, 40, mt - 30, mt + 10), "Target: the menus of the bar")
    lw = 300
    ly = mt + 24
    b.text(sx, ly - 10, "Launch (+)", 13, T["ink-2"], 500)
    b.rect(sx + 2, ly + 3, lw, 236, T["line"], r=8)
    b.rect(sx, ly, lw, 236, T["surface"], r=8, stroke=T["line"])
    kit.box(b, sx + 8, ly + 8, lw - 16, placeholder="Search stopped profiles")
    stopped = [prof("support-desk-eu-operations", home.AMBER, "GB", "idle"),
               prof("shopper-us-02", home.RED, "US", "idle"),
               prof("research-de", home.ORANGE, "DE", "idle"),
               prof("ads-manager-uk", home.BLUE, "GB", "idle")]
    for i, pr in enumerate(stopped):
        ry = ly + 48 + 36 * i
        if i == 0:
            b.rect(sx + 4, ry, lw - 8, 34, T["hover"], r=6)
        avatar(b, sx + 22, ry + 17, pr)
        b.text(sx + 40, ry + 22, pr["name"], 13, T["ink"], max_w=lw - 90)
        flag(b, sx + lw - 34, ry + 11, pr["country"])
    b.line(sx, ly + 196, sx + lw, ly + 196, T["line"])
    b.text(sx + 14, ly + 221, "12 more in the app", 12, T["ink-3"])
    b.pin(sx - 12, ly + 20, 3)

    nx = sx + lw + 40
    nw = 260
    b.text(nx, ly - 10, "The menu at the right end", 13, T["ink-2"], 500)
    mh = menu(b, nx, ly, nw, [("Open home", None, False), ("Stop all", "stop", False),
                              ("Use separate windows", None, False)])
    hy = ly + mh + 8
    b.line(nx + 4, hy, nx + nw - 4, hy, T["line"])
    b.text(nx + 14, hy + 22, "On the hidden display", 12, T["ink-3"], 500)
    hidden = [prof("crawler-de-01", home.ORANGE, "DE"), prof("crawler-de-02", home.ORANGE, "DE"),
              prof("signup-us-07", home.RED, "US")]
    for i, pr in enumerate(hidden):
        ry = hy + 32 + 28 * i
        avatar(b, nx + 22, ry + 12, pr)
        b.text(nx + 40, ry + 17, pr["name"], 13, T["ink-2"], max_w=nw - 110)
        agent_mark(b, nx + nw - AGENT_W - 12, ry + 12)
    b.rect(nx, ly, nw, hy + 32 + 28 * 3 + 6 - ly, "none", r=8, stroke=T["line"])
    b.pin(nx - 12, ly + 20, 4)

    bw = 1200
    y = top + 48 + 450 + 80
    b.column_head(Frame(x, y, bw, 40, y, y + 40), "Target: the bar in each state")
    states = [
        ("An agent launches a profile on screen: its tab opens behind, orders-a stays in front",
         [RUNNING[0], RUNNING[1], RUNNING[2], prof("research-de", home.ORANGE, "DE", "launching", agent=True)], 1, None, TAB_W, 0),
        ("A profile stopped by itself: the tab stays, red, with a click to relaunch",
         [RUNNING[0], RUNNING[1], prof("store-admin", home.BLUE, "GB", "stopped"), RUNNING[3]], 1, None, TAB_W, 0),
        ("14 profiles on screen and 6 hidden: tabs shrink to 120 px, then the bar scrolls",
         [RUNNING[i % 5] for i in range(7)], 0, 7, TAB_MIN, 6),
    ]
    for i, (caption, profiles, active, scroll, tw, hid) in enumerate(states):
        ry = y + 70 + i * 96
        b.text(x, ry - 12, caption, 13, T["ink-2"], 500)
        b.rect(x - 1, ry - 1, bw + 2, BAR_H + 2, T["line-strong"], r=2)
        anchors = bar(b, x, ry, bw, profiles, active=active, tab_w=tw, scroll=scroll, hidden=hid)
        if i == 0:
            tx, ty = anchors["tab3"]
            b.pin(tx + 18, ty - 10, 5)
        if i == 1:
            tx, ty = anchors["tab2"]
            b.pin(tx + 18, ty - 10, 6)
        if i == 2:
            px, py = anchors["plus"]
            b.pin(px - 48, py - 30, 7)

    b.legend(
        GUTTER,
        y + 70 + 3 * 96 + 10,
        [
            (1, "Separate windows", "Today's behavior, and the default mode. Nothing changes for it.", "D1"),
            (2, "Window mode", "A choice in Settings, Profiles. A change applies at once.", "D1, D11"),
            (3, "Launch menu", "Stopped profiles, last used first. A click launches one as the active tab.", "D8"),
            (4, "Bar menu", "Open home, Stop all, the mode switch, and the profiles on the hidden display.", "D6, D8"),
            (5, "Agent launch", "A spinner, then a tab behind the active one. An agent never takes the front.", "D6"),
            (6, "Stopped by itself", "The tab stays, red. A click relaunches it, the cross removes it.", "D3"),
            (7, "Many profiles", "Tabs shrink to 120 px, then arrows and a count of hidden tabs show.", "D3"),
        ],
        width,
        cols=4,
    )
    b.save(OUT / "states.svg")


if __name__ == "__main__":
    board_screen()
    board_states()
