"""Design boards for the extensions marketplace spec (2026-12-09-extensions-marketplace.md, 2.2 and 2.6).

The window, the buttons and the chips come from the solver boards script. Run:
python3 docs/specs/assets/2026-12-09-extensions-marketplace-boards.py [png folder]
"""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

ASSETS = Path(__file__).resolve().parent
ROOT = ASSETS.parents[2]
sys.path.insert(0, str(ROOT / ".claude/skills/lw-spec-mockup"))

from boards import GUTTER, Board, ellipsis, render, wrap  # noqa: E402

_spec = importlib.util.spec_from_file_location("solver_boards", ASSETS / "2026-12-02-captcha-solvers-boards.py")
kit = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(kit)

T, MONO = kit.T, kit.MONO
text_width, chip, button, button_width = kit.text_width, kit.chip, kit.button, kit.button_width
new_board, column_head, window = kit.new_board, kit.column_head, kit.window

OUT = ASSETS / "2026-12-09-extensions-marketplace"
WIN_W = kit.WIN_W
WIN_H = 900

INSTALLED = [
    ("MetaMask", "nkbihfbeogaeaoehlefnkodbefgpgknn", "13.5.0", "Group Wallets, 8 profiles"),
    ("Bitwarden Password Manager", "nngceckbapebfimnlniiiahkandclblb", "2025.10.1", "Default group, 11 profiles"),
]

# Name, description, users, installed.
POPULAR = [
    ("MetaMask", "The world's most trusted crypto wallet", "12,000,000 users", True),
    ("Phantom", "A crypto wallet reimagined for DeFi and NFTs", "3,000,000 users", False),
    ("Trust Wallet", "The multi-chain crypto wallet for web3", "2,000,000 users", False),
    ("Rabby Wallet", "A wallet for Ethereum and all EVM chains", "1,000,000 users", False),
    ("Bitwarden Password Manager", "At home, at work or on the go, Bitwarden secures all your passwords", "5,000,000 users", True),
    ("uBlock Origin Lite", "An efficient content blocker. Blocks ads, trackers and more", "9,000,000 users", False),
    ("Google Translate", "View translations easily as you browse the web", "40,000,000 users", False),
    ("Dark Reader", "Dark mode for every website. Take care of your eyes", "6,000,000 users", False),
]
CATEGORIES = ["All", "Wallets", "Passwords", "Privacy", "Tools"]
GROUPS = [("Default group", "2 running profiles", True), ("Wallets", "1 running profile", True),
          ("Team B", "No running profile", False)]


def ext_icon(b: Board, x: float, y: float, name: str, size: float = 40) -> None:
    """The icon slot. The board draws the initial: store icons are third-party art."""
    b.rect(x, y, size, size, T["sunken"], r=8, stroke=T["line"])
    b.text(x + size / 2, y + size / 2 + 5, name[0], 15, T["ink-2"], 600, anchor="middle")


def search_field(b: Board, x: float, y: float, w: float, value: str = "") -> None:
    b.rect(x, y, w, 36, T["surface"], r=6, stroke=T["line-strong"])
    b.icon("search", x + 12, y + 10, 16, T["ink-3"], sw=1.5)
    if value:
        b.text(x + 36, y + 23, value, 14, T["ink"])
    else:
        b.text(x + 36, y + 23, "Search the Chrome Web Store, or paste a link", 14, T["ink-3"])


def installed_row(b: Board, left: float, right: float, y: float, row: tuple[str, str, str, str]) -> None:
    name, ext_id, version, usage = row
    b.line(left, y + 56, right, y + 56, T["line"])
    ext_icon(b, left, y + 12, name, 32)
    b.text(left + 44, y + 25, name, 14, T["ink"], 500)
    b.text(left + 44, y + 43, ext_id, 12, T["ink-3"], font=MONO)
    b.text(left + 420, y + 33, version, 13, T["ink-2"], font=MONO)
    b.text(left + 600, y + 33, usage, 13, T["ink-2"])
    w = button_width("Assign")
    button(b, right - w - 36, y + 14, "Assign")
    b.icon("more", right - 22, y + 20, 16, T["ink-2"], sw=1.5)


def store_card(b: Board, x: float, y: float, w: float, item: tuple[str, str, str, bool]) -> None:
    name, description, users, installed = item
    b.rect(x, y, w, 132, T["surface"], r=12, stroke=T["line"])
    ext_icon(b, x + 16, y + 16, name)
    action_w = 26 + text_width("Installed", 12, 500) if installed else button_width("Install", "download")
    b.text(x + 68, y + 33, ellipsis(name, w - 84 - action_w - 10, 14, 600), 14, T["ink"], 600)
    b.text(x + 68, y + 51, users, 12, T["ink-3"])
    for i, line in enumerate(wrap(description, w - 32, 13)[:2]):
        b.text(x + 16, y + 80 + 18 * i, line, 13, T["ink-2"])
    if installed:
        chip(b, x + w - 16 - action_w, y + 18, "Installed", "ok")
    else:
        button(b, x + w - 16 - action_w, y + 14, "Install", "download")


def store_page(b: Board, wx: float, wy: float) -> dict[str, tuple[float, float]]:
    rows = window(b, wx, wy, WIN_H, "Extensions")
    left, right = rows["left"], rows["right"]
    pins: dict[str, tuple[float, float]] = {}
    top = wy + 32
    b.text(left, top + 21, "Extensions", 22, T["ink"], 600)
    fw = button_width("Add from file", "plus", small=False)
    button(b, right - fw, top, "Add from file", "plus", small=False)
    cw = button_width("Check for updates", "sync", small=False)
    button(b, right - fw - 8 - cw, top, "Check for updates", "sync", small=False)
    pins["file"] = (right - fw - 8 - cw - 18, top + 16)

    sy = top + 52
    search_field(b, left, sy, right - left)
    pins["search"] = (left + 380, sy + 18)

    iy = sy + 64
    b.text(left, iy, "Installed", 16, T["ink"], 600)
    b.line(left, iy + 14, right, iy + 14, T["line"])
    for i, row in enumerate(INSTALLED):
        installed_row(b, left, right, iy + 14 + 56 * i, row)
    pins["installed"] = (left + 86, iy - 5)

    py = iy + 14 + 56 * len(INSTALLED) + 44
    b.text(left, py, "Popular", 16, T["ink"], 600)
    pins["popular"] = (left + 76, py - 5)
    cx = left + 96
    for name in CATEGORIES:
        lit = name == "All"
        w = text_width(name, 13, 500) + 24
        b.rect(cx, py - 19, w, 28, T["accent-wash"] if lit else T["surface"], r=14,
               stroke=T["accent"] if lit else T["line-strong"])
        b.text(cx + 12, py, name, 13, T["accent-ink"] if lit else T["ink-2"], 500)
        cx += w + 8
    pins["chips"] = (cx + 10, py - 5)

    gy, gap = py + 28, 16
    card_w = (right - left - 3 * gap) / 4
    for i, item in enumerate(POPULAR):
        x = left + (i % 4) * (card_w + gap)
        y = gy + (i // 4) * (132 + gap)
        store_card(b, x, y, card_w, item)
    pins["installed-chip"] = (left + card_w - 12, gy + 6)
    pins["install"] = (left + 2 * card_w + gap - 12, gy + 6)
    foot = "Store search, icons and downloads use this computer's connection, not a profile proxy."
    b.text(left, gy + 2 * (132 + gap) + 14, foot, 12, T["ink-3"])
    pins["foot"] = (left + text_width(foot, 12) + 18, gy + 2 * (132 + gap) + 10)
    return pins


STORE_LEGEND = [
    (1, "Add from file", "Opens the old dialog with the tabs .crx file and Folder.", "D1"),
    (2, "Search field", "Finds store extensions by name. A pasted link or id opens the install dialog.", "D3, R5"),
    (3, "Installed", "The library rows, as today, with the manifest icon.", "D1"),
    (4, "Popular", "Shows at once, from a list in the core. A query swaps it for the results.", "D1, D2"),
    (5, "Category chips", "All, Wallets, Passwords, Privacy, Tools. They filter the grid.", "R2"),
    (6, "Installed chip", "A card of a library extension has the chip and no action.", "R1"),
    (7, "Install", "Downloads, verifies and opens the install dialog.", "D5"),
    (8, "Footnote", "Names the connection that the store calls use.", "D9"),
]


def board_store() -> Board:
    wx, wy = GUTTER, 130
    legend_h = 86 * ((len(STORE_LEGEND) + 2) // 3)
    b = new_board(WIN_W + 2 * GUTTER, wy + WIN_H + 60 + legend_h, "Extensions screen with the store",
                  "Two extensions installed, the search field empty. The icon slots draw an initial in place of store art.")
    column_head(b, wx, wy - 16, "Target")
    pins = store_page(b, wx, wy)
    order = ["file", "search", "installed", "popular", "chips", "installed-chip", "install", "foot"]
    for n, name in enumerate(order, 1):
        b.pin(*pins[name], n)
    b.legend(GUTTER, wy + WIN_H + 48, STORE_LEGEND, WIN_W, cols=3)
    b.save(OUT / "store.svg")
    return b


def checkbox(b: Board, x: float, y: float, on: bool) -> None:
    b.rect(x, y, 16, 16, T["accent"] if on else T["surface"], r=4, stroke=T["accent"] if on else T["line-strong"])
    if on:
        b.icon("check", x + 2, y + 2, 12, T["on-accent"], sw=2)


def board_dialog() -> Board:
    wx, wy = GUTTER, 130
    b = new_board(WIN_W + 2 * GUTTER, wy + WIN_H + 60 + 172, "Install dialog",
                  "Install pressed on uBlock Origin Lite. The package is downloaded and verified.")
    column_head(b, wx, wy - 16, "Target")
    b.clip(wx, wy, WIN_W, WIN_H, 12)
    store_page(b, wx, wy)
    b.clip_end()
    b.rect(wx, wy, WIN_W, WIN_H, T["scrim"], r=12)

    dw, dh = 560, 560
    dx, dy = wx + (WIN_W - dw) / 2, wy + (WIN_H - dh) / 2
    b.rect(dx, dy + 8, dw, dh, T["ink"], r=12, opacity=0.08)
    b.rect(dx, dy, dw, dh, T["surface"], r=12, stroke=T["line"])
    b.text(dx + 24, dy + 36, "Install extension", 16, T["ink"], 600)
    b.icon("close", dx + dw - 40, dy + 20, 16, T["ink-2"], sw=1.5)
    fx, fr = dx + 24, dx + dw - 24

    ext_icon(b, fx, dy + 64, "uBlock Origin Lite", 48)
    b.text(fx + 62, dy + 84, "uBlock Origin Lite", 15, T["ink"], 600)
    b.text(fx + 62, dy + 104, "ddkjiahejlhfcafbddmgiahcphecmpfh", 12, T["ink-3"], font=MONO)
    b.text(fr, dy + 84, "2025.1102.1500", 13, T["ink-2"], font=MONO, anchor="end")
    b.text(fr, dy + 104, "Manifest V3", 12, T["ink-3"], anchor="end")

    b.text(fx, dy + 148, "Permissions", 13, T["ink-2"], 500)
    for i, line in enumerate(["Read and change your data on all websites", "Block content on any page",
                              "Store data in the profile"]):
        b.circle(fx + 5, dy + 168 + 22 * i, 2, T["ink-3"])
        b.text(fx + 16, dy + 172 + 22 * i, line, 13, T["ink"])
    b.text(fx, dy + 252, "What a site can see", 13, T["ink-2"], 500)
    b.text(fx, dy + 274, "Its content scripts run on every site. Hide extensions covers its files.", 13, T["ink"])

    gy = dy + 312
    b.line(fx, gy - 16, fr, gy - 16, T["line"])
    b.text(fx, gy + 6, "Install in", 13, T["ink-2"], 500)
    for i, (name, running, on) in enumerate(GROUPS):
        y = gy + 22 + 36 * i
        checkbox(b, fx, y + 2, on)
        b.text(fx + 26, y + 15, name, 14, T["ink"])
        b.text(fr, y + 15, running, 13, T["ink-3"], anchor="end")
    note = "Running profiles of a checked group load it at once."
    b.text(fx, gy + 22 + 36 * len(GROUPS) + 18, note, 12, T["ink-3"])

    foot = dy + dh - 60
    b.line(dx, foot, dx + dw, foot, T["line"])
    iw = button_width("Install", small=False)
    cw = button_width("Cancel", small=False)
    ix = fr - iw
    button(b, ix, foot + 14, "Install", kind="primary", small=False)
    button(b, ix - 8 - cw, foot + 14, "Cancel", small=False)

    b.pin(fx + 62 + text_width("uBlock Origin Lite", 15, 600) + 18, dy + 79, 1)
    b.pin(fx + 96, dy + 143, 2)
    b.pin(fx + 78, gy + 1, 3)
    b.pin(fx + text_width(note, 12) + 18, gy + 22 + 36 * len(GROUPS) + 14, 4)
    b.pin(ix - 8 - cw - 22, foot + 30, 5)
    b.legend(
        GUTTER, wy + WIN_H + 48,
        [
            (1, "Package icon", "The manifest icon of the staged package, from the stage icon route.", "R7"),
            (2, "Preview", "Permissions, reach, warnings and a refusal, as the old add preview.", "D5"),
            (3, "Install in", "Every group with a checkbox. No box checked means library only.", "D5, Q1"),
            (4, "Live load", "The count of running profiles per group. They load it with no restart.", "D6"),
            (5, "Install", "One confirm commits the entry, the group rows and the live load.", "D5, R9"),
        ],
        WIN_W, cols=3,
    )
    b.save(OUT / "install-dialog.svg")
    return b


if __name__ == "__main__":
    built = {"store": board_store(), "install-dialog": board_dialog()}
    if len(sys.argv) > 1:
        for name, board in built.items():
            render(OUT / f"{name}.svg", Path(sys.argv[1]) / f"{name}.png", board.w, board.h)
