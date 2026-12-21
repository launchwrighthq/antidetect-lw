"""Design board for the tag list, All profiles and new profile device spec (2026-12-21-tags-extensions-device-default.md, 2.5).

Colours come from app/ui/src/styles/tokens.css, the kit pieces from the captcha solvers board script.
The tag names, groups and counts are invented. Run:
python3 docs/specs/assets/2026-12-21-tags-extensions-device-default-boards.py [<png folder>]
It writes the SVG, and with a folder it renders a PNG there for the visual check.
"""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("solver_boards", HERE / "2026-12-02-captcha-solvers-boards.py")
kit = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(kit)

from boards import GUTTER, render  # noqa: E402

T = kit.T
OUT = HERE / "2026-12-21-tags-extensions-device-default"
WIDTH = 1440
SIDE_W = 232
ROW = 24
TOP1 = 150
# Tag colour art: the tag palette of the app, which the token file does not hold.
COLORS = ["#2563eb", "#db2777", "#ea580c", "#16a34a", "#7c3aed", "#0891b2"]
TAGS = sorted([
    "ads", "amazon", "audit", "beta", "billing", "crm", "de", "ebay", "etsy", "fb", "fr", "gmail",
    "ig", "jobs", "leads", "linkedin", "mail", "market", "news", "nl", "outreach", "paypal", "pl",
    "promo", "reddit", "research", "retail", "shop", "stripe", "support", "test", "tiktok", "us", "x",
])
COUNTS = [3, 12, 1, 4, 2, 6, 9, 5, 2, 7, 3, 11, 8, 2, 4, 6, 10, 3, 1, 2, 5, 4, 2, 3, 6, 2, 7, 9, 1, 4, 2, 5, 8, 6]


def side_row(b, x, y, name, count, color, active=False) -> None:
    if active:
        b.rect(x + 4, y + 2, SIDE_W - 8, ROW - 4, T["accent-wash"], r=6)
    b.circle(x + 18, y + ROW / 2, 4, color)
    b.text(x + 30, y + 16, name, 13, T["accent-ink"] if active else T["ink-2"], 600 if active else 500)
    label = str(count)
    cw = max(24, kit.text_width(label, 12) + 12)
    b.rect(x + SIDE_W - 12 - cw, y + 3, cw, 18, T["hover"], r=9)
    b.text(x + SIDE_W - 12 - cw / 2, y + 16, label, 12, T["ink-2"], anchor="middle")


def side_head(b, x, y) -> None:
    b.icon("tag", x + 10, y - 12, 16, T["ink-3"], sw=1.5)
    b.text(x + 32, y, "TAGS", 11, T["ink-3"], 600)


def more_button(b, x, y, label) -> tuple[float, float]:
    b.icon("chevron", x + 10, y + 4, 16, T["accent"], sw=1.5)
    b.text(x + 32, y + 16, label, 13, T["accent-ink"], 600)
    return x + 32 + kit.text_width(label, 13, 600) + 18, y + 8


def panel(b, x, title) -> None:
    kit.column_head(b, x, TOP1 - 16, title)
    b.rect(x, TOP1, SIDE_W, 640, T["canvas"], r=8, stroke=T["line"])


def collapsed(b, x) -> dict[str, tuple[float, float]]:
    panel(b, x, "34 tags: the first 20")
    side_head(b, x, TOP1 + 30)
    y = TOP1 + 40
    for i in range(20):
        side_row(b, x, y, TAGS[i], COUNTS[i], COLORS[i % len(COLORS)])
        y += ROW
    end = more_button(b, x, y + 6, "Show 14 more")
    return {"first20": (x + SIDE_W, TOP1 + 40 + 10 * ROW), "more": end}


def expanded(b, x) -> dict[str, tuple[float, float]]:
    panel(b, x, "After Show 14 more")
    side_head(b, x, TOP1 + 30)
    b.text(x + 16, TOP1 + 58, "... 14 tags above", 12, T["ink-3"])
    y = TOP1 + 68
    for i in range(14, 34):
        side_row(b, x, y, TAGS[i], COUNTS[i], COLORS[i % len(COLORS)])
        y += ROW
    end = more_button(b, x, y + 6, "Show fewer")
    return {"fewer": end}


def active_beyond(b, x) -> dict[str, tuple[float, float]]:
    panel(b, x, "A chosen tag past the 20")
    side_head(b, x, TOP1 + 30)
    y = TOP1 + 40
    for i in range(20):
        side_row(b, x, y, TAGS[i], COUNTS[i], COLORS[i % len(COLORS)])
        y += ROW
    b.line(x + 12, y + 4, x + SIDE_W - 12, y + 4, T["line"])
    pick = TAGS.index("tiktok")
    side_row(b, x, y + 8, TAGS[pick], COUNTS[pick], COLORS[pick % len(COLORS)], active=True)
    end = more_button(b, x, y + 8 + ROW + 6, "Show 13 more")
    return {"pinned": (x + SIDE_W, y + 8 + ROW / 2), "more13": end}


GROUPS = [("Retail", "8 profiles"), ("Mail", "5 profiles"), ("Ads DE", "3 profiles")]


def check(b, x, y, on, disabled=False) -> None:
    b.add('<g opacity="0.45">' if disabled else "<g>")
    b.rect(x, y, 16, 16, T["accent"] if on else T["surface"], r=3, stroke=T["accent"] if on else T["line-strong"])
    if on:
        b.icon("check", x, y, 16, T["on-accent"], sw=2)
    b.add("</g>")


def assign_dialog(b, x) -> dict[str, tuple[float, float]]:
    kit.column_head(b, x, TOP1 - 16, "Extensions: Assign")
    w, h = 520, 380
    b.rect(x + 3, TOP1 + 5, w, h, T["line-strong"], r=12, opacity=0.3)
    b.rect(x, TOP1, w, h, T["surface"], r=12, stroke=T["line"])
    b.text(x + 24, TOP1 + 40, "Assign Proton VPN", 18, T["ink"], 600)
    b.icon("close", x + w - 40, TOP1 + 26, 16, T["ink-3"], sw=1.5)
    b.text(x + 24, TOP1 + 74, "Every profile that a checked row covers gets it at its next launch.", 14, T["ink-2"])
    y = TOP1 + 96
    b.rect(x + 24, y, w - 48, 44, T["accent-wash"], r=8)
    check(b, x + 36, y + 14, True)
    b.text(x + 62, y + 27, "All profiles", 14, T["ink"], 600)
    b.text(x + w - 36, y + 27, "16 profiles, with or without a group", 13, T["ink-2"], anchor="end")
    all_row = (x + 24, y + 22)
    y += 56
    for name, note in GROUPS:
        check(b, x + 36, y + 6, name == "Retail", disabled=True)
        b.add('<g opacity="0.45">')
        b.text(x + 62, y + 19, name, 14, T["ink"])
        b.text(x + w - 36, y + 19, note, 13, T["ink-2"], anchor="end")
        b.add("</g>")
        y += 34
    b.text(x + 24, y + 18, "All profiles covers every group. The group choice comes back when it is off.", 13, T["ink-3"])
    groups_at = (x + 12, TOP1 + 96 + 56 + 14)
    y += 40
    b.text(x + 24, y + 4, "A profile can still turn it on or off in its editor.", 13, T["ink-3"])
    kit.button(b, x + w - 160, TOP1 + h - 48, "Cancel")
    kit.button(b, x + w - 84, TOP1 + h - 48, "Save", kind="primary")
    return {"all": all_row, "groups": groups_at}


TOP2 = TOP1 + 640 + 90
OPTIONS = [
    ("Random", "Any complete device, desktop or mobile, as before."),
    ("Random desktop", "A device with a desktop browser."),
    ("Random mobile", "A device with a mobile browser."),
]


def radio(b, x, y, on) -> None:
    b.circle(x + 8, y + 8, 8, T["surface"], stroke=T["accent"] if on else T["line-strong"], sw=1.5)
    if on:
        b.circle(x + 8, y + 8, 4, T["accent"])


def settings_row(b, x) -> dict[str, tuple[float, float]]:
    kit.column_head(b, x, TOP2 - 16, "Settings: Profiles")
    w = 880
    b.rect(x, TOP2, w, 150, T["surface"], r=12, stroke=T["line"])
    b.text(x + 24, TOP2 + 40, "New profile device", 14, T["ink"], 600)
    b.text(x + 24, TOP2 + 62, "The device a new profile gets when no device is picked.", 14, T["ink-2"])
    oy = TOP2 + 28
    for i, (label, hint) in enumerate(OPTIONS):
        radio(b, x + 440, oy + 38 * i, label == "Random mobile")
        b.text(x + 466, oy + 38 * i + 13, label, 14, T["ink"], 600 if label == "Random mobile" else 400)
        b.text(x + 466, oy + 38 * i + 30, hint, 12, T["ink-3"])
    return {"setting": (x + 430, oy + 76 + 8)}


def editor_hint(b, x) -> dict[str, tuple[float, float]]:
    kit.column_head(b, x, TOP2 - 16, "New profile: Device")
    w = 470
    b.rect(x, TOP2, w, 150, T["surface"], r=12, stroke=T["line"])
    b.icon("phone", x + 24, TOP2 + 28, 16, T["ink-3"], sw=1.5)
    b.text(x + 48, TOP2 + 41, "No device picked. Save assigns a random mobile device.", 13, T["ink-2"])
    kit.button(b, x + 24, TOP2 + 64, "Use a random mobile device", icon="sync")
    kit.button(b, x + 24, TOP2 + 104, "Pick a device", icon="search")
    return {"hint": (x + w - 10, TOP2 + 36)}


def main() -> None:
    height = TOP2 + 150 + 380
    b = kit.new_board(WIDTH + 2 * GUTTER, height, "Tag list, All profiles and new profile device",
                      "The sidebar shows 20 tags, then Show more. An extension can go to all profiles. A setting picks the random device kind.")
    p = collapsed(b, GUTTER)
    p.update(expanded(b, GUTTER + SIDE_W + 48))
    p.update(active_beyond(b, GUTTER + 2 * (SIDE_W + 48)))
    p.update(assign_dialog(b, GUTTER + 3 * (SIDE_W + 48) + 40))
    p.update(settings_row(b, GUTTER))
    p.update(editor_hint(b, GUTTER + 880 + 90))
    order = ["first20", "more", "fewer", "pinned", "all", "groups", "setting", "hint"]
    for n, name in enumerate(order, 1):
        b.pin(*p[name], n)
    b.legend(GUTTER, TOP2 + 150 + 50, [
        (1, "First 20 tags", "The list stops after 20 tags, in name order.", "D1"),
        (2, "Show N more", "Shows every tag. The choice stays for this viewer.", "D1, D3"),
        (3, "Show fewer", "Back to the first 20.", "D1"),
        (4, "A chosen tag", "A filter tag past the 20 stays in view under a line.", "D2"),
        (5, "All profiles", "Every profile gets the extension, with or without a group.", "D4, D5"),
        (6, "Groups held", "The group boxes keep their checks and wait while All profiles is on.", "D6"),
        (7, "New profile device", "Random, Random desktop or Random mobile, saved at once.", "D9"),
        (8, "Editor hint", "The text and the button name the kind of the setting.", "D10"),
    ], WIDTH, cols=2)
    path = OUT / "screens.svg"
    b.save(path)
    if len(sys.argv) > 1:
        render(path, Path(sys.argv[1]) / "screens.png", WIDTH + 2 * GUTTER, height)


if __name__ == "__main__":
    main()
