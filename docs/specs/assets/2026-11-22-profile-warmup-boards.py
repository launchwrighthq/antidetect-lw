"""Design boards for the profile warm-up spec (2026-11-22-profile-warmup.md, section 2.11).

Colours come from app/ui/src/styles/tokens.css, sizes from ui/kit.css, icons from
app/ui/src/ui/icons.tsx, flags from country-flag-icons. Run:
python3 docs/specs/assets/2026-11-22-profile-warmup-boards.py [<png folder>]
It writes the SVGs, and with a folder it renders each board to PNG there for the visual check.
"""

from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / ".claude/skills/lw-spec-mockup"))

from boards import GUTTER, ICON_LOADERS, Board, render, text_width  # noqa: E402
from boards import tokens as load_tokens  # noqa: E402

OUT = Path(__file__).resolve().parent / "2026-11-22-profile-warmup"
UI = ROOT / "app/ui/src"
T = load_tokens(str(UI / "styles/tokens.css"), "light")

TILE_W, TILE_H = 370, 159
# Profile colours are profile data (the sample profiles of the Today capture).
COLORS = {"SD": "#4fd1a5", "TF": "#7c9cff", "SU": "#f5a524"}


def main_checkout() -> Path:
    done = subprocess.run(
        ["git", "-C", str(ROOT), "rev-parse", "--path-format=absolute", "--git-common-dir"],
        capture_output=True, text=True, check=True,
    )
    return Path(done.stdout.strip()).parent


def flag_path(country: str) -> Path:
    rel = Path("app/ui/node_modules/country-flag-icons/3x2") / f"{country}.svg"
    for base in (ROOT, main_checkout()):
        if (base / rel).exists():
            return base / rel
    raise FileNotFoundError(f"no {rel}: run pnpm install in the main checkout")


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
    b.embed_font("IBM Plex Mono", UI / "fonts/ibm-plex-mono-latin-400.woff2", "400")
    b.title(head, sub)
    return b


# Kit pieces


def chip(b: Board, x: float, y: float, label: str, tone: str = "neutral") -> float:
    """A kit status chip: a dot and a word. Gives its width."""
    fill, ink, dot = {
        "ok": (T["accent-wash"], T["accent-ink"], T["accent"]),
        "neutral": (T["sunken"], T["ink-2"], T["ink-3"]),
        "warn": (T["warn-wash"], T["warn"], T["warn"]),
        "danger": (T["danger-wash"], T["danger"], T["danger"]),
    }[tone]
    w = 7 + 6 + 6 + text_width(label, 12, 500) + 7
    b.rect(x, y, w, 20, fill, r=6)
    b.circle(x + 10, y + 10, 3, dot)
    b.text(x + 19, y + 14, label, 12, ink, 500)
    return w


def button(b, x, y, label, icon=None, kind="secondary", small=True, disabled=False) -> float:
    """A kit button. Gives its width."""
    h = 28 if small else 32
    pad = 10 if small else 12
    w = pad + (16 + 6 if icon else 0) + text_width(label, 13, 500) + pad
    fill, ink, line = {
        "secondary": (T["surface"], T["ink"], T["line-strong"]),
        "primary": (T["accent"], T["on-accent"], T["accent"]),
        "quiet": (T["surface"], T["ink-2"], None),
        "danger": (T["surface"], T["danger"], T["line-strong"]),
    }[kind]
    opacity = 0.4 if disabled else None
    b.add(f'<g opacity="{opacity}">' if opacity else "<g>")
    b.rect(x, y, w, h, fill, r=6, stroke=line)
    tx = x + pad
    if icon:
        b.icon(icon, tx, y + (h - 16) / 2, 16, ink, sw=1.5)
        tx += 22
    b.text(tx, y + h / 2 + 4.5, label, 13, ink, 500)
    b.add("</g>")
    return w


def input_box(b, x, y, w, value, mono=False, chevron=False, flag=None) -> None:
    """A kit input or select, 32 px high."""
    b.rect(x, y, w, 32, T["surface"], r=6, stroke=T["line-strong"])
    tx = x + 10
    if flag:
        b.image(flag_path(flag), tx, y + 10, 18, 12, r=2)
        tx += 26
    font = "IBM Plex Mono, monospace" if mono else None
    b.text(tx, y + 21, value, 14, T["ink"], font=font, max_w=w - (tx - x) - 28)
    if chevron:
        b.path(f"M{x + w - 20} {y + 14} l4 4 l4 -4", stroke=T["ink-2"], sw=1.5)


def label(b, x, y, text) -> None:
    b.text(x, y, text, 13, T["ink-2"], 500)


def switch(b, x, y, on: bool) -> None:
    """The kit switch: 32 by 18."""
    b.rect(x, y, 32, 18, T["accent"] if on else T["line-strong"], r=9)
    b.circle(x + (23 if on else 9), y + 9, 7, T["surface"])


def segmented(b, x, y, options: list[str], chosen: str) -> float:
    """The kit segmented control. Gives its width."""
    widths = [text_width(o, 13, 500) + 24 for o in options]
    w = sum(widths) + 2 * (len(options) - 1) + 4
    b.rect(x, y, w, 32, T["sunken"], r=8, stroke=T["line"])
    sx = x + 2
    for option, ow in zip(options, widths):
        if option == chosen:
            b.rect(sx, y + 2, ow, 28, T["surface"], r=6, stroke=T["line"])
        ink = T["ink"] if option == chosen else T["ink-2"]
        b.text(sx + ow / 2, y + 20.5, option, 13, ink, 500, anchor="middle")
        sx += ow + 2
    return w


def avatar(b, cx, cy, r, initials) -> None:
    b.circle(cx, cy, r, COLORS[initials])
    b.text(cx, cy + r * 0.28, initials, round(r * 0.75), T["on-accent"], 600, anchor="middle")


def dialog_frame(b, x, y, w, h, head) -> None:
    """A kit dialog: 12 px radius, the head with its close button."""
    b.rect(x + 2, y + 6, w, h, "#000000", r=12, opacity=0.06)
    b.rect(x, y, w, h, T["surface"], r=12, stroke=T["line"])
    b.text(x + 24, y + 38, head, 16, T["ink"], 600)
    b.icon("close", x + w - 40, y + 22, 16, T["ink-2"], sw=1.5)


def dialog_foot(b, x, y, w, actions: list[tuple[str, str, bool]]) -> list[tuple[float, float]]:
    """The foot line and its buttons, right aligned. Gives the box start of each button."""
    b.line(x, y, x + w, y, T["line"])
    right = x + w - 24
    starts = []
    for text, kind, disabled in reversed(actions):
        bw = text_width(text, 13, 500) + 24
        right -= bw
        button(b, right, y + 14, text, kind=kind, small=False, disabled=disabled)
        starts.append((right, bw))
        right -= 8
    return list(reversed(starts))


# The profile tile of ProfileTile.tsx


def tile(b, x, y, chips: list[tuple[str, str]], foot: list[tuple[str, str]], launch=False):
    """A profile tile of Shop-DE-01. Gives the box (x, y, w) of each chip and foot button."""
    running = any(c[0] == "running" for c in chips)
    b.rect(x, y, TILE_W, TILE_H, T["surface"], r=8,
           stroke=T["accent"] if running else T["line"], sw=2 if running else 1)
    b.clip(x, y, TILE_W, TILE_H, 8)
    b.rect(x, y, 4, TILE_H, COLORS["SD"])
    b.clip_end()
    cx = x + 20
    avatar(b, cx + 18, y + 35, 18, "SD")
    b.text(cx + 48, y + 32, "Shop-DE-01", 14, T["ink"], 600)
    flag_x = cx + 48 + text_width("Shop-DE-01", 14, 600) + 8
    b.image(flag_path("DE"), flag_x, y + 21, 18, 12, r=2)
    b.icon("lock", flag_x + 22, y + 20.5, 13, T["accent"], sw=1.5)
    b.text(cx + 48, y + 49, "Windows, Chrome 141", 12, T["ink-2"])
    boxes = {}
    chip_x = cx
    for text, tone in chips:
        w = chip(b, chip_x, y + 67, text, tone)
        boxes[text] = (chip_x, y + 67, w)
        chip_x += w + 6
    b.line(cx, y + 101, x + TILE_W - 17, y + 101, T["line"])
    bx = cx
    if launch:
        bx += button(b, bx, y + 114, "Launch", "play", kind="primary") + 8
    for text, icon in foot:
        w = button(b, bx, y + 114, text, icon)
        boxes[text] = (bx, y + 114, w)
        bx += w + 8
    b.icon("more", x + TILE_W - 17 - 22, y + 120, 16, T["ink-2"], sw=1.5)
    return boxes


def board_tile() -> Board:
    width = 3 * TILE_W + 2 * 48
    b = new_board(width + 2 * GUTTER, 740, "Home tile: warm-up entry and state",
                  "The tile menu gains Warm up. A profile in a plan carries a Warm-up chip.")
    top = 150
    xs = [GUTTER + i * (TILE_W + 48) for i in range(3)]
    heads = ["Target: menu of an idle profile", "Target: in a warm-up session",
             "Target: paused by a captcha"]
    for x, head in zip(xs, heads):
        b.text(x, top - 16, head.upper(), 12, "#6b7280", 700)

    idle = [("idle", "neutral"), ("DE 38 ms", "ok"), ("trust 96", "ok")]
    tile(b, xs[0], top, idle, [], launch=True)
    mx, my, mw = xs[0] + TILE_W - 17 - 184, top + 142, 184
    items = ["Edit", "Clone", "Check proxy", "Self-test", "Warm up", "Delete"]
    b.rect(mx + 1, my + 4, mw, 8 + 32 * len(items), "#000000", r=8, opacity=0.06)
    b.rect(mx, my, mw, 8 + 32 * len(items), T["surface"], r=8, stroke=T["line"])
    for i, item in enumerate(items):
        iy = my + 4 + 32 * i
        if item == "Warm up":
            b.rect(mx + 4, iy, mw - 8, 32, T["hover"], r=6)
            b.pin(mx + mw + 16, iy + 16, 1)
        b.text(mx + 14, iy + 21, item, 14, T["danger"] if item == "Delete" else T["ink"])

    session = [("running", "ok"), ("Hidden", "neutral"), ("Warm-up 2/5", "neutral"), ("DE 38 ms", "ok")]
    boxes = tile(b, xs[1], top, session, [("Stop", "stop"), ("Show", "eye")])
    wx, wy, ww = boxes["Warm-up 2/5"]
    b.pin(wx + ww / 2, top + TILE_H + 18, 2)
    sx, sy, sw = boxes["Stop"]
    b.pin(sx + sw / 2, sy + 44, 3)

    paused = [("idle", "neutral"), ("Warm-up paused", "warn"), ("DE 38 ms", "ok")]
    boxes = tile(b, xs[2], top, paused, [], launch=True)
    px, py, pw = boxes["Warm-up paused"]
    b.pin(px + pw / 2, top + TILE_H + 18, 4)

    b.legend(
        GUTTER, top + 380,
        [
            (1, "Warm up", "A new menu item after Self-test. It opens the warm-up dialog for this profile.", "D15"),
            (2, "Warm-up chip", "Sessions done of sessions total. A click opens the progress panel.", "D15"),
            (3, "Stop during a session", "Ends the warm-up session first, then stops as today. Show does the same.", "D13"),
            (4, "Paused", "A captcha paused this profile in its plan. The panel offers Resume.", "D8"),
        ],
        width, cols=2,
    )
    b.save(OUT / "tile-menu.svg")
    return b


# The warm-up dialog


def profile_row(b, x, y, w, initials, name, locale, exit_country, ok, note=None) -> float:
    avatar(b, x + 14, y + 16, 14, initials)
    b.text(x + 38, y + 21, name, 14, T["ink"], 600)
    b.text(x + 240, y + 21, "Locale", 12, T["ink-3"])
    b.image(flag_path(locale), x + 284, y + 10, 18, 12, r=2)
    b.text(x + 308, y + 21, locale, 13, T["ink"], 500)
    b.text(x + 360, y + 21, "Exit", 12, T["ink-3"])
    b.image(flag_path(exit_country), x + 390, y + 10, 18, 12, r=2)
    b.text(x + 414, y + 21, exit_country, 13, T["ink"], 500)
    chip(b, x + w - 110, y + 6, "Ready" if ok else "Refused", "ok" if ok else "danger")
    if note:
        b.text(x + 38, y + 43, note, 12, T["danger"])
        return y + 56
    return y + 40


def board_dialog() -> Board:
    dw, dh = 880, 920
    b = new_board(dw + 2 * GUTTER + 60, dh + 440, "Warm-up dialog",
                  "Three profiles from a tile or a bulk selection. One fails the geography gate.")
    x, y = GUTTER, 130
    dialog_frame(b, x, y, dw, dh, "Warm up 3 profiles")
    ix, iw = x + 24, dw - 48

    cy = y + 76
    b.text(ix, cy, "Profiles", 14, T["ink"], 600)
    cy += 14
    b.rect(ix, cy, iw, 152, T["sunken"], r=8)
    ry = profile_row(b, ix + 12, cy + 8, iw - 24, "SD", "Shop-DE-01", "DE", "DE", True)
    ry = profile_row(b, ix + 12, ry, iw - 24, "TF", "Travel-FR-02", "FR", "FR", True)
    note = "Exit country US does not match locale country GB. Change the proxy or the locale."
    profile_row(b, ix + 12, ry, iw - 24, "SU", "Shopper-US-01", "GB", "US", False, note)
    b.pin(x + dw + 26, ry + 16, 1)

    cy += 152 + 34
    b.text(ix, cy, "Sites", 14, T["ink"], 600)
    cy += 16
    label(b, ix, cy + 12, "Site list")
    input_box(b, ix, cy + 20, 400, "Built-in list of each profile's country", chevron=True)
    label(b, ix + 424, cy + 12, "User lists")
    input_box(b, ix + 424, cy + 20, 408, "None", chevron=True)
    b.pin(x + dw + 26, cy + 36, 2)
    cy += 70
    label(b, ix, cy + 12, "Themes")
    tx = ix
    for theme in ("news", "reference", "shopping", "weather", "sport", "entertainment", "tech",
                  "travel", "food"):
        on = theme not in ("sport", "entertainment")
        tw = text_width(theme, 13, 500) + 24
        b.rect(tx, cy + 22, tw, 28, T["accent-wash"] if on else T["surface"], r=6,
               stroke=T["accent"] if on else T["line-strong"])
        b.text(tx + tw / 2, cy + 40.5, theme, 13, T["accent-ink"] if on else T["ink-2"], 500,
               anchor="middle")
        tx += tw + 6
    cy += 64
    switch(b, ix, cy + 6, True)
    b.text(ix + 44, cy + 20, "Add global sites, up to 30% of visits", 14, T["ink"])

    cy += 52
    b.text(ix, cy, "Schedule", 14, T["ink"], 600)
    cy += 16
    fields = [("Minutes a day", "20", 120), ("Days", "5", 90), ("From", "09:00", 100),
              ("To", "22:00", 100)]
    fx = ix
    for text, value, fw in fields:
        label(b, fx, cy + 12, text)
        input_box(b, fx, cy + 20, fw, value)
        fx += fw + 16
    label(b, fx + 8, cy + 12, "First session")
    segmented(b, fx + 8, cy + 20, ["Now", "Tomorrow"], "Now")
    b.pin(x + dw + 26, cy + 36, 3)

    cy += 82
    b.text(ix, cy, "Actions", 14, T["ink"], 600)
    cy += 16
    switch(b, ix, cy + 6, True)
    b.text(ix + 44, cy + 20, "Search on a search engine", 14, T["ink"])
    switch(b, ix + 300, cy + 6, False)
    b.text(ix + 344, cy + 20, "Watch a video", 14, T["ink"])
    cy += 40
    label(b, ix, cy + 12, "Cookie banners")
    segmented(b, ix, cy + 20, ["Accept", "Reject", "Mixed"], "Mixed")
    b.text(ix + 230, cy + 41, "Mixed accepts on about 7 sites of 10.", 12, T["ink-3"])
    b.pin(x + dw + 26, cy + 36, 4)

    cy += 78
    b.text(ix, cy, "Display", 14, T["ink"], 600)
    cy += 8
    segmented(b, ix, cy + 6, ["Hidden", "Visible"], "Hidden")
    b.text(ix + 160, cy + 27, "Hidden runs on a private screen. Nothing opens on your desktop.", 12,
           T["ink-3"])
    b.pin(x + dw + 26, cy + 22, 5)

    cy += 64
    b.rect(ix, cy, iw, 40, T["sunken"], r=8)
    b.icon("info", ix + 12, cy + 12, 16, T["ink-2"], sw=1.5)
    b.text(ix + 38, cy + 25,
           "5 sessions of about 20 min per profile, between 09:00 and 22:00 in each profile's time zone.",
           13, T["ink-2"])

    starts = dialog_foot(b, x, y + dh - 60, dw,
                         [("Cancel", "secondary", False), ("Start warm-up", "primary", True)])
    sx, sw = starts[1]
    b.pin(sx + sw / 2, y + dh + 4, 6)

    b.legend(
        GUTTER, y + dh + 40,
        [
            (1, "Geography gate", "Locale, exit and list country must match. The refusal names the fix.", "D5"),
            (2, "Site list", "The built-in list of the locale country by default, plus user lists of that country.", "D4"),
            (3, "Schedule", "Minutes a day, days, and a window in the profile's time zone.", "D10"),
            (4, "Actions", "Search, video and the cookie banner choice. The robot never signs in or buys.", "D7"),
            (5, "Display", "Hidden by default. A host without hidden support refuses a hidden plan.", "D9"),
            (6, "Start stays off", "While one profile is refused. Plan creation is all or nothing.", "R2"),
        ],
        dw, cols=2,
    )
    b.save(OUT / "dialog-warmup.svg")
    return b


# The progress panel


def progress(b, x, y, w, done, total) -> None:
    b.rect(x, y, w, 6, T["sunken"], r=3)
    b.rect(x, y, w * done / total, 6, T["accent"], r=3)


def board_panel() -> Board:
    dw, dh = 880, 720
    b = new_board(dw + 2 * GUTTER + 60, dh + 440, "Warm-up progress panel",
                  "Opened from the tile chip. One profile runs, one is scheduled, one is paused.")
    x, y = GUTTER, 130
    dialog_frame(b, x, y, dw, dh, "Warm-up of 3 profiles, started 22 Nov")
    ix, iw = x + 24, dw - 48

    cy = y + 64
    heads = [("Profile", 0), ("Progress", 200), ("Next session", 360), ("Built so far", 490),
             ("State", 650)]
    for text, off in heads:
        b.text(ix + off, cy + 12, text, 12, T["ink-3"], 500)
    cy += 22
    rows = [
        ("SD", "Shop-DE-01", 2, "Running now", "214 cookies, 31 sites", ("running", "ok"), None),
        ("TF", "Travel-FR-02", 1, "Paused", "88 cookies, 12 sites", ("captcha", "warn"), "Resume"),
        ("SU", "Shopper-US-01", 3, "Tomorrow 14:20", "301 cookies, 40 sites", ("scheduled", "neutral"), None),
    ]
    pins = {}
    for initials, name, done, nxt, built, state, action in rows:
        selected = initials == "SD"
        b.rect(ix, cy, iw, 52, T["hover"] if selected else T["surface"], r=8,
               stroke=None if selected else T["line"])
        avatar(b, ix + 26, cy + 26, 14, initials)
        b.text(ix + 48, cy + 31, name, 14, T["ink"], 600)
        progress(b, ix + 200, cy + 23, 120, done, 5)
        b.text(ix + 330, cy + 30, f"{done}/5", 12, T["ink-2"], 500)
        b.text(ix + 360, cy + 31, nxt, 13, T["ink"])
        b.text(ix + 490, cy + 31, built, 13, T["ink-2"])
        cw = chip(b, ix + 650, cy + 16, state[0], state[1])
        if action:
            bx = ix + 650 + cw + 8
            bw = button(b, bx, cy + 12, action)
            pins["resume"] = (x + dw + 26, cy + 26)
        if selected:
            pins["row"] = (x - 22, cy + 26)
        cy += 60
    b.pin(*pins["row"], 1)
    b.pin(*pins["resume"], 2)

    cy += 8
    b.text(ix, cy + 14, "Log: Shop-DE-01, session 3 of 5", 14, T["ink"], 600)
    b.pin(ix + 290, cy + 9, 3)
    cy += 28
    log = [
        ("14:02:11", "session_start", "", "hidden, budget 21 min"),
        ("14:02:15", "navigate", "www.spiegel.de", "/"),
        ("14:02:19", "cookie_banner", "www.spiegel.de", "accepted"),
        ("14:02:58", "scroll", "www.spiegel.de", "6 steps, 3,450 px"),
        ("14:03:31", "click", "www.spiegel.de", "/wissenschaft/"),
        ("14:04:40", "search", "www.google.de", "wetter morgen berlin"),
        ("14:04:52", "click", "www.wetter.com", "/deutschland/berlin/"),
        ("14:06:05", "login_wall", "www.chefkoch.de", "left the site"),
        ("14:06:21", "navigate", "www.zeit.de", "/index"),
    ]
    b.rect(ix, cy, iw, 24 + 26 * len(log), T["sunken"], r=8)
    mono = "IBM Plex Mono, monospace"
    ly = cy + 26
    for at, kind, host, detail in log:
        b.text(ix + 14, ly, at, 13, T["ink-3"], font=mono)
        b.text(ix + 100, ly, kind, 13, T["warn"] if kind == "login_wall" else T["ink"], font=mono)
        b.text(ix + 240, ly, host, 13, T["ink"])
        b.text(ix + 420, ly, detail, 13, T["ink-2"], max_w=iw - 440)
        ly += 26
    cy += 24 + 26 * len(log) + 16

    b.rect(ix, cy, iw, 44, T["warn-wash"], r=8)
    b.icon("warn", ix + 12, cy + 14, 16, T["warn"], sw=1.5)
    b.text(ix + 38, cy + 27, "Travel-FR-02 stopped at 11:40: captcha on www.google.fr.", 13,
           T["warn"], 500)
    vw = button(b, ix + iw - 140, cy + 8, "View screenshot")
    b.pin(x + dw + 26, cy + 22, 4)

    starts = dialog_foot(b, x, y + dh - 60, dw,
                         [("Pause all", "secondary", False), ("Stop plan", "danger", False),
                          ("Close", "primary", False)])
    sx, sw = starts[1]
    b.pin(sx + sw / 2, y + dh + 4, 5)

    b.legend(
        GUTTER, y + dh + 40,
        [
            (1, "Profile rows", "Sessions done of total, the next due time, cookies and distinct sites.", "R1"),
            (2, "Resume", "A paused profile waits for a person. Resume schedules its next session.", "D8"),
            (3, "Log", "One event per action. No query string and no form value.", "D16"),
            (4, "Stop reason", "A captcha stop keeps a screenshot of the viewport.", "D16"),
            (5, "Plan actions", "Pause, resume and stop the plan, or one profile with its row.", "R1"),
        ],
        dw, cols=2,
    )
    b.save(OUT / "panel-progress.svg")
    return b


# Settings: the warm-up sites section and the list editor


def board_settings() -> Board:
    fw = 760
    ew = 480
    width = fw + 64 + ew
    b = new_board(width + 2 * GUTTER, 960, "Settings: Warm-up sites",
                  "A new section after Background service, and the editor of a user list.")
    x, y = GUTTER, 150
    b.text(x, y - 16, "TARGET: SETTINGS SECTION", 12, "#6b7280", 700)
    b.rect(x - 16, y - 4, fw + 32, 580, T["surface"], r=8)
    b.text(x, y + 26, "Warm-up sites", 16, T["ink"], 600)
    aw = text_width("Add list", 13, 500) + 44
    button(b, x + fw - aw, y + 8, "Add list", "plus")
    b.pin(x + fw + 26, y + 22, 1)
    ry = y + 50
    b.line(x, ry, x + fw, ry, T["line"])
    b.text(x, ry + 30, "Sessions at once", 14, T["ink"], 600)
    b.text(x, ry + 50, "Warm-up sessions this app runs at the same time.", 14, T["ink-2"])
    input_box(b, x + fw - 88, ry + 18, 88, "2")
    b.pin(x + fw + 26, ry + 34, 2)
    ry += 72
    rows = [
        ("DE", "Germany", True, "24 sites, 7 themes, checked 20 Nov 2026", None),
        ("FR", "France", True, "22 sites, 6 themes, checked 20 Nov 2026", None),
        (None, "Global", True, "30 sites, 8 themes, checked 20 Nov 2026", None),
        ("DE", "My DE shops", False, "12 sites, 1 theme", "1 site asks for a login"),
    ]
    for country, name, built_in, meta, warn in rows:
        b.line(x, ry, x + fw, ry, T["line"])
        tx = x
        if country:
            b.image(flag_path(country), x, ry + 22, 18, 12, r=2)
            tx += 28
        b.text(tx, ry + 32, name, 14, T["ink"], 600)
        nx = tx + text_width(name, 14, 600) + 8
        if built_in:
            chip(b, nx, ry + 17, "built-in")
        b.text(tx, ry + 52, meta, 13, T["ink-2"])
        if warn:
            ww = chip(b, nx, ry + 17, warn, "warn")
            b.pin(nx + ww + 16, ry + 27, 3)
        if built_in:
            vw = text_width("View", 13, 500) + 20
            button(b, x + fw - vw, ry + 22, "View")
        else:
            dw_ = text_width("Delete", 13, 500) + 20
            button(b, x + fw - dw_, ry + 22, "Delete", kind="danger")
            ew_ = text_width("Edit", 13, 500) + 20
            button(b, x + fw - dw_ - 8 - ew_, ry + 22, "Edit")
        ry += 72
    b.line(x, ry, x + fw, ry, T["line"])
    b.text(x, ry + 26, "Built-in lists cover each locale country and cannot change.", 12, T["ink-3"])

    ex, ey = x + fw + 64, y
    b.text(ex, ey - 16, "TARGET: LIST EDITOR", 12, "#6b7280", 700)
    eh = 560
    dialog_frame(b, ex, ey, ew, eh, "Edit site list")
    fx, fwid = ex + 24, ew - 48
    cy = ey + 64
    label(b, fx, cy + 12, "Name")
    input_box(b, fx, cy + 20, fwid, "My DE shops")
    cy += 66
    label(b, fx, cy + 12, "Country")
    input_box(b, fx, cy + 20, 200, "Germany", chevron=True, flag="DE")
    label(b, fx + 216, cy + 12, "Theme of pasted sites")
    input_box(b, fx + 216, cy + 20, fwid - 216, "shopping", chevron=True)
    b.pin(ex + ew + 18, cy + 36, 4)
    cy += 66
    label(b, fx, cy + 12, "Sites, one URL per line")
    b.rect(fx, cy + 20, fwid, 150, T["surface"], r=6, stroke=T["line-strong"])
    urls = ["https://www.otto.de/", "https://www.mediamarkt.de/", "https://www.zalando.de/",
            "https://www.idealo.de/", "https://www.thalia.de/"]
    for i, url in enumerate(urls):
        b.text(fx + 10, cy + 42 + 24 * i, url, 13, T["ink"], font="IBM Plex Mono, monospace")
    cy += 182
    label(b, fx, cy + 12, "Search terms, optional")
    b.rect(fx, cy + 20, fwid, 60, T["surface"], r=6, stroke=T["line-strong"])
    b.text(fx + 10, cy + 42, "laufschuhe test", 13, T["ink"], font="IBM Plex Mono, monospace")
    b.text(fx + 10, cy + 66, "kaffeemaschine angebot", 13, T["ink"], font="IBM Plex Mono, monospace")
    dialog_foot(b, ex, ey + eh - 60, ew, [("Cancel", "secondary", False), ("Save list", "primary", False)])

    b.legend(
        GUTTER, y + 610,
        [
            (1, "Add list", "Opens the list editor for a new user list.", "D4"),
            (2, "Sessions at once", "warmupConcurrency, 1 to 4, default 2, per core.", "D10"),
            (3, "Login warning", "An entry that gave a login wall on three sessions in a row.", "D8"),
            (4, "Country", "A list is used only with profiles of its country, or global.", "D5"),
        ],
        width, cols=2,
    )
    b.save(OUT / "settings-sites.svg")
    return b


if __name__ == "__main__":
    built = {
        "tile-menu": board_tile(),
        "dialog-warmup": board_dialog(),
        "panel-progress": board_panel(),
        "settings-sites": board_settings(),
    }
    if len(sys.argv) > 1:
        for name, board in built.items():
            render(OUT / f"{name}.svg", Path(sys.argv[1]) / f"{name}.png", board.w, board.h)
