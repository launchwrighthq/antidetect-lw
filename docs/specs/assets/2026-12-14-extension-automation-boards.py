"""Design board for the extension automation spec (2026-12-14-extension-automation.md, 2.11).

The kit pieces (switch, setting row, banner, section head) come from the automation-port board
script, which draws the same Automation group. Run:
python3 docs/specs/assets/2026-12-14-extension-automation-boards.py
It writes the SVG only. Render it with boards.render() and look at the PNG before a commit.
"""

from __future__ import annotations

import importlib.util
from pathlib import Path

ASSETS = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("port_boards", ASSETS / "2026-11-22-automation-port-boards.py")
kit = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(kit)

T, FORM_W, GUTTER, Frame = kit.T, kit.FORM_W, kit.GUTTER, kit.Frame
OUT = ASSETS / "2026-12-14-extension-automation"

SECTION = "Extensions"
NOTE = "Agents and scripts drive extension popups, pages, side panels and workers."
LABEL = "Let agents drive extensions"
HELP_OFF = "Off: extension pages stay hidden from every agent and script."
HELP_ON = "Applies at once, also while the profile runs."
WARNING = (
    "Agents can confirm wallet transactions, read extension storage and change site access. "
    "Turn this on only for a profile whose extensions an agent may use."
)


def extensions_target(b, x: float, y: float, on: bool) -> dict[str, tuple[float, float]]:
    """The Automation group from the last connector to the Captchas head. Gives pin anchors."""
    pins: dict[str, tuple[float, float]] = {}
    y = kit.setting_row(b, x, y + 16, "Custom HTTP API", "REST calls to the local endpoint.", True)
    kit.switch(b, x + FORM_W - 32, y - 43, False)

    y = kit.section_head(b, x, y + 32, SECTION, NOTE)
    pins["section"] = (x + kit.text_width(SECTION, 16, 600) + 18, y - 52)
    y += 16
    y = kit.setting_row(b, x, y, LABEL, HELP_ON if on else HELP_OFF, True)
    kit.switch(b, x + FORM_W - 32, y - 43, on)
    pins["switch"] = (x + FORM_W + 14, y - 34)
    if on:
        bottom = kit.banner(b, x, y + 12, FORM_W, WARNING)
        pins["warning"] = (x + FORM_W + 14, y + 26)
        y = bottom

    b.text(x, y + 50, "Captchas", 16, T["ink"], 600)
    return pins


def board_editor():
    col_w = FORM_W + 48
    width = 2 * col_w + 72
    b = kit.new_board(
        width + 2 * GUTTER, 1180,
        "Profile editor: Automation group",
        "The new Extensions section sits between Connectors and Captchas. Off by default.",
    )
    top, frame_h = 150, 760
    x1 = GUTTER + 24
    x2 = GUTTER + col_w + 72 + 24

    today = Frame(GUTTER, top, col_w, frame_h, top, top + frame_h)
    b.column_head(today, "Today")
    b.rect(GUTTER, top, col_w, frame_h, T["surface"], r=8, stroke=T["line"])
    b.image(OUT / "today-editor-automation.png", GUTTER, top + 8, col_w, 744, r=8, fit="meet")
    b.caption(today, "Shipped: four sections, no extension control",
              "Captured 2026-12-14 from the local core, headless Chrome.")

    off = Frame(x2 - 24, top, col_w, 330, top, top + 330)
    b.column_head(off, "Target: switch off (default)")
    kit.form_frame(b, Frame(x2, top, FORM_W, 330, top, top + 330))
    p_off = extensions_target(b, x2, top, on=False)
    b.caption(off, "Off: the engine hides every extension surface", "Agents see the tab list of today.")

    top_on = top + 330 + 110
    on = Frame(x2 - 24, top_on, col_w, 400, top_on, top_on + 400)
    b.column_head(on, "Target: switch on")
    kit.form_frame(b, Frame(x2, top_on, FORM_W, 400, top_on, top_on + 400))
    p_on = extensions_target(b, x2, top_on, on=True)
    b.caption(on, "On: the warning stays in view", "The engine lists and drives extension surfaces.")

    b.pin(*p_off["section"], 1)
    b.pin(*p_off["switch"], 2)
    b.pin(*p_on["warning"], 3)

    b.legend(
        GUTTER,
        top_on + 400 + 100,
        [
            (1, "New section", "Extensions, under Connectors. Independent of Allow agents.", "D1, D17"),
            (2, "Extension switch", "Off by default. A change reaches a running engine at once.", "D1, D2"),
            (3, "Wallet warning", "Shown while the switch is on.", "D17"),
        ],
        width,
        cols=3,
    )
    b.save(OUT / "editor-automation.svg")
    return b


if __name__ == "__main__":
    board_editor()
