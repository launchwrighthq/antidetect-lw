"""Design boards for the profile backup and transfer spec (2026-11-22-profile-backup-transfer.md,
section 2.17).

Colours come from app/ui/src/styles/tokens.css, sizes from ui/kit.css, icons from
app/ui/src/ui/icons.tsx. Run: python3 docs/specs/assets/2026-11-22-profile-backup-transfer-boards.py
It writes the SVGs. Pass a folder as the first argument to also render PNGs there for a look.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / ".claude/skills/lw-spec-mockup"))

from boards import GUTTER, ICON_LOADERS, Board, Frame, render, text_width, wrap  # noqa: E402
from boards import tokens as load_tokens  # noqa: E402

OUT = Path(__file__).resolve().parent / "2026-11-22-profile-backup-transfer"
UI = ROOT / "app/ui/src"
T = load_tokens(str(UI / "styles/tokens.css"), "light")

TILE_W, TILE_H = 370, 158
DIALOG_W, WIDE_W = 480, 880
# The profile colours are profile data (the sample profiles of the Today capture).
SHOPPER_COLOR = "#4fd1a5"
SELLER_COLOR = "#d6336c"
MONO = "IBM Plex Mono, ui-monospace, monospace"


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


# ---------- kit pieces (ui/kit.css) ----------


def kit_button(b, x, y, label, variant="default", icon=None, small=False, disabled=False) -> float:
    """A kit button. Gives its width."""
    h = 28 if small else 32
    pad = 10 if small else 12
    w = pad + (22 if icon else 0) + text_width(label, 13, 500) + pad
    fill, stroke, ink = {
        "default": (T["surface"], T["line-strong"], T["ink"]),
        "primary": (T["accent"], T["accent"], T["on-accent"]),
        "quiet": (T["surface"], T["surface"], T["ink-2"]),
        "danger": (T["surface"], T["line-strong"], T["danger"]),
    }[variant]
    opacity = 0.4 if disabled else None
    b.rect(x, y, w, h, fill, r=6, stroke=stroke, opacity=opacity)
    tx = x + pad
    if icon:
        b.icon(icon, tx, y + (h - 16) / 2, 16, ink, sw=1.5)
        tx += 22
    b.add(f'<g opacity="{opacity if opacity else 1}">')
    b.text(tx, y + h / 2 + 4.5, label, 13, ink, 500)
    b.add("</g>")
    return w


def chip(b, x, y, label, tone="neutral") -> float:
    fill, ink, dot = {
        "ok": (T["accent-wash"], T["accent-ink"], T["accent"]),
        "warn": (T["warn-wash"], T["warn"], T["warn"]),
        "neutral": (T["sunken"], T["ink-2"], T["ink-3"]),
    }[tone]
    w = 7 + 6 + 6 + text_width(label, 12, 500) + 7
    b.rect(x, y, w, 20, fill, r=6)
    b.circle(x + 10, y + 10, 3, dot)
    b.text(x + 19, y + 14, label, 12, ink, 500)
    return w


def label(b, x, y, s):
    b.text(x, y + 12, s, 13, T["ink-2"], 500)


def hint(b, x, y, s, w, tone="ink-3") -> float:
    rows = wrap(s, w, 12)
    b.lines(x, y + 12, rows, 12, T[tone], gap=1.33)
    return y + len(rows) * 16


def kit_input(b, x, y, w, value="", placeholder="", focus=False, invalid=False, mono=False, masked=False):
    stroke = T["danger"] if invalid else (T["accent"] if focus else T["line-strong"])
    b.rect(x, y, w, 32, T["surface"], r=6, stroke=stroke, sw=2 if focus else 1)
    if masked and value:
        for i in range(len(value)):
            b.circle(x + 14 + i * 9, y + 16, 3, T["ink"])
    elif value:
        b.text(x + 10, y + 20.5, value, 13 if mono else 14, T["ink"], font=MONO if mono else None, max_w=w - 20)
    elif placeholder:
        b.text(x + 10, y + 20.5, placeholder, 14, T["ink-3"], max_w=w - 20)


def kit_select(b, x, y, w, value):
    b.rect(x, y, w, 32, T["surface"], r=6, stroke=T["line-strong"])
    b.text(x + 10, y + 20.5, value, 14, T["ink"])
    b.path(f"M{x + w - 20} {y + 14} l4 4 l4 -4", fill=T["ink"], stroke=None)


def checkbox(b, x, y, on, text, sub=None, w=400) -> float:
    if on:
        b.rect(x, y + 2, 16, 16, T["accent"], r=4)
        b.path(f"M{x + 4} {y + 10} l3 3 l6 -6", stroke=T["on-accent"], sw=2)
    else:
        b.rect(x, y + 2, 16, 16, T["surface"], r=4, stroke=T["line-strong"])
    b.text(x + 26, y + 15, text, 14, T["ink"])
    if sub:
        return hint(b, x + 26, y + 20, sub, w - 26)
    return y + 22


def radio(b, x, y, on, text, sub, w) -> float:
    b.circle(x + 8, y + 10, 8, T["surface"], stroke=T["accent"] if on else T["line-strong"], sw=1.5)
    if on:
        b.circle(x + 8, y + 10, 4, T["accent"])
    b.text(x + 26, y + 15, text, 14, T["ink"], 600)
    return hint(b, x + 26, y + 20, sub, w - 26, "ink-2")


def banner(b, x, y, w, text, tone="warn", head=None) -> float:
    """A kit banner. Gives the y under it."""
    fill, ink = {
        "warn": (T["warn-wash"], T["warn"]),
        "ok": (T["accent-wash"], T["accent"]),
        "danger": (T["danger-wash"], T["danger"]),
    }[tone]
    rows = wrap(text, w - 52, 14)
    head_h = 20 if head else 0
    h = 20 + head_h + len(rows) * 20
    b.rect(x, y, w, h, fill, r=8)
    b.icon("check" if tone == "ok" else "warn", x + 14, y + 12, 16, ink, sw=1.5)
    ty = y + 25
    if head:
        b.text(x + 40, ty, head, 14, T["ink"], 600)
        ty += 20
    b.lines(x + 40, ty, rows, 14, T["ink"], gap=1.43)
    return y + h


def progress(b, x, y, w, share):
    b.rect(x, y, w, 8, T["sunken"], r=4, stroke=T["line"])
    b.rect(x, y, w * share, 8, T["accent"], r=4)


def dialog(b, x, y, w, h, title, actions) -> tuple[float, float]:
    """The kit dialog: head, body area, foot with buttons (last is primary). Gives (body x, body y)."""
    b.rect(x + 2, y + 6, w, h, T["line"], r=12, opacity=0.6)
    b.rect(x, y, w, h, T["surface"], r=12, stroke=T["line"])
    b.text(x + 24, y + 38, title, 16, T["ink"], 600)
    b.icon("close", x + w - 40, y + 22, 16, T["ink-2"], sw=1.5)
    if actions:
        b.line(x, y + h - 60, x + w, y + h - 60, T["line"])
        right = x + w - 24
        for i, (text, variant, *rest) in enumerate(reversed(actions)):
            disabled = bool(rest and rest[0])
            bw = 12 + text_width(text, 13, 500) + 12
            right -= bw
            kit_button(b, right, y + h - 46, text, variant, disabled=disabled)
            right -= 8
    return x + 24, y + 60


def kv(b, x, y, key, value, key_w=118, w=400, mono=False) -> float:
    b.text(x, y + 14, key, 13, T["ink-2"], 500)
    rows = wrap(value, w - key_w, 14)
    for i, row in enumerate(rows):
        b.text(x + key_w, y + 14 + i * 20, row, 13 if mono else 14, T["ink"], font=MONO if mono else None)
    return y + 8 + len(rows) * 20


# ---------- board 1: tile menu ----------


def tile(b, x, y, name, initials, color, os_line, busy=False):
    b.rect(x, y, TILE_W, TILE_H, T["surface"], r=8, stroke=T["line"])
    b.clip(x, y, TILE_W, TILE_H, 8)
    b.rect(x, y, 4, TILE_H, color)
    b.clip_end()
    cx = x + 20
    b.circle(cx + 18, y + 35, 18, color)
    b.text(cx + 18, y + 40, initials, 14, T["on-accent"], 600, anchor="middle")
    b.text(cx + 48, y + 31, name, 14, T["ink"], 600)
    b.text(cx + 48, y + 49, os_line, 12, T["ink-2"])
    chip_x = cx
    for text, tone in (("idle", "neutral"), ("no proxy", "warn"), ("trust n/a", "neutral")):
        chip_x += chip(b, chip_x, y + 66, text, tone) + 6
    busy_box = None
    if busy:
        busy_box = (chip_x, y + 66, chip(b, chip_x, y + 66, "Backing up 42 %", "neutral"))
    b.line(cx, y + 100, x + TILE_W - 17, y + 100, T["line"])
    kit_button(b, cx, y + 113, "Launch", "primary", icon="play", small=True, disabled=busy)
    b.icon("more", x + TILE_W - 17 - 22, y + 119, 16, T["ink-2"], sw=1.5)
    return busy_box


def board_tile_menu() -> Board:
    width = 2 * TILE_W + 64
    b = new_board(width + 2 * GUTTER, 830, "Tile menu: export and backups", "Target. The Today capture sits beside it in the spec.")
    top = 150
    left = Frame(GUTTER, top, TILE_W, TILE_H, top, top + TILE_H)
    right = Frame(GUTTER + TILE_W + 64, top, TILE_W, TILE_H, top, top + TILE_H)
    b.column_head(left, "Menu open")
    b.column_head(right, "A backup holds the profile")
    tile(b, left.x, top, "Shopper-US-01", "SU", SHOPPER_COLOR, "Windows, Chrome 141")
    box = tile(b, right.x, top, "Seller-DE-07", "SD", SELLER_COLOR, "macOS, Chrome 141", busy=True)

    mx, my, mw = left.x + TILE_W - 196, top + TILE_H - 12, 196
    items = ["Edit", "Clone", "Check proxy", "Self-test", "-", "Export", "Back up now", "Backups", "-", "Delete"]
    mh = 8 + sum(9 if i == "-" else 32 for i in items)
    b.rect(mx + 1, my + 4, mw, mh, T["line"], r=8, opacity=0.7)
    b.rect(mx, my, mw, mh, T["surface"], r=8, stroke=T["line"])
    iy = my + 4
    marks = {}
    for item in items:
        if item == "-":
            b.line(mx + 8, iy + 4.5, mx + mw - 8, iy + 4.5, T["line"])
            iy += 9
            continue
        ink = T["danger"] if item == "Delete" else T["ink"]
        b.text(mx + 14, iy + 21, item, 14, ink)
        marks[item] = iy
        iy += 32
    b.pin(mx + mw + 18, marks["Export"] + 16, 1)
    b.pin(mx + mw + 18, marks["Back up now"] + 16, 2)
    b.pin(mx + mw + 18, marks["Backups"] + 16, 3)
    bx, by, bw = box
    b.pin(bx + bw + 4, by - 4, 4)

    b.legend(
        GUTTER,
        my + mh + 48,
        [
            (1, "Export", "Opens the export dialog: a passphrase, then one encrypted file.", "D3"),
            (2, "Back up now", "Starts a backup job with the backup key. No prompt.", "D13"),
            (3, "Backups", "Opens the backups dialog of this profile.", "R3"),
            (4, "Busy chip", "Shows while a job holds the profile. Launch is disabled.", "D9"),
        ],
        width,
        cols=2,
    )
    b.save(OUT / "tile-menu.svg")
    return b


# ---------- board 2: export dialog ----------


def export_ready(b, x, y):
    h = 440
    bx, by = dialog(b, x, y, DIALOG_W, h, "Export Shopper-US-01", [("Cancel", "default"), ("Export", "primary")])
    w = DIALOG_W - 48
    label(b, bx, by, "Passphrase")
    kit_input(b, bx, by + 22, w, "correcthorse!", masked=True)
    yy = hint(b, bx, by + 60, "12 characters or more. Nobody can open the file without it, and it cannot be recovered.", w)
    label(b, bx, yy + 10, "Repeat the passphrase")
    kit_input(b, bx, yy + 32, w, "correcthorse!", masked=True, focus=True)
    yy = checkbox(b, bx, yy + 82, True, "Include proxy secrets", "The proxy password and the provider keys this proxy reads.", w)
    yy += 18
    yy = kv(b, bx, yy, "Saved to", "~/Downloads", w=w, mono=True)
    yy = kv(b, bx, yy, "Size", "About 143 MB before compression", w=w)
    yy = kv(b, bx, yy, "Left out", "Caches, GPU caches and crash data", w=w)
    return by, h


def export_running(b, x, y):
    h = 220
    bx, by = dialog(b, x, y, DIALOG_W, h, "Export Shopper-US-01", [("Cancel", "default"), ("Stop and export", "primary")])
    banner(b, bx, by, DIALOG_W - 48, "Shopper-US-01 is running. Stop it to export: the browser writes its cookies when it closes.")
    return by, h


def export_progress(b, x, y):
    h = 210
    bx, by = dialog(b, x, y, DIALOG_W, h, "Export Shopper-US-01", [("Close", "default")])
    b.text(bx, by + 14, "Exporting", 14, T["ink"], 600)
    b.text(bx + DIALOG_W - 48, by + 14, "61 MB of 143 MB", 13, T["ink-2"], anchor="end")
    progress(b, bx, by + 28, DIALOG_W - 48, 61 / 143)
    hint(b, bx, by + 46, "Closing this dialog keeps the export running. The profile cannot launch until it ends.", DIALOG_W - 48)
    return by, h


def export_done(b, x, y):
    h = 250
    bx, by = dialog(b, x, y, DIALOG_W, h, "Export Shopper-US-01", [("Done", "primary")])
    yy = banner(b, bx, by, DIALOG_W - 48, "Exported. Keep the passphrase with the file: the app cannot open it without one.", "ok")
    yy = kv(b, bx, yy + 14, "File", "~/Downloads/shopper-us-01-2026-11-22.adprofile", key_w=60, w=DIALOG_W - 48, mono=True)
    kv(b, bx, yy, "Size", "58 MB", key_w=60, w=DIALOG_W - 48)
    return by, h


def board_export() -> Board:
    width = 2 * DIALOG_W + 64
    b = new_board(width + 2 * GUTTER, 1230, "Export dialog", "From the tile menu. Four states.")
    top, x2 = 150, GUTTER + DIALOG_W + 64
    for frame_x, head in ((GUTTER, "Ready"), (x2, "The profile is running")):
        b.column_head(Frame(frame_x, top, DIALOG_W, 0, top, top), head)
    by, h1 = export_ready(b, GUTTER, top)
    b.pin(GUTTER + DIALOG_W - 12, by + 30, 1)
    b.pin(GUTTER + 260, by + 183, 2)
    _, h2 = export_running(b, x2, top)
    b.pin(x2 + DIALOG_W - 12, top + h2 - 30, 3)
    row2 = top + max(h1, h2) + 70
    for frame_x, head in ((GUTTER, "In progress"), (x2, "Done")):
        b.column_head(Frame(frame_x, row2, DIALOG_W, 0, row2, row2), head)
    by3, h3 = export_progress(b, GUTTER, row2)
    b.pin(GUTTER + DIALOG_W - 12, by3 + 32, 4)
    by4, h4 = export_done(b, x2, row2)
    b.pin(x2 + DIALOG_W - 12, by4 + 94, 5)
    b.legend(
        GUTTER,
        row2 + max(h3, h4) + 48,
        [
            (1, "Passphrase", "Typed twice, 12 characters or more. The core never stores it.", "D3"),
            (2, "Include proxy secrets", "On by default. The preview lists the secret names.", "D10"),
            (3, "Stop and export", "Stops the profile cleanly, then starts the export job.", "D9"),
            (4, "Progress", "Bytes from GET /api/transfer-jobs/:id.", "D12"),
            (5, "File", "Lands in the export folder under the name and date.", "D14"),
        ],
        width,
        cols=2,
    )
    b.save(OUT / "export-dialog.svg")
    return b


# ---------- board 3: import dialog ----------


def file_row(b, x, y, name):
    kit_button(b, x, y, "Choose File", "default")
    b.text(x + 104, y + 21, name, 14, T["ink"])


def import_step(b, x, y, wrong=False):
    h = 320
    bx, by = dialog(b, x, y, DIALOG_W, h, "Import profile", [("Cancel", "default"), ("Next", "primary")])
    w = DIALOG_W - 48
    yy = hint(b, bx, by - 2, "Pick a profile file (.adprofile) or a backup (.adbackup), and type the passphrase it was exported with.", w, "ink-2")
    file_row(b, bx, yy + 12, "shopper-us-01-2026-11-22.adprofile")
    label(b, bx, yy + 60, "Passphrase")
    kit_input(b, bx, yy + 82, w, "correcthorse?" if wrong else "correcthorse!", masked=True, invalid=wrong, focus=not wrong)
    if wrong:
        hint(b, bx, yy + 120, "This passphrase does not open the file.", w, "danger")
    else:
        b.text(bx, yy + 132, "Use a recovery key instead", 13, T["accent"], 500)
    return by, yy, h


def board_import() -> Board:
    width = 2 * DIALOG_W + 64
    b = new_board(width + 2 * GUTTER, 640, "Import dialog: the file and its key", "Step 1 of 2. The top-bar Import button opens it.")
    top, x2 = 150, GUTTER + DIALOG_W + 64
    b.column_head(Frame(GUTTER, top, DIALOG_W, 0, top, top), "Ready")
    b.column_head(Frame(x2, top, DIALOG_W, 0, top, top), "Wrong passphrase")
    _, yy, h = import_step(b, GUTTER, top)
    b.pin(GUTTER + DIALOG_W - 12, yy + 98, 1)
    b.pin(GUTTER + 230, yy + 128, 2)
    _, yy2, _ = import_step(b, x2, top, wrong=True)
    b.pin(x2 + 300, yy2 + 128, 3)
    b.legend(
        GUTTER,
        top + h + 48,
        [
            (1, "Passphrase", "Sent with the first 8 MiB of the file for the preview.", "D12"),
            (2, "Recovery key", "A backup from another computer opens with it.", "D3"),
            (3, "Wrong key", "422 wrong_passphrase. Nothing is written.", "D2"),
        ],
        width,
        cols=3,
    )
    b.save(OUT / "import-dialog.svg")
    return b


# ---------- board 4: import preview and result ----------


def preview(b, x, y):
    h = 520
    bx, by = dialog(b, x, y, WIDE_W, h, "Import profile", [("Back", "default"), ("Restore profile", "primary")])
    col = (WIDE_W - 48 - 32) / 2
    marks = {}
    yy = by
    yy = kv(b, bx, yy, "Profile", "Shopper-US-01", w=col)
    yy = kv(b, bx, yy, "Device", "Dell XPS 15 9530, Windows 11, Chrome 141", w=col)
    yy = kv(b, bx, yy, "Made on", "Linux, 20 Nov 2026, 14:05", w=col)
    yy = kv(b, bx, yy, "Size", "143 MB, 1,284 cookies", w=col)
    yy = kv(b, bx, yy, "Proxy", "SOCKS5 de.proxy.example.net:1080, password included", w=col)
    marks["secrets"] = yy
    yy = kv(b, bx, yy, "Secrets", "iproyal.username, iproyal.password", w=col)
    yy += 8
    marks["device"] = yy
    yy = banner(b, bx, yy, col, "This device is not on this computer. The file carries it.", "ok")
    yy += 10
    marks["passwords"] = yy
    banner(b, bx, yy, col, "3 saved passwords stay behind. Saved passwords move only within one computer.")

    rx = bx + col + 32
    marks["fit"] = by
    ry = banner(
        b,
        rx,
        by,
        col,
        "This machine does not back every claim of this device. The device still runs: pages read the claimed values.",
        head="Host fit",
    )
    for item in ("WebGL2 MAX_TEXTURE_SIZE: claims 32768, this machine 16384", "Font Segoe UI Variable is not in the font store"):
        b.circle(rx + 18, ry + 15, 2, T["ink-2"])
        rows = wrap(item, col - 34, 13)
        b.lines(rx + 28, ry + 19, rows, 13, T["ink"], gap=1.4)
        ry += 8 + len(rows) * 18
    ry += 18
    marks["clash"] = ry
    b.text(rx, ry + 14, "A profile with this id is already on this computer.", 14, T["ink"], 600)
    ry = radio(b, rx, ry + 30, False, "Replace", "Backs up the current Shopper-US-01, then replaces it.", col)
    radio(
        b,
        rx,
        ry + 12,
        True,
        "Keep both",
        "Adds Shopper-US-01 (restored). Both share one fingerprint and one set of cookies: running both at once looks like one person in two places.",
        col,
    )
    return by, marks, h


def result(b, x, y):
    h = 330
    bx, by = dialog(b, x, y, DIALOG_W, h, "Import profile", [("Done", "primary")])
    w = DIALOG_W - 48
    yy = banner(b, bx, by, w, "Restored Shopper-US-01 (restored).", "ok")
    yy += 14
    yy = kv(b, bx, yy, "Cookies", "1,284 go in at the first start", key_w=150, w=w)
    yy = kv(b, bx, yy, "Secrets", "iproyal.username kept, this computer has one", key_w=150, w=w)
    yy = kv(b, bx, yy, "", "iproyal.password written", key_w=150, w=w)
    yy = kv(b, bx, yy, "Saved passwords", "3 stayed behind", key_w=150, w=w)
    return by, h


def board_preview() -> Board:
    width = WIDE_W + 64 + DIALOG_W
    b = new_board(width + 2 * GUTTER, 890, "Import dialog: preview and result", "Step 2 of 2, then the report.")
    top, x2 = 150, GUTTER + WIDE_W + 64
    b.column_head(Frame(GUTTER, top, WIDE_W, 0, top, top), "Preview: id taken, device missing, host shortfalls")
    b.column_head(Frame(x2, top, DIALOG_W, 0, top, top), "Restored")
    by, m, h = preview(b, GUTTER, top)
    col = (WIDE_W - 48 - 32) / 2
    bx = GUTTER + 24
    b.pin(bx + col - 8, m["secrets"] + 10, 1)
    b.pin(bx + col - 8, m["device"] + 10, 2)
    b.pin(bx + col - 8, m["passwords"] + 10, 3)
    b.pin(bx + 2 * col + 24, m["fit"] + 10, 4)
    b.pin(bx + 2 * col + 24, m["clash"] + 8, 5)
    by2, h2 = result(b, x2, top)
    b.pin(x2 + DIALOG_W - 12, by2 + 100, 6)
    b.legend(
        GUTTER,
        top + h + 48,
        [
            (1, "Secrets", "Names only. A secret this computer has stays.", "D10"),
            (2, "Device carried", "Stored in transferred_devices. The profile keeps it.", "D6"),
            (3, "Passwords", "Another install: saved passwords stay behind, counted.", "D5"),
            (4, "Host fit", "The deviceFit shortfalls. They never block.", "D7"),
            (5, "Clash choice", "Keep both for a file, Replace for a backup.", "D8"),
            (6, "Report", "Cookies queued, secrets written or kept.", "D12"),
        ],
        width,
        cols=3,
    )
    b.save(OUT / "import-preview.svg")
    return b


# ---------- board 5: backups dialog ----------


def backups_list(b, x, y):
    rows = [
        ("22 Nov 2026, 03:00", "Scheduled", "58 MB"),
        ("21 Nov 2026, 18:42", "Before restore", "57 MB"),
        ("21 Nov 2026, 03:00", "Scheduled", "57 MB"),
        ("20 Nov 2026, 11:15", "Manual", "55 MB"),
    ]
    h = 90 + len(rows) * 52 + 66
    bx, by = dialog(b, x, y, DIALOG_W, h, "Backups of Shopper-US-01", [("Close", "default"), ("Back up now", "primary")])
    w = DIALOG_W - 48
    yy = hint(b, bx, by - 2, "Every 24 hours, newest 7 kept. Change it in Settings.", w, "ink-2") + 8
    first = yy
    for when, kind, size in rows:
        b.line(bx, yy, bx + w, yy, T["line"])
        b.text(bx, yy + 22, when, 14, T["ink"], 500)
        b.text(bx, yy + 40, f"{kind}, {size}", 12, T["ink-2"])
        rw = 12 + text_width("Restore", 13, 500) + 12
        dw = 10 + text_width("Delete", 13, 500) + 10
        kit_button(b, bx + w - dw, yy + 12, "Delete", "danger", small=True)
        kit_button(b, bx + w - dw - 8 - rw, yy + 12, "Restore", "default", small=True)
        yy += 52
    b.line(bx, yy, bx + w, yy, T["line"])
    return first, h


def backups_empty(b, x, y):
    h = 230
    bx, by = dialog(b, x, y, DIALOG_W, h, "Backups of Seller-DE-07", [("Close", "default"), ("Back up now", "primary")])
    b.text(bx, by + 14, "No backups yet.", 14, T["ink"], 600)
    hint(b, bx, by + 24, "Turn on scheduled backups in Settings, or back up now.", DIALOG_W - 48, "ink-2")
    return h


def backups_restore(b, x, y):
    h = 300
    bx, by = dialog(b, x, y, DIALOG_W, h, "Restore a backup", [("Cancel", "default"), ("Restore", "primary")])
    w = DIALOG_W - 48
    b.text(bx, by + 14, "Shopper-US-01 from 21 Nov 2026, 03:00", 14, T["ink"], 600)
    yy = radio(b, bx, by + 32, True, "Replace", "Backs up the current state first, then replaces it with this backup.", w)
    yy = radio(b, bx, yy + 12, False, "Keep both", "Adds Shopper-US-01 (restored) with the same fingerprint.", w)
    hint(b, bx, yy + 14, "The profile must be stopped.", w)
    return by, h


def board_backups() -> Board:
    width = 3 * DIALOG_W + 2 * 48
    b = new_board(width + 2 * GUTTER, 700, "Backups dialog", "From the tile menu: Backups.")
    top = 150
    xs = [GUTTER + i * (DIALOG_W + 48) for i in range(3)]
    for fx, head in zip(xs, ("List", "Empty", "Restore")):
        b.column_head(Frame(fx, top, DIALOG_W, 0, top, top), head)
    first, h1 = backups_list(b, xs[0], top)
    b.pin(xs[0] + 200, first + 74, 1)
    b.pin(xs[0] + 348, first + 8, 2)
    backups_empty(b, xs[1], top)
    by3, h3 = backups_restore(b, xs[2], top)
    b.pin(xs[2] + 128, by3 + 38, 3)
    b.legend(
        GUTTER,
        top + max(h1, h3) + 48,
        [
            (1, "Kind", "Scheduled, manual or before restore. All count toward Keep.", "D13"),
            (2, "Restore", "Opens the restore choice. Delete removes the file.", "D8"),
            (3, "Replace", "Preselected for a backup. A safety backup comes first.", "D8"),
        ],
        width,
        cols=3,
    )
    b.save(OUT / "backups-dialog.svg")
    return b


# ---------- board 6: settings ----------


SETTINGS_W = 760


def setting_row(b, x, y, title, sub, h=66) -> float:
    b.text(x, y + 28, title, 14, T["ink"], 600)
    if sub:
        b.text(x, y + 50, sub, 14, T["ink-2"])
    b.line(x, y + h, x + SETTINGS_W, y + h, T["line"])
    return y + h


def kit_toggle(b, x, y, on):
    b.rect(x, y, 32, 18, T["accent"] if on else T["line-strong"], r=9)
    b.circle(x + (23 if on else 9), y + 9, 7, T["surface"])


def board_settings() -> Board:
    b = new_board(SETTINGS_W + 2 * GUTTER + 230, 1000, "Settings: the Backups section", "Target, with the recovery key shown. It goes above Data locations.")
    x, top = GUTTER, 150
    b.column_head(Frame(x, top, SETTINGS_W, 0, top, top), "Target")
    b.text(x, top + 30, "Backups", 16, T["ink"], 600)
    y = top + 50
    b.line(x, y, x + SETTINGS_W, y, T["line"])
    right = x + SETTINGS_W
    marks = {}

    marks["toggle"] = y
    ny = setting_row(b, x, y, "Scheduled backups", "Backs up each stopped profile into the backup folder.")
    kit_toggle(b, right - 32, y + 24, True)
    y = ny
    marks["interval"] = y
    ny = setting_row(b, x, y, "Interval", "A running profile gets its backup when it stops.")
    kit_select(b, right - 200, y + 17, 200, "Every 24 hours")
    y = ny
    ny = setting_row(b, x, y, "Keep per profile", "Older backups are deleted.")
    kit_input(b, right - 140, y + 17, 88, "7")
    b.text(right, y + 37, "backups", 12, T["ink-2"], anchor="end")
    y = ny
    marks["folder"] = y
    ny = setting_row(b, x, y, "Backup folder", "A disk fault that takes this computer takes this folder too.", h=106)
    kit_input(b, x, y + 64, SETTINGS_W, "~/.antidetect-lw/backups", mono=True)
    y = ny
    marks["key"] = y
    b.text(x, y + 28, "Recovery key", 14, T["ink"], 600)
    b.text(x, y + 50, "Opens every backup on another computer. Store it away from this one.", 14, T["ink-2"])
    kit_button(b, right - 12 - text_width("Hide", 13, 500) - 12, y + 17, "Hide", "default")
    b.rect(x, y + 66, SETTINGS_W, 64, T["sunken"], r=6, stroke=T["line"])
    shown = "Q7K2-M9XD-4TPR-HB3W-ZC8N-6YEA-2VJF-KD5S-RM7G-W3QH-9TXB-P4NC-E6ZA"
    b.text(x + 14, y + 92, shown[:39], 14, T["ink"], font=MONO)
    b.text(x + 14, y + 114, shown[40:], 14, T["ink"], font=MONO)
    y += 146
    b.line(x, y, x + SETTINGS_W, y, T["line"])
    marks["export"] = y
    ny = setting_row(b, x, y, "Export folder", "Where Export saves profile files.", h=106)
    kit_input(b, x, y + 64, SETTINGS_W, "~/Downloads", mono=True)
    y = ny

    px = right + 30
    b.pin(px, marks["toggle"] + 33, 1)
    b.pin(px, marks["interval"] + 33, 2)
    b.pin(px, marks["folder"] + 33, 3)
    b.pin(px, marks["key"] + 33, 4)
    b.pin(px, marks["export"] + 33, 5)
    b.legend(
        GUTTER,
        y + 48,
        [
            (1, "Scheduled backups", "Off by default until Q1 is answered.", "D13"),
            (2, "Interval", "6, 12, 24 or 168 hours. A due run waits for the stop.", "D9"),
            (3, "Backup folder", "Default under the data folder. Any absolute folder.", "D13"),
            (4, "Recovery key", "The backup key in base32, from POST /api/backups/recovery-key.", "D3"),
            (5, "Export folder", "Default: the OS Downloads folder.", "D14"),
        ],
        SETTINGS_W + 200,
        cols=3,
    )
    b.save(OUT / "settings-backups.svg")
    return b


BOARDS = {
    "tile-menu": board_tile_menu,
    "export-dialog": board_export,
    "import-dialog": board_import,
    "import-preview": board_preview,
    "backups-dialog": board_backups,
    "settings-backups": board_settings,
}


if __name__ == "__main__":
    check_dir = Path(sys.argv[1]) if len(sys.argv) > 1 else None
    for name, build in BOARDS.items():
        board = build()
        if check_dir:
            check_dir.mkdir(parents=True, exist_ok=True)
            render(OUT / f"{name}.svg", check_dir / f"{name}.png", board.w, board.h)
