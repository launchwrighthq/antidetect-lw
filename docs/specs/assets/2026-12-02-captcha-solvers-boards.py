"""Design boards for the captcha solvers spec (2026-12-02-captcha-solvers.md, sections 2.2, 2.4, 2.10).

Colours come from app/ui/src/styles/tokens.css, sizes from ui/kit.css and styles.css, icons from
app/ui/src/ui/icons.tsx, the sidebar from app/Sidebar.tsx. Run:
python3 docs/specs/assets/2026-12-02-captcha-solvers-boards.py [<png folder>]
It writes the SVGs, and with a folder it renders each board to PNG there for the visual check.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / ".claude/skills/lw-spec-mockup"))

from boards import BOARD_MUTED, GUTTER, ICON_LOADERS, Board, render  # noqa: E402
from boards import tokens as load_tokens  # noqa: E402

OUT = Path(__file__).resolve().parent / "2026-12-02-captcha-solvers"
UI = ROOT / "app/ui/src"
T = load_tokens(str(UI / "styles/tokens.css"), "light")
MONO = "IBM Plex Mono, monospace"

WIN_W = 1440
RAIL = 232
PAGE_GUTTER = 32
# Profile colours are profile data, as on the tiles of the Today capture.
PROFILE_COLORS = {"profile-a": "#2563eb", "profile-e": "#16a34a"}


def _advance(c: str) -> float:
    """The advance of one IBM Plex Sans glyph in em, by glyph class, checked against renders."""
    if c in " .,:;'()|":
        return 0.26
    if c in "ijlI!":
        return 0.27
    if c in "ftr":
        return 0.36
    if c in "mwMW":
        return 0.82
    if c.isdigit() or c == "$":
        return 0.58
    if c.isupper():
        return 0.64
    return 0.54


def text_width(s: str, size: float, weight: int = 400) -> float:
    """The width of IBM Plex Sans. The library estimate runs wide on Plex."""
    return sum(_advance(c) for c in s) * size * {400: 1.0, 500: 1.03, 600: 1.06}[weight]


def app_icon(source: Path, name: str) -> tuple[str, str, bool]:
    """One entry of the PATHS table of icons.tsx as SVG nodes on its 16-unit grid."""
    table = source.read_text()
    found = re.search(rf"^  {name}: (.*?)(?=^  \w+: |^\}} satisfies|^\}};)", table, re.S | re.M)
    if not found:
        raise KeyError(f"no icon {name!r} in {source}")
    jsx = found.group(1).replace("{...FILL}", 'fill="currentColor" stroke="none"')
    jsx = jsx.replace("strokeWidth=", "stroke-width=")
    tags = re.findall(r"</?(?:g|path|circle|rect)\b[^>]*>", jsx)
    return "".join(tags), "0 0 16 16", False


ICON_LOADERS["app-tsx"] = app_icon


def new_board(w: float, h: float, head: str, sub: str) -> Board:
    b = Board(w, h, icons=str(UI / "ui/icons.tsx"), icon_source="app-tsx")
    plex = b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-400.woff2", "400")
    b.font = f"{plex}, system-ui, sans-serif"
    b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-500.woff2", "500")
    b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-600.woff2", "600")
    b.embed_font("IBM Plex Mono", UI / "fonts/ibm-plex-mono-latin-400.woff2", "400")
    b.title(head, sub)
    return b


def column_head(b: Board, x: float, y: float, text: str) -> None:
    b.text(x, y, text.upper(), 12, BOARD_MUTED, 700)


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


def button_width(label: str, icon: str | None = None, small: bool = True) -> float:
    pad = 10 if small else 12
    return pad + (16 + 6 if icon else 0) + text_width(label, 13, 500) + pad


def button(b, x, y, label, icon=None, kind="secondary", small=True, disabled=False) -> float:
    """A kit button. Gives its width."""
    h = 28 if small else 32
    pad = 10 if small else 12
    w = button_width(label, icon, small)
    fill, ink, line = {
        "secondary": (T["surface"], T["ink"], T["line-strong"]),
        "primary": (T["accent"], T["on-accent"], T["accent"]),
        "danger": (T["surface"], T["danger"], T["line-strong"]),
    }[kind]
    b.add('<g opacity="0.4">' if disabled else "<g>")
    b.rect(x, y, w, h, fill, r=6, stroke=line)
    tx = x + pad
    if icon:
        b.icon(icon, tx, y + (h - 16) / 2, 16, ink, sw=1.5)
        tx += 22
    b.text(tx, y + h / 2 + 4.5, label, 13, ink, 500)
    b.add("</g>")
    return w


def icon_button(b, x, y, icon, rotate=False, disabled=False) -> None:
    """A quiet 28 px icon button. `rotate` turns the chevron up."""
    b.add('<g opacity="0.4">' if disabled else "<g>")
    b.rect(x, y, 28, 28, T["surface"], r=6, stroke=T["line"])
    if rotate:
        b.add(f'<g transform="rotate(180 {x + 14} {y + 14})">')
    b.icon(icon, x + 6, y + 6, 16, T["ink-2"], sw=1.5)
    if rotate:
        b.add("</g>")
    b.add("</g>")


def grip(b, x, y) -> None:
    """The drag handle: two columns of three dots. A new piece: the kit has no reorder control."""
    for col in range(2):
        for row in range(3):
            b.circle(x + 2 + col * 6, y + 2 + row * 6, 1.6, T["ink-3"])


def switch(b, x, y, on: bool, disabled: bool = False) -> None:
    """The kit switch: 32 by 18."""
    b.add('<g opacity="0.4">' if disabled else "<g>")
    b.rect(x, y, 32, 18, T["accent"] if on else T["line-strong"], r=9)
    b.circle(x + (23 if on else 9), y + 9, 7, T["surface"])
    b.add("</g>")


def number_input(b, x, y, value: str, unit: str = "", w: float = 88, placeholder: str = "") -> float:
    """A kit number input with its unit after it. An empty value shows the placeholder. Gives the right edge."""
    b.rect(x, y, w, 32, T["surface"], r=6, stroke=T["line-strong"])
    b.text(x + 10, y + 21, value or placeholder, 14, T["ink"] if value else T["ink-3"])
    if unit:
        b.text(x + w + 8, y + 20.5, unit, 13, T["ink-2"])
        return x + w + 8 + text_width(unit, 13)
    return x + w


def segmented(b, x, y, options: list[str], chosen: str) -> list[tuple[float, float]]:
    """The kit segmented control. Gives the box start and width of each segment."""
    widths = [text_width(o, 13, 500) + 24 for o in options]
    w = sum(widths) + 2 * (len(options) - 1) + 4
    b.rect(x, y, w, 32, T["sunken"], r=8, stroke=T["line"])
    sx = x + 2
    boxes = []
    for option, ow in zip(options, widths):
        if option == chosen:
            b.rect(sx, y + 2, ow, 28, T["surface"], r=6, stroke=T["line"])
        ink = T["ink"] if option == chosen else T["ink-2"]
        b.text(sx + ow / 2, y + 20.5, option, 13, ink, 500, anchor="middle")
        boxes.append((sx, ow))
        sx += ow + 2
    return boxes


def segmented_width(options: list[str]) -> float:
    return sum(text_width(o, 13, 500) + 24 for o in options) + 2 * (len(options) - 1) + 4


def setting_row(b, x, y, w, label, help_text, h=56, top=False, bottom=True) -> float:
    """A kit settings row: the label and its help on the left. Gives the row's middle y."""
    if top:
        b.line(x, y, x + w, y, T["line"])
    if bottom:
        b.line(x, y + h, x + w, y + h, T["line"])
    if help_text:
        b.text(x, y + h / 2 - 3, label, 14, T["ink"], 600)
        b.text(x, y + h / 2 + 15, help_text, 14, T["ink-2"])
    else:
        b.text(x, y + h / 2 + 5, label, 14, T["ink"], 600)
    return y + h / 2


# The app window: sidebar, page, status bar


def window(b: Board, x: float, y: float, h: float, active: str) -> dict[str, float]:
    """The app window of Sidebar.tsx with `active` lit. Gives the page box and the place rows."""
    b.rect(x, y, WIN_W, h, T["surface"], r=12, stroke=T["line"])
    b.clip(x, y, WIN_W, h, 12)
    b.rect(x, y, RAIL, h - 28, T["canvas"])
    b.line(x + RAIL, y, x + RAIL, y + h - 28, T["line"])
    b.image(UI / "brand/app-icon.png", x + 22, y + 16, 28, 28, r=6)
    b.text(x + 60, y + 35, "Antidetect LW", 14, T["ink"], 600)

    def place(cy: float, label: str, icon: str) -> None:
        lit = label == active
        if lit:
            b.rect(x + 12, cy - 18, RAIL - 24, 36, T["accent-wash"], r=6)
        b.icon(icon, x + 22, cy - 8, 16, T["accent"] if lit else T["ink-3"], sw=1.5)
        b.text(x + 48, cy + 5, label, 14, T["accent-ink"] if lit else T["ink-2"], 600 if lit else 400)

    def side_item(cy: float, label: str, count: str | None = None, icon: str | None = None,
                  accent: bool = False) -> None:
        tx = x + 47
        if icon:
            b.icon(icon, tx, cy - 8, 16, T["accent-ink"] if accent else T["ink-3"], sw=1.5)
            tx += 24
        b.text(tx, cy + 4.5, label, 13, T["accent-ink"] if accent else T["ink-2"], 500)
        if count is not None:
            cw = max(24, text_width(count, 12) + 12)
            b.rect(x + 208 - cw, cy - 9, cw, 18, T["hover"], r=9)
            b.text(x + 208 - cw / 2, cy + 4, count, 12, T["ink-2"], anchor="middle")

    rows: dict[str, float] = {}
    place(y + 82, "Profiles", "user")
    b.line(x + 30, y + 102, x + 30, y + 266, T["line"])
    side_item(y + 118, "All", "6")
    side_item(y + 149, "Running", "0")
    b.text(x + 47, y + 192, "GROUPS", 11, T["ink-3"], 600)
    side_item(y + 216, "New group", icon="plus", accent=True)
    side_item(y + 257, "Trash", "2", icon="trash")
    places = [("Devices", "laptop"), ("Proxy scripts", "code"), ("Extensions", "puzzle"),
              ("Solvers", "check"), ("Sync", "sync")]
    for i, (label, icon) in enumerate(places):
        cy = y + 302 + 38 * i
        place(cy, label, icon)
        rows[label] = cy
    place(y + h - 28 - 30, "Settings", "settings")

    sb = y + h - 28
    b.line(x, sb, x + WIN_W, sb, T["line"])
    b.icon("warn", x + 32, sb + 6, 16, T["caution"], sw=1.5)
    b.text(x + 54, sb + 18, "5", 12, T["ink-2"], 600)
    b.text(x + WIN_W - 32, sb + 18, "Engine Chrome/141.0.7390.54", 12, T["ink-3"], anchor="end")
    b.clip_end()
    rows["left"] = x + RAIL + PAGE_GUTTER
    rows["right"] = x + WIN_W - PAGE_GUTTER
    return rows


def card(b, left, right, y, h, title, note=None) -> float:
    """A settings card of settings.css. Gives the y where its rows start."""
    b.rect(left, y, right - left, h, T["surface"], r=12, stroke=T["line"])
    b.text(left + 24, y + 38, title, 16, T["ink"], 600)
    if note:
        b.text(left + 24, y + 64, note, 14, T["ink-2"])
        return y + 82
    return y + 58


# The Solvers page


SOLVERS = [
    ("Built-in", ["Turnstile", "Cloudflare challenge", "reCAPTCHA checkbox"], None, None, True),
    ("CapSolver", ["Turnstile", "reCAPTCHA v2", "Image text"], "Key set", "$10.00", True),
    ("Capzy", ["Turnstile", "reCAPTCHA v2", "Image text"], "Key set", "$5.00", True),
    ("2Captcha", ["Turnstile", "reCAPTCHA v2", "Arkose", "Image text"], "No key", None, True),
    ("Anti-Captcha", ["Turnstile", "reCAPTCHA v2", "Arkose", "Image text"], "No key", None, False),
]

KINDS_LEFT = [
    ("Turnstile", "Built-in and all four providers", True),
    ("Cloudflare challenge page", "Built-in. CapSolver and Capzy through the profile's proxy.", True),
    ("reCAPTCHA v2", "Built-in clicks the checkbox. All four providers.", True),
    ("Arkose", "2Captcha, Anti-Captcha", True),
    ("Image text captcha", "All four providers, on pages of a site recipe", True),
]
KINDS_RIGHT = [("hCaptcha", None, False), ("reCAPTCHA v3", None, False), ("AWS WAF", None, False),
               ("GeeTest", None, False), ("DataDome", None, False)]

TIMING_LEFT = [
    ("Attempts per solver", "1 to 5. Tries of one solver on one captcha.", "2", ""),
    ("Attempts per captcha", "1 to 10. Tries of the whole order.", "4", ""),
    ("Answer timeout", "30 to 300 s. Wait for a provider answer.", "120", "s"),
    ("Delay before solving", "0 to 30 s. A random wait before acting.", None, "s"),
]
TIMING_RIGHT = [
    ("Wait between attempts", "0 to 60 s. The pause after a failed attempt.", "3", "s"),
    ("Paid solves per day", "Empty for no limit, or 0 to 100000. 0 is off.", "", ""),
    ("Retry a failed page after", "1 to 120 min. After every attempt failed.", "10", "min"),
    ("Submit image captchas", "Click the form's button after the answer.", None, ""),
]

SITES = [("login.example.com", "28 Nov 2026"), ("pay.example.org", "1 Dec 2026")]

SOLVES = [
    ("14:32:08", "profile-a", "www.example.com", "Image text", "CapSolver", ("solved", "ok"), "11.4 s"),
    ("14:05:51", "profile-e", "chat.example.org", "hCaptcha", "None", ("no solver", "neutral"), "0.0 s"),
    ("13:48:17", "profile-a", "nowsecure.nl", "Turnstile", "Built-in", ("solved", "ok"), "3.1 s"),
    ("13:47:55", "profile-e", "www.google.com", "reCAPTCHA v2", "CapSolver", ("solved", "ok"), "38.2 s"),
    ("13:45:52", "profile-e", "www.google.com", "reCAPTCHA v2", "CapSolver", ("failed", "danger"), "120.0 s"),
    ("12:20:03", "profile-a", "shop.example.net", "Cloudflare challenge", "Built-in", ("solved", "ok"), "6.8 s"),
]


def solvers_page(b: Board, wx: float, wy: float, win_h: float) -> dict[str, tuple[float, float]]:
    """The whole Solvers page in a window. Gives the pin points by name."""
    rows = window(b, wx, wy, win_h, "Solvers")
    left, right = rows["left"], rows["right"]
    pins: dict[str, tuple[float, float]] = {"place": (wx + 200, rows["Solvers"])}
    gutter_l, gutter_r = left - 16, right + 16

    top = wy + 28
    b.text(left, top + 21, "Captcha solvers", 22, T["ink"], 600)
    today = "Today: 7 solved, 1 failed, 5 paid, about $0.01."
    b.text(left, top + 48, today, 14, T["ink-2"])
    pins["today"] = (left + text_width(today, 14) + 22, top + 43)
    switch(b, right - 32, top + 7, True)
    master = "Solve captchas automatically"
    b.text(right - 44, top + 20.5, master, 14, T["ink"], 600, anchor="end")
    pins["master"] = (gutter_r, top + 16)

    # Solver order
    y = top + 52 + 20
    row_h = 68
    proxy_h = 64
    h = 82 + row_h * len(SOLVERS) + proxy_h + 6
    ry = card(b, left, right, y, h, "Solver order",
              "Each captcha tries the solvers from the top. A solver without the kind, a key or quota is skipped.")
    ix, ir = left + 24, right - 24
    b.line(ix, ry, ir, ry, T["line"])
    for i, (name, kinds, key, balance, enabled) in enumerate(SOLVERS):
        r0 = ry + i * row_h
        if i < len(SOLVERS) - 1:
            b.line(ix, r0 + row_h, ir, r0 + row_h, T["line"])
        grip(b, ix, r0 + 28)
        icon_button(b, ix + 22, r0 + 20, "chevron", rotate=True, disabled=i == 0)
        icon_button(b, ix + 54, r0 + 20, "chevron", disabled=i == len(SOLVERS) - 1)
        b.text(ix + 100, r0 + 28, name, 14, T["ink"], 600)
        cx = ix + 100
        for kind in kinds:
            cx += chip(b, cx, r0 + 38, kind) + 6
        kx = ix + 520
        if key is None:
            b.text(kx, r0 + 39, "No key needed", 13, T["ink-3"])
            pins["builtin"] = (kx + text_width("No key needed", 13) + 22, r0 + 34)
        else:
            kw = chip(b, kx, r0 + 24, key, "ok" if key == "Key set" else "warn")
            if key == "Key set":
                pins["key"] = (kx + kw + 18, r0 + 34)
        bx = ix + 680
        if balance:
            b.spans(bx, r0 + 39, [("Balance ", 400, T["ink-2"]), (balance, 600, T["ink"])], 14)
            pins["balance"] = (bx + text_width("Balance " + balance, 14) + 24, r0 + 34)
        elif key == "No key":
            b.text(bx, r0 + 39, "Set a key to read the balance", 13, T["ink-3"])
        sx = ir - 32
        switch(b, sx, r0 + 25, enabled)
        tw = button_width("Test")
        tx = sx - 16 - tw
        button(b, tx, r0 + 20, "Test", disabled=key is None)
        kw2 = button_width("Set key")
        button(b, tx - 6 - kw2, r0 + 20, "Set key", disabled=key is None)
        if i == 0:
            pins["order"] = (gutter_l, r0 + 34)
        if not enabled:
            pins["disabled"] = (gutter_r, r0 + 34)
    py = ry + row_h * len(SOLVERS)
    mid = setting_row(b, ix, py, ir - ix, "Solve through the profile's proxy",
                      "A provider task carries the profile's proxy login and user agent.", proxy_h,
                      top=True, bottom=False)
    switch(b, ir - 32, mid - 9, True)
    pins["proxy"] = (gutter_r, mid)
    y += h + 20

    # Captcha types
    kind_h = 56
    h = 82 + kind_h * len(KINDS_LEFT) + 6
    ry = card(b, left, right, y, h, "Captcha types", "A type that is off is detected and logged, never solved.")
    pins["types"] = (gutter_l, y + 34)
    col_w = (ir - ix - 48) / 2
    for col, kinds in enumerate((KINDS_LEFT, KINDS_RIGHT)):
        cx = ix + col * (col_w + 48)
        for i, (name, solvers, on) in enumerate(kinds):
            r0 = ry + i * kind_h
            last = i == len(kinds) - 1
            setting_row(b, cx, r0, col_w, name, solvers or "Detected and logged.", kind_h,
                        top=i == 0, bottom=not last)
            switch(b, cx + col_w - 32, r0 + 19, on, disabled=not on)
            if not on:
                nw = text_width("No solver yet", 12, 500) + 26
                chip(b, cx + col_w - 32 - 12 - nw, r0 + 18, "No solver yet")
                if col == 1 and i == 0:
                    pins["nosolver"] = (cx + col_w - 32 - 12 - nw - 18, r0 + 28)
    y += h + 20

    # Attempts and timing
    t_h = 64
    h = 82 + t_h * len(TIMING_LEFT) + 6
    ry = card(b, left, right, y, h, "Attempts and timing",
              "Each value shows its range. The app refuses a value outside it.")
    pins["timing"] = (gutter_l, y + 34)
    for col, rows_ in enumerate((TIMING_LEFT, TIMING_RIGHT)):
        cx = ix + col * (col_w + 48)
        for i, (name, help_text, value, unit) in enumerate(rows_):
            r0 = ry + i * t_h
            mid = setting_row(b, cx, r0, col_w, name, help_text, t_h, top=i == 0,
                              bottom=i < len(rows_) - 1)
            cr = cx + col_w
            # Every input ends at one edge, and its unit sits in a fixed slot after it.
            slot = 36
            if name == "Submit image captchas":
                switch(b, cr - 32, mid - 9, True)
            elif name == "Delay before solving":
                x2 = cr - slot - 64
                number_input(b, x2, mid - 16, "4", "s", 64)
                b.text(x2 - 10, mid + 4.5, "to", 13, T["ink-2"], anchor="end")
                number_input(b, x2 - 10 - text_width("to", 13) - 10 - 64, mid - 16, "1.5", w=64)
            else:
                number_input(b, cr - slot - 88, mid - 16, value, unit, placeholder="No limit")
            if name == "Paid solves per day":
                pins["cap"] = (gutter_r, mid)
            if name == "Retry a failed page after":
                pins["retry"] = (gutter_r, mid)
    y += h + 20

    # Sites
    h = 82 + 56 + 32 + 44 * len(SITES) + 2 + 20
    ry = card(b, left, right, y, h, "Sites", "The watcher only logs a captcha on these sites. A site matches its subdomains.")
    pins["sites"] = (gutter_l, y + 34)
    mid = setting_row(b, ix, ry, ir - ix, "Never solve on these sites", "2 sites", 56, top=True, bottom=False)
    ew = button_width("Edit list")
    button(b, ir - ew, mid - 14, "Edit list")
    ty = ry + 56
    table_h = 32 + 44 * len(SITES)
    b.rect(ix, ty, ir - ix, table_h, T["surface"], r=8, stroke=T["line"])
    b.clip(ix, ty, ir - ix, table_h, 8)
    b.rect(ix, ty, ir - ix, 32, T["sunken"])
    b.clip_end()
    b.line(ix, ty + 32, ir, ty + 32, T["line"])
    b.text(ix + 12, ty + 20, "Site", 12, T["ink-2"], 500)
    b.text(ix + 420, ty + 20, "Added", 12, T["ink-2"], 500)
    for i, (host, added) in enumerate(SITES):
        r0 = ty + 32 + 44 * i
        if i < len(SITES) - 1:
            b.line(ix, r0 + 44, ir, r0 + 44, T["line"])
        b.text(ix + 12, r0 + 27, host, 13, T["ink"], font=MONO)
        b.text(ix + 420, r0 + 27, added, 12, T["ink-2"])
        rw = button_width("Remove")
        button(b, ir - 12 - rw, r0 + 8, "Remove", kind="danger")
    y += h + 20

    # Recent solves
    h = 82 + 32 + 44 * len(SOLVES) + 2 + 20
    ry = card(b, left, right, y, h, "Recent solves",
              "The last 50 attempts on this computer. Rows older than 30 days are deleted.")
    pins["recent"] = (gutter_l, y + 34)
    table_h = 32 + 44 * len(SOLVES)
    b.rect(ix, ry, ir - ix, table_h, T["surface"], r=8, stroke=T["line"])
    b.clip(ix, ry, ir - ix, table_h, 8)
    b.rect(ix, ry, ir - ix, 32, T["sunken"])
    b.clip_end()
    b.line(ix, ry + 32, ir, ry + 32, T["line"])
    cols = [("Time", 12), ("Profile", 120), ("Site", 260), ("Captcha", 480), ("Solver", 680),
            ("Outcome", 820)]
    for label, off in cols:
        b.text(ix + off, ry + 20, label, 12, T["ink-2"], 500)
    b.text(ir - 12, ry + 20, "Duration", 12, T["ink-2"], 500, anchor="end")
    for i, (at, profile, host, kind, solver, outcome, took) in enumerate(SOLVES):
        r0 = ry + 32 + 44 * i
        if i < len(SOLVES) - 1:
            b.line(ix, r0 + 44, ir, r0 + 44, T["line"])
        b.text(ix + 12, r0 + 27, at, 13, T["ink-2"], font=MONO)
        b.circle(ix + 128, r0 + 22, 4, PROFILE_COLORS[profile])
        b.text(ix + 140, r0 + 27, profile, 14, T["ink"], 500)
        b.text(ix + 260, r0 + 27, host, 13, T["ink"], font=MONO)
        b.text(ix + 480, r0 + 27, kind, 14, T["ink"])
        b.text(ix + 680, r0 + 27, solver, 14, T["ink-3"] if solver == "None" else T["ink"])
        chip(b, ix + 820, r0 + 12, *outcome)
        b.text(ir - 12, r0 + 27, took, 13, T["ink-2"], anchor="end")
        if outcome[0] == "failed":
            pins["failed"] = (gutter_r, r0 + 22)
    y += h
    pins["bottom"] = (0, y)
    return pins


DESKTOP_LEGEND = [
    (1, "Solvers place", "A new sidebar place between Extensions and Sync, with the check icon.", "R1"),
    (2, "Master switch", "On after install. Off stops every watcher of a profile that uses the app setting.", "D1"),
    (3, "Today line", "Solved, failed, paid and the estimated cost. With a cap, paid reads 5 paid of 100.", "D10"),
    (4, "Solver order", "Drag a row, or move it with the up and down buttons for the keyboard.", "D3"),
    (5, "Built-in solver", "Turnstile, the Cloudflare challenge page and the reCAPTCHA checkbox. No key, no cost.", "D4"),
    (6, "Key state", "Set key writes the key only. The page never reads it back.", "D8"),
    (7, "Balance and Test", "Test reads the balance, or shows the provider's error code.", "D10"),
    (8, "Enabled switch", "A solver that is off stays in the order and is skipped.", "D3"),
    (9, "Profile's proxy", "On: a provider solves from the profile's exit IP. Off: proxyless tasks only.", "D5"),
    (10, "Captcha types", "One switch per kind of 2.4, with the solvers that cover it.", "D7"),
    (11, "No solver yet", "An unsupported kind is detected and logged as no-solver.", "D7"),
    (12, "Ranges", "Every value shows its range from 2.2. The route refuses others.", "R3"),
    (13, "Daily cap", "Empty by default: no limit. A cap stops paid solves until local midnight.", "D10"),
    (14, "Retry pause", "After every attempt fails, the page waits this long.", "D14"),
    (15, "Sites", "Hosts the watcher only logs. Edit list opens the site list editor.", "R1"),
    (16, "Recent solves", "The last 50 rows of solver_events, with outcome and duration.", "D10"),
    (17, "Failed attempt", "Attempt 1 timed out after 120 s. Attempt 2 of the same captcha solved it.", "D10"),
]


def board_desktop() -> Board:
    wx, wy = GUTTER, 130
    probe = Board(10, 10, icons=str(UI / "ui/icons.tsx"), icon_source="app-tsx")
    page_h = solvers_page(probe, wx, wy, 4000)["bottom"][1] - wy
    win_h = page_h + 48 + 28
    legend_h = 86 * ((len(DESKTOP_LEGEND) + 2) // 3)
    b = new_board(WIN_W + 2 * GUTTER, wy + win_h + 60 + legend_h, "Solvers tab",
                  "The whole page, scrolled open. Solving is on. CapSolver and Capzy have keys, 2Captcha and Anti-Captcha have none.")
    column_head(b, wx, wy - 16, "Target")
    pins = solvers_page(b, wx, wy, win_h)
    order = ["place", "master", "today", "order", "builtin", "key", "balance", "disabled", "proxy", "types",
             "nosolver", "timing", "cap", "retry", "sites", "recent", "failed"]
    for n, name in enumerate(order, 1):
        b.pin(*pins[name], n)
    b.legend(GUTTER, wy + win_h + 48, DESKTOP_LEGEND, WIN_W, cols=3)
    b.save(OUT / "desktop-solvers.svg")
    return b


# The Set key dialog


def board_dialog() -> Board:
    wx, wy = GUTTER, 130
    win_h = 900
    b = new_board(WIN_W + 2 * GUTTER, wy + win_h + 60 + 86, "Set key dialog",
                  "Set key on the CapSolver row. One password field. The old key never shows.")
    column_head(b, wx, wy - 16, "Target")
    b.clip(wx, wy, WIN_W, win_h, 12)
    solvers_page(b, wx, wy, win_h)
    b.clip_end()
    b.rect(wx, wy, WIN_W, win_h, T["scrim"], r=12)

    dw, dh = 480, 232
    dx, dy = wx + (WIN_W - dw) / 2, wy + (win_h - dh) / 2 - 40
    b.rect(dx, dy + 8, dw, dh, "#000000", r=12, opacity=0.08)
    b.rect(dx, dy, dw, dh, T["surface"], r=12, stroke=T["line"])
    b.text(dx + 24, dy + 36, "Set key for CapSolver", 16, T["ink"], 600)
    b.icon("close", dx + dw - 16 - 24, dy + 20, 16, T["ink-2"], sw=1.5)
    fx, fw = dx + 24, dw - 48
    b.text(fx, dy + 76, "API key", 13, T["ink-2"], 500)
    fy = dy + 86
    b.rect(fx, fy, fw, 32, T["surface"], r=6, stroke=T["accent"], sw=2)
    for i in range(18):
        b.circle(fx + 14 + i * 10, fy + 16, 3, T["ink"])
    b.line(fx + 14 + 18 * 10, fy + 8, fx + 14 + 18 * 10, fy + 24, T["ink"])
    hint = "The key is stored on this computer and never shown again."
    b.text(fx, fy + 52, hint, 12, T["ink-3"])
    foot = dy + dh - 60
    b.line(dx, foot, dx + dw, foot, T["line"])
    sw_ = button_width("Save", small=False)
    cw = button_width("Cancel", small=False)
    sx = dx + dw - 24 - sw_
    button(b, sx, foot + 14, "Save", kind="primary", small=False)
    button(b, sx - 8 - cw, foot + 14, "Cancel", small=False)

    # Inside the dialog: the scrim around it holds row text.
    b.pin(fx + fw - 10, dy + 71, 1)
    b.pin(fx + text_width(hint, 12) + 22, fy + 48, 2)
    b.pin(sx - 8 - cw - 22, foot + 30, 3)
    b.legend(
        GUTTER, wy + win_h + 48,
        [
            (1, "Password field", "Empty on open, even when a key is set. Paste replaces the old key.", "D8"),
            (2, "Key hint", "Saved in the secret store as solver-key/capsolver. Listed only as set.", "D8"),
            (3, "Save", "Saves through the secret route. The row then shows Key set.", "R1"),
        ],
        WIN_W, cols=3,
    )
    b.save(OUT / "dialog-set-key.svg")
    return b


# The profile editor: Automation group


CAPTCHA_OPTIONS = ["Use app setting (On)", "On", "Off"]


def board_editor() -> Board:
    wx, wy = GUTTER, 130
    win_h = 860
    b = new_board(WIN_W + 2 * GUTTER, wy + win_h + 210 + 86, "Profile editor: Captcha solving",
                  "The Automation group gains one row. The profile follows the app setting by default.")
    column_head(b, wx, wy - 16, "Target")
    rows = window(b, wx, wy, win_h, "Profiles")
    left = rows["left"]
    top = wy + 28
    b.circle(left + 24, top + 24, 24, PROFILE_COLORS["profile-a"])
    b.text(left + 24, top + 30.5, "PA", 18, T["on-accent"], 600, anchor="middle")
    b.text(left + 62, top + 21, "profile-a", 22, T["ink"], 600)
    b.text(left + 62, top + 45, "Edit profile", 14, T["ink-2"])
    head_right = left + 200 + 40 + 760
    sw_ = button_width("Save", small=False)
    button(b, head_right - sw_, top, "Save", kind="primary", small=False)
    cw = button_width("Cancel", small=False)
    button(b, head_right - sw_ - 8 - cw, top, "Cancel", small=False)

    shell = top + 48 + 28
    nav = ["Identity", "Device & platform", "Proxy", "Automation", "Extensions", "Cookies", "Self-test"]
    for i, item in enumerate(nav):
        ny = shell + 34 * i
        if item == "Automation":
            b.rect(left, ny, 200, 32, T["accent-wash"], r=6)
        b.text(left + 10, ny + 20.5, item, 13, T["accent-ink"] if item == "Automation" else T["ink-2"], 500)

    bx, bw = left + 240, 760
    y = shell

    def section_head(y: float, title: str, note: str | None = None) -> float:
        b.text(bx, y + 18, title, 16, T["ink"], 600)
        if note:
            b.text(bx, y + 46, note, 14, T["ink-2"])
            return y + 24 + 4 + 20 + 16
        return y + 24 + 16

    y = section_head(y, "Agent control")
    b.line(bx, y, bx + bw, y, T["line"])
    b.text(bx, y + 25, "Allow agents to drive this profile", 14, T["ink"], 600)
    b.spans(bx, y + 43, [("Endpoint ", 400, T["ink-2"])], 14)
    b.text(bx + text_width("Endpoint ", 14), y + 43, "127.0.0.1:8787/mcp", 13, T["ink"], font=MONO)
    b.line(bx, y + 56, bx + bw, y + 56, T["line"])
    switch(b, bx + bw - 32, y + 19, True)
    y += 56 + 36

    y = section_head(y, "Connectors")
    connectors = [("Playwright MCP", "Standard browser tools with human-like input.", True),
                  ("Google MCP", "The Google browser MCP.", False),
                  ("Custom HTTP API", "REST calls to the local endpoint.", False)]
    for i, (name, hint, on) in enumerate(connectors):
        mid = setting_row(b, bx, y, bw, name, hint, 56, top=i == 0)
        switch(b, bx + bw - 32, mid - 9, on)
        y += 56
    y += 36

    y = section_head(y, "Captchas")
    mid = setting_row(b, bx, y, bw, "Captcha solving", "Solves with the order of the Solvers tab.", 56, top=True)
    seg_w = segmented_width(CAPTCHA_OPTIONS)
    boxes = segmented(b, bx + bw - seg_w, mid - 16, CAPTCHA_OPTIONS, CAPTCHA_OPTIONS[0])
    pin_row = mid
    first_box = boxes[0]
    y += 56 + 36

    y = section_head(y, "Playwright and Puppeteer",
                     "Scripts connect over the Chrome DevTools Protocol (CDP). Connect snippets:")
    note_end = bx + text_width("Scripts connect over the Chrome DevTools Protocol (CDP). Connect snippets:", 14) + 6
    b.text(note_end, y - 16 - 4 + 2, "Playwright and Puppeteer access", 14, T["accent-ink"], 500)
    mid = setting_row(b, bx, y, bw, "Open a CDP endpoint at launch",
                      "Off: a launch opens no endpoint and the browser runs no CDP.", 56, top=True)
    switch(b, bx + bw - 32, mid - 9, False)

    b.pin(bx + bw + 28, pin_row, 1)
    b.pin(first_box[0] + first_box[1] / 2, pin_row - 34, 2)

    # The other two states of the row, below the window
    sy = wy + win_h + 56
    column_head(b, wx, sy, "Other states of the row")
    states = [("App setting off", "Use app setting (Off)", ["Use app setting (Off)", "On", "Off"]),
              ("Profile set to Off", "Off", CAPTCHA_OPTIONS)]
    sx = wx
    for label, chosen, options in states:
        w = 680
        b.rect(sx, sy + 16, w, 96, T["surface"], r=12, stroke=T["line"])
        b.text(sx + 24, sy + 48, label, 13, BOARD_MUTED, 600)
        b.text(sx + 24, sy + 82, "Captcha solving", 14, T["ink"], 600)
        sgw = segmented_width(options)
        segmented(b, sx + w - 24 - sgw, sy + 62, options, chosen)
        sx += w + 32
    b.pin(wx + 2 * 680 + 32 - 12, sy + 16, 3)

    b.legend(
        GUTTER, wy + win_h + 200,
        [
            (1, "Captcha solving", "Use app setting, On or Off. Saved as solver_mode: inherit, on, off.", "R2"),
            (2, "App value in brackets", "Use app setting shows what the master switch says now.", "D1"),
            (3, "Off wins", "Off stops this profile's watcher even with the master switch on.", "D1"),
        ],
        WIN_W, cols=3,
    )
    b.save(OUT / "editor-captcha-row.svg")
    return b


if __name__ == "__main__":
    built = {
        "desktop-solvers": board_desktop(),
        "dialog-set-key": board_dialog(),
        "editor-captcha-row": board_editor(),
    }
    if len(sys.argv) > 1:
        for name, board in built.items():
            render(OUT / f"{name}.svg", Path(sys.argv[1]) / f"{name}.png", board.w, board.h)
