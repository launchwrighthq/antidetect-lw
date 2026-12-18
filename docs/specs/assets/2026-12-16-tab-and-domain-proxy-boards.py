"""Design board for the tab and domain proxy spec (2026-12-16-tab-and-domain-proxy.md, section 2.10).

Colours come from app/ui/src/styles/tokens.css, the kit pieces from the captcha solvers board script.
The hosts, exits and tab titles are invented. Run:
python3 docs/specs/assets/2026-12-16-tab-and-domain-proxy-boards.py [<png folder>]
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
OUT = HERE / "2026-12-16-tab-and-domain-proxy"
COL, GAP, TOP, H = 620, 40, 150, 560
WIDTH = 3 * COL + 2 * GAP


def panel(b, x, title, close=True) -> None:
    b.rect(x, TOP, COL, H, T["surface"], r=12, stroke=T["line"])
    b.text(x + 24, TOP + 38, title, 16, T["ink"], 600)
    if close:
        b.icon("close", x + COL - 40, TOP + 24, 16, T["ink-2"], sw=1.5)


def row(b, x, y, head, sub, exit_text, label, tone, icons) -> None:
    b.line(x + 24, y, x + COL - 24, y, T["line"])
    b.text(x + 24, y + 25, head, 14, T["ink"], 500, max_w=330)
    b.text(x + 24, y + 45, sub, 12, T["ink-3"], font=MONO if ":" in sub else None)
    right = x + COL - 24
    for icon in reversed(icons):
        right -= 28
        kit.icon_button(b, right, y + 16, icon)
        right -= 6
    cx = right - 6 - 84
    kit.chip(b, cx, y + 20, label, tone)
    b.text(cx - 10, y + 35, exit_text, 12, T["ink-2"], anchor="end")


def field(b, x, y, label, value, hint=None) -> None:
    b.text(x, y, label, 13, T["ink"], 500)
    b.rect(x, y + 10, COL - 48, 34, T["surface"], r=6, stroke=T["line-strong"])
    b.text(x + 10, y + 32, value, 13, T["ink"], font=MONO)
    if hint:
        b.text(x, y + 62, hint, 12, T["ink-3"])


def note(b, x, y, head, sub) -> None:
    b.rect(x + 24, y, COL - 48, 60, T["sunken"], r=8)
    b.icon("warn", x + 38, y + 22, 16, T["ink-2"], sw=1.5)
    b.text(x + 66, y + 25, head, 13, T["ink"], 500)
    b.text(x + 66, y + 44, sub, 12, T["ink-2"])


def editor(b, x) -> None:
    kit.column_head(b, x, TOP - 16, "Profile editor, Proxy group")
    panel(b, x, "Proxy", close=False)
    kit.segmented(b, x + 24, TOP + 60, ["No proxy", "Proxy", "TOR"], "Proxy")
    b.text(x + 24, TOP + 122, "gate.example.net:12321", 13, T["ink"], font=MONO)
    b.text(x + 24, TOP + 142, "The profile proxy. It serves everything that no rule below takes.", 12, T["ink-3"])
    y = TOP + 178
    b.text(x + 24, y + 12, "Domain proxies", 14, T["ink"], 600)
    b.text(x + 24, y + 32, "These domains and their subdomains use their own proxy, in every tab.", 12, T["ink-3"])
    w = kit.button_width("Add", "plus")
    kit.button(b, x + COL - 24 - w, y - 4, "Add", "plus")
    edit = ["pencil", "trash"]
    row(b, x, y + 50, "shop.example.com", "HTTP 198.51.100.20:8080", "DE", "ok", "ok", edit)
    row(b, x, y + 110, "video.example.org, cdn.example.org", "IPRoyal, United States", "US", "ok", "ok", edit)
    row(b, x, y + 170, "bank.example.net", "SOCKS5 203.0.113.9:1080", "no exit", "failed", "neutral", edit)
    by = y + 244
    note(b, x, by, "bank.example.net does not load while its proxy fails.", "It never falls back to the profile proxy.")
    b.pin(x + COL - 24 - w - 18, y + 10, 1)
    b.pin(x + 8, y + 80, 2)
    b.pin(x + 24, by, 3)


def add_dialog(b, x) -> None:
    kit.column_head(b, x, TOP - 16, "Add domain proxy dialog")
    panel(b, x, "Add domain proxy")
    field(b, x + 24, TOP + 80, "Domains", "shop.example.com", "One per line. A domain also covers its subdomains.")
    b.text(x + 24, TOP + 178, "Source", 13, T["ink"], 500)
    kit.segmented(b, x + 24, TOP + 190, ["Manual", "Provider", "Script"], "Manual")
    field(b, x + 24, TOP + 252, "Proxy", "198.51.100.20:8080:user:pass")
    cy = TOP + 322
    kit.button(b, x + 24, cy, "Check proxy")
    kit.chip(b, x + 136, cy + 4, "ok", "ok")
    b.text(x + 190, cy + 19, "Exit 198.51.100.20, Germany", 13, T["ink-2"])
    by = cy + 48
    note(b, x, by, "The exit is in Germany, and the profile runs on New York time.",
         "These sites see a time zone that does not match the address.")
    b.line(x, TOP + H - 64, x + COL, TOP + H - 64, T["line"])
    w = kit.button_width("Save", None, small=False)
    kit.button(b, x + COL - 24 - w, TOP + H - 48, "Save", kind="primary", small=False)
    c = kit.button_width("Cancel", None, small=False)
    kit.button(b, x + COL - 32 - w - c, TOP + H - 48, "Cancel", small=False)
    b.pin(x + 8, TOP + 107, 4)
    b.pin(x + 24, by, 5)


def tab_dialog(b, x) -> None:
    kit.column_head(b, x, TOP - 16, "Tab proxies dialog, running profile")
    panel(b, x, "Tab proxies: profile-a")
    b.text(x + 24, TOP + 62, "Tabs share cookies and the device. For a separate identity, use a separate profile.",
           12, T["ink-3"])
    y = TOP + 80
    shop = "HTTP 198.51.100.44:8080"
    row(b, x, y, "Inbox", "Profile proxy", "US", "profile", "neutral", ["pencil"])
    row(b, x, y + 60, "Example Shop: offers", shop, "FR", "ok", "ok", ["pencil", "close"])
    row(b, x, y + 120, "Sign in to Example Shop", shop, "FR", "ok", "ok", ["pencil", "close"])
    row(b, x, y + 180, "Search", "Profile proxy", "US", "profile", "neutral", ["pencil"])
    ey = y + 240
    b.rect(x + 24, ey, COL - 48, 150, T["sunken"], r=8)
    b.text(x + 40, ey + 26, "Proxy for Search", 13, T["ink"], 600)
    kit.segmented(b, x + 40, ey + 40, ["Manual", "Provider", "Script"], "Provider")
    for dx, value in ((40, "IPRoyal"), (220, "Canada")):
        b.rect(x + dx, ey + 84, 170, 34, T["surface"], r=6, stroke=T["line-strong"])
        b.text(x + dx + 10, ey + 106, value, 14, T["ink"])
    w = kit.button_width("Apply and reload", None, small=False)
    kit.button(b, x + COL - 40 - w, ey + 85, "Apply and reload", kind="primary", small=False)
    b.text(x + 40, ey + 138, "The tab reloads, so no open connection stays on the old proxy.", 12, T["ink-3"])
    b.pin(x + 8, y + 90, 6)
    b.pin(x + 8, y + 150, 7)
    b.pin(x + COL - 40 - w - 4, ey + 80, 8)


def main() -> None:
    height = TOP + H + 250
    b = kit.new_board(WIDTH + 2 * GUTTER, height, "Proxy per domain and per tab",
                      "The domain rule wins over the tab proxy, and the tab proxy wins over the profile proxy.")
    editor(b, GUTTER)
    add_dialog(b, GUTTER + COL + GAP)
    tab_dialog(b, GUTTER + 2 * (COL + GAP))
    b.legend(GUTTER, TOP + H + 50, [
        (1, "Add", "Opens the dialog in the middle. The editor saves the rules with the profile.", "D12"),
        (2, "Domain rule", "Its domains, its proxy, the last exit country and the state.", "D3"),
        (3, "Failed proxy", "Names the domains that do not load. There is no fallback.", "D6"),
        (4, "Domains", "One rule can hold every domain that one site uses.", "D3"),
        (5, "Exit mismatch", "A warning only. The save stays possible.", "D11"),
        (6, "Tab proxy", "Set on this tab. The X gives the tab back to the profile proxy.", "D4"),
        (7, "Opened tab", "A tab that a page opens takes the proxy of that page's tab.", "D8"),
        (8, "Apply and reload", "Checks the proxy, sets it and reloads the tab.", "D7"),
    ], WIDTH, cols=4)
    path = OUT / "screens.svg"
    b.save(path)
    if len(sys.argv) > 1:
        render(path, Path(sys.argv[1]) / "screens.png", WIDTH + 2 * GUTTER, height)


if __name__ == "__main__":
    main()
