"""Design boards for the profile organisation spec (2026-11-22-profile-organisation.md).

Colours come from app/ui/src/styles/tokens.css, sizes from styles.css, kit.css and editor.css,
icons from app/ui/src/ui/icons.tsx. NEW_ICONS holds the five icons the spec adds to icons.tsx.
Run: python3 docs/specs/assets/2026-11-22-profile-organisation-boards.py
It writes the SVG only. Render each with boards.render() and look at the PNG before a commit.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / ".claude/skills/lw-spec-mockup"))

from boards import GUTTER, ICON_LOADERS, Board, Frame, text_width  # noqa: E402
from boards import tokens as load_tokens  # noqa: E402

OUT = Path(__file__).resolve().parent / "2026-11-22-profile-organisation"
UI = ROOT / "app/ui/src"
T = load_tokens(str(UI / "styles/tokens.css"), "light")
W, H = 1440, 900
RAIL = 232
TILE_W, GAP = 370, 16
FLAG_REL = "app/ui/node_modules/country-flag-icons/3x2/{}.svg"


def flag(code: str) -> Path:
    """A flag of the UI's own package. A worktree often has no node_modules: the main checkout's serves."""
    main = Path(__file__).resolve().parents[3]
    for base in (main, main.parents[2] if main.parent.name == "worktrees" else main):
        found = base / FLAG_REL.format(code)
        if found.exists():
            return found
    raise FileNotFoundError(FLAG_REL.format(code))

# The new 16-unit line icons the spec adds to icons.tsx (2.12).
NEW_ICONS = {
    "tag": '<path d="M2 2.5h5.5l6.5 6.5-5 5-6.5-6.5z"/><circle cx="5.2" cy="5.7" r="1"/>',
    "trash": '<path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.8 6.5v4.5M9.2 6.5v4.5"/>',
    "filter": '<path d="M2 3h12l-4.5 5.5V13l-3-1.5v-3z"/>',
    "restore": '<path d="M3 8a5 5 0 1 0 1.5-3.5M3 2.5v3h3"/>',
    "note": '<path d="M3.5 1.5h6l3 3v10h-9zM9.5 1.5v3h3M5.5 8h5M5.5 10.5h5"/>',
}

# Profile, status and tag colours are data: PROFILE_PALETTE of contracts/src/profileIdentity.ts
# and the seeded status rows of spec 2.4.
STATUS = {
    "new": ("New", "#2563EB"),
    "warming": ("Warming", "#CA8A04"),
    "active": ("Active", "#16A34A"),
    "flagged": ("Flagged", "#DC2626"),
    "retired": ("Retired", "#6C7874"),
}
TAGS = {"ads": "#2563EB", "aged-2y": "#0D9488", "wallet": "#7C3AED", "checkout": "#EA580C"}

PROFILES = [
    dict(name="Blog-FR-03", color="#CA8A04", device="macOS, Chrome 141", status="flagged",
         tags=["ads"], notes=True, live="idle", proxy=("no proxy", "warn")),
    dict(name="Shopper-DE-01", color="#DB2777", device="macOS, Chrome 141", status="new",
         tags=["checkout"], notes=False, live="idle", proxy=("DE 61 ms", "ok")),
    dict(name="Shopper-US-01", color="#16A34A", device="Android, Chrome 141", status="active",
         tags=["ads", "aged-2y", "checkout", "wallet"], notes=True, live="running",
         proxy=("US 42 ms", "ok")),
    dict(name="Shopper-US-02", color="#CA8A04", device="Android, Chrome 141", status="warming",
         tags=["ads", "aged-2y"], notes=False, live="idle", proxy=("US 48 ms", "ok")),
    dict(name="Reviews-UK", color="#0891B2", device="Android, Chrome 141", status="active",
         tags=[], notes=True, live="idle", proxy=("no proxy", "warn")),
    dict(name="News-07", color="#9333EA", device="Android, Chrome 141", status="retired",
         tags=["wallet"], notes=False, live="idle", proxy=("no proxy", "warn")),
]


def app_icon(source: Path, name: str) -> tuple[str, str, bool]:
    """An entry of the PATHS table of icons.tsx, or a new icon of NEW_ICONS."""
    if name in NEW_ICONS:
        return NEW_ICONS[name], "0 0 16 16", False
    table = source.read_text()
    found = re.search(rf"^  {name}: (.*?)(?=^  \w+: |^\}} satisfies)", table, re.S | re.M)
    if not found:
        raise KeyError(f"no icon {name!r} in {source}")
    jsx = found.group(1).replace("{...FILL}", 'fill="currentColor" stroke="none"')
    return "".join(re.findall(r"<(?:path|circle|rect)\b[^>]*/>", jsx)), "0 0 16 16", False


ICON_LOADERS["app-tsx"] = app_icon


def new_board(w: float, h: float, head: str, sub: str) -> Board:
    b = Board(w, h, icons=str(UI / "ui/icons.tsx"), icon_source="app-tsx")
    plex = b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-400.woff2", "400")
    b.font = f"{plex}, system-ui, sans-serif"
    b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-500.woff2", "500")
    b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-600.woff2", "600")
    b.title(head, sub)
    return b


# ---- kit pieces -------------------------------------------------------------------------


def chip(b: Board, x, y, label, tone="neutral", dot=None, close=False) -> float:
    """A kit chip: a dot and a word, an optional close icon. Gives its width."""
    fill, ink, dot_fill = {
        "ok": (T["accent-wash"], T["accent-ink"], T["accent"]),
        "warn": (T["warn-wash"], T["warn"], T["warn"]),
        "neutral": (T["sunken"], T["ink-2"], T["ink-3"]),
        "line": (T["surface"], T["ink-2"], T["ink-3"]),
    }[tone]
    w = 7 + 6 + 6 + text_width(label, 12, 500) * 1.08 + 7 + (16 if close else 0)
    b.rect(x, y, w, 20, fill, r=6, stroke=T["line"] if tone == "line" else None)
    b.circle(x + 10, y + 10, 3, dot or dot_fill)
    b.text(x + 19, y + 14, label, 12, ink, 500)
    if close:
        b.icon("close", x + w - 19, y + 4, 12, T["ink-3"], sw=1.6)
    return w


def button(b: Board, x, y, label, icon=None, variant="secondary", size="sm") -> float:
    """A kit button. Gives its width."""
    h = 28 if size == "sm" else 32
    fs = 13
    w = 10 + (22 if icon else 0) + text_width(label, fs, 500) + 10
    if variant == "primary":
        fill, ink, stroke = T["accent"], T["on-accent"], None
    elif variant == "danger":
        fill, ink, stroke = T["surface"], T["danger"], T["line-strong"]
    elif variant == "quiet":
        fill, ink, stroke = "none", T["ink-2"], None
    else:
        fill, ink, stroke = T["surface"], T["ink"], T["line-strong"]
    b.rect(x, y, w, h, fill, r=6, stroke=stroke)
    if icon:
        b.icon(icon, x + 10, y + (h - 16) / 2, 16, ink, sw=1.5)
    b.text(x + 10 + (22 if icon else 0), y + h / 2 + 4.5, label, fs, ink, 500)
    return w


def select(b: Board, x, y, w, value, dot=None) -> None:
    b.rect(x, y, w, 32, T["surface"], r=6, stroke=T["line-strong"])
    tx = x + 11
    if dot:
        b.circle(x + 15, y + 16, 4, dot)
        tx = x + 25
    b.text(tx, y + 20.5, value, 13, T["ink"], 500)
    b.path(f"M{x + w - 20} {y + 14} l4 4 4 -4", fill=T["ink-2"])


def text_input(b: Board, x, y, w, value, placeholder=False, h=32) -> None:
    b.rect(x, y, w, h, T["surface"], r=6, stroke=T["line-strong"])
    b.text(x + 11, y + 20.5, value, 14, T["ink-3"] if placeholder else T["ink"], 400, max_w=w - 22)


def checkbox(b: Board, x, y, on: bool) -> None:
    b.rect(x, y, 16, 16, T["accent"] if on else T["surface"], r=4,
           stroke=None if on else T["line-strong"])
    if on:
        b.path(f"M{x + 4} {y + 8.5} l3 3 5 -6", stroke=T["on-accent"], sw=1.8)


def initials(name: str) -> str:
    parts = re.split(r"[-\s]+", name)
    return (parts[0][:1] + (parts[1][:1] if len(parts) > 1 else "")).upper()


# ---- app chrome ---------------------------------------------------------------------------


def topbar(b: Board, x, y, active="Profiles") -> None:
    b.rect(x, y, W, 56, T["surface"])
    b.line(x, y + 56, x + W, y + 56, T["line"])
    b.image(UI / "brand/app-icon.png", x + 32, y + 14, 28, 28, r=6)
    b.text(x + 70, y + 33, "Antidetect LW", 15, T["ink"], 600)
    nx = x + 192
    for label, icon in (("Profiles", "user"), ("Devices", "laptop"), ("Proxy scripts", "code"),
                        ("Settings", "settings")):
        w = 10 + 22 + text_width(label, 13, 500) + 10
        if label == active:
            b.rect(nx, y + 12, w, 32, T["accent-wash"], r=6)
        ink = T["accent-ink"] if label == active else T["ink-2"]
        b.icon(icon, nx + 10, y + 20, 16, ink, sw=1.5)
        b.text(nx + 32, y + 32.5, label, 13, ink, 500)
        nx += w + 8
    nw = 10 + 22 + text_width("New profile", 13, 500) + 10
    button(b, x + W - 32 - nw, y + 12, "New profile", "plus", "primary", "md")
    iw = 10 + 22 + text_width("Import", 13, 500) + 10
    button(b, x + W - 32 - nw - 8 - iw, y + 12, "Import", "download", size="md")


def statusbar(b: Board, x, y) -> None:
    b.rect(x, y + H - 28, W, 28, T["surface"])
    b.line(x, y + H - 28, x + W, y + H - 28, T["line"])
    b.icon("warn", x + 32, y + H - 21, 14, T["caution"], sw=1.5)
    b.text(x + 54, y + H - 9.5, "6", 12, T["ink-2"], 500)


def side_item(b: Board, x, y, label, count, active=False, dot=None, icon=None) -> None:
    w = RAIL - 24
    if active:
        b.rect(x, y, w, 32, T["surface"], r=6, stroke=T["line"])
    tx = x + 8
    if dot:
        b.circle(x + 13, y + 16, 4, dot)
        tx = x + 24
    if icon:
        b.icon(icon, x + 8, y + 8, 16, T["ink-2"], sw=1.5)
        tx = x + 30
    b.text(tx, y + 20.5, label, 13, T["ink"], 600 if active else 500)
    b.text(x + w - 8, y + 20.5, str(count), 12, T["ink-3"], 400, anchor="end")


def rail(b: Board, x, y, active="All", target=True, trash=2, counts=None) -> dict:
    """The left rail. Gives the y of the Tags title and the Trash row."""
    b.rect(x, y + 56, RAIL, H - 56 - 28, T["canvas"])
    b.line(x + RAIL, y + 56, x + RAIL, y + H - 28, T["line"])
    c = {"All": 6, "Shopping": 3, "ads": 3, "aged-2y": 2, **(counts or {})}
    ix, iy = x + 12, y + 76
    side_item(b, ix, iy, "All", c["All"], active == "All")
    side_item(b, ix, iy + 34, "Running", 1, active == "Running")
    b.text(ix + 8, iy + 101, "Groups", 12, T["ink-3"], 500)
    side_item(b, ix, iy + 112, "Shopping", c["Shopping"], active == "Shopping")
    side_item(b, ix, iy + 146, "Demos", 3, active == "Demos")
    b.icon("plus", ix + 8, iy + 188, 16, T["accent-ink"], sw=1.5)
    b.text(ix + 32, iy + 200.5, "New group", 13, T["accent-ink"], 500)
    marks = {}
    if target:
        marks["tags"] = iy + 248
        b.text(ix + 8, iy + 249, "Tags", 12, T["ink-3"], 500)
        ty = iy + 260
        for name, count in (("ads", c["ads"]), ("aged-2y", c["aged-2y"]), ("checkout", 2), ("wallet", 2)):
            side_item(b, ix, ty, name, count, active == name, dot=TAGS[name])
            ty += 34
        marks["trash"] = y + H - 28 - 52
        b.line(ix, marks["trash"] - 8, ix + RAIL - 24, marks["trash"] - 8, T["line"])
        side_item(b, ix, marks["trash"], "Trash", trash, active == "Trash", icon="trash")
    return marks


def toolbar(b: Board, x, y, filters=0) -> dict:
    """Search, Filters and Sort. Gives the boxes of the new controls."""
    sx = x + RAIL + 32
    b.rect(sx, y, 360, 32, T["surface"], r=6, stroke=T["line-strong"])
    b.icon("search", sx + 10, y + 8, 16, T["ink-3"], sw=1.5)
    b.text(sx + 33, y + 20.5, "Search name, notes, tags, proxy, device", 14, T["ink-3"])
    fx = sx + 372
    label = "Filters" if filters == 0 else f"Filters  {filters}"
    fw = button(b, fx, y + 2, label, "filter")
    b.text(fx + fw + 20, y + 20.5, "Sort", 13, T["ink-2"], 600)
    select(b, fx + fw + 56, y, 150, "Recent")
    return {"search": (sx, y, 360), "filters": (fx, y + 2, fw)}


def tile(b: Board, x, y, p: dict) -> dict:
    """A target tile: live status, status label, proxy and trust chips, then tags. Gives boxes."""
    th = 184
    running = p["live"] == "running"
    b.rect(x, y, TILE_W, th, T["surface"], r=8, stroke=T["accent"] if running else T["line"],
           sw=2 if running else 1)
    b.clip(x, y, TILE_W, th, 8)
    b.rect(x, y, 4, th, p["color"])
    b.clip_end()
    cx = x + 20
    b.circle(cx + 18, y + 34, 18, p["color"])
    b.text(cx + 18, y + 39, initials(p["name"]), 14, T["on-accent"], 600, anchor="middle")
    b.text(cx + 48, y + 31, p["name"], 14, T["ink"], 600)
    b.image(flag("GB"), cx + 48 + text_width(p["name"], 14, 600) + 8, y + 20, 18, 12, r=2)
    b.text(cx + 48, y + 48, p["device"], 12, T["ink-2"])
    boxes = {}
    if p["notes"]:
        nx = x + TILE_W - 40
        b.icon("note", nx, y + 18, 16, T["ink-3"], sw=1.5)
        boxes["note"] = (nx, y + 18, 16)
    chip_x, chip_y = cx, y + 66
    w = chip(b, chip_x, chip_y, p["live"], "ok" if running else "neutral")
    chip_x += w + 6
    label, colour = STATUS[p["status"]]
    w = chip(b, chip_x, chip_y, label, "line", dot=colour)
    boxes["status"] = (chip_x, chip_y, w)
    chip_x += w + 6
    w = chip(b, chip_x, chip_y, p["proxy"][0], p["proxy"][1])
    chip_x += w + 6
    chip(b, chip_x, chip_y, "trust n/a", "neutral")
    tag_x, tag_y = cx, y + 94
    shown = p["tags"][:3]
    for name in shown:
        w = chip(b, tag_x, tag_y, name, "line", dot=TAGS[name])
        boxes.setdefault("tags", (tag_x, tag_y, 0))
        tag_x += w + 6
    if len(p["tags"]) > 3:
        w = chip(b, tag_x, tag_y, f"+{len(p['tags']) - 3}", "neutral")
        boxes["more"] = (tag_x, tag_y, w)
        tag_x += w + 6
    if "tags" in boxes:
        bx, by, _ = boxes["tags"]
        boxes["tags"] = (bx, by, tag_x - bx - 6)
    b.line(cx, y + 127, x + TILE_W - 17, y + 127, T["line"])
    if running:
        button(b, cx, y + 140, "Stop", "stop")
    else:
        button(b, cx, y + 140, "Launch", "play", "primary")
    b.icon("more", x + TILE_W - 17 - 22, y + 146, 16, T["ink-2"], sw=1.5)
    return boxes


def grid(b: Board, x, y, profiles) -> list[dict]:
    out = []
    for i, p in enumerate(profiles):
        col, row = i % 3, i // 3
        out.append(tile(b, x + RAIL + 32 + col * (TILE_W + GAP), y + row * (184 + GAP), p))
    return out


def home_frame(b: Board, x, y, title, count, active="All", filters=0, trash=2, counts=None) -> dict:
    b.rect(x, y, W, H, T["surface"], stroke=BOARD_EDGE)
    topbar(b, x, y)
    marks = rail(b, x, y, active, trash=trash, counts=counts)
    statusbar(b, x, y)
    b.text(x + RAIL + 32, y + 106, title, 22, T["ink"], 600)
    b.text(x + RAIL + 32 + text_width(title, 22, 600) * 0.8 + 12, y + 106, count, 12, T["ink-2"])
    marks.update(toolbar(b, x, y + 128, filters))
    return marks


BOARD_EDGE = "#d4d4d0"


# ---- boards -------------------------------------------------------------------------------


def board_home() -> None:
    bw = 2 * W + 64 + 2 * GUTTER
    b = new_board(bw, 150 + H + 260, "Home: tags, status labels, notes and the trash entry",
                  "Today (before this spec) and target, the same six profiles.")
    top = 150
    today = Frame(GUTTER, top, W, H, top, top + H)
    target = Frame(GUTTER + W + 64, top, W, H, top, top + H)
    b.column_head(today, "Today")
    b.column_head(target, "Target")
    b.rect(today.x, top, W, H, T["surface"], stroke=BOARD_EDGE)
    b.text(today.x + 32, top + 48, "The home before this spec: search, a status filter and a sort.", 14, T["ink-2"])
    b.text(today.x + 32, top + 72, "No tags, no status labels, no notes icon and no trash entry.", 14, T["ink-2"])

    x = target.x
    marks = home_frame(b, x, top, "All profiles", "6 profiles")
    boxes = grid(b, x, top + 184, PROFILES)
    s = boxes[4]["status"]
    b.pin(s[0] + s[2] / 2, s[1] + 36, 1)
    t = boxes[3]["tags"]
    b.pin(t[0] + t[2] + 18, t[1] + 10, 2)
    m = boxes[2]["more"]
    b.pin(m[0] + m[2] + 14, m[1] + 10, 3)
    n = boxes[0]["note"]
    b.pin(n[0] - 6, n[1] - 4, 4)
    b.pin(x + RAIL - 30, marks["tags"] - 4, 5)
    b.pin(x + RAIL - 30, marks["trash"] - 6, 6)
    fx, fy, fw = marks["filters"]
    b.pin(fx + fw, fy - 4, 7)
    sx, sy, sw = marks["search"]
    b.pin(sx + sw - 6, sy - 4, 8)

    b.legend(GUTTER, top + H + 50, [
        (1, "Status label", "The user status with its colour dot, after the live status chip.", "D3"),
        (2, "Tags", "Up to three tag chips with their colours.", "D2"),
        (3, "More tags", "+N when a profile holds more than three tags.", "D5"),
        (4, "Notes icon", "Shows when the profile has notes. Its title is the first line.", "D11"),
        (5, "Tags in the rail", "Each tag with its count. A click filters by the tag.", "D5"),
        (6, "Trash", "Opens the trash view with the count of trashed profiles.", "D6"),
        (7, "Filters", "Opens the filter menu. Shows the count of active filters.", "D5"),
        (8, "Search", "Matches name, notes, tags, proxy host and device in the core.", "D4"),
    ], bw - 2 * GUTTER, cols=4)
    b.save(OUT / "home-tiles.svg")


def filter_menu(b: Board, x, y) -> None:
    """The open Filters menu with facet counts."""
    mw, mh = 300, 500
    b.rect(x + 2, y + 6, mw, mh, "#000000", r=8, opacity=0.06)
    b.rect(x, y, mw, mh, T["surface"], r=8, stroke=T["line"])
    rows = [
        ("Status", [("New", "#2563EB", 1, False), ("Warming", "#CA8A04", 1, True),
                    ("Active", "#16A34A", 2, False), ("Flagged", "#DC2626", 1, False),
                    ("Retired", "#6C7874", 1, False)]),
        ("Tags", [("ads", TAGS["ads"], 3, True), ("aged-2y", TAGS["aged-2y"], 2, False),
                  ("checkout", TAGS["checkout"], 2, False), ("wallet", TAGS["wallet"], 2, False)]),
    ]
    cy = y + 22
    for head, opts in rows:
        b.text(x + 16, cy + 4, head, 12, T["ink-3"], 600)
        cy += 16
        for label, colour, count, on in opts:
            checkbox(b, x + 16, cy + 2, on)
            b.circle(x + 46, cy + 10, 4, colour)
            b.text(x + 58, cy + 14.5, label, 13, T["ink"], 500)
            b.text(x + mw - 16, cy + 14.5, str(count), 12, T["ink-3"], anchor="end")
            cy += 26
        cy += 12
    b.text(x + 16, cy + 4, "Device", 12, T["ink-3"], 600)
    cy += 16
    seg_w = (mw - 32) / 2
    for i, (label, count) in enumerate((("Desktop", 2), ("Mobile", 4))):
        bx = x + 16 + i * seg_w
        b.rect(bx, cy, seg_w, 28, T["surface"], r=6, stroke=T["line-strong"])
        b.text(bx + seg_w / 2, cy + 18.5, f"{label}  {count}", 13, T["ink"], 500, anchor="middle")
    cy += 44
    b.text(x + 16, cy + 4, "Proxy country", 12, T["ink-3"], 600)
    cy += 16
    cx = x + 16
    for code, count in (("US", 2), ("DE", 1), ("None", 3)):
        if code != "None":
            w = chip(b, cx, cy, f"{code} {count}", "line", dot=T["surface"])
            b.image(flag(code), cx + 3, cy + 6, 12, 8, r=1)
            cx += w + 10
        else:
            cx += chip(b, cx, cy, f"No proxy {count}", "line") + 10
    cy += 36
    b.text(x + 16, cy + 4, "Display", 12, T["ink-3"], 600)
    cy += 16
    for label, count in (("Running", 1), ("Hidden", 0)):
        checkbox(b, x + 16, cy + 2, False)
        b.text(x + 42, cy + 14.5, label, 13, T["ink"], 500)
        b.text(x + mw - 16, cy + 14.5, str(count), 12, T["ink-3"], anchor="end")
        cy += 26


def filter_chips(b: Board, x, y) -> tuple[float, float]:
    cx = x
    cx += chip(b, cx, y, "Status: Warming", "line", dot=STATUS["warming"][1], close=True) + 6
    cx += chip(b, cx, y, "Tag: ads", "line", dot=TAGS["ads"], close=True) + 10
    b.text(cx, y + 14, "Clear all", 12, T["accent-ink"], 600)
    return cx, y


def board_filters() -> None:
    bw = W + 2 * GUTTER
    b = new_board(bw, 150 + 2 * (H + 70) + 200, "Home: the Filters menu and no match",
                  "Two active filters, then a search that matches nothing.")
    top = 150
    f1 = Frame(GUTTER, top, W, H, top, top + H)
    b.column_head(f1, "Target: Filters menu open, Status Warming and Tag ads")
    x = f1.x
    marks = home_frame(b, x, top, "All profiles", "1 of 6", filters=2)
    cx, cy = filter_chips(b, x + RAIL + 32, top + 176)
    grid(b, x, top + 212, [PROFILES[3]])
    fx, fy, fw = marks["filters"]
    filter_menu(b, fx, fy + 36)
    b.pin(fx + 300 + 4, fy + 48, 1)
    b.pin(x + RAIL + 32 + 60, cy - 10, 2)
    b.pin(cx + 64, cy - 4, 3)

    top2 = top + H + 70
    f2 = Frame(GUTTER, top2, W, H, top2, top2 + H)
    b.column_head(f2, "Target: no profile matches")
    home_frame(b, x, top2, "All profiles", "0 of 6", filters=2)
    b.rect(x + RAIL + 33, top2 + 129, 358, 30, T["surface"])
    b.icon("search", x + RAIL + 42, top2 + 136, 16, T["ink-3"], sw=1.5)
    b.text(x + RAIL + 65, top2 + 148.5, "wallet seed", 14, T["ink"])
    filter_chips(b, x + RAIL + 32, top2 + 176)
    mid = x + RAIL + (W - RAIL) / 2
    b.text(mid, top2 + 380, "No profile matches the filter.", 16, T["ink"], 600, anchor="middle")
    bw2 = 10 + text_width("Clear filters", 13, 500) + 10
    button(b, mid - bw2 / 2, top2 + 400, "Clear filters")
    b.pin(mid + bw2 / 2 + 14, top2 + 402, 4)

    b.legend(GUTTER, top2 + H + 50, [
        (1, "Filters menu", "Status, Tags, Device, Proxy country and Display, each with its count.", "D5"),
        (2, "Filter chips", "One chip per active value. Its close icon removes that value.", "D5"),
        (3, "Clear all", "Removes every filter and keeps the search text.", "D5"),
        (4, "No match", "The empty state offers Clear filters.", "D5"),
    ], W, cols=4)
    b.save(OUT / "home-filters.svg")


def trash_row(b: Board, x, y, w, name, colour, meta, deleted, purge) -> dict:
    b.rect(x, y, w, 64, T["surface"], r=8, stroke=T["line"])
    b.circle(x + 34, y + 32, 16, colour, )
    b.text(x + 34, y + 37, initials(name), 13, T["on-accent"], 600, anchor="middle")
    b.text(x + 62, y + 28, name, 14, T["ink"], 600)
    b.text(x + 62, y + 46, meta, 12, T["ink-2"])
    b.text(x + 420, y + 28, deleted, 13, T["ink"])
    b.text(x + 420, y + 46, purge, 12, T["ink-3"])
    dw = 10 + 22 + text_width("Delete forever", 13, 500) + 10
    rw = 10 + 22 + text_width("Restore", 13, 500) + 10
    button(b, x + w - 16 - dw, y + 18, "Delete forever", "trash", "danger")
    rx = x + w - 16 - dw - 8 - rw
    button(b, rx, y + 18, "Restore", "restore")
    return {"restore": (rx, y + 18, rw), "delete": (x + w - 16 - dw, y + 18, dw)}


def trash_frame(b: Board, x, y, rows: bool) -> dict:
    b.rect(x, y, W, H, T["surface"], stroke=BOARD_EDGE)
    topbar(b, x, y)
    rail(b, x, y, "Trash", trash=2 if rows else 0)
    statusbar(b, x, y)
    mx = x + RAIL + 32
    mw = W - RAIL - 64
    b.text(mx, y + 106, "Trash", 22, T["ink"], 600)
    b.text(mx + text_width("Trash", 22, 600) + 12, y + 106, "2 profiles" if rows else "0 profiles",
           12, T["ink-2"])
    marks = {}
    if rows:
        ew = 10 + 22 + text_width("Empty trash", 13, 500) + 10
        button(b, mx + mw - ew, y + 86, "Empty trash", "trash", "danger")
        marks["empty"] = (mx + mw - ew, y + 86, ew)
    b.text(mx, y + 146, "Deleted profiles keep their cookies and history for 30 days, then the "
           "app removes them.", 13, T["ink-2"])
    if rows:
        marks.update(trash_row(b, mx, y + 172, mw, "Shopper-US-03", "#2563EB",
                               "Shopping, ads, aged-2y", "Deleted 22 Nov 2026, 14:05",
                               "Purges in 30 days"))
        trash_row(b, mx, y + 248, mw, "Market-11", "#BE123C", "Demos, no tags",
                  "Deleted 3 Nov 2026, 09:41", "Purges in 11 days")
    else:
        mid = x + RAIL + (W - RAIL) / 2
        b.icon("trash", mid - 16, y + 330, 32, T["ink-3"], sw=1.5)
        b.text(mid, y + 392, "The trash is empty.", 16, T["ink"], 600, anchor="middle")
        b.text(mid, y + 416, "A deleted profile stays here until the app removes it.", 13,
               T["ink-2"], anchor="middle")
    return marks


def board_trash() -> None:
    bw = W + 2 * GUTTER
    b = new_board(bw, 150 + 3 * (H + 70) + 200, "Trash: move, restore, delete forever",
                  "Delete on a tile moves the profile to the trash. The trash view restores it.")
    x = GUTTER
    top = 150
    b.column_head(Frame(x, top, W, H, top, top + H), "Target: after Move to trash on a tile")
    home_frame(b, x, top, "All profiles", "5 profiles", trash=3,
               counts={"All": 5, "Shopping": 2, "ads": 2, "aged-2y": 1})
    grid(b, x, top + 184, [PROFILES[i] for i in (0, 1, 2, 4, 5)])
    tw = 520
    tx = x + W - 32 - tw
    ty = top + H - 28 - 24 - 44
    b.rect(tx + 2, ty + 4, tw, 44, "#000000", r=8, opacity=0.08)
    b.rect(tx, ty, tw, 44, T["surface"], r=8, stroke=T["line"])
    b.icon("check", tx + 14, ty + 14, 16, T["accent"], sw=1.8)
    b.text(tx + 40, ty + 27, "Moved Shopper-US-02 to the trash.", 13, T["ink"], 500)
    uw = 10 + text_width("Undo", 13, 500) + 10
    button(b, tx + tw - 44 - uw, ty + 8, "Undo")
    b.icon("close", tx + tw - 30, ty + 15, 14, T["ink-3"], sw=1.6)
    b.pin(tx + tw - 44 - uw - 10, ty - 4, 1)

    top2 = top + H + 70
    b.column_head(Frame(x, top2, W, H, top2, top2 + H), "Target: the trash view")
    marks = trash_frame(b, x, top2, rows=True)
    rx, ry, rw = marks["restore"]
    b.pin(rx + 4, ry - 6, 2)
    dx, dy, dw = marks["delete"]
    b.pin(dx + dw - 4, dy - 6, 3)
    ex, ey, ew = marks["empty"]
    b.pin(ex - 10, ey + 2, 4)
    b.pin(x + RAIL + 32 + 420 + 130, top2 + 172 + 42, 5)

    top3 = top2 + H + 70
    b.column_head(Frame(x, top3, W, H, top3, top3 + H), "Target: the trash is empty")
    trash_frame(b, x, top3, rows=False)

    b.legend(GUTTER, top3 + H + 50, [
        (1, "Undo", "The toast restores the profile at once.", "D6"),
        (2, "Restore", "Puts the profile back on the home with its data.", "D6"),
        (3, "Delete forever", "Asks for an inline confirm, then removes the folder and the row.", "D8"),
        (4, "Empty trash", "Asks for an inline confirm, then purges every row.", "D6"),
        (5, "Purge date", "Days left before the auto-purge, from the retention setting.", "D7"),
    ], W, cols=3)
    b.save(OUT / "home-trash.svg")


def field_label(b: Board, x, y, label, hint=None) -> None:
    b.text(x, y, label, 13, T["ink"], 600)
    if hint:
        b.text(x, y + 18, hint, 12, T["ink-3"])


def board_editor() -> None:
    eh = 1000
    bw = W + 2 * GUTTER
    b = new_board(bw, 150 + eh + 240, "Editor, Identity group: status, tags, notes, start pages",
                  "Locale, Region and Privacy keep their place and are left out of this board.")
    x, top = GUTTER, 150
    b.column_head(Frame(x, top, W, eh, top, top + eh), "Target: edit Shopper-US-01")
    b.rect(x, top, W, eh, T["surface"], stroke=BOARD_EDGE)
    topbar(b, x, top)
    hy = top + 56
    b.text(x + 32, hy + 46, "Shopper-US-01", 22, T["ink"], 600)
    sw = 10 + text_width("Save", 13, 500) + 10
    cw = 10 + text_width("Cancel", 13, 500) + 10
    button(b, x + W - 32 - sw, hy + 24, "Save", None, "primary", "md")
    button(b, x + W - 32 - sw - 8 - cw, hy + 24, "Cancel", None, size="md")
    b.line(x, hy + 80, x + W, hy + 80, T["line"])
    ny = hy + 108
    for i, label in enumerate(("Identity", "Device & platform", "Proxy", "Automation", "Self-test")):
        if i == 0:
            b.rect(x + 32, ny + i * 34, 200, 32, T["accent-wash"], r=6)
        b.text(x + 42, ny + i * 34 + 20.5, label, 13, T["accent-ink"] if i == 0 else T["ink-2"],
               600 if i == 0 else 500)
    fx, fw = x + 32 + 200 + 40, 760
    y = ny + 4
    b.text(fx, y + 14, "Identity", 16, T["ink"], 600)
    y += 40
    field_label(b, fx, y, "Name")
    text_input(b, fx, y + 10, fw, "Shopper-US-01")
    y += 64
    half = (fw - 16) / 2
    field_label(b, fx, y, "Group")
    select(b, fx, y + 10, half, "Shopping")
    field_label(b, fx + half + 16, y, "Status")
    select(b, fx + half + 16, y + 10, half, "Active", dot=STATUS["active"][1])
    b.pin(fx + fw + 20, y + 26, 1)
    y += 70
    field_label(b, fx, y, "Tags", "Up to 100. Type a new name and press Enter to create it.")
    b.rect(fx, y + 28, fw, 40, T["surface"], r=6, stroke=T["accent"], sw=2)
    cx = fx + 10
    for name in ("ads", "aged-2y", "checkout", "wallet"):
        cx += chip(b, cx, y + 38, name, "line", dot=TAGS[name], close=True) + 6
    b.text(cx + 6, y + 52.5, "warm", 14, T["ink"])
    caret = cx + 6 + text_width("warm", 14) * 1.12 + 2
    b.line(caret, y + 39, caret, y + 57, T["ink"])
    b.pin(fx + fw + 20, y + 48, 2)
    # The combobox list under the tag input.
    ly = y + 72
    b.rect(fx + 2, ly + 4, 300, 70, "#000000", r=8, opacity=0.06)
    b.rect(fx, ly, 300, 70, T["surface"], r=8, stroke=T["line"])
    b.rect(fx + 4, ly + 4, 292, 30, T["hover"], r=6)
    b.icon("plus", fx + 12, ly + 11, 16, T["accent-ink"], sw=1.5)
    b.text(fx + 36, ly + 23.5, 'Create tag "warm"', 13, T["accent-ink"], 500)
    b.circle(fx + 16, ly + 52, 4, "#0D9488")
    b.text(fx + 28, ly + 56.5, "warm-up done", 13, T["ink"], 500)
    y += 160
    field_label(b, fx, y, "Color")
    b.rect(fx, y + 12, 40, 28, T["surface"], r=6, stroke=T["line-strong"])
    b.rect(fx + 5, y + 17, 30, 18, "#16A34A", r=3)
    sx = fx + 52
    for hexv in ("#2563EB", "#DC2626", "#16A34A", "#9333EA", "#EA580C", "#0891B2", "#DB2777",
                 "#4F46E5", "#CA8A04", "#0D9488", "#7C3AED", "#BE123C"):
        b.rect(sx, y + 15, 22, 22, hexv, r=6, stroke=T["ink"] if hexv == "#16A34A" else None,
               sw=2)
        sx += 28
    y += 62
    field_label(b, fx, y, "Notes", "Do not keep passwords here.")
    b.rect(fx, y + 28, fw, 84, T["surface"], r=6, stroke=T["line-strong"])
    b.lines(fx + 12, y + 50, ["Demo profile for the sign-up form test.",
                              "Keep test logins in the team vault, never in notes."],
            14, T["ink"])
    b.text(fx + fw, y + 130, "90 / 10,000", 12, T["ink-3"], anchor="end")
    b.pin(fx + fw + 20, y + 60, 3)
    y += 170
    b.text(fx, y + 14, "On launch", 16, T["ink"], 600)
    y += 40
    field_label(b, fx, y, "Start pages",
                "These pages open in new tabs each time the profile starts. "
                "A page that is already open is not opened again.")
    y += 34
    for url in ("https://shop.example.com/orders", "https://mail.example.com/"):
        text_input(b, fx, y, fw - 40, url)
        b.icon("close", fx + fw - 26, y + 9, 14, T["ink-3"], sw=1.6)
        y += 40
    b.pin(fx + fw + 20, y - 60, 4)
    button(b, fx, y + 2, "Add start page", "plus")
    y += 44
    b.text(fx, y + 14, "Up to 10 pages. Only http and https addresses.", 12, T["ink-3"])
    b.legend(GUTTER, top + eh + 50, [
        (1, "Status", "A select of the user list with colour dots. Shown on create too.", "D3"),
        (2, "Tags", "Chips with a remove icon and an Add tag combobox that creates on Enter.", "D2"),
        (3, "Notes", "Existing textarea with a hint and a counter, limit 10,000.", "D11"),
        (4, "Start pages", "Ordered URL list, opened in new tabs at each launch.", "D9"),
    ], W, cols=4)
    b.save(OUT / "editor-identity.svg")


def board_settings() -> None:
    sh = 980
    bw = W + 2 * GUTTER
    b = new_board(bw, 150 + sh + 240, "Settings, Organisation: statuses, tags and trash retention",
                  "A new section above Engine. Other sections stay as they are.")
    x, top = GUTTER, 150
    b.column_head(Frame(x, top, W, sh, top, top + sh), "Target: Settings")
    b.rect(x, top, W, sh, T["surface"], stroke=BOARD_EDGE)
    topbar(b, x, top, "Settings")
    fx, fw = x + 340, 760
    y = top + 56 + 40
    b.text(fx, y + 20, "Settings", 22, T["ink"], 600)
    y += 60
    b.text(fx, y + 14, "Organisation", 16, T["ink"], 600)
    y += 36
    field_label(b, fx, y, "Statuses", "The first status is the status of a new profile.")
    y += 32
    confirm_h = 60
    b.rect(fx, y, fw, 5 * 44 + confirm_h + 8, T["surface"], r=8, stroke=T["line"])
    ry = y + 4
    counts = {"new": 1, "warming": 1, "active": 2, "flagged": 1, "retired": 1}
    cy = y
    for i, sid in enumerate(STATUS):
        name, colour = STATUS[sid]
        if i:
            b.line(fx + 12, ry, fx + fw - 12, ry, T["line"])
        b.rect(fx + 14, ry + 10, 24, 24, colour, r=6)
        text_input(b, fx + 50, ry + 6, 260, name)
        n = counts[sid]
        b.text(fx + 330, ry + 26.5, f"{n} profile" + ("" if n == 1 else "s"), 12, T["ink-3"])
        b.text(fx + fw - 150, ry + 26.5, "Up", 13, T["ink-3"] if i == 0 else T["ink-2"], 500)
        b.text(fx + fw - 112, ry + 26.5, "Down", 13, T["ink-3"] if i == 4 else T["ink-2"], 500)
        b.icon("trash", fx + fw - 34, ry + 14, 16, T["danger"] if sid == "flagged" else T["ink-2"],
               sw=1.5)
        ry += 44
        if sid == "flagged":
            # The inline delete confirm of the Flagged row.
            cy = ry
            b.rect(fx + 8, cy + 2, fw - 16, confirm_h - 8, T["danger-wash"], r=6)
            lead = "Flagged is set on 1 profile. Move it to"
            b.text(fx + 22, cy + 32, lead, 13, T["ink"])
            select(b, fx + 22 + text_width(lead, 13) + 8, cy + 12, 150, "Retired",
                   dot=STATUS["retired"][1])
            dw = 10 + text_width("Delete status", 13, 500) + 10
            button(b, fx + fw - 22 - dw, cy + 14, "Delete status", None, "danger")
            b.pin(fx + fw + 20, cy + 28, 2)
            ry += confirm_h
    b.pin(fx + fw + 20, y + 20, 1)
    cy = ry - 56
    y = cy + 76
    button(b, fx, y, "Add status", "plus")
    y += 56
    field_label(b, fx, y, "Tags")
    y += 14
    b.rect(fx, y, fw, 4 * 44 + 8, T["surface"], r=8, stroke=T["line"])
    ry = y + 4
    for i, (name, count) in enumerate((("ads", 3), ("aged-2y", 2), ("checkout", 2), ("wallet", 2))):
        if i:
            b.line(fx + 12, ry, fx + fw - 12, ry, T["line"])
        b.rect(fx + 14, ry + 10, 24, 24, TAGS[name], r=6)
        text_input(b, fx + 50, ry + 6, 260, name)
        b.text(fx + 330, ry + 26.5, f"{count} profiles", 12, T["ink-3"])
        b.icon("trash", fx + fw - 34, ry + 14, 16, T["ink-2"], sw=1.5)
        ry += 44
    b.pin(fx + fw + 20, y + 20, 3)
    y = ry + 28
    b.line(fx, y, fx + fw, y, T["line"])
    b.text(fx, y + 34, "Keep deleted profiles", 14, T["ink"], 600)
    b.text(fx, y + 54, "The app removes a profile from the trash after this many days. 0 keeps "
           "them until you empty the trash.", 12, T["ink-3"])
    text_input(b, fx + fw - 140, y + 22, 80, "30")
    b.text(fx + fw - 50, y + 42.5, "days", 13, T["ink-2"])
    b.pin(fx + fw + 20, y + 38, 4)
    b.legend(GUTTER, top + sh + 50, [
        (1, "Statuses", "Name, colour, order and delete. The first one is the default.", "D3"),
        (2, "Delete in use", "Asks where its profiles move, then deletes in one step.", "D3"),
        (3, "Tags", "Rename, recolour and delete. A delete keeps the profiles.", "D2"),
        (4, "Retention", "Days before the auto-purge, 0 to 365, default 30.", "D7"),
    ], W, cols=4)
    b.save(OUT / "settings-organisation.svg")


if __name__ == "__main__":
    board_home()
    board_filters()
    board_trash()
    board_editor()
    board_settings()
