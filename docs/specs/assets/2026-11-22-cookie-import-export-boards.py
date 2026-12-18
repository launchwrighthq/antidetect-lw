"""Design boards for the cookie import and export spec (2026-11-22-cookie-import-export.md, 2.12).

Colours come from app/ui/src/styles/tokens.css, sizes from ui/kit.css, icons from
app/ui/src/ui/icons.tsx. Run: python3 docs/specs/assets/2026-11-22-cookie-import-export-boards.py
It writes the SVGs. Render each with boards.render() and look at the PNG before a commit.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / ".claude/skills/lw-spec-mockup"))

from boards import GUTTER, ICON_LOADERS, Board, Frame, text_width  # noqa: E402
from boards import tokens as load_tokens  # noqa: E402

OUT = Path(__file__).resolve().parent / "2026-11-22-cookie-import-export"
UI = ROOT / "app/ui/src"
T = load_tokens(str(UI / "styles/tokens.css"), "light")

# Profile data of the demo tile: the automatic colour of Shopper-US-01.
PROFILE_COLOR = "#dc2626"
PROFILE = "Shopper-US-01"
# The locale flag of the demo tile (en-GB). A worktree has no node_modules, so the main checkout serves.
FLAG_GB = "app/ui/node_modules/country-flag-icons/3x2/GB.svg"


def flag_path() -> Path:
    for base in (ROOT, ROOT.parents[2]):
        found = base / FLAG_GB
        if found.exists():
            return found
    raise FileNotFoundError(f"no {FLAG_GB}: run pnpm install")


def app_icon(source: Path, name: str) -> tuple[str, str, bool]:
    """One entry of the PATHS table of icons.tsx as SVG nodes on its 16-unit grid."""
    table = source.read_text()
    found = re.search(rf"^  {name}: (.*?)(?=^  \w+: |^\}} satisfies)", table, re.S | re.M)
    if not found:
        raise KeyError(f"no icon {name!r} in {source}")
    jsx = found.group(1).replace("{...FILL}", 'fill="currentColor" stroke="none"')
    return "".join(re.findall(r"<(?:path|circle|rect)\b[^>]*/>", jsx)), "0 0 16 16", False


ICON_LOADERS["app-tsx"] = app_icon


def today_gap(b: Board, x, y, w, h) -> None:
    """A plain box in the Today column: the repository keeps no capture of a live install."""
    b.rect(x, y, w, h, T["surface"], r=8, stroke=T["line"], dash="6 6")
    b.text(x + w / 2, y + h / 2, "Capture not kept in the repository", 13, T["ink-2"], 500,
           anchor="middle")


def new_board(w: int, h: int) -> Board:
    b = Board(w, h, icons=str(UI / "ui/icons.tsx"), icon_source="app-tsx")
    plex = b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-400.woff2", "400")
    b.font = f"{plex}, system-ui, sans-serif"
    b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-500.woff2", "500")
    b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-600.woff2", "600")
    return b


def kit_button(b: Board, x, y, label: str, variant: str = "secondary", icon: str | None = None,
               h: int = 32, disabled: bool = False) -> float:
    """A kit .btn: 6 px radius, 13 px 500 text. Gives its width."""
    fill, stroke, ink = {
        "primary": (T["accent"], T["accent"], T["on-accent"]),
        "secondary": (T["surface"], T["line-strong"], T["ink"]),
        "danger": (T["surface"], T["line-strong"], T["danger"]),
    }[variant]
    pad = 12 if h == 32 else 10
    w = pad + (22 if icon else 0) + text_width(label, 13, 500) + pad
    op = 0.4 if disabled else None
    b.rect(x, y, w, h, fill, r=6, stroke=stroke, opacity=op)
    tx = x + pad
    if icon:
        b.icon(icon, tx, y + h / 2 - 8, 16, ink, sw=1.5)
        tx += 22
    b.text(tx, y + h / 2 + 4.5, label, 13, T["ink-3"] if disabled else ink, 500)
    return w


def banner(b: Board, x, y, w, tone: str, rows: list[str]) -> float:
    """A kit .banner with its icon. Gives the y under it."""
    fill, mark, icon = {
        "warn": (T["warn-wash"], T["warn"], "warn"),
        "ok": (T["accent-wash"], T["accent"], "check"),
        "info": (T["accent-wash"], T["accent"], "info"),
        "danger": (T["danger-wash"], T["danger"], "warn"),
    }[tone]
    h = 20 + 20 * len(rows)
    b.rect(x, y, w, h, fill, r=8)
    b.icon(icon, x + 14, y + 12, 16, mark, sw=1.5)
    for i, row in enumerate(rows):
        b.text(x + 40, y + 25 + i * 20, row, 14, T["ink"])
    return y + h


def radio(b: Board, x, y, label: str, on: bool, hint: str = "") -> float:
    b.circle(x + 8, y + 9, 7, T["surface"], stroke=T["accent"] if on else T["line-strong"], sw=1.5)
    if on:
        b.circle(x + 8, y + 9, 3.5, T["accent"])
    b.text(x + 24, y + 14, label, 14, T["ink"])
    if hint:
        b.text(x + 24, y + 32, hint, 12, T["ink-3"])
        return y + 44
    return y + 26


def dialog(b: Board, x, y, w, h, title: str, actions: list[tuple[str, str]]) -> tuple[float, float]:
    """A kit .dialog with head, body and foot. Gives the top left of the body."""
    b.rect(x, y, w, h, T["surface"], r=12, stroke=T["line"])
    b.text(x + 24, y + 36, title, 16, T["ink"], 600)
    b.icon("close", x + w - 40, y + 22, 16, T["ink-2"], sw=1.5)
    foot = y + h - 60
    b.line(x, foot, x + w, foot, T["line"])
    right = x + w - 24
    for label, variant in reversed(actions):
        bw = 12 + text_width(label, 13, 500) + 12
        right -= bw
        kit_button(b, right, foot + 14, label, variant)
        right -= 8
    return x + 24, y + 60


def field_label(b: Board, x, y, label: str) -> None:
    b.text(x, y, label, 13, T["ink-2"], 500)


def input_box(b: Board, x, y, w, value: str, placeholder: bool = False) -> None:
    b.rect(x, y, w, 32, T["surface"], r=6, stroke=T["line-strong"])
    b.text(x + 10, y + 21, value, 14, T["ink-3"] if placeholder else T["ink"])


def chip(b: Board, x, y, label: str, tone: str) -> float:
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


# Board 1: the tile menu.

TILE_W, TILE_H = 370, 159
MENU_ITEMS = ["Edit", "Clone", "Check proxy", "Self-test", "Import cookies", "Export cookies", "Delete"]


def tile(b: Board, x, y) -> None:
    """The running demo tile."""
    b.rect(x, y, TILE_W, TILE_H, T["surface"], r=8, stroke=T["accent"], sw=2)
    b.clip(x, y, TILE_W, TILE_H, 8)
    b.rect(x, y, 4, TILE_H, PROFILE_COLOR)
    b.clip_end()
    cx = x + 20
    b.circle(cx + 18, y + 35, 18, PROFILE_COLOR)
    b.text(cx + 18, y + 40, "SU", 14, T["on-accent"], 600, anchor="middle")
    b.text(cx + 48, y + 32, PROFILE, 14, T["ink"], 600)
    b.image(flag_path(), cx + 48 + text_width(PROFILE, 14, 600) + 8, y + 21, 18, 12, r=2)
    b.text(cx + 48, y + 49, "Android, Chrome 141", 12, T["ink-2"])
    chip_x = cx
    for label, tone in (("running", "ok"), ("no proxy", "warn"), ("trust n/a", "neutral")):
        chip_x += chip(b, chip_x, y + 67, label, tone) + 6
    b.line(cx, y + 101, x + TILE_W - 17, y + 101, T["line"])
    kit_button(b, cx, y + 114, "Stop", icon="stop", h=28)
    b.icon("more", x + TILE_W - 17 - 22, y + 120, 16, T["ink-2"], sw=1.5)


def menu(b: Board, x, y) -> dict[str, float]:
    """The kit .menu under the tile. Gives the y of each item."""
    w, h = 180, 8 + 32 * len(MENU_ITEMS)
    b.rect(x, y, w, h, T["surface"], r=8, stroke=T["line"])
    ys: dict[str, float] = {}
    for i, label in enumerate(MENU_ITEMS):
        iy = y + 4 + i * 32
        ys[label] = iy
        if label == "Import cookies":
            b.rect(x + 4, iy, w - 8, 32, T["hover"], r=6)
        ink = T["danger"] if label == "Delete" else T["ink"]
        b.text(x + 14, iy + 21, label, 14, ink)
    return ys


def board_tile_menu() -> None:
    cw, ch = 376, 384
    width = 2 * cw + 64
    b = new_board(width + 2 * GUTTER, 740)
    b.title("Tile menu: cookie actions", "The overflow menu of a running profile.")
    top = 150
    today = Frame(GUTTER, top, cw, ch, top, top + ch)
    target = Frame(GUTTER + cw + 64, top, cw, ch, top, top + ch)
    b.column_head(today, "Today")
    b.column_head(target, "Target")
    today_gap(b, today.x, top, cw, ch)
    b.rect(target.x, top, cw, ch, T["surface"], r=8)
    tile(b, target.x + 3, top + 3)
    ys = menu(b, target.x + 176, top + 148 - 4 + 4)
    b.pin(target.x + 176 + 180 + 14, ys["Import cookies"] + 16, 1)
    b.pin(target.x + 176 + 180 + 14, ys["Export cookies"] + 16, 2)
    b.legend(
        GUTTER,
        top + ch + 60,
        [
            (1, "Import cookies", "Opens the import dialog. Works on a running and on a stopped profile.", "R21"),
            (2, "Export cookies", "Opens the export dialog. A stopped profile gets the start offer.", "R21"),
        ],
        width,
        cols=2,
    )
    b.save(OUT / "tile-menu.svg")


# Board 2: the import dialog.

DLG_W, DLG_H = 480, 380
WIDE_W = 700
RESULT_H = 470


def import_pick(b: Board, x, y) -> None:
    bx, by = dialog(b, x, y, DLG_W, DLG_H, f"Import cookies into {PROFILE}",
                    [("Cancel", "secondary"), ("Check file", "primary")])
    field_label(b, bx, by + 14, "Cookie file")
    bw = kit_button(b, bx, by + 26, "Choose file", icon="download")
    b.text(bx + bw + 12, by + 47, "shopper-us.json", 14, T["ink"])
    b.text(bx, by + 78, "JSON or Netscape cookies.txt, up to 4 MB.", 12, T["ink-3"])
    field_label(b, bx, by + 120, "Mode")
    ry = radio(b, bx, by + 132, "Merge with the current cookies", True)
    radio(b, bx, ry + 4, "Replace all cookies", False, "Deletes every cookie of the profile first.")


def preview_counts(b: Board, bx, by) -> float:
    b.text(bx, by + 18, "214 cookies ready, from 37 sites", 14, T["ink"], 600)
    cx = bx
    for label, tone in (("214 ready", "ok"), ("6 expired", "neutral"), ("2 too large", "neutral")):
        cx += chip(b, cx, by + 32, label, tone) + 6
    b.text(bx, by + 76, "Expired and too large cookies stay out.", 12, T["ink-3"])
    return by + 92


def import_preview(b: Board, x, y, stopped: bool) -> tuple[float, float]:
    action = "Queue 214 cookies" if stopped else "Import 214 cookies"
    bx, by = dialog(b, x, y, DLG_W, DLG_H, f"Import cookies into {PROFILE}",
                    [("Back", "secondary"), (action, "primary")])
    ny = preview_counts(b, bx, by)
    warn_y = ny
    ny = banner(b, bx, ny, DLG_W - 48, "warn",
                ["41 cookies are for .de sites.", "The proxy last exited in US."]) + 12
    note_y = ny
    if stopped:
        banner(b, bx, ny, DLG_W - 48, "info",
               ["The profile is stopped. The cookies go in", "at its next start, before any page loads."])
    return warn_y, note_y


RESULT_ROWS = [
    ("refused", "danger", "__Host-sid", ".mail.example.de", "EXCLUDE_INVALID_PREFIX"),
    ("refused", "danger", "NID", ".google.com", "EXCLUDE_SAMESITE_NONE_INSECURE"),
    ("refused", "danger", "pref", "shop.example", "EXCLUDE_INVALID_DOMAIN"),
    ("evicted", "warn", "tr_c", ".ads.example.net", "dropped by the cookie store"),
    ("skipped", "neutral", "_ga", ".shop.example.com", "expired"),
    ("skipped", "neutral", "cart_blob", "shop.example.com", "too_large"),
]


def import_result(b: Board, x, y) -> tuple[float, float]:
    bx, by = dialog(b, x, y, WIDE_W, RESULT_H, f"Import cookies into {PROFILE}", [("Done", "primary")])
    banner_y = by
    ny = banner(b, bx, by, WIDE_W - 48, "ok", ["210 written, 3 refused, 1 evicted, 8 left out."]) + 14
    b.rect(bx, ny, 32, 18, T["accent"], r=9)
    b.circle(bx + 23, ny + 9, 7, T["surface"])
    b.text(bx + 42, ny + 14, "Show problems only", 13, T["ink"], 500)
    toggle_y = ny
    ny += 32
    cols = [bx, bx + 92, bx + 210, bx + 380]
    for cx, head in zip(cols, ("Status", "Name", "Domain", "Reason")):
        b.text(cx, ny + 14, head, 12, T["ink-3"], 600)
    ny += 22
    b.line(bx, ny, bx + WIDE_W - 48, ny, T["line"])
    for status, tone, name, domain, reason in RESULT_ROWS:
        chip(b, cols[0], ny + 5, status, tone)
        b.text(cols[1], ny + 19, name, 13, T["ink"], max_w=112)
        b.text(cols[2], ny + 19, domain, 13, T["ink-2"], max_w=164)
        b.text(cols[3], ny + 19, reason, 13, T["ink-2"], max_w=WIDE_W - 48 - 380)
        ny += 30
        b.line(bx, ny, bx + WIDE_W - 48, ny, T["line"])
    b.text(bx, ny + 20, "6 more problems", 12, T["ink-3"])
    return banner_y, toggle_y


def board_import() -> None:
    width = DLG_W + 64 + WIDE_W
    rh = DLG_H
    b = new_board(width + 2 * GUTTER, 150 + rh + 90 + RESULT_H + 60 + 190)
    b.title("Import dialog: pick, preview, result", "One profile. The stopped preview queues the cookies.")
    top = 150
    f_pick = Frame(GUTTER, top, DLG_W, rh, top, top + rh)
    f_prev = Frame(GUTTER + DLG_W + 64, top, DLG_W, rh, top, top + rh)
    top2 = top + rh + 90
    f_stop = Frame(GUTTER, top2, DLG_W, rh, top2, top2 + rh)
    f_res = Frame(GUTTER + DLG_W + 64, top2, WIDE_W, RESULT_H, top2, top2 + RESULT_H)
    b.column_head(f_pick, "Target: 1 pick")
    b.column_head(f_prev, "Target: 2 preview, running profile")
    b.column_head(f_stop, "Target: 2 preview, stopped profile")
    b.column_head(f_res, "Target: 3 result")
    import_pick(b, f_pick.x, top)
    b.pin(f_pick.x + DLG_W + 22, top + 60 + 132 + 9, 1)
    warn_y, _ = import_preview(b, f_prev.x, top, stopped=False)
    b.pin(f_prev.x + DLG_W + 22, warn_y + 20, 2)
    _, note_y = import_preview(b, f_stop.x, top2, stopped=True)
    b.pin(f_stop.x + DLG_W + 22, note_y + 20, 3)
    banner_y, toggle_y = import_result(b, f_res.x, top2)
    b.pin(f_res.x + WIDE_W + 22, banner_y + 20, 4)
    b.pin(f_res.x + 220, toggle_y + 9, 5)
    b.legend(
        GUTTER,
        top2 + RESULT_H + 50,
        [
            (1, "Mode", "Merge keeps other cookies. Replace asks once more, then deletes all first.", "D11"),
            (2, "Country warning", "Country-code TLD against the last proxy exit country. Never blocks.", "R15"),
            (3, "Queued", "A stopped profile gets the cookies at its next start, before any page loads.", "R6"),
            (4, "Counts", "One line per cookie: written, refused, evicted or skipped. No value shown.", "R13"),
            (5, "Problems filter", "Hides written cookies. The engine reason passes through as it is.", "R22"),
        ],
        width,
        cols=3,
    )
    b.save(OUT / "import-flow.svg")


# Board 3: the export dialog.

def export_running(b: Board, x, y, h) -> tuple[float, float]:
    bx, by = dialog(b, x, y, DLG_W, h, f"Export cookies from {PROFILE}",
                    [("Cancel", "secondary"), ("Export 214 cookies", "primary")])
    ny = banner(b, bx, by, DLG_W - 48, "danger", [
        "This file holds sign-in sessions. Anyone with",
        "it can sign in to these sites as this profile.",
        "Keep it private and delete it after use.",
    ])
    warn_y = by
    field_label(b, bx, ny + 30, "Format")
    ry = radio(b, bx, ny + 42, "JSON", True, "The common cookie shape: expirationDate, hostOnly, sameSite.")
    ry = radio(b, bx, ry + 2, "Netscape cookies.txt", False, "For curl and wget. Keeps no SameSite, no partitioned cookies.")
    field_label(b, bx, ry + 22, "Only these sites (optional)")
    input_box(b, bx, ry + 32, DLG_W - 48, "mail.example.com, shop.example.com", placeholder=True)
    b.text(bx, ry + 88, "214 cookies from 37 sites", 14, T["ink"], 600)
    return warn_y, ry + 32


def export_stopped(b: Board, x, y) -> float:
    h = 200
    bx, by = dialog(b, x, y, DLG_W, h, f"Export cookies from {PROFILE}",
                    [("Cancel", "secondary"), ("Start hidden", "primary")])
    b.text(bx, by + 18, "Start the profile to export its cookies.", 14, T["ink"])
    b.text(bx, by + 40, "Only a running browser reads them.", 14, T["ink-2"])
    return y + h - 60 + 14


def board_export() -> None:
    h_run = 460
    width = 2 * DLG_W + 64
    b = new_board(width + 2 * GUTTER, 150 + h_run + 200)
    b.title("Export dialog: running and stopped", "The warning comes before the button.")
    top = 150
    f_run = Frame(GUTTER, top, DLG_W, h_run, top, top + h_run)
    f_stop = Frame(GUTTER + DLG_W + 64, top, DLG_W, 200, top, top + 200)
    b.column_head(f_run, "Target: running profile")
    b.column_head(f_stop, "Target: stopped profile")
    warn_y, field_y = export_running(b, f_run.x, top, h_run)
    b.pin(f_run.x + DLG_W + 22, warn_y + 20, 1)
    b.pin(f_run.x + DLG_W + 22, field_y + 16, 2)
    btn_y = export_stopped(b, f_stop.x, top)
    b.pin(f_stop.x + DLG_W + 22, btn_y - 8, 3)
    b.text(f_stop.x, top + 200 + 30, "On a host with no hidden display, the button says Start.", 13, T["ink-2"])
    b.legend(
        GUTTER,
        top + h_run + 50,
        [
            (1, "Session warning", "A danger banner above the choices. The file is plain text by design.", "R23"),
            (2, "Domain filter", "Exports only the named sites and their subdomains.", "D9"),
            (3, "Start offer", "Only a running engine reads the jar. The person starts it.", "D8"),
        ],
        width,
        cols=3,
    )
    b.save(OUT / "export-dialog.svg")


# Board 4: the editor Cookies group.

ED_W, ED_H = 780, 400
NAV = ["Identity", "Device & platform", "Proxy", "Automation", "Cookies", "Self-test"]
SITES = [("mail.example.com", 48), ("google.com", 31), ("shop.example.com", 22),
         ("accounts.example.com", 17), ("cdn.example.net", 9)]


def editor_nav(b: Board, x, y) -> float:
    """The editor sub-nav with Cookies active. Gives the y of the Cookies item."""
    cookies_y = y
    for i, label in enumerate(NAV):
        iy = y + i * 34
        if label == "Cookies":
            b.rect(x, iy, 200, 32, T["accent-wash"], r=6)
            cookies_y = iy
        ink = T["accent-ink"] if label == "Cookies" else T["ink-2"]
        b.text(x + 10, iy + 21, label, 13, ink, 600 if label == "Cookies" else 500)
    return cookies_y


def editor_frame(b: Board, x, y) -> tuple[float, float, float]:
    b.rect(x, y, ED_W, ED_H, T["surface"], r=8, stroke=T["line"])
    cookies_y = editor_nav(b, x + 16, y + 20)
    cx = x + 16 + 200 + 40
    b.text(cx, y + 40, "Cookies", 16, T["ink"], 600)
    return cx, y + 56, cookies_y


def editor_running(b: Board, x, y) -> tuple[float, float]:
    cx, cy, nav_y = editor_frame(b, x, y)
    w = x + ED_W - 24 - cx
    b.text(cx, cy + 22, "214 cookies from 37 sites", 14, T["ink"], 600)
    b.text(cx, cy + 40, "Read from the running browser.", 12, T["ink-3"])
    ty = cy + 58
    for domain, count in SITES:
        b.text(cx, ty + 18, domain, 13, T["ink"])
        b.text(cx + w, ty + 18, str(count), 13, T["ink-2"], anchor="end")
        ty += 26
        b.line(cx, ty, cx + w, ty, T["line"])
    by = ty + 18
    bx = cx
    bx += kit_button(b, bx, by, "Import", icon="download") + 8
    bx += kit_button(b, bx, by, "Export") + 8
    kit_button(b, bx, by, "Delete all cookies", "danger")
    b.text(cx, by + 62, "Last import 22 Nov, 21:02: 210 written, 3 refused, 1 evicted.", 12, T["ink-2"])
    b.text(cx, by + 82, "Show report", 12, T["accent"], 600)
    return nav_y, by


def editor_stopped(b: Board, x, y) -> float:
    cx, cy, _ = editor_frame(b, x, y)
    w = x + ED_W - 24 - cx
    b.text(cx, cy + 22, "Start the profile to see its cookies.", 14, T["ink-2"])
    py = cy + 40
    b.rect(cx, py, w, 92, T["accent-wash"], r=8)
    b.icon("info", cx + 14, py + 12, 16, T["accent"], sw=1.5)
    b.text(cx + 40, py + 25, "214 cookies wait for the next start.", 14, T["ink"], 600)
    b.text(cx + 40, py + 45, "Merge, from shopper-us.json, queued 22 Nov, 23:10.", 12, T["ink-2"])
    kit_button(b, cx + 40, py + 56, "Cancel queued import", h=28)
    by = py + 112
    bx = cx
    bx += kit_button(b, bx, by, "Import", icon="download") + 8
    kit_button(b, bx, by, "Export", disabled=True)
    b.text(cx, by + 62, "Last import 22 Nov, 21:02: 210 written, 3 refused, 1 evicted.", 12, T["ink-2"])
    return py


def board_editor() -> None:
    width = 2 * ED_W + 64
    b = new_board(width + 2 * GUTTER, 150 + ED_H + 90 + ED_H + 48)
    b.title("Profile editor: the Cookies group", "A new sub-nav group after Automation, for a saved profile.")
    top = 150
    f_today = Frame(GUTTER, top, ED_W, ED_H, top, top + ED_H)
    f_run = Frame(GUTTER + ED_W + 64, top, ED_W, ED_H, top, top + ED_H)
    top2 = top + ED_H + 90
    f_stop = Frame(GUTTER + ED_W + 64, top2, ED_W, ED_H, top2, top2 + ED_H)
    b.column_head(f_today, "Today: no cookie group")
    b.column_head(f_run, "Target: running profile")
    b.column_head(f_stop, "Target: stopped profile, queued import")
    today_gap(b, f_today.x, top, ED_W, ED_H)
    nav_y, btn_y = editor_running(b, f_run.x, top)
    b.pin(f_run.x + 16 + 200 + 8, nav_y + 16, 1)
    b.pin(f_run.x + ED_W + 22, btn_y + 16, 2)
    pend_y = editor_stopped(b, f_stop.x, top2)
    b.pin(f_stop.x + ED_W + 22, pend_y + 20, 3)
    b.legend(
        GUTTER,
        top2 + 20,
        [
            (1, "Cookies group", "Count and top sites from the running browser. No cookie value.", "R21"),
            (2, "Actions", "Import, Export and Delete all cookies, which asks first.", "R21"),
            (3, "Queued import", "Waits for the next start. Cancel removes it. Export needs a start.", "R7"),
        ],
        ED_W,
        cols=1,
    )
    b.save(OUT / "editor-cookies.svg")


if __name__ == "__main__":
    board_tile_menu()
    board_import()
    board_export()
    board_editor()
