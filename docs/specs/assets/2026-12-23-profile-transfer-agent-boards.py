"""Design board for the profile export and import spec (2026-12-23-profile-transfer-agent.md, 2.5).

Colours come from app/ui/src/styles/tokens.css, the kit pieces from the transfer board script.
The profile name is invented. Run:
python3 docs/specs/assets/2026-12-23-profile-transfer-agent-boards.py [<png folder>]
It writes the SVG, and with a folder it renders a PNG there for the visual check.
"""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("transfer_boards", HERE / "2026-11-22-profile-backup-transfer-boards.py")
kit = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(kit)

from boards import GUTTER, Frame, render  # noqa: E402

OUT = HERE / "2026-12-23-profile-transfer-agent"
W = kit.DIALOG_W
NAME = "Shopper-US-01"


def info_banner(b, x, y, w, text) -> float:
    """The kit banner in the info tone: the sunken fill and the ink-2 icon."""
    rows = kit.wrap(text, w - 52, 14)
    h = 20 + len(rows) * 20
    b.rect(x, y, w, h, kit.T["sunken"], r=8)
    b.icon("info", x + 14, y + 12, 16, kit.T["ink-2"], sw=1.5)
    b.lines(x + 40, y + 25, rows, 14, kit.T["ink"], gap=1.43)
    return y + h


def running_form(b, x, y, today: bool) -> tuple[float, float]:
    h = 520
    action = "Stop and export" if today else "Export"
    bx, by = kit.dialog(b, x, y, W, h, f"Export {NAME}", [("Cancel", "default"), (action, "primary")])
    w = W - 48
    if today:
        text = f"{NAME} is running. Stop it to export: the browser writes its cookies when it closes."
        yy = kit.banner(b, bx, by, w, text)
    else:
        text = f"{NAME} keeps running. The export copies what the browser has saved to disk."
        yy = info_banner(b, bx, by, w, text)
    yy += 14
    kit.label(b, bx, yy, "Passphrase")
    kit.kit_input(b, bx, yy + 22, w, "correcthorse!", masked=True)
    yy = kit.hint(b, bx, yy + 60, "12 characters or more. Nobody can open the file without it, and it cannot be recovered.", w)
    kit.label(b, bx, yy + 10, "Repeat the passphrase")
    kit.kit_input(b, bx, yy + 32, w, "correcthorse!", masked=True)
    yy = kit.checkbox(b, bx, yy + 82, True, "Include proxy secrets", "The proxy password and the provider keys this proxy reads.", w)
    yy += 18
    yy = kit.kv(b, bx, yy, "Saved to", "~/Downloads", w=w, mono=True)
    kit.kv(b, bx, yy, "Size", "About 143 MB before compression", w=w)
    return by, h


def board_running() -> object:
    width = 2 * W + 64
    b = kit.new_board(width + 2 * GUTTER, 840, "Export dialog: a running profile", "Today asks for a stop. Target exports a live copy.")
    top, x2 = 150, GUTTER + W + 64
    for frame_x, head in ((GUTTER, "Today"), (x2, "Target")):
        b.column_head(Frame(frame_x, top, W, 0, top, top), head)
    running_form(b, GUTTER, top, True)
    by, h = running_form(b, x2, top, False)
    b.pin(x2 + W - 14, by + 20, 1)
    b.pin(x2 + W - 102, top + h - 46, 2)
    b.legend(
        GUTTER,
        top + h + 48,
        [
            (1, "Live copy", "An info banner says the profile keeps running.", "D4"),
            (2, "Export", "Starts the live export. No stop.", "D4"),
        ],
        width,
        cols=2,
    )
    return b


if __name__ == "__main__":
    board = board_running()
    board.save(str(OUT / "export-running.svg"))
    if len(sys.argv) > 1:
        check = Path(sys.argv[1])
        check.mkdir(parents=True, exist_ok=True)
        render(OUT / "export-running.svg", check / "export-running.png", board.w, board.h)
