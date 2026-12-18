"""Design board for the captcha puzzle mode spec (2026-12-14-captcha-puzzle-mode.md, section 2.9).

It reuses the kit pieces of 2026-12-02-captcha-solvers-boards.py. Run:
python3 docs/specs/assets/2026-12-14-captcha-puzzle-mode-boards.py [<png folder>]
"""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("solver_boards", HERE / "2026-12-02-captcha-solvers-boards.py")
kit = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(kit)

T = kit.T
OUT = HERE / "2026-12-14-captcha-puzzle-mode"
CARD_W = 1280

# name, mode, kinds, key state, balance, enabled
ENTRIES = [
    ("Built-in", "Puzzle", ["Turnstile", "Cloudflare challenge", "reCAPTCHA checkbox"], None, None, True),
    ("Claude vision", "Puzzle", ["reCAPTCHA v2", "hCaptcha"], "Key set", "Key works", True),
    ("OpenAI vision", "Puzzle", ["reCAPTCHA v2", "hCaptcha"], "Key set", "Key works", True),
    ("CapSolver", "Puzzle", ["reCAPTCHA v2"], "Key set", "$50.00", True),
    ("2Captcha", "Puzzle", ["reCAPTCHA v2", "hCaptcha"], "No key", None, True),
    ("Anti-Captcha", "Puzzle", ["reCAPTCHA v2", "hCaptcha"], "No key", None, True),
    ("CapSolver", "Token", ["Turnstile", "reCAPTCHA v2", "Image text"], "Key set", "$50.00", True),
    ("Capzy", "Token", ["Turnstile", "reCAPTCHA v2", "Image text"], "Key set", "$20.00", True),
    ("2Captcha", "Token", ["Turnstile", "reCAPTCHA v2", "Arkose", "Image text"], "No key", None, True),
    ("Anti-Captcha", "Token", ["Turnstile", "reCAPTCHA v2", "Arkose", "Image text"], "No key", None, False),
]


def mode_chip(b, x: float, y: float, mode: str) -> float:
    return kit.chip(b, x, y, mode, "ok" if mode == "Puzzle" else "neutral")


def board_order() -> kit.Board:
    row_h = 68
    card_h = 82 + row_h * len(ENTRIES) + 6
    b = kit.new_board(CARD_W + 2 * kit.GUTTER, 160 + card_h + 230, "Solvers: the solver order with modes",
                      "One row per chain entry. A service with both modes has two rows that share one key.")
    left, right = kit.GUTTER, kit.GUTTER + CARD_W
    y = 150
    ry = kit.card(b, left, right, y, card_h, "Solver order",
                  "Each captcha tries the entries from the top. Puzzle entries click the puzzle in the profile's browser.")
    ix, ir = left + 24, right - 24
    b.line(ix, ry, ir, ry, T["line"])
    pins: dict[str, tuple[float, float]] = {}
    for i, (name, mode, kinds, key, balance, enabled) in enumerate(ENTRIES):
        r0 = ry + i * row_h
        if i < len(ENTRIES) - 1:
            b.line(ix, r0 + row_h, ir, r0 + row_h, T["line"])
        kit.grip(b, ix, r0 + 28)
        kit.icon_button(b, ix + 22, r0 + 20, "chevron", rotate=True, disabled=i == 0)
        kit.icon_button(b, ix + 54, r0 + 20, "chevron", disabled=i == len(ENTRIES) - 1)
        b.text(ix + 100, r0 + 28, name, 14, T["ink"], 600)
        mx = ix + 100 + kit.text_width(name, 14, 600) + 10
        mw = mode_chip(b, mx, r0 + 13, mode)
        if i == 3:
            pins["mode"] = (mx + mw + 16, r0 + 23)
        cx = ix + 100
        for kind in kinds:
            cx += kit.chip(b, cx, r0 + 38, kind) + 6
        if i == 1:
            pins["kinds"] = (cx + 12, r0 + 48)
        kx = ix + 560
        if key is None:
            b.text(kx, r0 + 39, "No key needed", 13, T["ink-3"])
        else:
            kw = kit.chip(b, kx, r0 + 24, key, "ok" if key == "Key set" else "warn")
            if i == 6:
                pins["key"] = (kx + kw + 18, r0 + 34)
        bx = ix + 700
        if balance and balance.startswith("$"):
            b.spans(bx, r0 + 39, [("Balance ", 400, T["ink-2"]), (balance, 600, T["ink"])], 14)
        elif balance:
            b.text(bx, r0 + 39, balance, 14, T["ink-2"])
        elif key == "No key":
            b.text(bx, r0 + 39, "Set a key to read the balance", 13, T["ink-3"])
        sx = ir - 32
        kit.switch(b, sx, r0 + 25, enabled)
        tw = kit.button_width("Test")
        tx = sx - 16 - tw
        kit.button(b, tx, r0 + 20, "Test", disabled=key is None)
        kw2 = kit.button_width("Set key")
        kit.button(b, tx - 6 - kw2, r0 + 20, "Set key", disabled=key is None)
        if i == 6:
            pins["order"] = (left - 16, r0 + 34)
    b.pin(*pins["mode"], 1)
    b.pin(*pins["kinds"], 2)
    b.pin(*pins["key"], 3)
    b.pin(*pins["order"], 4)
    b.legend(
        kit.GUTTER, y + card_h + 40,
        [
            (1, "Mode chip", "Puzzle or Token beside the name. Built-in and vision rows are Puzzle.", "D10"),
            (2, "Entry kinds", "The kinds of this entry only, such as reCAPTCHA v2 and hCaptcha.", "D10"),
            (3, "One key per service", "Both CapSolver rows show the same key state and balance.", "D9"),
            (4, "Puzzle before token", "The default order puts every puzzle entry above the token entries.", "D2"),
        ],
        CARD_W, cols=2,
    )
    b.save(OUT / "solver-order-modes.svg")
    return b


if __name__ == "__main__":
    board = board_order()
    if len(sys.argv) > 1:
        kit.render(OUT / "solver-order-modes.svg", Path(sys.argv[1]) / "solver-order-modes.png", board.w, board.h)
