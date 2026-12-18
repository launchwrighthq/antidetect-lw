"""Design board for the group rename spec (2026-12-15-group-rename.md).

Colours come from app/ui/src/styles/tokens.css, the kit pieces from the bulk-actions board script.
The Today column redraws the shipped group rows and their menu; group names are invented. The pencil
is the lucide pencil, which the build adds to app/ui/src/ui/icons.tsx. Run:
python3 docs/specs/assets/2026-12-15-group-rename-boards.py
"""

from __future__ import annotations

import importlib.util
from pathlib import Path

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("bulk_boards", HERE / "2026-11-22-bulk-actions-boards.py")
kit = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(kit)

from boards import GUTTER, Frame, text_width  # noqa: E402

T, btn, menu, new_board = kit.T, kit.btn, kit.menu, kit.new_board
OUT = HERE / "2026-12-15-group-rename"

RAIL = 248
FRAME_H = 230
GROUPS = [("Travel", 10, True), ("Shopping", 4, False), ("Team B", 3, False)]
PENCIL = ("M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 "
          ".623.622l4.353-1.32a2 2 0 0 0 .83-.497zM15 5l4 4")
TAKEN = "A group named Shopping exists. Pick another name."


def rail(b, x, y) -> None:
    """The sunken sidebar strip with the Groups head."""
    b.rect(x, y, RAIL, FRAME_H, T["sunken"], r=8, stroke=T["line"])
    b.icon("folder", x + 16, y + 18, 16, T["ink-2"], sw=1.5)
    b.text(x + 40, y + 31, "Groups", 14, T["ink-2"], 500)
    b.icon("plus", x + RAIL - 30, y + 18, 16, T["ink-2"], sw=1.5)


def row(b, x, y, name, count, default, *, hover=False, edit_button=False) -> dict:
    """One group row: name, count and the default star. Gives pin anchors."""
    w = RAIL - 52
    if hover:
        b.rect(x + 12, y, w, 30, T["hover"], r=6)
    b.text(x + 24, y + 20, name, 13, T["ink"], 500)
    cx = x + 12 + w - 34
    b.rect(cx, y + 6, 26, 18, T["surface"] if hover else T["hover"], r=9)
    b.text(cx + 13, y + 19, str(count), 11, T["ink-2"], anchor="middle")
    pins = {"row": (x + 12 + w - 70, y + 15)}
    if edit_button:
        px = cx - 28
        b.rect(px, y + 3, 24, 24, T["surface"], r=6, stroke=T["line-strong"])
        b.glyph(PENCIL, px + 5, y + 8, 14, T["ink-2"], sw=2)
        pins["edit"] = (px + 12, y - 6)
    b.icon("star", x + RAIL - 32, y + 7, 16, T["accent"] if default else T["ink-3"], sw=1.5)
    return pins


def rows(b, x, y, skip=None) -> None:
    for i, (name, count, default) in enumerate(GROUPS):
        if i != skip:
            row(b, x, y + 48 + 32 * i, name, count, default)


def edit_row(b, x, y, value, error=False) -> dict:
    """The row in edit mode: the name field, Save and the cancel X. Gives pin anchors."""
    fw = RAIL - 24 - 58 - 30
    b.rect(x + 12, y, fw, 30, T["surface"], r=6, stroke=T["danger"] if error else T["accent"])
    if not error:
        b.rect(x + 20, y + 8, text_width(value, 13, 500) + 4, 16, T["accent-wash"], r=2)
    b.text(x + 22, y + 20, value, 13, T["ink"], 500)
    sx = x + 12 + fw + 6
    btn(b, sx, y + 1, "Save", variant="primary", h=28)
    b.icon("close", x + RAIL - 30, y + 7, 16, T["ink-2"], sw=1.5)
    pins = {"field": (x + 12 + fw - 14, y - 6), "save": (sx + 24, y - 6)}
    if error:
        b.text(x + 14, y + 46, "A group named Shopping exists.", 12, T["danger"], 400)
        b.text(x + 14, y + 62, "Pick another name.", 12, T["danger"], 400)
        pins["error"] = (x + RAIL - 24, y + 42)
    return pins


def board() -> None:
    col = RAIL + 56
    width = 5 * col
    b = new_board(width + 2 * GUTTER, 150 + FRAME_H + 290, "Sidebar: rename a group in place",
                  "Edit button on hover and Rename group in the menu open the same inline field.")
    top = 150
    xs = [GUTTER + col * i for i in range(5)]

    # Today: the right click menu holds Delete group only.
    f = Frame(xs[0], top, RAIL, FRAME_H, top, top + FRAME_H)
    b.column_head(f, "Today: right click")
    rail(b, xs[0], top)
    rows(b, xs[0], top)
    menu(b, xs[0] + 60, top + 72, 168, [("Delete group", None, True)])
    b.caption(f, "Shipped: no way to rename", "A group keeps its first name.")

    # Target: hover shows the edit button.
    f = Frame(xs[1], top, RAIL, FRAME_H, top, top + FRAME_H)
    b.column_head(f, "Target: hover")
    rail(b, xs[1], top)
    rows(b, xs[1], top, skip=0)
    p_hover = row(b, xs[1], top + 48, "Travel", 10, True, hover=True, edit_button=True)
    b.caption(f, "Edit button on hover", "Also on keyboard focus.")

    # Target: the right click menu.
    f = Frame(xs[2], top, RAIL, FRAME_H, top, top + FRAME_H)
    b.column_head(f, "Target: right click")
    rail(b, xs[2], top)
    rows(b, xs[2], top)
    menu(b, xs[2] + 60, top + 72, 168, [("Rename group", None, False), ("Delete group", None, True)])
    b.glyph(PENCIL, xs[2] + 60 + 136, top + 84, 14, T["ink-2"], sw=2)
    b.caption(f, "Rename group added", "Opens the same field.")

    # Target: editing.
    f = Frame(xs[3], top, RAIL, FRAME_H, top, top + FRAME_H)
    b.column_head(f, "Target: editing")
    rail(b, xs[3], top)
    rows(b, xs[3], top, skip=0)
    p_edit = edit_row(b, xs[3], top + 48, "Travel")
    b.caption(f, "Name selected, Enter saves", "Escape or the X keeps the old name.")

    # Target: a taken name.
    f = Frame(xs[4], top, RAIL, FRAME_H, top, top + FRAME_H)
    b.column_head(f, "Target: name taken")
    rail(b, xs[4], top)
    for i, (name, count, default) in enumerate(GROUPS[1:], start=1):
        row(b, xs[4], top + 48 + 32 * i + 34, name, count, default)
    p_err = edit_row(b, xs[4], top + 48, "Shopping", error=True)
    b.caption(f, "409 group_name_taken", "The field stays open.")

    b.pin(*p_hover["edit"], 1)
    b.pin(xs[2] + 60 + 176, top + 88, 2)
    b.pin(*p_edit["field"], 3)
    b.pin(*p_edit["save"], 4)
    b.pin(*p_err["error"], 5)
    b.legend(
        GUTTER,
        top + FRAME_H + 120,
        [
            (1, "Edit button", "A pencil button shows on hover and keyboard focus of the row.", "D2"),
            (2, "Rename group", "A new first item of the right click menu.", "D2"),
            (3, "Inline field", "Replaces the row, holds the name, all of it selected.", "D3"),
            (4, "Save", "Saves the trimmed name. Off while empty or unchanged.", "D3"),
            (5, "Taken name", "Red border and a one-line error. Nothing saves.", "D4"),
        ],
        width,
        cols=3,
    )
    b.save(OUT / "sidebar-rename.svg")


if __name__ == "__main__":
    board()
