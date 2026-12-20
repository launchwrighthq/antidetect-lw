"""Design board for the lease recovery spec (2026-12-20-lease-recovery-unique-address.md, section 2.8).

Colours come from app/ui/src/styles/tokens.css, the kit pieces from the captcha solvers board script.
The account labels, counts and times are invented. Run:
python3 docs/specs/assets/2026-12-20-lease-recovery-unique-address-boards.py [<png folder>]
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

T, MONO = kit.T, kit.MONO
OUT = HERE / "2026-12-20-lease-recovery-unique-address"
COL, GAP = 620, 40
WIDE = 2 * COL + GAP
WIDTH = 3 * COL + 2 * GAP
TOP1, H1 = 150, 560
TOP2, H2 = TOP1 + H1 + 70, 470


def select(b, x, y, w, value, placeholder=False) -> None:
    b.rect(x, y, w, 32, T["surface"], r=6, stroke=T["line-strong"])
    b.text(x + 10, y + 21, value, 14, T["ink-3"] if placeholder else T["ink"])
    b.icon("chevron", x + w - 26, y + 8, 16, T["ink-2"], sw=1.5)


def labelled(b, x, y, label) -> float:
    b.text(x, y, label, 13, T["ink-2"], 500)
    return y + 8


def secret_line(b, x, right, y, name) -> None:
    b.text(x, y + 20, name, 13, T["ink"], font=MONO)
    kit.chip(b, x + 230, y + 6, "set", "ok")
    for i in range(12):
        b.circle(x + 300 + i * 9, y + 16, 2.6, T["ink-2"])
    rx = right
    for label, kind in (("Clear", "danger"), ("Replace", "secondary")):
        rx -= kit.button_width(label)
        kit.button(b, rx, y + 2, label, kind=kind)
        rx -= 6


def account_head(b, x, right, y, label, slug, uses, builtin) -> None:
    b.text(x, y + 22, label, 14, T["ink"], 600)
    sx = x + kit.text_width(label, 14, 600) + 10
    b.text(sx, y + 22, slug, 12, T["ink-3"], font=MONO)
    b.text(sx + 7.3 * len(slug) + 14, y + 22, uses, 13, T["ink-2"])
    if builtin:
        b.text(right, y + 22, "Built in. Cannot be removed.", 12, T["ink-3"], anchor="end")
    else:
        rw = kit.button_width("Remove")
        kit.button(b, right - rw, y + 4, "Remove", kind="danger")
        kit.button(b, right - rw - 6 - kit.button_width("Rename"), y + 4, "Rename")


def lease_settings(b, x, y, assignment, cap, on_fault, dirty) -> dict[str, tuple[float, float]]:
    """The three account settings and Save. Gives pin points."""
    pins = {}
    select(b, x, labelled(b, x, y, "Assignment"), 150, assignment)
    pins["assign"] = (x - 10, y + 22)
    cx = x + 170
    kit.number_input(b, cx, labelled(b, cx, y, "Profiles per address"), cap, w=140)
    pins["cap"] = (cx + 140, y - 4)
    fx = cx + 160
    select(b, fx, labelled(b, fx, y, "On fault"), 170, on_fault)
    pins["fault"] = (fx + 170, y - 4)
    kit.button(b, fx + 186, y + 10, "Save", kind="primary", disabled=not dirty)
    return pins


def pool(b, x, right, y, lines) -> dict[str, tuple[float, float]]:
    b.text(x, y + 14, "Pool", 13, T["ink-2"], 500)
    for i, line in enumerate(lines):
        b.text(x + 60, y + 14 + 22 * i, line, 13, T["ink"])
    w = kit.button_width("Refresh", "sync")
    kit.button(b, right - w, y - 4, "Refresh", "sync")
    return {"pool": (x - 16, y + 10), "refresh": (right - w - 10, y + 10)}


def webshare_card(b, x) -> dict[str, tuple[float, float]]:
    kit.column_head(b, x, TOP1 - 16, "Proxy, Config tab: Webshare card")
    right = x + WIDE
    ix, ir = x + 24, right - 24
    ry = kit.card(b, x, right, TOP1, H1, "Webshare", "A lease reads the API key of the account that the profile picks.")
    pins = {}
    accounts = [
        ("Default", "default", "12 profiles", True, "webshare.apiKey", ("Unique", "1", "Same address", False),
         ["US: 20 addresses, 12 held, 8 free", "DE: 4 addresses, 4 held, 0 free"]),
        ("Team B", "team-b", "2 profiles", False, "webshare.team-b.apiKey", ("Random", "1", "Next address", True),
         ["US: 10 addresses, 2 held, 8 free"]),
    ]
    for i, (label, slug, uses, builtin, secret, settings, lines) in enumerate(accounts):
        b.line(ix, ry, ir, ry, T["line"])
        account_head(b, ix, ir, ry, label, slug, uses, builtin)
        secret_line(b, ix + 16, ir, ry + 44, secret)
        sp = lease_settings(b, ix + 16, ry + 102, *settings)
        pp = pool(b, ix + 600, ir, ry + 102, lines)
        if i == 0:
            pins.update(sp)
            pins.update(pp)
        else:
            pins["dirty"] = (ix + 16 + 516, ry + 102)
        ry += 196
    return pins


def iproyal_card(b, x) -> dict[str, tuple[float, float]]:
    kit.column_head(b, x, TOP1 - 16, "IPRoyal card, and the pool states")
    right = x + COL
    ix, ir = x + 24, right - 24
    ry = kit.card(b, x, right, TOP1, 270, "IPRoyal", "A lease reads the username and password.")
    b.line(ix, ry, ir, ry, T["line"])
    account_head(b, ix, ir, ry, "Default", "default", "1 profile", True)
    secret_line(b, ix + 16, ir, ry + 44, "iproyal.username")
    secret_line(b, ix + 16, ir, ry + 84, "iproyal.password")
    b.text(ix + 16, ry + 150, "No Assignment, Profiles per address or On fault: a gateway has no list.", 12, T["ink-3"])
    pins = {"iproyal": (ix + 2, ry + 146)}
    sy = TOP1 + 300
    b.rect(x, sy, COL, H1 - 300, T["surface"], r=12, stroke=T["line"])
    b.text(ix, sy + 32, "Pool, loading", 13, kit.BOARD_MUTED, 600)
    b.text(ix + 60, sy + 62, "Loading the pool", 13, T["ink-3"])
    b.text(ix, sy + 104, "Pool, provider fault", 13, kit.BOARD_MUTED, 600)
    b.rect(ix + 60, sy + 118, COL - 108, 56, T["danger-wash"], r=8)
    b.text(ix + 74, sy + 141, "Could not read the pool:", 13, T["danger"], 500)
    b.text(ix + 74, sy + 161, "webshare Team B: HTTP 503 from the proxy list", 13, T["danger"])
    w = kit.button_width("Refresh", "sync")
    kit.button(b, ir - w, sy + 190, "Refresh", "sync")
    pins["error"] = (ix + 50, sy + 140)
    return pins


def settings_panel(b, x) -> dict[str, tuple[float, float]]:
    kit.column_head(b, x, TOP2 - 16, "Settings, Lease recovery")
    right = x + COL
    ix = x + 24
    ry = kit.card(b, x, right, TOP2, 300, "Lease recovery", "A failed lease stays closed and the core tries again.")
    rows = [("Recover failed leases", "Off: a failed lease stays failed."),
            ("First retry", "The first gap, 5 to 3600 seconds."),
            ("Longest retry", "The gap doubles up to this, to 3600.")]
    pins = {}
    for i, (label, hint) in enumerate(rows):
        mid = kit.setting_row(b, ix, ry + 56 * i, COL - 48, label, hint, top=i == 0)
        if i == 0:
            kit.switch(b, right - 24 - 32, mid - 9, True)
            pins["switch"] = (right - 24 - 46, mid)
        else:
            kit.number_input(b, right - 24 - 72 - 88, mid - 16, "30" if i == 1 else "300", "seconds")
    pins["gaps"] = (right - 24 - 72 - 100, ry + 84)
    b.text(ix, TOP2 + 330, "Save settings, on top of the page, saves the three fields.", 12, T["ink-3"])
    return pins


def editor_panel(b, x) -> dict[str, tuple[float, float]]:
    kit.column_head(b, x, TOP2 - 16, "Profile editor, proxy source")
    right = x + COL
    ix = x + 24
    b.rect(x, TOP2, COL, H2, T["surface"], r=12, stroke=T["line"])
    b.text(ix, TOP2 + 38, "Proxy", 16, T["ink"], 600)
    kit.segmented(b, ix, TOP2 + 56, ["Manual", "Provider", "Script"], "Provider")
    y = TOP2 + 118
    for dx, label, value in ((0, "Provider", "Webshare"), (196, "Account", "Default"), (392, "Country", "US")):
        select(b, ix + dx, labelled(b, ix + dx, y, label), 180, value)
    y += 70
    b.text(ix, y, "Recovery and faults", 14, T["ink"], 600)
    b.text(ix, y + 20, "An empty field takes the account or the core setting.", 12, T["ink-3"])
    y += 46
    w = (COL - 48 - 16) / 2
    select(b, ix, labelled(b, ix, y, "Recovery"), w, "On (core setting)", placeholder=True)
    select(b, ix + w + 16, labelled(b, ix + w + 16, y, "On fault"), w, "Same address (account setting)", placeholder=True)
    y += 66
    kit.number_input(b, ix, labelled(b, ix, y, "First retry (seconds)"), "", w=w, placeholder="30 (core setting)")
    kit.number_input(b, ix + w + 16, labelled(b, ix + w + 16, y, "Longest retry (seconds)"), "600", w=w)
    b.text(ix + w + 16, y + 58, "Set on this profile.", 12, T["ink-3"])
    return {"inherit": (ix - 10, y + 24), "override": (right - 34, y + 24)}


def chips_panel(b, x) -> dict[str, tuple[float, float]]:
    kit.column_head(b, x, TOP2 - 16, "Tile, table row and hover card")
    ix = x + 24
    b.rect(x, TOP2, COL, 150, T["surface"], r=12, stroke=T["line"])
    b.circle(ix + 16, TOP2 + 34, 16, T["accent-wash"])
    b.text(ix + 16, TOP2 + 39, "S", 14, T["accent-ink"], 600, anchor="middle")
    b.text(ix + 44, TOP2 + 32, "Shopper-US-07", 15, T["ink"], 600)
    b.text(ix + 44, TOP2 + 51, "Win11  Chrome 141", 12, T["ink-3"])
    cx = ix
    cy = TOP2 + 76
    cx += kit.chip(b, cx, cy, "running", "ok") + 6
    rec = "Recovering, next try 14:32"
    pins = {"tile": (cx + 40, cy - 8)}
    cx += kit.chip(b, cx, cy, rec, "warn") + 6
    kit.chip(b, cx, cy, "trust 82", "ok")
    ty = TOP2 + 180
    b.rect(x, ty, COL, 96, T["surface"], r=12, stroke=T["line"])
    for hx, head in ((ix, "NAME"), (ix + 170, "STATE"), (ix + 260, "PROXY")):
        b.text(hx, ty + 26, head, 11, T["ink-3"], 600)
    b.line(x, ty + 38, x + COL, ty + 38, T["line"])
    b.text(ix, ty + 72, "Shopper-US-07", 13, T["ink"], 500)
    kit.chip(b, ix + 170, ty + 58, "running", "ok")
    kit.chip(b, ix + 260, ty + 58, rec, "warn")
    pins["table"] = (ix + 250, ty + 68)
    hy = ty + 126
    b.rect(x, hy, 320, 130, T["surface"], r=10, stroke=T["line"])
    b.text(ix, hy + 30, "Shopper-US-07", 14, T["ink"], 600)
    for i, (label, value) in enumerate((("Group", "US shop"), ("Proxy", rec), ("Device", "Windows, Chrome 141"))):
        b.text(ix, hy + 60 + 22 * i, label, 12, T["ink-3"])
        b.text(ix + 70, hy + 60 + 22 * i, value, 12, T["warn"] if label == "Proxy" else T["ink"])
    pins["hover"] = (ix + 70 + kit.text_width(rec, 12) + 16, hy + 78)
    return pins


def main() -> None:
    height = TOP2 + H2 + 500
    b = kit.new_board(WIDTH + 2 * GUTTER, height, "Proxy leases: unique, pinned addresses and recovery",
                      "The account card sets the assignment. Settings sets recovery. A recovering profile shows when it tries again.")
    x0, x1, x2 = GUTTER, GUTTER + COL + GAP, GUTTER + 2 * (COL + GAP)
    p = webshare_card(b, x0)
    p.update(iproyal_card(b, x2))
    p.update(settings_panel(b, x0))
    p.update(editor_panel(b, x1))
    p.update(chips_panel(b, x2))
    order = ["assign", "cap", "fault", "dirty", "pool", "refresh", "error", "iproyal", "switch", "gaps",
             "inherit", "override", "tile", "table", "hover"]
    for n, name in enumerate(order, 1):
        b.pin(*p[name], n)
    b.legend(GUTTER, TOP2 + H2 + 50, [
        (1, "Assignment", "Random or Unique. Unique gives each lease its own address.", "D8"),
        (2, "Profiles per address", "1 to 100. Unique never shares beyond it.", "D8"),
        (3, "On fault", "Same address or Next address. Unique starts on Same address.", "D8"),
        (4, "Save", "Active after a change. PATCH /api/proxy-accounts/:id, the Default account too.", "D8"),
        (5, "Pool", "One line per country from the pool route: addresses, held, free.", "D7, D8"),
        (6, "Refresh", "Reads the pool again. Each read is one provider list call.", "D8"),
        (7, "Pool error", "The server message of a provider fault, and Refresh.", "D8"),
        (8, "IPRoyal", "No assignment controls and no pool line.", "D8"),
        (9, "Recovery switch", "On by default. Saved with Save settings.", "D8"),
        (10, "Retry gaps", "First retry 30 s and longest retry 300 s by default.", "D8"),
        (11, "Inherited value", "The placeholder names the value and its level. Empty saves nothing.", "D8"),
        (12, "Profile override", "A typed value overrides the account and the core setting.", "D8"),
        (13, "Tile chip", "Recovering and the next try time, in the warn tone.", "D7, D8"),
        (14, "Table chip", "The same chip in the Proxy column.", "D7, D8"),
        (15, "Hover card", "The Proxy row reads the same text.", "D7, D8"),
    ], WIDTH, cols=3)
    path = OUT / "screens.svg"
    b.save(path)
    if len(sys.argv) > 1:
        render(path, Path(sys.argv[1]) / "screens.png", WIDTH + 2 * GUTTER, height)


if __name__ == "__main__":
    main()
