"""Design boards for the Antidetect LW final app spec (2026-11-19-antidetect-app.md).

Colours come from the app's token file, app/ui/src/styles/tokens.css (the light theme on :root).
Run: python3 docs/specs/assets/2026-11-19-antidetect-app-boards.py [--render]
--render also writes PNGs to the scratchpad for a visual check; it needs google-chrome on PATH.
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / ".claude/skills/lw-spec-mockup"))

from boards import GUTTER, Board, render, text_width  # noqa: E402
from boards import tokens as load_tokens  # noqa: E402

OUT = Path(__file__).resolve().parent / "2026-11-19-antidetect-app"
STYLES = str(ROOT / "app/ui/src/styles/tokens.css")
T = load_tokens(STYLES, "light")

WIN_X, WIN_Y, WIN_W = GUTTER, 96, 1440
ROLES = {
    "muted": "ink-3",
    "control": "sunken",
    "success": "accent",
}

MONO = "ui-monospace, 'SF Mono', Menlo, monospace"


# ---- shared pieces -------------------------------------------------------------------------


def window(b: Board, h: int) -> float:
    """The app window. Gives the y of the content under the 56px top bar."""
    b.rect(WIN_X, WIN_Y, WIN_W, h, T["canvas"], r=12, stroke=T["line"])
    return WIN_Y


def btn(b, x, y, label, kind="secondary", h=34, size=13, icon=None):
    """A button. Pass x<0 to anchor the right edge at -x. Gives its width."""
    pad = 14
    w = text_width(label, size, 600) + pad * 2 + (18 if icon else 0)
    if x < 0:
        x = -x - w
    fill, ink, stroke = {
        "primary": (T["accent"], T["on-accent"], None),
        "secondary": (T["hover"], T["ink"], T["line-strong"]),
        "ghost": ("none", T["ink-2"], None),
    }[kind]
    b.rect(x, y, w, h, fill, r=7, stroke=stroke)
    tx = x + pad
    if icon == "plus":
        cx, cy = tx + 5, y + h / 2
        b.line(cx - 5, cy, cx + 5, cy, ink, 2)
        b.line(cx, cy - 5, cx, cy + 5, ink, 2)
        tx += 18
    b.text(tx, y + h / 2 + 4.5, label, size, ink, 600)
    return w


def topbar(b, top, active):
    """Brand, tabs and the right actions. Gives the content y under it."""
    x, y, w = WIN_X, top, WIN_W
    b.rect(x, y, w, 56, T["sunken"], r=12)
    b.rect(x, y + 44, w, 12, T["sunken"])
    b.line(x, y + 56, x + w, y + 56, T["line"])
    # brand mark
    b.rect(x + 20, y + 19, 18, 18, T["accent"], r=5)
    b.rect(x + 25, y + 24, 8, 8, T["canvas"], r=2)
    b.text(x + 48, y + 34, "Antidetect LW", 15, T["ink"], 650)
    sx = x + 196
    for name in ("Profiles", "Devices", "Settings"):
        tw = text_width(name, 13, 600) + 24
        on = name == active
        if on:
            b.rect(sx, y + 14, tw, 28, T["hover"], r=6)
        b.text(sx + 12, y + 32, name, 13, T["ink"] if on else T["ink-2"], 600 if on else 500)
        sx += tw + 4
    rx = x + w - 16
    bw = btn(b, -rx, y + 11, "New profile", "primary", icon="plus")
    bw += 8 + btn(b, -(rx - bw - 8), y + 11, "Import", "secondary")
    # settings gear placeholder
    gx = rx - bw - 8 - 30
    b.circle(gx + 14, y + 28, 11, "none", stroke=T["line-strong"], sw=1.5)
    b.circle(gx + 14, y + 28, 4, T["ink-2"])
    return y + 56


def tag(b, x, y, label, tone="neutral", size=11.5):
    """A status tag with a dot. Gives its width."""
    ink, wash = {
        "neutral": (T["ink-2"], T["hover"]),
        "ok": (T["accent"], None),
        "run": (T["accent"], None),
        "warn": (T["warn"], None),
        "danger": (T["danger"], None),
        "info": (T["accent-ink"], None),
    }[tone]
    w = text_width(label, size, 600) + 26
    b.rect(x, y, w, 20, T["hover"], r=10)
    b.circle(x + 10, y + 10, 3, ink)
    b.text(x + 18, y + 14, label, size, ink, 600)
    return w


def device_glyph(b, x, y, kind, color):
    """A small monitor or phone mark, 24x24 box at x,y."""
    if kind == "phone":
        b.rect(x + 6, y + 1, 12, 22, "none", r=3, stroke=color, sw=1.8)
        b.line(x + 10, y + 20, x + 14, y + 20, color, 1.8)
    else:  # monitor
        b.rect(x + 1, y + 2, 22, 15, "none", r=2, stroke=color, sw=1.8)
        b.line(x + 8, y + 21, x + 16, y + 21, color, 1.8)
        b.line(x + 12, y + 17, x + 12, y + 21, color, 1.8)


def field(b, x, y, w, value, label=None, h=36, mono=False, placeholder=False, chevron=False):
    """A labelled input. Gives y under it."""
    if label:
        b.text(x, y + 10, label.upper(), 10.5, T["ink-2"], 600)
        y += 18
    b.rect(x, y, w, h, T["sunken"], r=6, stroke=T["line-strong"])
    ink = T["ink-3"] if placeholder else T["ink"]
    b.text(x + 12, y + h / 2 + 4.5, value, 13, ink, 500, font=MONO if mono else None, max_w=w - 40)
    if chevron:
        cx = x + w - 16
        b.path(f"M{cx-4} {y+h/2-2} L{cx} {y+h/2+2} L{cx+4} {y+h/2-2}", stroke=T["ink-2"], sw=1.6)
    return y + h


def toggle(b, x, y, on):
    track = T["accent"] if on else T["hover"]
    b.rect(x, y, 40, 23, track, r=12, stroke=None if on else T["line-strong"])
    b.circle(x + (28 if on else 12), y + 11.5, 8.5, T["on-accent"] if on else T["surface"])


def card(b, x, y, w, h, title=None):
    b.rect(x, y, w, h, T["surface"], r=8, stroke=T["line"])
    if title:
        b.text(x + 16, y + 26, title, 13.5, T["ink"], 650)
    return x + 16, y + (44 if title else 16)


def segmented(b, x, y, options, active, w_each=96, h=34):
    b.rect(x, y, w_each * len(options), h, T["sunken"], r=7, stroke=T["line-strong"])
    for i, op in enumerate(options):
        ox = x + i * w_each
        on = op == active
        if on:
            b.rect(ox + 3, y + 3, w_each - 6, h - 6, T["accent"], r=5)
        b.text(ox + w_each / 2, y + h / 2 + 4.5, op, 13, T["on-accent"] if on else T["ink-2"],
               600, "middle")
    return x + w_each * len(options)


# ---- board 1: home, the tile grid ----------------------------------------------------------


def board_home():
    b = Board(WIN_W + 2 * GUTTER, 96 + 900 + 150, bg="#eef1f4", roles=ROLES)
    b.title("Home: the profile tiles", "The default screen. A tile per profile, its live status on it.")
    top = window(b, 900)
    cy = topbar(b, top, "Profiles")

    # group rail
    rx, rw = WIN_X, 224
    b.rect(rx, cy, rw, 900 - 56, T["surface"])
    b.line(rx + rw, cy, rx + rw, WIN_Y + 900, T["line"])
    groups = [("All", "42", True), ("Running", "3", False)]
    gy = cy + 16
    for name, count, on in groups:
        if on:
            b.rect(rx + 8, gy, rw - 16, 30, T["hover"], r=6)
            b.rect(rx + 8, gy, 2, 30, T["accent"])
        b.text(rx + 20, gy + 20, name, 13, T["ink"] if on else T["ink-2"], 600 if on else 500)
        b.text(rx + rw - 20, gy + 20, count, 11, T["ink-3"], anchor="end", font=MONO)
        gy += 34
    b.text(rx + 20, gy + 22, "GROUPS", 10.5, T["ink-3"], 700)
    gy += 34
    for name, count in [("Shoppers", "12"), ("Warmup", "8"), ("Demo UK", "6"), ("Retired", "4")]:
        b.text(rx + 20, gy + 20, name, 13, T["ink-2"], 500)
        b.text(rx + rw - 20, gy + 20, count, 11, T["ink-3"], anchor="end", font=MONO)
        gy += 32
    b.text(rx + 20, gy + 22, "+ New group", 12.5, T["accent"], 600)
    # rail footer: background app status
    fy = WIN_Y + 900 - 56
    b.line(rx + 12, fy, rx + rw - 12, fy, T["line"])
    b.circle(rx + 22, fy + 28, 4, T["accent"])
    b.text(rx + 34, fy + 32, "Core running", 12.5, T["ink"], 600)
    b.text(rx + 34, fy + 50, "MCP on 127.0.0.1:7070", 11, T["ink-3"], font=MONO)

    # main toolbar
    mx = rx + rw
    mw = WIN_W - rw
    tbx, tby = mx + 20, cy + 16
    b.rect(tbx, tby, 320, 34, T["sunken"], r=6, stroke=T["line-strong"])
    b.circle(tbx + 16, tby + 17, 5, "none", stroke=T["ink-2"], sw=1.6)
    b.line(tbx + 20, tby + 21, tbx + 24, tby + 25, T["ink-2"], 1.6)
    b.text(tbx + 32, tby + 22, "Search profiles", 13, T["ink-3"], 500)
    btn(b, tbx + 336, tby, "Status: All", "secondary", icon=None)
    btn(b, tbx + 336 + text_width("Status: All", 13, 600) + 28 + 8, tby, "Sort: Recent", "secondary")
    b.text(mx + mw - 20, tby + 22, "42 profiles", 12, T["ink-2"], anchor="end", font=MONO)

    # tile grid
    cols, gap = 4, 14
    gx0, gy0 = mx + 20, cy + 66
    tw = (mw - 40 - (cols - 1) * gap) / cols
    th = 160
    tiles = [
        ("Shopper-US-01", "monitor", "Windows 11 · Chrome 141", "US", "run", "42 ms", "98", "high"),
        ("Pixel-9-UK-03", "phone", "Android 15 · Chrome 141", "UK", "ok", "closed", "95", "high"),
        ("Mac-DE-02", "monitor", "macOS 15 · Chrome 141", "DE", "run", "88 ms", "92", "high"),
        ("Demo-BR-11", "monitor", "Windows 11 · Chrome 141", "BR", "danger", "proxy fail", "71", "medium"),
        ("Warmup-JP-05", "phone", "Android 15 · Chrome 141", "JP", "ok", "closed", "90", "high"),
        ("Shopper-US-02", "monitor", "Windows 11 · Chrome 141", "--", "warn", "no proxy", "--", "none"),
        ("Linux-FR-01", "monitor", "Ubuntu 24 · Chrome 141", "FR", "run", "61 ms", "88", "high"),
        ("Pixel-9-UK-04", "phone", "Android 15 · Chrome 141", "UK", "ok", "closed", "94", "high"),
    ]
    band_color = {"high": T["accent"], "medium": T["warn"], "low": T["danger"], "none": T["ink-3"]}
    for i, (name, kind, dev, cc, pstate, pnote, trust, band) in enumerate(tiles):
        tx = gx0 + (i % cols) * (tw + gap)
        ty = gy0 + (i // cols) * (th + gap)
        running = pstate == "run"
        b.rect(tx, ty, tw, th, T["surface"], r=9,
               stroke=T["accent"] if running else T["line"], sw=1.6 if running else 1)
        # header: device glyph + status pill
        device_glyph(b, tx + 14, ty + 14, kind, T["ink-2"])
        if running:
            tag(b, tx + tw - 14 - (text_width("running", 11.5, 600) + 26), ty + 15, "running", "run")
        else:
            tag(b, tx + tw - 14 - (text_width("idle", 11.5, 600) + 26), ty + 15, "idle", "neutral")
        # name + device
        b.text(tx + 14, ty + 64, name, 15, T["ink"], 650, max_w=tw - 28)
        b.text(tx + 14, ty + 84, dev, 11.5, T["ink-2"], font=MONO, max_w=tw - 28)
        # chips row: proxy + trust
        chy = ty + 100
        ptone = {"ok": "ok", "run": "ok", "warn": "warn", "danger": "danger"}[pstate]
        plabel = (cc + "  " + pnote) if cc != "--" else pnote
        pw = tag(b, tx + 14, chy, plabel, ptone)
        b.rect(tx + 14 + pw + 8, chy, text_width("trust " + trust, 11.5, 600) + 26, 20,
               T["hover"], r=10)
        b.circle(tx + 14 + pw + 8 + 10, chy + 10, 3, band_color[band])
        b.text(tx + 14 + pw + 8 + 18, chy + 14, "trust " + trust, 11.5, band_color[band], 600)
        # footer action
        b.line(tx + 14, ty + th - 42, tx + tw - 14, ty + th - 42, T["line"])
        if running:
            btn(b, tx + 14, ty + th - 34, "Stop", "secondary", h=26, size=12)
        else:
            btn(b, tx + 14, ty + th - 34, "Launch", "primary", h=26, size=12)
        b.text(tx + tw - 22, ty + th - 16, "···", 16, T["ink-2"], anchor="end")

    b.pin(gx0 + tw / 2, gy0 + 22, 1)
    b.pin(rx + rw - 26, fy + 32, 2)
    b.pin(gx0 + 2 * (tw + gap) + tw / 2, gy0 + (th + gap) + 22, 3)
    b.pin(gx0 + tw - 26, gy0 + 110, 4)
    b.legend(GUTTER, WIN_Y + 900 + 26, [
        (1, "Profile tile", "Name, device icon, OS and Chrome, all on one card.", "R20"),
        (2, "Background core", "The app runs in the background; the rail foots its status.", "R22"),
        (3, "Live status", "running or idle per profile, a green ring while running.", "R21"),
        (4, "Proxy and trust", "Exit country, latency or fault, and the last trust score.", "R23"),
    ], WIN_W, cols=4)
    b.save(OUT / "home-tiles.svg")
    return b


# ---- board 2: home empty ------------------------------------------------------------------


def board_empty():
    b = Board(WIN_W + 2 * GUTTER, 96 + 620 + 120, bg="#eef1f4", roles=ROLES)
    b.title("Home: first run", "No profiles yet. One clear way forward.")
    top = window(b, 620)
    cy = topbar(b, top, "Profiles")
    midx = WIN_X + WIN_W / 2
    midy = cy + (620 - 56) / 2 - 40
    b.rect(midx - 28, midy - 28, 56, 56, T["sunken"], r=14, stroke=T["line"])
    b.rect(midx - 12, midy - 11, 24, 20, "none", r=3, stroke=T["accent"], sw=2)
    b.line(midx - 5, midy + 15, midx + 5, midy + 15, T["accent"], 2)
    b.text(midx, midy + 70, "No profiles yet", 20, T["ink"], 700, "middle")
    b.text(midx, midy + 98, "Create a profile to bind a device and a proxy, then launch it.",
           13.5, T["ink-2"], anchor="middle")
    bw = text_width("New profile", 14, 600) + 46
    iw = text_width("Import profiles", 14, 600) + 28
    total = bw + 10 + iw
    btn(b, midx - total / 2, midy + 124, "New profile", "primary", h=40, size=14, icon="plus")
    btn(b, midx - total / 2 + bw + 10, midy + 124, "Import profiles", "secondary", h=40, size=14)
    b.pin(midx - total / 2 + bw + 10 + iw / 2, midy + 112, 1)
    b.legend(GUTTER, WIN_Y + 620 + 26, [
        (1, "One primary action", "The empty state offers New profile and Import, nothing else.", "R20"),
    ], WIN_W, cols=3)
    b.save(OUT / "home-empty.svg")
    return b


# ---- editor chrome ------------------------------------------------------------------------


def editor_shell(b, h, active_group, name="New profile"):
    top = window(b, h)
    cy = topbar(b, top, "Profiles")
    # header
    b.text(WIN_X + 24, cy + 38, name, 20, T["ink"], 700)
    btn(b, -(WIN_X + WIN_W - 24), cy + 20, "Save", "primary")
    btn(b, -(WIN_X + WIN_W - 24 - text_width("Save", 13, 600) - 28 - 8), cy + 20, "Cancel", "ghost")
    b.line(WIN_X, cy + 70, WIN_X + WIN_W, cy + 70, T["line"])
    # sub-nav
    nx, nw = WIN_X, 200
    ny = cy + 70
    b.rect(nx, ny, nw, h - (cy + 70 - WIN_Y), T["surface"])
    b.line(nx + nw, ny, nx + nw, WIN_Y + h, T["line"])
    groups = ["Identity", "Device & platform", "Proxy", "Automation", "Self-test"]
    iy = ny + 16
    for g in groups:
        on = g == active_group
        if on:
            b.rect(nx + 8, iy, nw - 16, 32, T["hover"], r=6)
            b.rect(nx + 8, iy, 2, 32, T["accent"])
        b.text(nx + 20, iy + 21, g, 13, T["ink"] if on else T["ink-2"], 600 if on else 500)
        iy += 36
    return cy, nx + nw, ny


# ---- board 3: editor, device & platform (options 1 and 2) ---------------------------------


def board_device():
    H = 1000
    b = Board(WIN_W + 2 * GUTTER, 96 + H + 170, bg="#eef1f4", roles=ROLES)
    b.title("Editor: device and platform", "Pick a class, a platform and a hardware preset. Google services default off.")
    cy, mx, my = editor_shell(b, H, "Device & platform")
    mw = WIN_W - 200
    px = mx + 24
    pw = mw - 48
    y = my + 16

    # identity + google services strip
    ix, iy = card(b, px, y, pw, 150, "Identity")
    half = (pw - 48) / 2
    field(b, ix, iy + 6, half, "Shopper-US-01", "Name")
    field(b, ix + half + 16, iy + 6, half, "Shoppers", "Group", chevron=True)
    # google services toggle (option 1)
    gy = iy + 72
    b.rect(ix, gy, pw - 32, 50, T["sunken"], r=6, stroke=T["line-strong"])
    b.text(ix + 14, gy + 22, "Google services", 13.5, T["ink"], 600)
    b.text(ix + 14, gy + 40, "Blocks Google search, sign-in, sync and telemetry.", 11.5, T["ink-2"])
    toggle(b, ix + pw - 32 - 14 - 40, gy + 13, False)
    b.text(ix + pw - 32 - 14 - 40 - 8, gy + 30, "Off", 12, T["ink-2"], anchor="end")
    y += 150 + 16

    # device & platform card
    dx, dy = card(b, px, y, pw, 470, "Device and platform")
    segmented(b, dx, dy + 4, ["Desktop", "Mobile"], "Desktop", w_each=120)
    b.text(dx + 260, dy + 26, "Platform", 10.5, T["ink-2"], 600)
    segmented(b, dx + 260, dy + 4, ["Windows", "macOS", "Linux"], "Windows", w_each=104)
    # preset gallery
    py = dy + 60
    b.text(dx, py + 6, "HARDWARE PRESET", 10.5, T["ink-2"], 700)
    presets = [
        ("Dell XPS 15", "monitor", "i7 · RTX 3050", "1920x1200", True),
        ("Surface Pro 11", "monitor", "SQ3 · Adreno", "2880x1920", False),
        ("Generic Win 11", "monitor", "i5 · UHD 770", "1920x1080", False),
        ("HP Spectre 14", "monitor", "i7 · Iris Xe", "2560x1600", False),
    ]
    cardw = (pw - 32 - 3 * 12) / 4
    for i, (nm, kind, cpu, res, sel) in enumerate(presets):
        cx = dx + i * (cardw + 12)
        cyy = py + 18
        b.rect(cx, cyy, cardw, 104, T["sunken"], r=7,
               stroke=T["accent"] if sel else T["line-strong"], sw=1.6 if sel else 1)
        device_glyph(b, cx + 14, cyy + 14, kind, T["accent"] if sel else T["ink-2"])
        if sel:
            b.circle(cx + cardw - 16, cyy + 16, 7, T["accent"])
            b.path(f"M{cx+cardw-19} {cyy+16} l2.5 2.5 l4 -5", stroke=T["on-accent"], sw=1.8)
        b.text(cx + 14, cyy + 58, nm, 12.5, T["ink"], 650, max_w=cardw - 28)
        b.text(cx + 14, cyy + 76, cpu, 11, T["ink-2"], font=MONO, max_w=cardw - 28)
        b.text(cx + 14, cyy + 92, res, 11, T["ink-3"], font=MONO, max_w=cardw - 28)
    # advanced
    ay = py + 18 + 104 + 22
    b.line(dx, ay, dx + pw - 32, ay, T["line"])
    b.text(dx, ay + 24, "Advanced", 13, T["ink"], 650)
    b.path(f"M{dx+78} {ay+20} l4 4 l4 -4", stroke=T["ink-2"], sw=1.6)
    adv = [
        ("CPU architecture", "x86-64", True),
        ("GPU", "ANGLE (NVIDIA RTX 3050)", False),
        ("CPU cores", "8", False),
        ("Device memory", "16 GB", False),
        ("Touch points", "0", False),
        ("Motion sensors", "Off", False),
    ]
    acols = 2
    acw = (pw - 32 - 16) / acols
    for i, (lab, val, seg) in enumerate(adv):
        ax = dx + (i % acols) * (acw + 16)
        ry = ay + 44 + (i // acols) * 48
        b.text(ax, ry + 10, lab.upper(), 10, T["ink-2"], 600)
        if seg:
            segmented(b, ax, ry + 16, ["x86-64", "ARM64"], "x86-64", w_each=92, h=30)
        else:
            field(b, ax, ry + 16, acw, val, h=30, mono=True,
                  chevron=lab in ("GPU", "Device memory", "Motion sensors"))

    b.pin(dx + 260 + 3 * 104 + 16, dy + 21, 5)
    b.pin(dx + 2 * (cardw + 12) + cardw / 2, py + 18 + 52, 6)
    b.pin(ix + pw - 32 - 130, gy + 25, 7)
    b.pin(dx + acw + 16 + acw - 22, ay + 44 + 6, 8)
    b.legend(GUTTER, WIN_Y + H + 26, [
        (5, "Class then platform", "Desktop or Mobile first, then its OS, which sets the rest.", "R24"),
        (6, "Hardware preset", "A real machine sets GPU, screen, cores and memory at once.", "R25"),
        (7, "Google services off", "Default off, per the product rule.", "R27"),
        (8, "Advanced override", "Every surface stays hand-editable, GPU and architecture included.", "R26"),
    ], WIN_W, cols=4)
    b.save(OUT / "editor-device.svg")
    return b


# ---- board 4: editor, proxy (option 3) ----------------------------------------------------


def board_proxy():
    H = 820
    b = Board(WIN_W + 2 * GUTTER, 96 + H + 150, bg="#eef1f4", roles=ROLES)
    b.title("Editor: proxy", "Any proxy type, a provider import, a country chooser and TOR.")
    cy, mx, my = editor_shell(b, H, "Proxy", name="Shopper-US-01")
    mw = WIN_W - 200
    px, pw = mx + 24, mw - 48
    y = my + 16

    cx0, cy0 = card(b, px, y, pw, 330, "Proxy")
    half = (pw - 48) / 2
    field(b, cx0, cy0 + 6, half, "SOCKS5", "Type", chevron=True)
    field(b, cx0 + half + 16, cy0 + 6, half, "Residential · IPRoyal", "Source", chevron=True)
    field(b, cx0, cy0 + 72, half, "geo.iproyal.com", "Host", mono=True)
    field(b, cx0 + half + 16, cy0 + 72, int(half / 2) - 8, "12321", "Port", mono=True)
    # country chooser
    field(b, cx0 + half + 16 + int(half / 2) + 8, cy0 + 72, int(half / 2) - 8, "United States", "Country", chevron=True)
    # TOR toggle + import
    ty = cy0 + 138
    b.rect(cx0, ty, pw - 32, 50, T["sunken"], r=6, stroke=T["line-strong"])
    b.text(cx0 + 14, ty + 22, "Route over TOR", 13.5, T["ink"], 600)
    b.text(cx0 + 14, ty + 40, "Send this profile through the TOR network instead of the proxy.", 11.5, T["ink-2"])
    toggle(b, cx0 + pw - 32 - 14 - 40, ty + 13, False)
    byy = ty + 66
    btn(b, cx0, byy, "Import from provider", "secondary")
    btn(b, cx0 + text_width("Import from provider", 13, 600) + 28 + 8, byy, "Check proxy", "primary")
    y += 330 + 16

    # check result
    rx0, ry0 = card(b, px, y, pw, 150, "Last check")
    b.rect(rx0, ry0 + 4, pw - 32, 96, T["sunken"], r=6, stroke=T["accent"])
    items = [("Exit IP", "203.0.113.x"), ("Country", "United States (US)"), ("Timezone", "America/New_York"),
             ("Clock match", "ok"), ("DNS", "at proxy"), ("WebRTC", "exit only")]
    for i, (k, v) in enumerate(items):
        ex = rx0 + 20 + (i % 3) * ((pw - 72) / 3)
        ey = ry0 + 32 + (i // 3) * 40
        b.text(ex, ey, k.upper(), 10, T["ink-3"], 600)
        tone = T["accent"] if v in ("ok", "at proxy", "exit only") else T["ink"]
        b.text(ex, ey + 20, v, 13, tone, 600, font=MONO)

    b.pin(cx0 + half + 16 + int(half / 2) + 8 + 70, cy0 + 60, 9)
    b.pin(cx0 + pw - 32 - 14 - 40 - 18, ty + 24, 10)
    b.pin(cx0 + (text_width("Import from provider", 13, 600) + 28) + 8
          + (text_width("Check proxy", 13, 600) + 28) + 22, byy + 17, 11)
    b.pin(rx0 + 52, ry0 + 90, 12)
    b.legend(GUTTER, WIN_Y + H + 26, [
        (9, "Country chooser", "Pick the exit country; the provider returns a matching endpoint.", "R28"),
        (10, "TOR option", "A yes/no flag routes the profile over TOR.", "R29"),
        (11, "Provider import", "Webshare, IPRoyal and DataImpulse import by API key.", "R30"),
        (12, "Leak-checked", "The check proves clock, DNS and WebRTC all follow the exit.", "R31"),
    ], WIN_W, cols=4)
    b.save(OUT / "editor-proxy.svg")
    return b


# ---- board 5: editor, automation (option 4) -----------------------------------------------


def board_auto():
    H = 760
    b = Board(WIN_W + 2 * GUTTER, 96 + H + 150, bg="#eef1f4", roles=ROLES)
    b.title("Editor: automation", "One local MCP endpoint. Standard and custom drivers connect to it.")
    cy, mx, my = editor_shell(b, H, "Automation", name="Shopper-US-01")
    mw = WIN_W - 200
    px, pw = mx + 24, mw - 48
    y = my + 16

    ex0, ey0 = card(b, px, y, pw, 120, "Agent control")
    b.rect(ex0, ey0 + 4, pw - 32, 50, T["sunken"], r=6, stroke=T["line-strong"])
    b.text(ex0 + 14, ey0 + 26, "Allow agents to drive this profile", 13.5, T["ink"], 600)
    b.text(ex0 + 14, ey0 + 44, "127.0.0.1:7070/mcp", 11.5, T["accent-ink"], font=MONO)
    toggle(b, ex0 + pw - 32 - 14 - 40, ey0 + 17, True)
    b.text(ex0 + pw - 32 - 14 - 40 - 8, ey0 + 34, "On", 12, T["accent"], 600, anchor="end")
    y += 120 + 16

    cx0, cyy = card(b, px, y, pw, 330, "Connectors")
    rows = [
        ("Playwright MCP", "Standard browser-automation tools, human-shaped input.", "Connected", "ok", True),
        ("Google MCP", "Google's browser MCP. Uses the project skill.", "Available", "info", False),
        ("Custom HTTP API", "Drive by REST calls to the local endpoint.", "Off", "neutral", False),
    ]
    ry = cyy + 6
    for nm, desc, state, tone, on in rows:
        b.rect(cx0, ry, pw - 32, 78, T["sunken"], r=7, stroke=T["line-strong"])
        b.rect(cx0 + 14, ry + 16, 34, 34, T["hover"], r=8)
        b.circle(cx0 + 31, ry + 33, 6, T["accent-ink"] if tone == "info" else T["accent"] if tone == "ok" else T["ink-2"])
        b.text(cx0 + 62, ry + 30, nm, 13.5, T["ink"], 650)
        b.text(cx0 + 62, ry + 50, desc, 11.5, T["ink-2"], max_w=pw - 32 - 62 - 150)
        tag(b, cx0 + pw - 32 - 120, ry + 14, state, tone)
        toggle(b, cx0 + pw - 32 - 54, ry + 44, on)
        ry += 78 + 10

    b.pin(ex0 + pw - 32 - 14 - 40 - 18, ey0 + 28, 13)
    b.pin(cx0 + 62 + text_width("Playwright MCP", 13.5, 650) + 24, cyy + 6 + 30, 14)
    b.pin(cx0 + pw - 32 - 120 - 18, cyy + 6 + 78 + 10 + 24, 15)
    b.legend(GUTTER, WIN_Y + H + 26, [
        (13, "One local endpoint", "A single MCP address an agent drives; off by default.", "R32"),
        (14, "Playwright MCP", "The standard driver, over the stealth input layer.", "R33"),
        (15, "Google MCP and custom", "Google's MCP and a plain HTTP API connect too.", "R34"),
    ], WIN_W, cols=3)
    b.save(OUT / "editor-auto.svg")
    return b


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    boards = {
        "home-tiles": board_home(),
        "home-empty": board_empty(),
        "editor-device": board_device(),
        "editor-proxy": board_proxy(),
        "editor-auto": board_auto(),
    }
    print("saved", len(boards), "boards to", OUT)
    if "--render" in sys.argv:
        import os
        scratch = Path(os.environ.get("SCRATCH", "/tmp"))
        for name, b in boards.items():
            png = scratch / f"ad-{name}.png"
            render(OUT / f"{name}.svg", png, b.w, b.h)
            print("rendered", png)


if __name__ == "__main__":
    main()
