"""Design board for the stop-all and restore spec (2026-12-15-stop-all-restore-running.md).

Colours, icons and the kit pieces come from the home layout board script, which takes them from
app/ui/src/styles/tokens.css and app/ui/src/ui/icons.tsx. Profile names are invented.
Run: python3 docs/specs/assets/2026-12-15-stop-all-restore-running-boards.py
"""

from __future__ import annotations

import importlib.util
from pathlib import Path

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("home_boards", HERE / "2026-12-14-home-layout-boards.py")
home = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(home)

from boards import GUTTER, Frame, text_width  # noqa: E402

kit, T = home.kit, home.T
btn, btn_w, new_board = kit.btn, kit.btn_w, kit.new_board
OUT = HERE / "2026-12-15-stop-all-restore-running"

HEAD_W = 900
HEAD_H = 56
TOAST_W = 380


def count_pill(b, x, y, n) -> float:
    w = 8 + text_width(str(n), 11, 600) + 8
    b.rect(x, y, w, 18, T["hover"], r=9)
    b.text(x + w / 2, y + 13, str(n), 11, T["ink-2"], 600, anchor="middle")
    return w


def count_btn_w(label, icon, n) -> float:
    return btn_w(label, icon) + 6 + 8 + text_width(str(n), 11, 600) + 8


def count_btn(b, x, y, label, icon, n, busy=False) -> float:
    """A secondary head button with a count pill after its label. Gives its width."""
    w = count_btn_w(label, icon, n)
    if busy:
        b.add('<g opacity="0.5">')
    b.rect(x, y, w, 32, T["surface"], r=6, stroke=T["line-strong"])
    if busy:
        b.spinner(x + 20, y + 16, 6, T, sw=2)
    else:
        b.icon(icon, x + 12, y + 8, 16, T["ink"], sw=1.5)
    b.text(x + 34, y + 20.5, label, 13, T["ink"], 500)
    count_pill(b, x + 34 + text_width(label, 13, 500) + 6, y + 7, n)
    if busy:
        b.add("</g>")
    return w


def split_btn(b, x, y, label, icon, n) -> tuple[float, float]:
    """Restore with its count and a separate menu arrow. Gives the width and the arrow x."""
    w = count_btn(b, x, y, label, icon, n)
    ax = x + w - 1
    b.rect(ax, y, 28, 32, T["surface"], r=6, stroke=T["line-strong"])
    b.icon("chevron", ax + 8, y + 10, 12, T["ink"], sw=1.5)
    return w + 27, ax


def head_row(b, x, y, running=0, restore=0, busy=None) -> dict:
    """The home head of the main column. Buttons are laid out from the right edge."""
    right = x + HEAD_W
    b.rect(x, y, HEAD_W, HEAD_H, T["surface"], r=6, stroke=T["line"])
    b.text(x + 20, y + 36, "All profiles", 22, T["ink"], 600)
    b.text(x + 20 + text_width("All profiles", 22, 600) + 14, y + 35, "9 profiles", 12, T["ink-2"])
    by = y + 12
    nw = btn_w("New profile", "plus")
    b.rect(right - 16 - 32, by, 32, 32, T["accent"], r=6)
    b.icon("chevron", right - 16 - 22, by + 10, 12, T["on-accent"], sw=1.5)
    cx = right - 16 - 36 - nw
    btn(b, cx, by, "New profile", "plus", "primary")
    iw = btn_w("Import", "download", caret=True)
    cx -= 8 + iw
    btn(b, cx, by, "Import", "download", caret=True)
    anchors = {}
    if restore:
        rw = count_btn_w("Restore", "restore", restore) + 27
        cx -= 8 + rw
        _, arrow = split_btn(b, cx, by, "Restore", "restore", restore)
        anchors["restore"] = (cx, by)
        anchors["arrow"] = (arrow, by)
    if running:
        sw = count_btn_w("Stop all", "stop", running)
        cx -= 8 + sw
        count_btn(b, cx, by, "Stop all", "stop", running, busy=busy == "stop")
        anchors["stop"] = (cx, by)
    return anchors


def board_head_states() -> None:
    gap = 64
    width = HEAD_W + gap + TOAST_W
    b = new_board(width + 2 * GUTTER, 1080, "Home head: Stop all and Restore",
                  "The head of the main column at a 1180 px window. Right: the menu of Restore and the three toasts.")
    top = 170
    x0 = GUTTER
    rows = [
        ("Today, and the target with nothing running and no set", 0, 0, None),
        ("3 profiles run, no restore set", 3, 0, None),
        ("Nothing runs, a restore set of 5 profiles", 0, 5, None),
        ("2 profiles run, a set of 5 (after a restart and one launch)", 2, 5, None),
        ("Stop all runs: the button is disabled with a spinner", 3, 0, "stop"),
    ]
    b.column_head(Frame(x0, top, HEAD_W, 40, top, top + 40), "Target: the head in each state")
    pins = {}
    for i, (caption, running, restore, busy) in enumerate(rows):
        ry = top + 40 + i * 120
        b.text(x0, ry - 10, caption, 13, T["ink-2"], 500)
        anchors = head_row(b, x0, ry, running, restore, busy)
        if i == 1:
            sx, sy = anchors["stop"]
            pins[1] = (sx + 10, sy - 8)
        if i == 2:
            rx, ry_ = anchors["restore"]
            pins[2] = (rx + 10, ry_ - 8)
            menu_xy = anchors["arrow"]
        if i == 3:
            sx, sy = anchors["stop"]
            pins[3] = (sx - 12, sy + 16)
        if i == 4:
            sx, sy = anchors["stop"]
            pins[4] = (sx - 12, sy + 16)
    for n, (px, py) in pins.items():
        b.pin(px, py, n)

    tx = x0 + HEAD_W + gap
    b.column_head(Frame(tx, top, TOAST_W, 40, top, top + 40), "Target: menu and toasts")
    ax, ay = menu_xy
    b.text(tx, top + 30, "The menu arrow of Restore", 13, T["ink-2"], 500)
    kit.menu(b, tx, top + 44, 200, [("Discard", "trash", False)])
    b.pin(tx - 12, top + 64, 5)
    del ax, ay

    y = top + 130
    b.text(tx, y - 10, "Stop all, at its end", 13, T["ink-2"], 500)
    h = home.toast_box(b, tx, y, TOAST_W, "ok", "Stopped 3 profiles", action="Restore")
    b.pin(tx - 12, y + 22, 6)

    y += h + 50
    b.text(tx, y - 10, "Restore, while it runs", 13, T["ink-2"], 500)
    items = [("shopper-gb-01@example.com", "done", None), ("orders-a", "done", None),
             ("store-admin", "running", None), ("mailbox-research-team", "queued", None),
             ("test-buyer", "queued", None)]
    h = home.batch_toast(b, tx, y, TOAST_W, "Restoring 5 profiles", "2 of 5", items, live=True,
                         actions=("Cancel",))
    b.pin(tx - 12, y + 22, 7)

    y += h + 50
    b.text(tx, y - 10, "Home load after a core stop", 13, T["ink-2"], 500)
    home.toast_box(b, tx, y, TOAST_W, "info", "5 profiles ran before the app stopped.", action="Restore")
    b.pin(tx - 12, y + 22, 8)

    b.legend(
        GUTTER,
        top + 40 + 5 * 120 + 30,
        [
            (1, "Stop all with the count", "Shows while a profile runs or launches. Stops every running profile.", "D1, D2"),
            (2, "Restore with the count", "Shows while a restore set exists. The tooltip lists the names.", "D9"),
            (3, "Both at once", "A set stays while new profiles run, until Restore, Discard or a new set.", "D4, D5"),
            (4, "Busy", "The button of a running Stop all or restore batch is disabled.", "D2"),
            (5, "Discard", "The only item of the menu. It deletes the set with no confirm.", "D9"),
            (6, "Undo for Stop all", "The ended Stop all toast offers Restore, so no confirm dialog.", "D9"),
            (7, "Restore batch", "Each profile in its own display mode, with the bulk limits.", "D6, D7"),
            (8, "After a restart", "One info toast per set in each window, with Restore.", "D9"),
        ],
        width,
        cols=4,
    )
    b.save(OUT / "head-states.svg")


if __name__ == "__main__":
    board_head_states()
