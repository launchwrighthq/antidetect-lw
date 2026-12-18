"""Design boards for the bulk actions spec (2026-11-22-bulk-actions.md, sections 2.4 to 2.11).

Colours come from app/ui/src/styles/tokens.css, sizes from ui/kit.css and styles.css, icons
from app/ui/src/ui/icons.tsx. The repository keeps no capture of the shipped home screen, so the
Today column is a plain box and the Target shell is drawn. Run: python3 docs/specs/assets/2026-11-22-bulk-actions-boards.py
It writes the SVG only. Render each with boards.render() and look at the PNG before a commit.
"""

from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / ".claude/skills/lw-spec-mockup"))

from boards import GUTTER, ICON_LOADERS, Board, Frame, text_width  # noqa: E402
from boards import tokens as load_tokens  # noqa: E402

HERE = Path(__file__).resolve().parent
OUT = HERE / "2026-11-22-bulk-actions"
UI = ROOT / "app/ui/src"
T = load_tokens(str(UI / "styles/tokens.css"), "light")
MAIN = Path(subprocess.run(["git", "-C", str(ROOT), "rev-parse", "--path-format=absolute", "--git-common-dir"],
                           capture_output=True, text=True, check=True).stdout.strip()).parent
# A worktree often has no node_modules, and the main checkout's serves.
FLAGS = next(base / "app/ui/node_modules/country-flag-icons/3x2" for base in (ROOT, MAIN)
             if (base / "app/ui/node_modules/country-flag-icons/3x2").exists())

APP_W, APP_H = 1440, 900
TILE_W, TILE_H = 371, 159
COLS = (264, 651, 1038)
ROWS = (184, 359, 534)

# Profile colours are profile data: PROFILE_PALETTE of contracts/src/profileIdentity.ts, as the
# Today capture shows them.
RED, PINK, CYAN, PURPLE = "#DC2626", "#DB2777", "#0891B2", "#9333EA"
PROFILES = [
    ("Shopper-US-02", "SU", RED, "macOS, Chrome 141", "US", "running", True),
    ("Shopper-US-01", "SU", PINK, "Android, Chrome 141", "US", "running", False),
    ("Shopper-US-03", "SU", RED, "Android, Chrome 141", "US", "idle", False),
    ("Shopper-US-04", "SU", CYAN, "Android, Chrome 141", "US", "idle", False),
    ("Shopper-US-05", "SU", PURPLE, "macOS, Chrome 141", "US", "idle", False),
    ("Shopper-US-06", "SU", RED, "macOS, Chrome 141", "US", "idle", False),
    ("Demo-DE-01", "DD", PURPLE, "Windows, Chrome 141", "DE", "idle", False),
    ("Demo-DE-02", "DD", PINK, "Windows, Chrome 141", "DE", "idle", False),
    ("Demo-DE-03", "DD", RED, "Windows, Chrome 141", "DE", "idle", False),
]


def app_icon(source: Path, name: str) -> tuple[str, str, bool]:
    """One entry of the PATHS table of icons.tsx as SVG nodes on its 16-unit grid."""
    table = source.read_text()
    found = re.search(rf"^  {name}: (.*?)(?=^  \w+: |^\}} satisfies)", table, re.S | re.M)
    if not found:
        raise KeyError(f"no icon {name!r} in {source}")
    jsx = found.group(1).replace("{...FILL}", 'fill="currentColor" stroke="none"')
    return "".join(re.findall(r"<(?:path|circle|rect)\b[^>]*/>", jsx)), "0 0 16 16", False


ICON_LOADERS["app-tsx"] = app_icon


def new_board(w: float, h: float, head: str, sub: str) -> Board:
    b = Board(int(w), int(h), icons=str(UI / "ui/icons.tsx"), icon_source="app-tsx")
    plex = b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-400.woff2", "400")
    b.font = f"{plex}, system-ui, sans-serif"
    b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-500.woff2", "500")
    b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-600.woff2", "600")
    b.embed_font("IBM Plex Mono", UI / "fonts/ibm-plex-mono-latin-400.woff2", "400")
    b.title(head, sub)
    return b


MONO = "'IBM Plex Mono', ui-monospace, monospace"


# ---------- kit pieces ----------

def chip(b: Board, x: float, y: float, label: str, tone: str = "neutral") -> float:
    """A kit chip: a dot and a word. Gives its width."""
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


def btn_w(label: str, icon: str | None = None, caret: bool = False, h: int = 32) -> float:
    pad = 10 if h == 28 else 12
    w = pad + text_width(label, 13, 500) + pad
    if icon:
        w += 16 + 6
    if caret:
        w += 6 + 12
    return w


def btn(b: Board, x, y, label, icon=None, variant="secondary", h=32, caret=False, disabled=False) -> float:
    """A kit button: secondary, primary, danger or quiet. Gives its width."""
    w = btn_w(label, icon, caret, h)
    fill, stroke, ink = {
        "secondary": (T["surface"], T["line-strong"], T["ink"]),
        "primary": (T["accent"], T["accent"], T["on-accent"]),
        "danger": (T["surface"], T["line-strong"], T["danger"]),
        "danger-solid": (T["danger"], T["danger"], T["on-accent"]),
        "quiet": ("none", None, T["ink-2"]),
    }[variant]
    if disabled:
        b.add('<g opacity="0.4">')
    b.rect(x, y, w, h, fill, r=6, stroke=stroke)
    cx = x + (10 if h == 28 else 12)
    if icon:
        b.icon(icon, cx, y + (h - 16) / 2, 16, ink, sw=1.5)
        cx += 22
    b.text(cx, y + h / 2 + 4.5, label, 13, ink, 500)
    if caret:
        b.icon("chevron", x + w - (10 if h == 28 else 12) - 12, y + (h - 12) / 2, 12, ink, sw=1.5)
    if disabled:
        b.add("</g>")
    return w


def checkbox(b: Board, x, y, checked: bool, size: int = 16) -> None:
    if checked:
        b.rect(x, y, size, size, T["accent"], r=4)
        b.icon("check", x + 2, y + 2, size - 4, T["on-accent"], sw=2)
    else:
        b.rect(x, y, size, size, T["surface"], r=4, stroke=T["line-strong"], sw=1.5)


def radio(b: Board, x, y, on: bool) -> None:
    b.circle(x + 8, y + 8, 7.5, T["surface"], stroke=T["accent"] if on else T["line-strong"], sw=1.5)
    if on:
        b.circle(x + 8, y + 8, 4, T["accent"])


def label(b: Board, x, y, s: str) -> None:
    b.text(x, y, s, 13, T["ink"], 600)


def hint(b: Board, x, y, s: str, w: float | None = None, tone: str = "ink-3") -> None:
    b.text(x, y, s, 12, T[tone], 400, max_w=w)


def box(b: Board, x, y, w, value: str = "", placeholder: str = "", h=32, mono=False, select=False) -> None:
    """A kit input or select."""
    b.rect(x, y, w, h, T["surface"], r=6, stroke=T["line-strong"])
    shown, ink = (value, T["ink"]) if value else (placeholder, T["ink-3"])
    if shown:
        b.text(x + 10, y + h / 2 + 4.5, shown, 13, ink, 400, font=MONO if mono else None, max_w=w - 36)
    if select:
        b.icon("chevron", x + w - 22, y + (h - 12) / 2, 12, T["ink-2"], sw=1.5)


def menu(b: Board, x, y, w, items: list[tuple[str, str | None, bool]]) -> float:
    """A kit menu: (label, icon, danger) rows of 32 px in a 4 px padded card. Gives its height."""
    h = 8 + 32 * len(items)
    b.rect(x + 1, y + 3, w, h, T["line"], r=8)
    b.rect(x, y, w, h, T["surface"], r=8, stroke=T["line"])
    for i, (text, icon, danger) in enumerate(items):
        ink = T["danger"] if danger else T["ink"]
        ty = y + 4 + 32 * i
        if i == 0:
            b.rect(x + 4, ty, w - 8, 32, T["hover"], r=6)
        tx = x + 14
        if icon:
            b.icon(icon, tx, ty + 8, 16, ink, sw=1.5)
            tx += 24
        b.text(tx, ty + 20.5, text, 13, ink, 400)
    return h


def flag(b: Board, x, y, country: str) -> None:
    b.image(FLAGS / f"{country}.svg", x, y, 18, 12, r=2)


def dialog(b: Board, x, y, w, h, title: str, foot: list[tuple] | None) -> float:
    """The kit dialog: head, body, foot with a top line. Gives the y of the body top."""
    b.rect(x + 2, y + 6, w, h, T["line"], r=12)
    b.rect(x, y, w, h, T["surface"], r=12, stroke=T["line"])
    b.text(x + 24, y + 36, title, 16, T["ink"], 600)
    b.icon("close", x + w - 40, y + 20, 16, T["ink-2"], sw=1.5)
    if foot:
        b.line(x, y + h - 60, x + w, y + h - 60, T["line"])
        right = x + w - 24
        for args in reversed(foot):
            text, variant = args[0], args[1]
            disabled = len(args) > 2 and args[2]
            bw = btn_w(text)
            right -= bw
            btn(b, right, y + h - 46, text, variant=variant, disabled=disabled)
            right -= 8
    return y + 56


# ---------- the home screen ----------

def tile(b: Board, x, y, p, *, selected=False, show_box=False, batch_chip=None) -> None:
    name, initials, color, device, country, status, hidden = p
    running = status in ("running", "launching")
    stroke, sw = (T["accent"], 2) if (running or selected) else (T["line"], 1)
    b.rect(x, y, TILE_W, TILE_H, T["accent-wash"] if selected else T["surface"], r=8, stroke=stroke, sw=sw)
    b.clip(x, y, TILE_W, TILE_H, 8)
    b.rect(x, y, 4, TILE_H, color)
    b.clip_end()
    cx = x + 20
    if show_box or selected:
        checkbox(b, cx, y + 26, selected)
        cx += 26
    b.circle(cx + 18, y + 35, 18, color)
    b.text(cx + 18, y + 40, initials, 14, T["on-accent"], 600, anchor="middle")
    b.text(cx + 48, y + 32, name, 14, T["ink"], 600)
    flag(b, cx + 48 + text_width(name, 14, 600) + 8, y + 21, country)
    b.text(cx + 48, y + 49, device, 12, T["ink-2"])
    chip_x = x + 20
    tone = "ok" if running else "neutral"
    chip_x += chip(b, chip_x, y + 67, status, tone) + 6
    if hidden:
        chip_x += chip(b, chip_x, y + 67, "Hidden") + 6
    chip_x += chip(b, chip_x, y + 67, "no proxy", "warn") + 6
    chip_x += chip(b, chip_x, y + 67, "trust n/a") + 6
    if batch_chip:
        chip(b, chip_x, y + 67, *batch_chip)
    b.line(x + 20, y + 101, x + TILE_W - 17, y + 101, T["line"])
    if running:
        sx = x + 20 + btn(b, x + 20, y + 114, "Stop", "stop", h=28) + 8
        if hidden:
            btn(b, sx, y + 114, "Show", "eye", h=28)
    else:
        btn(b, x + 20, y + 114, "Launch", "play", "primary", h=28)
    b.icon("more", x + TILE_W - 17 - 22, y + 120, 16, T["ink-2"], sw=1.5)


def today_gap(b: Board, x, y, w, h) -> Frame:
    """A plain box in the Today column: the repository keeps no capture of a live install."""
    b.rect(x, y, w, h, T["surface"], r=4, stroke=T["line"], dash="6 6")
    b.text(x + w / 2, y + h / 2, "Capture of the shipped screen: not kept in the repository", 14,
           T["ink-2"], 500, anchor="middle")
    return Frame(x, y, w, h, y, y + h)


def app_frame(b: Board, x, y) -> Frame:
    """The shipped shell: top bar, groups rail and an empty main column."""
    b.rect(x - 1, y - 1, APP_W + 2, APP_H + 2, T["line-strong"], r=4)
    b.rect(x, y, APP_W, APP_H, T["surface"])
    b.rect(x, y + 57, 232, APP_H - 85, T["sunken"])
    b.line(x, y + 56, x + APP_W, y + 56, T["line"])
    b.line(x + 232, y + 57, x + 232, y + APP_H - 28, T["line"])
    b.line(x, y + APP_H - 28, x + APP_W, y + APP_H - 28, T["line"])
    b.image(UI / "brand/app-icon.png", x + 32, y + 14, 28, 28, r=6)
    b.text(x + 70, y + 33, "Antidetect LW", 15, T["ink"], 600)
    px = x + 192
    for label, icon in [("Profiles", "user"), ("Devices", "laptop"), ("Proxy scripts", "code"),
                        ("Settings", "settings")]:
        w = 10 + 22 + text_width(label, 13, 500) + 10
        active = label == "Profiles"
        if active:
            b.rect(px, y + 12, w, 32, T["accent-wash"], r=6)
        ink = T["accent-ink"] if active else T["ink-2"]
        b.icon(icon, px + 10, y + 20, 16, ink, sw=1.5)
        b.text(px + 32, y + 33, label, 13, ink, 500)
        px += w + 4
    b.rect(x + 11, y + 75, 208, 34, T["surface"], r=6, stroke=T["line"])
    for ry, label, count, weight in [(91, "All", "9", 600), (125, "Running", "2", 500),
                                     (203, "Shop US", "6", 500), (237, "Demo DE", "3", 500)]:
        b.text(x + 20, y + ry + 5, label, 13, T["ink"], weight)
        b.text(x + 211, y + ry + 5, count, 12, T["ink-2"], 400, anchor="end")
    b.text(x + 20, y + 176, "Groups", 11, T["ink-3"], 500)
    b.icon("plus", x + 20, y + 268, 14, T["accent"], sw=1.5)
    b.text(x + 44, y + 280, "New group", 13, T["accent"], 500)
    return Frame(x, y, APP_W, APP_H, y, y + APP_H)


def target_topbar(b: Board, x, y) -> dict[str, tuple[float, float, float]]:
    b.rect(x + 1150, y + 8, 280, 42, T["surface"])
    nw = btn_w("New profile", "plus")
    right = x + 1408
    b.rect(right - 32, y + 12, 32, 32, T["accent"], r=6)
    b.icon("chevron", right - 22, y + 22, 12, T["on-accent"], sw=1.5)
    b.line(right - 32, y + 16, right - 32, y + 40, T["accent-wash"])
    btn(b, right - 32 - nw, y + 12, "New profile", "plus", "primary")
    iw = btn_w("Import", "download", caret=True)
    ix = right - 32 - nw - 8 - iw
    btn(b, ix, y + 12, "Import", "download", caret=True)
    return {"import": (ix, y + 12, iw), "new": (right - 32, y + 12, 32)}


def selection_bar(b: Board, x, y, n: int, total: int) -> dict[str, tuple[float, float, float]]:
    """The selection bar (2.8). Gives the boxes of the pinned parts."""
    w = 1144
    b.rect(x, y, w, 40, T["sunken"], r=8, stroke=T["line"])
    checkbox(b, x + 12, y + 12, True)
    b.text(x + 38, y + 25, f"{n} selected", 13, T["ink"], 600)
    sa = x + 38 + text_width(f"{n} selected", 13, 600) + 16
    b.text(sa, y + 25, f"Select all {total}", 13, T["accent"], 500)
    cl = sa + text_width(f"Select all {total}", 13, 500) + 16
    b.text(cl, y + 25, "Clear", 13, T["ink-2"], 500)
    parts = [
        ("Launch", "play", "primary", True),
        ("Stop", "stop", "secondary", False),
        ("Proxy", None, "secondary", False),
        ("Move to group", None, "secondary", True),
        ("Tags", None, "secondary", True),
        ("More", None, "secondary", True),
    ]
    widths = [btn_w(t, i, c) for t, i, _, c in parts]
    bx = x + w - 4 - sum(widths) - 8 * (len(parts) - 1)
    boxes = {"count": (x + 12, y + 12, 16), "all": (sa, y, text_width(f"Select all {total}", 13, 500))}
    for (text, icon, variant, caret), bw in zip(parts, widths):
        btn(b, bx, y + 4, text, icon, variant, caret=caret)
        boxes[text] = (bx, y + 4, bw)
        bx += bw + 8
    return boxes


def board_home() -> None:
    width = 2 * APP_W + 64
    b = new_board(width + 2 * GUTTER, 150 + APP_H + 330, "Home: multi-select and the selection bar",
                  "Today: the shipped grid with 9 profiles. Target: 4 selected, the Launch menu open.")
    top = 150
    today = today_gap(b, GUTTER, top, APP_W, APP_H)
    b.column_head(today, "Today: profile list")
    tx = GUTTER + APP_W + 64
    frame = app_frame(b, tx, top)
    b.column_head(frame, "Target: 4 selected")
    tb = target_topbar(b, tx, top)

    b.text(tx + 264, top + 105, "All profiles", 22, T["ink"], 600)
    b.text(tx + 386, top + 105, "9 profiles", 12, T["ink-2"])
    sel = selection_bar(b, tx + 264, top + 128, 4, 9)
    selected = {"Shopper-US-03", "Shopper-US-04", "Shopper-US-05", "Shopper-US-06"}
    for i, p in enumerate(PROFILES):
        tile(b, tx + COLS[i % 3], top + ROWS[i // 3], p, selected=p[0] in selected, show_box=True)

    lx, ly, lw = sel["Launch"]
    menu(b, lx, ly + 38, 196, [("Launch visible", "play", False), ("Launch hidden", "eye", False)])

    b.pin(tb["import"][0] - 4, tb["import"][1] - 2, 1)
    b.pin(tb["new"][0] + 34, tb["new"][1] - 2, 1)
    b.pin(sel["count"][0] - 6, sel["count"][1] - 6, 2)
    b.pin(sel["all"][0] + sel["all"][2] / 2, sel["all"][1] - 4, 3)
    b.pin(tx + COLS[0] + 28, top + ROWS[1] - 2, 4)
    b.pin(lx + lw / 2, ly - 8, 5)
    mx, my, mw = sel["More"]
    b.pin(mx + mw + 4, my - 4, 6)
    tgx, tgy, tgw = sel["Tags"]
    b.pin(tgx + tgw / 2, tgy - 8, 7)

    b.legend(
        GUTTER,
        top + APP_H + 60,
        [
            (1, "Import and Create several", "Import opens CSV or backup. The New profile arrow opens Create several.", "D17"),
            (2, "Selection count", "Replaces the search row while a selection exists. Escape clears.", "D13"),
            (3, "Select all N", "Selects every profile that the current filter shows.", "D13"),
            (4, "Tile checkbox", "Shift-click selects the range in the shown order. Selected: outline and wash.", "D13"),
            (5, "Launch menu", "Visible or hidden. Starts one launch batch under the concurrency limit.", "D1, D4"),
            (6, "More", "Clone, Self-test and Delete. Delete opens the confirm.", "D3, D15"),
            (7, "Tags", "Shown only when profile-organisation has landed.", "D16"),
        ],
        width,
        cols=4,
    )
    b.save(OUT / "home-selection.svg")


# ---------- the progress panel ----------

PANEL_W, PANEL_H = 400, 760


def item_row(b: Board, x, y, w, name: str, state: str, tone: str, message: str | None = None) -> float:
    b.text(x + 16, y + 22, name, 13, T["ink"], 500)
    chip(b, x + w - 16 - (7 + 6 + 6 + text_width(state, 12, 500) + 7), y + 8, state, tone)
    h = 36
    if message:
        b.text(x + 16, y + 42, message, 12, T["danger"], 400, max_w=w - 32)
        h = 54
    b.line(x + 16, y + h, x + w - 16, y + h, T["line"])
    return h


def panel(b: Board, x, y, head: str, counts: list[tuple[str, int, str]], done: float, failed: float,
          rows: list[tuple], foot: list[tuple], note: str | None = None) -> dict[str, float]:
    b.rect(x, y, PANEL_W, PANEL_H, T["surface"], r=8, stroke=T["line"])
    b.text(x + 16, y + 32, head, 15, T["ink"], 600, max_w=PANEL_W - 60)
    b.icon("close", x + PANEL_W - 36, y + 18, 16, T["ink-2"], sw=1.5)
    by = y + 52
    bw = PANEL_W - 32
    b.rect(x + 16, by, bw, 8, T["sunken"], r=4)
    b.rect(x + 16, by, bw * done, 8, T["accent"], r=4)
    if failed:
        b.rect(x + 16 + bw * done, by, bw * failed, 8, T["danger"], r=0)
    cx = x + 16
    for text, n, tone in counts:
        cx += chip(b, cx, by + 20, f"{n} {text}", tone) + 6
    yy = by + 56
    if note:
        b.rect(x + 16, yy, PANEL_W - 32, 34, T["warn-wash"], r=6)
        b.icon("warn", x + 26, yy + 9, 16, T["warn"], sw=1.5)
        b.text(x + 50, yy + 22, note, 12, T["warn"], 500, max_w=PANEL_W - 76)
        yy += 46
    b.line(x, yy, x + PANEL_W, yy, T["line"])
    list_top = yy
    for r in rows:
        yy += item_row(b, x, yy, PANEL_W, *r)
    b.line(x, y + PANEL_H - 60, x + PANEL_W, y + PANEL_H - 60, T["line"])
    right = x + PANEL_W - 16
    for text, variant in reversed(foot):
        w = btn_w(text)
        right -= w
        btn(b, right, y + PANEL_H - 46, text, variant=variant)
        right -= 8
    return {"bar": by, "list": list_top, "foot": y + PANEL_H - 46}


def board_progress() -> None:
    width = 3 * PANEL_W + 2 * 64
    b = new_board(width + 2 * GUTTER, 150 + PANEL_H + 300, "Progress panel: one launch batch",
                  "Docked at the right of the home screen, 400 px wide. Three states of one batch of 24 hidden launches.")
    top = 150
    xs = [GUTTER + i * (PANEL_W + 64) for i in range(3)]
    heads = ["Running", "Cancelling", "Finished with failures"]
    for x, h in zip(xs, heads):
        b.column_head(Frame(x, top, PANEL_W, PANEL_H, top, top + PANEL_H), h)

    names = [f"Shopper-US-{n:02d}" for n in range(3, 25)]
    running_rows = [
        (names[0], "done", "ok"), (names[1], "done", "ok"), (names[2], "done", "ok"),
        (names[3], "failed", "danger", "already_running: profile is already running"),
        (names[4], "done", "ok"), (names[5], "running", "ok"), (names[6], "running", "ok"),
        (names[7], "queued", "neutral"), (names[8], "queued", "neutral"), (names[9], "queued", "neutral"),
        (names[10], "queued", "neutral"), (names[11], "queued", "neutral"),
    ]
    p1 = panel(b, xs[0], top, "Launch 24 profiles, hidden",
               [("done", 4, "ok"), ("failed", 1, "danger"), ("running", 2, "ok"), ("queued", 17, "neutral")],
               4 / 24, 1 / 24, running_rows, [("Cancel", "secondary")])

    cancel_rows = running_rows[:5] + [
        (names[5], "done", "ok"), (names[6], "running", "ok"),
        (names[7], "cancelled", "neutral"), (names[8], "cancelled", "neutral"), (names[9], "cancelled", "neutral"),
        (names[10], "cancelled", "neutral"), (names[11], "cancelled", "neutral"),
    ]
    panel(b, xs[1], top, "Launch 24 profiles, hidden",
          [("done", 5, "ok"), ("failed", 1, "danger"), ("running", 1, "ok"), ("cancelled", 17, "neutral")],
          5 / 24, 1 / 24, cancel_rows, [("Cancel", "secondary")], note="Cancelling, 1 launch finishes")

    fin_rows = [
        (names[3], "failed", "danger", "already_running: profile is already running"),
        (names[14], "failed", "danger", "low_memory: 1.2 GB free, 1.5 GB needed"),
        (names[15], "skipped", "warn", None), (names[16], "skipped", "warn", None),
        (names[0], "done", "ok"), (names[1], "done", "ok"), (names[2], "done", "ok"),
        (names[4], "done", "ok"), (names[5], "done", "ok"), (names[6], "done", "ok"),
    ]
    p3 = panel(b, xs[2], top, "Launch 24 profiles, hidden",
               [("done", 13, "ok"), ("failed", 2, "danger"), ("skipped", 9, "warn")],
               13 / 24, 2 / 24, fin_rows,
               [("Stop launched", "secondary"), ("Retry failed", "secondary"), ("Close", "primary")],
               note="Launch stopped: 1.2 GB free, 1.5 GB needed")

    b.pin(xs[0] + PANEL_W + 16, p1["bar"] + 4, 1)
    b.pin(xs[0] + PANEL_W + 16, p1["list"] + 3 * 36 + 20, 2)
    b.pin(xs[0] + PANEL_W + 16, p1["foot"] + 14, 3)
    b.pin(xs[1] + PANEL_W + 16, top + 52 + 56 + 17, 4)
    b.pin(xs[2] + PANEL_W + 16, top + 52 + 56 + 17, 5)
    b.pin(xs[2] + 8, p3["foot"] + 14, 6)
    b.legend(
        GUTTER,
        top + PANEL_H + 60,
        [
            (1, "Bar and counts", "Done, failed, skipped, running, queued, from GET /api/batches/:id every second.", "D14"),
            (2, "Item error", "The code and message of the single route, under the failed row.", "D3, D14"),
            (3, "Cancel", "Stops the start of new items. Items in flight finish.", "D7"),
            (4, "Cancelling", "Queued items turn cancelled at once. Launches in flight finish.", "D7"),
            (5, "Early stop", "low_memory or display_unavailable skips the rest with one line.", "D5, D6"),
            (6, "After the end", "Stop launched, and Retry failed on failed and skipped items.", "D7, D14"),
        ],
        width,
        cols=3,
    )
    b.save(OUT / "batch-progress.svg")


# ---------- CSV import ----------

WIDE_W = 880


def board_csv() -> None:
    width = 2 * WIDE_W + 64
    h1, h2 = 420, 640
    b = new_board(width + 2 * GUTTER, 150 + h2 + 300, "Profiles from CSV",
                  "A wide dialog in two steps: pick the file, then the preview of every row.")
    top = 150
    x1, x2 = GUTTER, GUTTER + WIDE_W + 64
    b.column_head(Frame(x1, top, WIDE_W, h1, top, top + h1), "Step 1: pick a file")
    b.column_head(Frame(x2, top, WIDE_W, h2, top, top + h2), "Step 2: preview, 2 rows with errors")

    body = dialog(b, x1, top, WIDE_W, h1, "Profiles from CSV", [("Cancel", "secondary"), ("Preview", "primary", True)])
    b.text(x1 + 24, body + 16, "One profile per row. The first line names the columns.", 14, T["ink-2"])
    label(b, x1 + 24, body + 50, "Columns")
    b.rect(x1 + 24, body + 60, WIDE_W - 48, 40, T["sunken"], r=6, stroke=T["line"])
    header = "name,group,device,proxy,locale,start_pages,tags,notes,cookies_file"
    b.text(x1 + 36, body + 85, header, 13, T["ink"], 400, font=MONO)
    btn(b, x1 + WIDE_W - 24 - btn_w("Copy header") - 8, body + 64, "Copy header", h=32)
    hint(b, x1 + 24, body + 122, "name is required. start_pages and tags need profile organisation; cookies_file needs cookie import.")
    b.rect(x1 + 24, body + 140, WIDE_W - 48, 120, T["surface"], r=8, stroke=T["line-strong"], dash="6 4")
    b.icon("download", x1 + WIDE_W / 2 - 8, body + 166, 16, T["ink-2"], sw=1.5)
    b.text(x1 + WIDE_W / 2, body + 204, "Drop a .csv file here, or choose one", 14, T["ink"], 500, anchor="middle")
    b.text(x1 + WIDE_W / 2, body + 226, "UTF-8, comma or semicolon, 1000 rows and 2 MB at most", 12, T["ink-3"], anchor="middle")

    body = dialog(b, x2, top, WIDE_W, h2, "Profiles from CSV",
                  [("Back", "secondary"), ("Create 46 valid rows", "primary")])
    b.text(x2 + 24, body + 16, "shop-us-batch.csv, 48 rows", 14, T["ink"], 600)
    cx = x2 + 24 + text_width("shop-us-batch.csv, 48 rows", 14, 600) + 12
    cx += chip(b, cx, body + 2, "46 valid", "ok") + 6
    cx += chip(b, cx, body + 2, "2 with errors", "danger") + 6
    chip(b, cx, body + 2, "3 warnings", "warn")

    cols = [("Row", 44), ("Name", 128), ("Group", 118), ("Device", 182), ("Proxy", 176), ("Locale", 56), ("Check", 128)]
    tx, ty = x2 + 24, body + 34
    tw = WIDE_W - 48
    b.rect(tx, ty, tw, 32, T["sunken"], r=6)
    cxx = tx + 10
    for name, w in cols:
        b.text(cxx, ty + 21, name, 12, T["ink-2"], 600)
        cxx += w
    rows = [
        ("2", "Shopper-US-07", "Shop US", "Dell Latitude 5440 (i5-1345U)", "SOCKS5 203.0.113.7:1080", "en-US", None, None),
        ("3", "Shopper-US-08", "Shop US", "Google Pixel 8", "HTTP 203.0.113.8:8000", "en-US", None, None),
        ("4", "Shopper-US-09", "Shop CA (new)", "filter os=Windows: 14 match", "HTTP 203.0.113.8:8000", "en-US",
         ("warn", "shared exit"), "Row 3 uses the same exit 203.0.113.8:8000."),
        ("5", "Shopper-US-02", "Shop US", "MacBook Air 13-inch (M2, 2022)", "none", "en-US",
         ("warn", "duplicate name"), "A profile with this name exists."),
        ("6", "Shopper-US-10", "Shop US", "filter os=iOS: 0 match", "none", "en-UK",
         ("danger", "2 errors"), "device: no complete device matches os=iOS. locale: en-UK is unknown."),
        ("7", "Shopper-US-11", "Shop US", "Google Pixel 9", "203.0.113.11:abc", "en-US",
         ("danger", "1 error"), "proxy: the port abc is not a number (line 7)."),
        ("8", "Shopper-US-12", "Shop US", "Windows 11, ThinkPad T14", "HTTP 203.0.113.12:8000", "en-US",
         ("warn", "tags ignored"), None),
    ]
    rows[6] = ("8", "Shopper-US-12", "Shop US", "HP Pavilion 15-eg0xxx (i7-1165G7, MX450)", "HTTP 203.0.113.12:8000", "en-US",
               ("warn", "device shortfall"), "WebGPU limit maxTextureDimension2D 16384 exceeds the host 8192.")
    yy = ty + 32
    for r in rows:
        rh = 52 if r[7] else 34
        if r[6] and r[6][0] == "danger":
            b.rect(tx, yy, tw, rh, T["danger-wash"])
        cxx = tx + 10
        for (name, w), val in zip(cols[:-1], r[:6]):
            mono = name == "Proxy"
            b.text(cxx, yy + 22, val, 11 if mono else 13, T["ink"], 400, font=MONO if mono else None, max_w=w - 12)
            cxx += w
        if r[6]:
            chip(b, cxx, yy + 8, r[6][1], r[6][0])
        else:
            chip(b, cxx, yy + 8, "ok", "ok")
        if r[7]:
            b.text(tx + 54, yy + 42, r[7], 12, T["danger"] if r[6][0] == "danger" else T["warn"], 400, max_w=tw - 64)
        b.line(tx, yy + rh, tx + tw, yy + rh, T["line"])
        yy += rh
    b.text(tx, yy + 22, "41 more rows", 12, T["ink-3"])
    sk_y = top + h2 - 60 - 40
    checkbox(b, x2 + 24, sk_y + 6, True)
    b.text(x2 + 48, sk_y + 19, "Skip the 2 rows with errors", 13, T["ink"], 500)

    b.pin(x1 + WIDE_W - 24 - btn_w("Copy header") - 22, top + 56 + 60 + 20, 1)
    b.pin(x2 + 24 + 44 + 128 + 118 + 60, ty - 2, 2)
    b.pin(x2 + WIDE_W - 30, ty + 32 + 34 + 34 + 52 + 52 + 14, 3)
    b.pin(x2 + 20, sk_y + 2, 4)
    b.pin(x2 + WIDE_W - 30, top + h2 - 52, 5)
    b.legend(
        GUTTER,
        top + h2 + 60,
        [
            (1, "Columns", "The header line and Copy header. An unknown column refuses the file.", "D8"),
            (2, "Device filter", "Shows the filter and its match count. The run deals devices with spread.", "D10"),
            (3, "Row errors", "Per column, with the code. Credentials never show in the proxy column.", "D8, R1"),
            (4, "Skip invalid", "Sends skipInvalid. Off, any invalid row refuses the batch.", "D8"),
            (5, "Create", "Starts a createFromCsv batch. The progress panel opens.", "D1, D9"),
        ],
        width,
        cols=3,
    )
    b.save(OUT / "csv-import.svg")


# ---------- create several ----------

NORMAL_W = 480


def board_quick() -> None:
    h = 760
    width = NORMAL_W + 64 + 420
    b = new_board(width + 2 * GUTTER, 150 + h + 60, "Create several",
                  "A normal-width dialog behind the New profile arrow. It starts one createMany batch.")
    top = 150
    x = GUTTER
    b.column_head(Frame(x, top, NORMAL_W, h, top, top + h), "Target: create 10 profiles")
    body = dialog(b, x, top, NORMAL_W, h, "Create several", [("Cancel", "secondary"), ("Create 10 profiles", "primary")])
    fx, fw = x + 24, NORMAL_W - 48
    y = body + 8
    label(b, fx, y + 12, "Count")
    label(b, fx + 132, y + 12, "Name pattern")
    box(b, fx, y + 20, 116, "10")
    box(b, fx + 132, y + 20, fw - 132, "Shopper-US-{n}", mono=True)
    hint(b, fx + 132, y + 68, "Shopper-US-07 to Shopper-US-16", fw - 132)
    y += 84
    label(b, fx, y + 12, "Start number")
    label(b, fx + 132, y + 12, "Group")
    box(b, fx, y + 20, 116, "7")
    box(b, fx + 132, y + 20, fw - 132, "Shop US", select=True)
    y += 84
    label(b, fx, y + 12, "Device")
    seg = ["Random", "Filter", "One device"]
    sx = fx
    for i, s in enumerate(seg):
        w = text_width(s, 13, 500) + 28
        b.rect(sx, y + 20, w, 32, T["accent-wash"] if i == 1 else T["surface"], r=6,
               stroke=T["accent"] if i == 1 else T["line-strong"])
        b.text(sx + 14, y + 40.5, s, 13, T["accent-ink"] if i == 1 else T["ink"], 500)
        sx += w + 6
    y += 60
    third = (fw - 16) / 3
    box(b, fx, y, third, "Windows", select=True)
    box(b, fx + third + 8, y, third, "Desktop", select=True)
    box(b, fx + 2 * third + 16, y, third, "Chrome 141", select=True)
    hint(b, fx, y + 48, "14 complete devices match, 12 fit this computer", fw)
    y += 62
    b.add('<g>')
    b.rect(fx + fw - 44, y, 44, 26, T["accent"], r=13)
    b.circle(fx + fw - 13, y + 13, 10, T["surface"])
    b.add("</g>")
    b.text(fx, y + 17, "Spread devices", 13, T["ink"], 600)
    hint(b, fx, y + 34, "Each device once before any repeats", fw - 60)
    y += 52
    label(b, fx, y + 12, "Locale")
    b.rect(fx, y + 20, fw, 32, T["surface"], r=6, stroke=T["line-strong"])
    flag(b, fx + 10, y + 30, "US")
    b.text(fx + 36, y + 40.5, "English (United States)", 13, T["ink"])
    b.icon("chevron", fx + fw - 22, y + 30, 12, T["ink-2"], sw=1.5)
    y += 68
    label(b, fx, y + 12, "Proxy")
    opts = [("None", False), ("Pasted list", True), ("Provider lease", False)]
    ox = fx
    for s, on in opts:
        radio(b, ox, y + 22, on)
        b.text(ox + 22, y + 35, s, 13, T["ink"])
        ox += 22 + text_width(s, 13) + 20
    y += 46
    b.rect(fx, y, fw, 76, T["surface"], r=6, stroke=T["line-strong"])
    for i, line in enumerate(["socks5://u7:pw7@203.0.113.7:1080", "203.0.113.8:8000:u8:pw8", "203.0.113.9:8000:u9:pw9"]):
        b.text(fx + 10, y + 20 + i * 20, line, 12, T["ink"], 400, font=MONO)
    hint(b, fx, y + 92, "3 lines for 10 profiles. Round robin repeats them.", fw - 120, tone="warn")
    b.text(fx + fw - 92, y + 92, "Round robin", 12, T["ink"], 500)
    checkbox(b, fx + fw - 112, y + 80, True, 14)
    y += 104
    label(b, fx, y + 12, "Notes")
    box(b, fx, y + 20, fw, "", "Optional, up to 4000 characters")

    b.pin(x + NORMAL_W + 16, body + 96, 1)
    b.pin(x + NORMAL_W + 16, body + 8 + 168 + 50, 2)
    b.pin(x + NORMAL_W + 16, body + 8 + 168 + 60 + 62 + 12, 3)
    b.pin(x + NORMAL_W + 16, body + 8 + 168 + 60 + 62 + 52 + 68 + 46 + 92 - 6, 4)
    lx = x + NORMAL_W + 64
    b.legend(
        lx,
        top + 20,
        [
            (1, "Name pattern", "{n} is zero-padded. The start is the next free number of the pattern.", "D17, D18"),
            (2, "Device rule", "Random, a filter or one device. The hint counts matches and fits.", "D10"),
            (3, "Spread devices", "On deals each matching device once before any repeats.", "D10"),
            (4, "Proxy rule", "One each, round robin or a provider lease. Fewer lines than profiles need round robin.", "D11"),
        ],
        420,
        cols=1,
    )
    b.save(OUT / "quick-create.svg")


# ---------- assign proxies ----------

def board_proxy() -> None:
    h = 600
    width = WIDE_W
    b = new_board(width + 2 * GUTTER, 150 + h + 300, "Assign proxies to the selection",
                  "A wide dialog from Proxy in the selection bar, for 4 selected profiles.")
    top = 150
    x = GUTTER
    b.column_head(Frame(x, top, WIDE_W, h, top, top + h), "Target: one each from a pasted list")
    body = dialog(b, x, top, WIDE_W, h, "Proxies for 4 profiles", [("Cancel", "secondary"), ("Assign 4 proxies", "primary")])
    fx = x + 24
    modes = [("One each", True), ("Round robin", False), ("One shared", False), ("Provider lease", False), ("Remove proxy", False)]
    mx = fx
    for s, on in modes:
        w = text_width(s, 13, 500) + 28
        b.rect(mx, body + 8, w, 32, T["accent-wash"] if on else T["surface"], r=6,
               stroke=T["accent"] if on else T["line-strong"])
        b.text(mx + 14, body + 28.5, s, 13, T["accent-ink"] if on else T["ink"], 500)
        mx += w + 6
    lw = 400
    label(b, fx, body + 70, "Proxy lines")
    b.text(fx + lw, body + 70, "5 lines", 12, T["ink-3"], anchor="end")
    b.rect(fx, body + 80, lw, 196, T["surface"], r=6, stroke=T["line-strong"])
    lines = ["socks5://shopus3:pw3@203.0.113.21:1080", "socks5://shopus4:pw4@203.0.113.22:1080",
             "203.0.113.23:8000:shopus5:pw5", "203.0.113.24:8000:shopus6:pw6", "203.0.113.25:8000:spare:pw9"]
    for i, ln in enumerate(lines):
        b.text(fx + 26, body + 102 + i * 20, ln, 12, T["ink"], 400, font=MONO)
        b.text(fx + 10, body + 102 + i * 20, str(i + 1), 11, T["ink-3"], 400, font=MONO)
    hint(b, fx, body + 294, "http://, https://, socks5://, host:port, host:port:user:pass, user:pass@host:port", lw)
    hint(b, fx, body + 312, "A line with no scheme is HTTP.", lw)
    btn(b, fx, body + 328, "Import from a provider", "download")

    px = fx + lw + 24
    pw = WIDE_W - 48 - lw - 24
    label(b, px, body + 70, "Who gets which proxy")
    b.rect(px, body + 80, pw, 196, T["sunken"], r=6, stroke=T["line"])
    pairs = [("Shopper-US-03", "SOCKS5 203.0.113.21:1080"), ("Shopper-US-04", "SOCKS5 203.0.113.22:1080"),
             ("Shopper-US-05", "HTTP 203.0.113.23:8000"), ("Shopper-US-06", "HTTP 203.0.113.24:8000")]
    for i, (n, pr) in enumerate(pairs):
        yy = body + 80 + 12 + i * 40
        b.text(px + 12, yy + 14, n, 13, T["ink"], 500)
        b.text(px + 12, yy + 31, pr, 12, T["ink-2"], 400, font=MONO)
    b.text(px + 12, body + 80 + 12 + 4 * 40 + 14, "1 line stays unused.", 12, T["ink-3"])

    wy = body + 380
    b.rect(fx, wy, WIDE_W - 48, 56, T["warn-wash"], r=6)
    b.icon("warn", fx + 12, wy + 10, 16, T["warn"], sw=1.5)
    b.text(fx + 36, wy + 23, "Shopper-US-04 shares its proxy with Shopper-US-04 copy.", 13, T["warn"], 600)
    b.text(fx + 36, wy + 42, "It gets a new proxy. Shopper-US-04 copy keeps the current one.", 12, T["warn"])
    hint(b, fx, wy + 82, "Passwords go to the keychain of this computer. The batch keeps no line.", WIDE_W - 48)

    b.pin(fx + 6, body + 4, 1)
    b.pin(fx + lw - 6, body + 86, 2)
    b.pin(px + pw - 6, body + 86, 3)
    b.pin(fx + btn_w("Import from a provider", "download") + 10, body + 330, 4)
    b.pin(fx + WIDE_W - 54, wy + 4, 5)
    b.legend(
        GUTTER,
        top + h + 60,
        [
            (1, "Mode", "One each, round robin, one shared, provider lease or none.", "D11"),
            (2, "Lines", "All lines parse before the first write. A bad line names its number.", "D11, D12"),
            (3, "Pairs", "The first 10 pairs in the shown order, with no credentials.", "D11, R1"),
            (4, "Provider import", "Fills the list from the provider, with one password for all lines.", "D11"),
            (5, "Shared row", "A profile on a shared row gets its own row. The other keeps its proxy.", "D11"),
        ],
        width,
        cols=3,
    )
    b.save(OUT / "assign-proxy.svg")


# ---------- delete confirm ----------

def board_delete() -> None:
    h1, h2 = 330, 270
    width = 2 * NORMAL_W + 64
    b = new_board(width + 2 * GUTTER, 150 + h1 + 200, "Delete confirm for the selection",
                  "Left: before profile organisation, a permanent delete of 12. Right: with its trash.")
    top = 150
    x1, x2 = GUTTER, GUTTER + NORMAL_W + 64
    b.column_head(Frame(x1, top, NORMAL_W, h1, top, top + h1), "No trash: 12 profiles")
    b.column_head(Frame(x2, top, NORMAL_W, h2, top, top + h2), "With trash: 12 profiles")
    body = dialog(b, x1, top, NORMAL_W, h1, "Delete 12 profiles?",
                  [("Cancel", "secondary"), ("Delete 12 permanently", "danger-solid", True)])
    fx, fw = x1 + 24, NORMAL_W - 48
    b.text(fx, body + 16, "Shopper-US-03, Shopper-US-04, Shopper-US-05,", 14, T["ink"])
    b.text(fx, body + 36, "Shopper-US-06, Demo-DE-01 and 7 more.", 14, T["ink"])
    b.text(fx, body + 66, "Their cookies, history and proxies go too.", 13, T["danger"], 500)
    b.text(fx, body + 86, "This cannot be undone.", 13, T["danger"], 500)
    label(b, fx, body + 122, "Type 12 to confirm")
    box(b, fx, body + 132, 120, "1")
    b.rect(fx + 18, body + 140, 1.5, 16, T["ink"])
    pin_typed = (fx + 120 + 18, body + 148)

    body = dialog(b, x2, top, NORMAL_W, h2, "Move 12 profiles to the trash?",
                  [("Cancel", "secondary"), ("Move 12 to trash", "danger-solid")])
    fx = x2 + 24
    b.text(fx, body + 16, "Shopper-US-03, Shopper-US-04, Shopper-US-05,", 14, T["ink"])
    b.text(fx, body + 36, "Shopper-US-06, Demo-DE-01 and 7 more.", 14, T["ink"])
    b.text(fx, body + 66, "The trash can restore them. Running profiles stop first.", 13, T["ink-2"], max_w=fw)

    b.pin(*pin_typed, 1)
    b.pin(x1 + NORMAL_W + 16, top + h1 - 30, 2)
    b.pin(x2 + NORMAL_W + 16, top + h2 - 30, 3)
    b.legend(
        GUTTER,
        top + h1 + 60,
        [
            (1, "Typed count", "10 or more profiles with no trash need the number typed.", "D15"),
            (2, "Permanent", "Disabled until the count matches. Starts one delete batch.", "D15"),
            (3, "Trash", "When profile organisation lands, the same batch moves to the trash.", "D15, D16"),
        ],
        width,
        cols=3,
    )
    b.save(OUT / "delete-confirm.svg")


if __name__ == "__main__":
    board_home()
    board_progress()
    board_csv()
    board_quick()
    board_proxy()
    board_delete()
