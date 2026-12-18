"""Design boards for the engine version updates spec (2026-11-22-engine-version-updates.md).

Colours come from app/ui/src/styles/tokens.css, sizes from ui/kit.css, icons from
app/ui/src/ui/icons.tsx. The repository keeps no capture of the shipped screens, so each Today
column is a plain box.
Run: python3 docs/specs/assets/2026-11-22-engine-version-updates-boards.py
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / ".claude/skills/lw-spec-mockup"))

from boards import GUTTER, ICON_LOADERS, Board, Frame, _main_checkout, text_width  # noqa: E402
from boards import tokens as load_tokens  # noqa: E402

OUT = Path(__file__).resolve().parent / "2026-11-22-engine-version-updates"
UI = ROOT / "app/ui/src"
T = load_tokens(str(UI / "styles/tokens.css"), "light")
# A worktree has no node_modules, so the flag comes from the checkout that holds them.
FLAG_REL = "app/ui/node_modules/country-flag-icons/3x2/GB.svg"
FLAG_GB = next(p for p in (ROOT / FLAG_REL, (_main_checkout() or ROOT) / FLAG_REL) if p.exists())
# The automatic profile colour of the Today capture (profile data, not a token).
PROFILE_COLOR = "#7c3aed"


def app_icon(source: Path, name: str) -> tuple[str, str, bool]:
    """One entry of the PATHS table of icons.tsx as SVG nodes on its 16-unit grid."""
    table = source.read_text()
    found = re.search(rf"^  {name}: (.*?)(?=^  \w+: |^\}} satisfies)", table, re.S | re.M)
    if not found:
        raise KeyError(f"no icon {name!r} in {source}")
    jsx = found.group(1).replace("{...FILL}", 'fill="currentColor" stroke="none"')
    return "".join(re.findall(r"<(?:path|circle|rect)\b[^>]*/>", jsx)), "0 0 16 16", False


ICON_LOADERS["app-tsx"] = app_icon


def today_gap(b: Board, x: float, y: float, w: float, h: float) -> None:
    """A plain box in the Today column: the repository keeps no capture of a live install."""
    b.rect(x, y, w, h, T["surface"], r=8, stroke=T["line"], dash="6 6")
    b.text(x + w / 2, y + h / 2, "Capture not kept in the repository", 13, T["ink-2"], 500,
           anchor="middle")


def new_board(w: float, h: float, head: str, sub: str) -> Board:
    b = Board(int(w), int(h), icons=str(UI / "ui/icons.tsx"), icon_source="app-tsx")
    plex = b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-400.woff2", "400")
    b.font = f"{plex}, system-ui, sans-serif"
    b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-500.woff2", "500")
    b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-600.woff2", "600")
    b.title(head, sub)
    return b


def chip(b: Board, x: float, y: float, label: str, tone: str) -> float:
    """A kit status chip: a dot and a word. Gives its width."""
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


def button(b: Board, x: float, y: float, label: str, icon: str | None = None, primary: bool = False) -> float:
    """A small kit button, secondary or primary. Gives its width."""
    lead = 22 if icon else 0
    w = 10 + lead + text_width(label, 13, 500) + 10
    fill, ink = (T["accent"], T["on-accent"]) if primary else (T["surface"], T["ink"])
    b.rect(x, y, w, 28, fill, r=6, stroke=None if primary else T["line-strong"])
    if icon:
        b.icon(icon, x + 10, y + 6, 16, ink, sw=1.5)
    b.text(x + 10 + lead, y + 18.5, label, 13, ink, 500)
    return w


def select(b: Board, x: float, y: float, w: float, value: str) -> None:
    """A kit select: 32 px, the value and a chevron."""
    b.rect(x, y, w, 32, T["surface"], r=6, stroke=T["line-strong"])
    b.text(x + 11, y + 21, value, 14, T["ink"])
    b.icon("chevron", x + w - 26, y + 8, 16, T["ink-2"], sw=1.5)


def setting_row(b: Board, x: float, y: float, w: float, label: str, help_text: str, h: float = 64) -> None:
    b.line(x, y + h, x + w, y + h, T["line"])
    b.text(x, y + 26, label, 14, T["ink"], 600)
    b.text(x, y + 47, help_text, 14, T["ink-2"])


# ---------- Settings: the engine list ----------

SET_W, FORM_W = 824, 760


def settings_target(b: Board, x: float, y: float) -> dict[str, tuple[float, float]]:
    """The Engine section with the installed engines. Gives the pin anchors."""
    b.rect(x, y, SET_W, 470, T["surface"], r=8, stroke=T["line"])
    fx = x + 32
    b.text(fx, y + 50, "Settings", 22, T["ink"], 600)
    button(b, fx + FORM_W - 105, y + 28, "Save settings", primary=True)
    b.text(fx, y + 110, "Engine", 16, T["ink"], 600)
    b.text(fx, y + 134, "Each profile runs on the latest engine or on the version it pins.", 14, T["ink-2"])
    top = y + 152
    b.line(fx, top, fx + FORM_W, top, T["line"])
    anchors: dict[str, tuple[float, float]] = {}
    rows = [
        ("Chrome 158.0.8127.36", "Installed 2026-11-24. 14 profiles use it.", [("latest", "ok")], None),
        ("Chrome 156.0.8078.79", "Installed 2026-10-27. 2 profiles pin it.", [("pinned", "neutral")], None),
        ("Chrome 141.0.7390.54", "Installed 2026-11-21. No profile uses it.", [("behind stable", "warn")], "Remove"),
    ]
    for i, (label, meta, chips, action) in enumerate(rows):
        ry = top + i * 64
        setting_row(b, fx, ry, FORM_W, label, meta)
        right = fx + FORM_W
        if action:
            bw = 10 + text_width(action, 13, 500) + 10
            button(b, right - bw, ry + 18, action)
            anchors["remove"] = (right - bw + 4, ry + 8)
            right -= bw + 12
        for text, tone in reversed(chips):
            cw = 7 + 6 + 6 + text_width(text, 12, 500) + 7
            chip(b, right - cw, ry + 22, text, tone)
            anchors[text] = (right - cw - 16, ry + 32)
            right -= cw + 6
    hy = top + 3 * 64 + 28
    b.icon("info", fx, hy - 12, 16, T["ink-3"], sw=1.5)
    b.text(fx + 22, hy, "New engines come from the release routine. Install one with tools/engine-install.sh.", 12, T["ink-3"])
    anchors["help"] = (fx + 6, hy - 20)
    b.text(fx, hy + 52, "Device database", 16, T["ink"], 600)
    return anchors


def board_settings() -> None:
    width = 2 * SET_W + 64
    b = new_board(width + 2 * GUTTER, 860, "Settings: installed engines", "The Engine section lists every installed Chrome version.")
    top = 150
    today = Frame(GUTTER, top, SET_W, 330, top, top + 330)
    target = Frame(GUTTER + SET_W + 64, top, SET_W, 470, top, top + 470)
    b.column_head(today, "Today")
    b.column_head(target, "Target")
    today_gap(b, today.x, top, SET_W, 330)
    b.pin(today.x + 32 + FORM_W - 214, top + 272, 5)
    a = settings_target(b, target.x, top)
    b.pin(*a["latest"], 1)
    b.pin(*a["pinned"], 2)
    b.pin(*a["behind stable"], 3)
    b.pin(*a["remove"], 4)
    b.legend(
        GUTTER,
        top + 470 + 56,
        [
            (1, "Latest", "The newest installed major. A profile on Latest launches on it.", "D12"),
            (2, "Pinned", "An older major that a profile pins. It stays installed while pinned.", "D15"),
            (3, "Behind stable", "Two weeks past the next major's stable date, from the engine manifest.", "D16"),
            (4, "Remove", "Shown only when no profile uses the engine and no session runs on it.", "D15"),
            (5, "Update channel goes", "The routine tracks stable only, so the channel row is removed.", "D17"),
        ],
        width,
        cols=3,
    )
    b.save(OUT / "settings-engines.svg")


# ---------- Editor: the Chrome version row ----------

ED_W = 790


def editor_head(b: Board, x: float, y: float, h: float) -> float:
    """The frame and the top of the Device and platform section. Gives the y under the note."""
    b.rect(x, y, ED_W, h, T["surface"], r=8, stroke=T["line"])
    b.text(x + 16, y + 32, "Device and platform", 16, T["ink"], 600)
    b.text(x + 16, y + 66, "The bound device is fixed after creation. The preset sets the launch config.", 14, T["ink-2"])
    return y + 82


def version_row(b: Board, x: float, y: float, value: str, help_text: str) -> tuple[float, float]:
    """The new setting row. Gives the select box origin."""
    fx, fw = x + 16, ED_W - 32
    b.line(fx, y, fx + fw, y, T["line"])
    setting_row(b, fx, y, fw, "Chrome version", help_text)
    sx = fx + fw - 220
    select(b, sx, y + 16, 220, value)
    return sx, y + 16


def segmented_tail(b: Board, x: float, y: float) -> None:
    """The class and platform switches under the new row, as Today shows them."""
    sx = x + 16
    for labels, picked in ((("Desktop", "Mobile"), 0), (("Windows", "macOS", "Linux"), 0)):
        widths = [text_width(s, 13, 500) + 28 for s in labels]
        total = sum(widths) + 8
        b.rect(sx, y, total, 34, T["sunken"], r=8, stroke=T["line"])
        cx = sx + 4
        for i, (s, w) in enumerate(zip(labels, widths)):
            if i == picked:
                b.rect(cx, y + 3, w, 28, T["surface"], r=6, stroke=T["line"])
            b.text(cx + 14, y + 21.5, s, 13, T["ink"] if i == picked else T["ink-2"], 600 if i == picked else 500)
            cx += w
        sx += total + 8


def board_editor() -> None:
    width = 2 * ED_W + 64
    b = new_board(width + 2 * GUTTER, 1030, "Profile editor: Chrome version", "A profile follows the latest engine or pins one installed major.")
    top = 150
    h1 = 230
    today = Frame(GUTTER, top, ED_W, h1, top, top + h1)
    latest = Frame(GUTTER + ED_W + 64, top, ED_W, h1, top, top + h1)
    b.column_head(today, "Today")
    b.column_head(latest, "Target: Latest")
    today_gap(b, today.x, top, ED_W, h1)

    y = editor_head(b, latest.x, top, h1)
    sx, sy = version_row(b, latest.x, y, "Latest (Chrome 158)", "Latest moves to each new Chrome at the next launch.")
    b.pin(sx - 14, sy + 4, 1)
    segmented_tail(b, latest.x, y + 82)

    top2 = top + h1 + 90
    h2 = 330
    open_frame = Frame(GUTTER, top2, ED_W, h2, top2, top2 + h2)
    upgrade = Frame(GUTTER + ED_W + 64, top2, ED_W, h2, top2, top2 + h2)
    b.column_head(open_frame, "Target: choosing a version")
    b.column_head(upgrade, "Target: pin moved up, snapshot kept")

    y = editor_head(b, open_frame.x, top2, h2)
    sx, sy = version_row(b, open_frame.x, y, "Chrome 156", "Pinned. This profile stays on Chrome 156.")
    segmented_tail(b, open_frame.x, y + 82)
    options = [
        ("Latest (Chrome 158)", "enabled"),
        ("Chrome 158", "enabled"),
        ("Chrome 156", "picked"),
        ("Chrome 141 (profile data is newer)", "disabled"),
    ]
    lw = 300
    lx, ly = sx + 220 - lw, sy + 38
    b.rect(lx, ly, lw, 8 + 34 * len(options), T["surface"], r=8, stroke=T["line"])
    for i, (label, state) in enumerate(options):
        oy = ly + 4 + i * 34
        if state == "picked":
            b.rect(lx + 4, oy, lw - 8, 32, T["accent-wash"], r=6)
            b.icon("check", lx + lw - 30, oy + 8, 16, T["accent-ink"], sw=1.5)
        ink = {"enabled": T["ink"], "picked": T["accent-ink"], "disabled": T["ink-3"]}[state]
        b.text(lx + 14, oy + 21, label, 14, ink)
    b.pin(lx - 14, ly + 4 + 3 * 34 + 16, 2)

    y = editor_head(b, upgrade.x, top2, h2)
    sx, sy = version_row(b, upgrade.x, y, "Chrome 158", "Pinned. This profile stays on Chrome 158.")
    bx, by, bw = upgrade.x + 16, y + 80, ED_W - 32
    b.rect(bx, by, bw, 62, T["warn-wash"], r=8)
    b.icon("warn", bx + 14, by + 12, 16, T["warn"], sw=1.5)
    b.text(bx + 40, by + 25, "The next launch moves this profile's data to Chrome 158.", 14, T["ink"], 600)
    b.text(bx + 40, by + 46, "It cannot open in Chrome 156 again, except from the snapshot.", 14, T["ink-2"])
    b.pin(bx + bw - 10, by - 2, 3)
    ry = by + 80
    b.line(bx, ry, bx + bw, ry, T["line"])
    setting_row(b, bx, ry, bw, "Snapshot from Chrome 156", "Taken 2026-11-24 before the first Chrome 158 launch. Kept 30 days.")
    rw = 10 + text_width("Restore", 13, 500) + 10
    button(b, bx + bw - rw, ry + 18, "Restore")
    b.pin(bx + bw - rw - 10, ry + 14, 4)

    b.legend(
        GUTTER,
        top2 + h2 + 56,
        [
            (1, "Chrome version", "Latest by default. The list holds Latest and each installed major.", "D12"),
            (2, "Older data guard", "A major older than the profile's Last Version file is disabled.", "D13"),
            (3, "Forward-only note", "Shown when the pin moves to a newer major than the data.", "D13"),
            (4, "Restore", "Puts the snapshot back and pins the major it came from.", "D13"),
        ],
        width,
        cols=2,
    )
    b.save(OUT / "editor-engine.svg")


# ---------- Home tile ----------

TILE_W, TILE_H = 370, 159


def tile(b: Board, x: float, y: float, subtitle: str, chips: list[tuple[str, str]]) -> dict[str, tuple[float, float, float]]:
    """An idle profile tile. Gives the boxes (x, y, w) of the chips and the subtitle."""
    b.rect(x, y, TILE_W, TILE_H, T["surface"], r=8, stroke=T["line"])
    b.clip(x, y, TILE_W, TILE_H, 8)
    b.rect(x, y, 4, TILE_H, PROFILE_COLOR)
    b.clip_end()
    cx = x + 20
    b.circle(cx + 18, y + 35, 18, PROFILE_COLOR)
    b.text(cx + 18, y + 40, "AU", 14, T["on-accent"], 600, anchor="middle")
    b.text(cx + 48, y + 32, "Ads-UK-03", 14, T["ink"], 600)
    flag_x = cx + 48 + text_width("Ads-UK-03", 14, 600) + 8
    b.image(FLAG_GB, flag_x, y + 21, 18, 12, r=2)
    b.text(cx + 48, y + 49, subtitle, 12, T["ink-2"])
    boxes = {"subtitle": (cx + 48, y + 38, text_width(subtitle, 12))}
    chip_x = cx
    for label, tone in chips:
        w = chip(b, chip_x, y + 67, label, tone)
        boxes[label] = (chip_x, y + 67, w)
        chip_x += w + 6
    b.line(cx, y + 101, x + TILE_W - 17, y + 101, T["line"])
    button(b, cx, y + 114, "Launch", "play", primary=True)
    b.icon("more", x + TILE_W - 17 - 22, y + 120, 16, T["ink-2"], sw=1.5)
    return boxes


def board_tile() -> None:
    width = 3 * TILE_W + 2 * 64
    b = new_board(width + 2 * GUTTER, 560, "Home tile: the engine of a profile", "The subtitle names the Chrome major of the next launch.")
    top = 150
    frames = [Frame(GUTTER + i * (TILE_W + 64), top, TILE_W, TILE_H, top, top + TILE_H) for i in range(3)]
    b.column_head(frames[0], "Today")
    b.column_head(frames[1], "Target: pinned, behind stable")
    b.column_head(frames[2], "Target: launch refused")
    today_gap(b, frames[0].x, top, TILE_W, TILE_H)
    base = [("idle", "neutral"), ("no proxy", "warn"), ("trust n/a", "neutral")]
    boxes = tile(b, frames[1].x, top, "Windows, Chrome 156, pinned", base[:1] + [("behind stable", "warn")])
    sx, sy, sw = boxes["subtitle"]
    b.pin(sx + sw + 14, sy, 1)
    cx, cy, cw = boxes["behind stable"]
    b.pin(cx + cw + 14, cy + 10, 2)

    tile(b, frames[2].x, top, "Windows, Chrome 141", base)
    tx, ty, tw = frames[2].x, top + TILE_H + 16, TILE_W
    b.rect(tx, ty, tw, 76, T["danger-wash"], r=8)
    b.icon("warn", tx + 14, ty + 12, 16, T["danger"], sw=1.5)
    b.text(tx + 40, ty + 25, "Chrome 141 cannot open this profile.", 14, T["ink"], 600)
    b.text(tx + 40, ty + 46, "Its data is from Chrome 158.", 14, T["ink-2"])
    b.text(tx + 40, ty + 64, "Install Chrome 158 or newer.", 14, T["ink-2"])
    b.pin(tx + tw - 10, ty - 2, 3)

    b.legend(
        GUTTER,
        top + TILE_H + 140,
        [
            (1, "Engine in the subtitle", "The major the next launch uses, and pinned when the profile pins it.", "R1"),
            (2, "Behind stable", "The engine of the next launch is past its time on stable (manifest dates).", "D16"),
            (3, "Downgrade refused", "HTTP 409 engine_downgrade names both versions. The data is untouched.", "D13"),
        ],
        width,
        cols=3,
    )
    b.save(OUT / "tile-engine.svg")


if __name__ == "__main__":
    board_settings()
    board_editor()
    board_tile()
