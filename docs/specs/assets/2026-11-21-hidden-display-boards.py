"""Design board for the hidden display spec (2026-11-21-hidden-display.md, section 2.8).

Colours come from app/ui/src/styles/tokens.css, sizes from ui/kit.css and styles.css, icons
from app/ui/src/ui/icons.tsx. Run: python3 docs/specs/assets/2026-11-21-hidden-display-boards.py
It writes the SVG only. Render it with boards.render() and look at the PNG before a commit.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / ".claude/skills/lw-spec-mockup"))

from boards import GUTTER, ICON_LOADERS, Board, Frame, text_width  # noqa: E402
from boards import tokens as load_tokens  # noqa: E402

OUT = Path(__file__).resolve().parent / "2026-11-21-hidden-display"
UI = ROOT / "app/ui/src"
T = load_tokens(str(UI / "styles/tokens.css"), "light")

TILE_W, TILE_H = 370, 159
# The profile colour is profile data (the sample profile of app/ui/tests/fakeClient.ts).
PROFILE_COLOR = "#4fd1a5"
FLAG_US = "app/ui/node_modules/country-flag-icons/3x2/US.svg"


def app_icon(source: Path, name: str) -> tuple[str, str, bool]:
    """One entry of the PATHS table of icons.tsx as SVG nodes on its 16-unit grid."""
    table = source.read_text()
    found = re.search(rf"^  {name}: (.*?)(?=^  \w+: |^\}} satisfies)", table, re.S | re.M)
    if not found:
        raise KeyError(f"no icon {name!r} in {source}")
    jsx = found.group(1).replace("{...FILL}", 'fill="currentColor" stroke="none"')
    return "".join(re.findall(r"<(?:path|circle|rect)\b[^>]*/>", jsx)), "0 0 16 16", False


ICON_LOADERS["app-tsx"] = app_icon


def chip(b: Board, x: float, y: float, label: str, tone: str) -> float:
    """A kit status chip: a dot and a word. Gives its width."""
    fill, ink, dot = {
        "ok": (T["accent-wash"], T["accent-ink"], T["accent"]),
        "neutral": (T["sunken"], T["ink-2"], T["ink-3"]),
    }[tone]
    w = 7 + 6 + 6 + text_width(label, 12, 500) + 7
    b.rect(x, y, w, 20, fill, r=6)
    b.circle(x + 10, y + 10, 3, dot)
    b.text(x + 19, y + 14, label, 12, ink, 500)
    return w


def button(b: Board, x: float, y: float, label: str, icon: str) -> float:
    """A small secondary kit button with a leading icon. Gives its width."""
    w = 10 + 16 + 6 + text_width(label, 13, 500) + 10
    b.rect(x, y, w, 28, T["surface"], r=6, stroke=T["line-strong"])
    b.icon(icon, x + 10, y + 6, 16, T["ink"], sw=1.5)
    b.text(x + 32, y + 18.5, label, 13, T["ink"], 500)
    return w


def tile(b: Board, x: float, y: float, hidden: bool) -> dict[str, tuple[float, float, float]]:
    """A running profile tile. Gives the box (x, y, w) of the changed elements."""
    b.rect(x, y, TILE_W, TILE_H, T["surface"], r=8, stroke=T["accent"], sw=2)
    b.clip(x, y, TILE_W, TILE_H, 8)
    b.rect(x, y, 4, TILE_H, PROFILE_COLOR)
    b.clip_end()
    cx = x + 20
    b.circle(cx + 18, y + 35, 18, PROFILE_COLOR)
    b.text(cx + 18, y + 40, "SU", 14, T["on-accent"], 600, anchor="middle")
    b.text(cx + 48, y + 32, "Shopper-US-01", 14, T["ink"], 600)
    flag_x = cx + 48 + text_width("Shopper-US-01", 14, 600) + 8
    b.image(FLAG_US, flag_x, y + 21, 18, 12, r=2)
    b.icon("lock", flag_x + 22, y + 20.5, 13, T["accent"], sw=1.5)
    b.text(cx + 48, y + 49, "Windows 11, Chrome 141", 12, T["ink-2"])

    boxes: dict[str, tuple[float, float, float]] = {}
    chip_x, chip_y = cx, y + 67
    for label, tone in (("running", "ok"), ("Hidden", "neutral"), ("US 42 ms", "ok"), ("trust 98", "ok")):
        if label == "Hidden" and not hidden:
            continue
        w = chip(b, chip_x, chip_y, label, tone)
        boxes[label] = (chip_x, chip_y, w)
        chip_x += w + 6

    b.line(cx, y + 101, x + TILE_W - 17, y + 101, T["line"])
    stop_w = button(b, cx, y + 114, "Stop", "stop")
    if hidden:
        show_x = cx + stop_w + 8
        boxes["Show"] = (show_x, y + 114, button(b, show_x, y + 114, "Show", "eye"))
    b.icon("more", x + TILE_W - 17 - 22, y + 120, 16, T["ink-2"], sw=1.5)
    return boxes


def board_tile() -> Board:
    width = 2 * TILE_W + 64
    b = Board(width + 2 * GUTTER, 470, icons=str(UI / "ui/icons.tsx"), icon_source="app-tsx")
    plex = b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-400.woff2", "400")
    b.font = f"{plex}, system-ui, sans-serif"
    b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-500.woff2", "500")
    b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-600.woff2", "600")
    b.title("Home tile: a profile on the hidden display", "One running profile, visible and hidden.")

    top = 150
    today = Frame(GUTTER, top, TILE_W, TILE_H, top, top + TILE_H)
    target = Frame(GUTTER + TILE_W + 64, top, TILE_W, TILE_H, top, top + TILE_H)
    b.column_head(today, "Today: running, visible")
    b.column_head(target, "Target: running, hidden")
    tile(b, today.x, top, hidden=False)
    boxes = tile(b, target.x, top, hidden=True)

    hx, hy, hw = boxes["Hidden"]
    b.pin(hx + hw + 4, hy - 4, 1)
    sx, sy, sw = boxes["Show"]
    b.pin(sx + sw + 4, sy - 4, 2)

    b.legend(
        GUTTER,
        top + TILE_H + 56,
        [
            (1, "Hidden chip", "A neutral chip next to the status chip while the session runs hidden.", "R12"),
            (2, "Show", "Calls POST /api/profiles/:id/show. The profile restarts in a desktop window.", "R12"),
        ],
        width,
        cols=2,
    )
    b.save(OUT / "tile-running.svg")
    return b


if __name__ == "__main__":
    board_tile()
