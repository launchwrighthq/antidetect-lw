"""Design boards for the proxy screen spec (2026-12-02-proxy-screen-accounts.md, sections 2.2, 2.5, 2.8).

The kit pieces, the fonts and the tokens come from the captcha solvers board script, so both
specs draw one kit. Run:
python3 docs/specs/assets/2026-12-02-proxy-screen-accounts-boards.py [<png folder>]
It writes the SVGs, and with a folder it renders each board to PNG there for the visual check.
"""

from __future__ import annotations

import importlib.util
import sys
from pathlib import Path

ASSETS = Path(__file__).resolve().parent
ROOT = ASSETS.parents[2]
sys.path.insert(0, str(ROOT / ".claude/skills/lw-spec-mockup"))

from boards import BOARD_MUTED, GUTTER, Board, render  # noqa: E402

_spec = importlib.util.spec_from_file_location("solver_boards", ASSETS / "2026-12-02-captcha-solvers-boards.py")
kit = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(kit)

T, MONO, UI = kit.T, kit.MONO, kit.UI
text_width, chip, button, button_width = kit.text_width, kit.chip, kit.button, kit.button_width
new_board, column_head, card = kit.new_board, kit.column_head, kit.card

OUT = ASSETS / "2026-12-02-proxy-screen-accounts"
WIN_W, RAIL, PAGE_GUTTER = kit.WIN_W, kit.RAIL, kit.PAGE_GUTTER
ROW_H = 48

# New icons for app/ui/src/ui/icons.tsx, on its 16-unit grid with a 1.5 px stroke.
NEW_ICONS = {
    "copy": "M5.5 5.5h7a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zM2.5 10.5v-7a1 1 0 0 1 1-1h7",
    "eye-off": "M1.5 8S3.9 3.5 8 3.5c1.2 0 2.3.4 3.2 1M14.5 8s-2.4 4.5-6.5 4.5c-1.2 0-2.3-.4-3.2-1M2 2l12 12",
    "book": "M8 4.5C6.5 3.3 4.5 3 2 3v9.5c2.5 0 4.5.3 6 1.5 1.5-1.2 3.5-1.5 6-1.5V3c-2.5 0-4.5.3-6 1.5zM8 4.5V14",
}


def new_icon(b: Board, name: str, x: float, y: float, color: str) -> None:
    b.add(
        f'<svg x="{x:.1f}" y="{y:.1f}" width="16" height="16" viewBox="0 0 16 16" fill="none">'
        f'<path d="{NEW_ICONS[name]}" stroke="{color}" stroke-width="1.5" stroke-linecap="round" '
        f'stroke-linejoin="round"/></svg>'
    )


def icon_button(b: Board, x: float, y: float, icon: str) -> None:
    """A quiet 28 px icon button, as kit.icon_button, for app icons and the new ones."""
    b.rect(x, y, 28, 28, T["surface"], r=6, stroke=T["line"])
    if icon in NEW_ICONS:
        new_icon(b, icon, x + 6, y + 6, T["ink-2"])
    else:
        b.icon(icon, x + 6, y + 6, 16, T["ink-2"], sw=1.5)


def icon_text_button(b: Board, x: float, y: float, label: str, icon: str, kind: str = "secondary") -> float:
    """A kit button with one of the new icons. Gives its width."""
    w = 12 + 22 + text_width(label, 13, 500) + 12
    fill, ink, line = (T["surface"], T["ink"], T["line-strong"]) if kind == "secondary" else (
        T["accent"], T["on-accent"], T["accent"])
    b.rect(x, y, w, 32, fill, r=6, stroke=line)
    new_icon(b, icon, x + 12, y + 8, ink)
    b.text(x + 34, y + 20.5, label, 13, ink, 500)
    return w


def window(b: Board, x: float, y: float, h: float) -> dict[str, float]:
    """The app window of Sidebar.tsx with "Proxy" lit, the D1 label."""
    b.rect(x, y, WIN_W, h, T["surface"], r=12, stroke=T["line"])
    b.clip(x, y, WIN_W, h, 12)
    b.rect(x, y, RAIL, h - 28, T["canvas"])
    b.line(x + RAIL, y, x + RAIL, y + h - 28, T["line"])
    b.image(UI / "brand/app-icon.png", x + 22, y + 16, 28, 28, r=6)
    b.text(x + 60, y + 35, "Antidetect LW", 14, T["ink"], 600)
    rows: dict[str, float] = {}
    places = [("Profiles", "user"), ("Devices", "laptop"), ("Proxy", "code"), ("Extensions", "puzzle"),
              ("Solvers", "check"), ("Sync", "sync")]
    for i, (label, icon) in enumerate(places):
        cy = y + 82 + 38 * i
        lit = label == "Proxy"
        if lit:
            b.rect(x + 12, cy - 18, RAIL - 24, 36, T["accent-wash"], r=6)
        b.icon(icon, x + 22, cy - 8, 16, T["accent"] if lit else T["ink-3"], sw=1.5)
        b.text(x + 48, cy + 5, label, 14, T["accent-ink"] if lit else T["ink-2"], 600 if lit else 400)
        rows[label] = cy
    b.icon("settings", x + 22, y + h - 66, 16, T["ink-3"], sw=1.5)
    b.text(x + 48, y + h - 53, "Settings", 14, T["ink-2"])
    sb = y + h - 28
    b.line(x, sb, x + WIN_W, sb, T["line"])
    b.text(x + WIN_W - 32, sb + 18, "Engine Chrome/141.0.7390.54", 12, T["ink-3"], anchor="end")
    b.clip_end()
    rows["left"] = x + RAIL + PAGE_GUTTER
    rows["right"] = x + WIN_W - PAGE_GUTTER
    return rows


def page_head(b: Board, left: float, right: float, top: float, tab: str) -> dict[str, tuple[float, float]]:
    """Title, help line, the action of the tab and the tablist. Gives pin points."""
    pins: dict[str, tuple[float, float]] = {}
    b.text(left, top + 21, "Proxy", 22, T["ink"], 600)
    b.text(left, top + 48, "Provider accounts, their secrets and the proxy scripts.", 14, T["ink-2"])
    if tab == "Config":
        w = button_width("Add account", "plus", small=False)
        button(b, right - w, top, "Add account", "plus", kind="primary", small=False)
        pins["action"] = (right - w - 18, top + 16)
    else:
        w = button_width("New script", "plus", small=False)
        button(b, right - w, top, "New script", "plus", kind="primary", small=False)
        fw = 12 + 22 + text_width("Script format", 13, 500) + 12
        icon_text_button(b, right - w - 8 - fw, top, "Script format", "book")
        pins["action"] = (right - w - 8 - fw - 18, top + 16)
    ty = top + 76
    b.line(left, ty + 36, right, ty + 36, T["line"])
    tx = left
    for name in ("Config", "Scripts"):
        tw = text_width(name, 14, 600) + 24
        lit = name == tab
        b.text(tx + 12, ty + 23, name, 14, T["accent-ink"] if lit else T["ink-2"], 600 if lit else 500)
        if lit:
            b.rect(tx, ty + 34, tw, 3, T["accent"], r=1.5)
        tx += tw + 8
    pins["tabs"] = (tx + 12, ty + 18)
    pins["body"] = (0, ty + 36 + 24)
    return pins


def secret_row(b: Board, ix: float, ir: float, y: float, name: str, state: str, value: str = "",
               note: str = "") -> dict[str, tuple[float, float]]:
    """One row of 2.5. `state` is empty, hidden, shown or replace. Gives pin points."""
    mid = y + ROW_H / 2
    pins: dict[str, tuple[float, float]] = {}
    b.text(ix, mid + 4.5, name, 13, T["ink"], font=MONO)
    chip(b, ix + 270, mid - 10, "set" if state != "empty" else "empty", "ok" if state != "empty" else "neutral")
    vx = ix + 340
    vw = 340
    if state in ("empty", "replace"):
        b.rect(vx, mid - 16, vw, 32, T["surface"], r=6, stroke=T["line-strong"])
        b.text(vx + 10, mid + 5, "New value", 14, T["ink-3"])
        bx = vx + vw + 8
        button(b, bx, mid - 14, "Save", kind="primary", disabled=True)
        if state == "replace":
            button(b, bx + button_width("Save") + 6, mid - 14, "Cancel")
        pins["value"] = (vx + vw - 14, mid - 22)
        return pins
    if state == "hidden":
        for i in range(12):
            b.circle(vx + 4 + i * 9, mid, 2.6, T["ink-2"])
    else:
        b.rect(vx - 6, mid - 13, text_width(value, 13) + 30, 26, T["sunken"], r=6)
        b.text(vx + 4, mid + 4.5, value, 13, T["ink"], font=MONO)
    pins["value"] = (vx - 14, mid - 18)
    rx = ir
    for label, kind in (("Clear", "danger"), ("Replace", "secondary")):
        w = button_width(label)
        rx -= w
        button(b, rx, mid - 14, label, kind=kind)
        rx -= 6
    rx -= 28
    icon_button(b, rx, mid - 14, "copy")
    pins["copy"] = (rx + 14, mid - 26)
    rx -= 34
    icon_button(b, rx, mid - 14, "eye-off" if state == "shown" else "eye")
    pins["eye"] = (rx + 14, mid - 26)
    if note:
        b.text(rx - 12, mid + 4.5, note, 12, T["ink-3"], anchor="end")
    return pins


def account_head(b: Board, ix: float, ir: float, y: float, label: str, slug: str | None, uses: str) -> float:
    """An account row head: label, slug, profile count and its actions. Gives the y below it."""
    b.text(ix, y + 24, label, 14, T["ink"], 600)
    x = ix + text_width(label, 14, 600) + 10
    if slug:
        b.text(x, y + 24, slug, 12, T["ink-3"], font=MONO)
        x += text_width(slug, 12) + 14
    b.text(x, y + 24, uses, 13, T["ink-2"])
    if slug:
        rw = button_width("Remove")
        button(b, ir - rw, y + 6, "Remove", kind="danger")
        nw = button_width("Rename")
        button(b, ir - rw - 6 - nw, y + 6, "Rename")
    else:
        b.text(ir, y + 24, "Built in. Cannot be removed.", 12, T["ink-3"], anchor="end")
    return y + 40


ACCOUNTS = [
    ("Webshare", "Each account reads its own API key. Webshare addresses do not expire.", [
        ("Default", None, "3 profiles", [("webshare.apiKey", "hidden", "", "")]),
        ("Team B", "team-b", "2 profiles",
         [("webshare.team-b.apiKey", "shown", "9f2k7xq4vm8n1r6t3w5y0zb", "Hides in 24 s")]),
    ]),
    ("IPRoyal mobile", "Username, base password and the API token of the country list.", [
        ("Default", None, "1 profile", [("iproyal.username", "hidden", "", ""), ("iproyal.password", "hidden", "", ""),
                                        ("iproyal.apiToken", "empty", "", "")]),
    ]),
]
SCRIPT_SECRETS = [("proxyline.token", "hidden")]
IMPORT_KEYS = [("IPRoyal", "empty"), ("Webshare", "hidden"), ("DataImpulse", "empty")]


def config_page(b: Board, wx: float, wy: float, win_h: float) -> dict[str, tuple[float, float]]:
    rows = window(b, wx, wy, win_h)
    left, right = rows["left"], rows["right"]
    pins = page_head(b, left, right, wy + 28, "Config")
    pins["place"] = (wx + 200, rows["Proxy"])
    gl, gr = left - 16, right + 16
    y = pins["body"][1]
    ix, ir = left + 24, right - 24
    for provider, note, accounts in ACCOUNTS:
        h = 82 + sum(40 + ROW_H * len(s) + 12 for _, _, _, s in accounts) + 4
        ry = card(b, left, right, y, h, provider, note)
        if provider == "Webshare":
            pins["card"] = (gl, y + 34)
        for label, slug, uses, secrets in accounts:
            b.line(ix, ry, ir, ry, T["line"])
            if slug:
                pins["account"] = (gl, ry + 24)
            ry = account_head(b, ix, ir, ry, label, slug, uses)
            for name, state, value, rnote in secrets:
                p = secret_row(b, ix + 16, ir, ry, name, state, value, rnote)
                if name == "webshare.apiKey":
                    pins["dots"] = p["value"]
                if state == "shown":
                    pins["shown"] = p["eye"]
                    pins["copy"] = p["copy"]
                ry += ROW_H
            ry += 12
        y += h + 20
    for title, note, items, key in (
        ("Script secrets", "Names that a saved script lists in meta.secrets.",
         [(n, s) for n, s in SCRIPT_SECRETS], "script"),
        ("Proxy list import keys", "The keys that Import from provider uses for a static proxy list.",
         [(n, s) for n, s in IMPORT_KEYS], "import"),
    ):
        h = 82 + ROW_H * len(items) + 12
        ry = card(b, left, right, y, h, title, note)
        pins[key] = (gl, y + 34)
        b.line(ix, ry, ir, ry, T["line"])
        for name, state in items:
            secret_row(b, ix, ir, ry, name, state)
            ry += ROW_H
        y += h + 20
    pins["bottom"] = (0, y)
    return pins


CONFIG_LEGEND = [
    (1, "Proxy place", "The sidebar entry reads Proxy. It was Proxy scripts.", "D1"),
    (2, "Tabs", "Config and Scripts. Config opens first.", "D1"),
    (3, "Add account", "Provider, label and slug. The slug fixes the secret names.", "D2"),
    (4, "Provider card", "One card per lease provider, one block per account.", "D2"),
    (5, "Masked value", "A set secret shows dots. The page holds no value until the eye.", "D4"),
    (6, "Added account", "Reads webshare.team-b.apiKey. Remove is refused while profiles use it.", "D2"),
    (7, "Shown value", "The eye fetches the value. It hides after 30 s or on a tab change.", "D4"),
    (8, "Copy", "Copies through the value route. The row keeps its dots.", "D4"),
    (9, "Script secrets", "Names from meta.secrets that no account owns.", "D6"),
    (10, "Import keys", "The keys of the static proxy-list import, in their own card.", "D6"),
]


def board_config() -> Board:
    wx, wy = GUTTER, 130
    probe = Board(10, 10, icons=str(UI / "ui/icons.tsx"), icon_source="app-tsx")
    win_h = config_page(probe, wx, wy, 4000)["bottom"][1] - wy + 28 + 8
    legend_h = 86 * ((len(CONFIG_LEGEND) + 2) // 3)
    b = new_board(WIN_W + 2 * GUTTER, wy + win_h + 60 + legend_h, "Proxy screen: Config tab",
                  "Two Webshare accounts. The Team B key is shown. IPRoyal has no API token yet.")
    column_head(b, wx, wy - 16, "Target")
    pins = config_page(b, wx, wy, win_h)
    order = ["place", "tabs", "action", "card", "dots", "account", "shown", "copy", "script", "import"]
    for n, name in enumerate(order, 1):
        b.pin(*pins[name], n)
    b.legend(GUTTER, wy + win_h + 48, CONFIG_LEGEND, WIN_W, cols=3)
    b.save(OUT / "config-tab.svg")
    return b


STATES = [
    ("Empty", "iproyal.apiToken", "empty", "", ""),
    ("Set, hidden", "webshare.apiKey", "hidden", "", ""),
    ("Set, shown", "webshare.apiKey", "shown", "4hd81mzq0c7wp2ye5tk9vb", "Hides in 30 s"),
    ("Replace", "webshare.apiKey", "replace", "", ""),
]


def board_states() -> Board:
    w = WIN_W
    top = 130
    card_h = 24 + ROW_H * len(STATES) + 24
    toast_y = top + card_h + 40
    legend_y = toast_y + 90
    b = new_board(w + 2 * GUTTER, legend_y + 86 * 2 + 20, "Secret row states",
                  "One row of the Config tab in each state of 2.5, and the toast of a copy.")
    column_head(b, GUTTER, top - 16, "Target")
    b.rect(GUTTER, top, w, card_h, T["surface"], r=12, stroke=T["line"])
    ix, ir = GUTTER + 200, GUTTER + w - 24
    y = top + 24
    pins: dict[int, tuple[float, float]] = {}
    for i, (label, name, state, value, note) in enumerate(STATES):
        b.text(GUTTER + 24, y + ROW_H / 2 + 4.5, label, 13, BOARD_MUTED, 600)
        if i:
            b.line(GUTTER + 24, y, ir, y, T["line"])
        p = secret_row(b, ix, ir, y, name, state, value, note)
        pins[i + 1] = p["value"] if state != "shown" else p["eye"]
        y += ROW_H
    tw = 240
    tx = GUTTER + (w - tw) / 2
    b.rect(tx, toast_y, tw, 40, T["ink"], r=8)
    b.icon("check", tx + 14, toast_y + 12, 16, T["surface"], sw=1.5)
    b.text(tx + 40, toast_y + 25, "Copied webshare.apiKey", 13, T["surface"], 500)
    pins[5] = (tx + tw + 18, toast_y + 20)
    for n, (x, yy) in pins.items():
        b.pin(x, yy, n)
    b.legend(GUTTER, legend_y, [
        (1, "Empty", "A password input and Save, as today.", "D4"),
        (2, "Set, hidden", "Dots, eye, copy, Replace and Clear.", "D4"),
        (3, "Set, shown", "The value in monospace. Eye-off hides it. It hides by itself after 30 s.", "D4"),
        (4, "Replace", "The input of Empty, with Cancel. The old value never fills it.", "D4"),
        (5, "Copy toast", "Names the secret, never the value.", "D4"),
    ], w, cols=3)
    b.save(OUT / "secret-row-states.svg")
    return b


SCRIPTS = [("Proxyline rotate", "proxy.proxyline.net", "1 secret", False),
           ("Exit gate default", "none", "Built-in", True),
           ("Office PAC", "Plain PAC", "", False)]
SOURCE = [
    "export const meta = {",
    '  name: "Proxyline rotate",',
    '  upstreamHosts: ["proxy.proxyline.net"],',
    '  secrets: ["proxyline.token"],',
    "};",
    "",
    "export async function acquire(ctx, request) {",
    '  const token = ctx.secret("proxyline.token");',
    "  ...",
]
DOC_HEADINGS = ["What a script is", "meta", "Hooks: inputs and outputs", "ctx", "PAC helpers", "The DIRECT rule",
                "The guard: upstreamHosts and secrets", "Limits", "Faults", "Renewal policy", "Gate"]


def code_line(line: str) -> str:
    """A code line with its leading spaces as no-break spaces, which SVG text keeps."""
    stripped = line.lstrip(" ")
    return "\u00a0" * (len(line) - len(stripped)) + stripped


def scripts_page(b: Board, wx: float, wy: float, win_h: float) -> dict[str, tuple[float, float]]:
    rows = window(b, wx, wy, win_h)
    left, right = rows["left"], rows["right"]
    pins = page_head(b, left, right, wy + 28, "Scripts")
    y = pins["body"][1]
    lw = 260
    for i, (name, hosts, tag, builtin) in enumerate(SCRIPTS):
        ry = y + i * 60
        if i == 0:
            b.rect(left, ry, lw, 56, T["accent-wash"], r=8)
        b.text(left + 12, ry + 24, name, 14, T["ink"], 600)
        b.text(left + 12, ry + 44, hosts, 12, T["ink-2"], font=MONO if hosts not in ("none", "Plain PAC") else None)
        if builtin:
            chip(b, left + lw - 80, ry + 30, tag)
        elif tag:
            b.text(left + lw - 12, ry + 44, tag, 12, T["ink-2"], anchor="end")
    ex = left + lw + 32
    b.text(ex, y + 14, "Name", 13, T["ink-2"], 500)
    b.rect(ex, y + 22, right - ex, 32, T["surface"], r=6, stroke=T["line-strong"])
    b.text(ex + 10, y + 43, "Proxyline rotate", 14, T["ink"])
    b.text(ex, y + 80, "Source", 13, T["ink-2"], 500)
    sh = 24 + 20 * len(SOURCE)
    b.rect(ex, y + 88, right - ex, sh, T["surface"], r=6, stroke=T["line-strong"])
    for i, line in enumerate(SOURCE):
        b.text(ex + 12, y + 110 + 20 * i, code_line(line), 13, T["ink"], font=MONO)
    by = y + 88 + sh + 16
    bx = ex
    for label, kind in (("Save", "primary"), ("Duplicate", "secondary"), ("Delete", "danger")):
        bx += button(b, bx, by, label, kind=kind, small=False) + 8
    pins["nohelp"] = (ex + (right - ex) / 2, by + 76)
    return pins


def board_scripts() -> Board:
    wx, wy = GUTTER, 130
    win_h = 640
    gap = 80
    legend_y = wy + 2 * win_h + gap + 48
    b = new_board(WIN_W + 2 * GUTTER, legend_y + 86 * 2 + 20, "Proxy screen: Scripts tab",
                  "The list and the editor stay. Script format opens the documentation in a dialog.")
    column_head(b, wx, wy - 16, "Target: Scripts tab")
    pins = scripts_page(b, wx, wy, win_h)
    b.pin(*pins["action"], 1)
    b.pin(*pins["nohelp"], 2)

    dy0 = wy + win_h + gap
    column_head(b, wx, dy0 - 16, "Target: Script format dialog")
    b.clip(wx, dy0, WIN_W, win_h, 12)
    scripts_page(b, wx, dy0, win_h)
    b.clip_end()
    b.rect(wx, dy0, WIN_W, win_h, T["scrim"], r=12)
    dw, dh = 880, 540
    dx, dy = wx + (WIN_W - dw) / 2, dy0 + (win_h - dh) / 2
    b.rect(dx, dy + 8, dw, dh, "#000000", r=12, opacity=0.08)
    b.rect(dx, dy, dw, dh, T["surface"], r=12, stroke=T["line"])
    b.text(dx + 24, dy + 36, "Proxy script format", 16, T["ink"], 600)
    b.icon("close", dx + dw - 40, dy + 20, 16, T["ink-2"], sw=1.5)
    b.line(dx, dy + 56, dx + dw, dy + 56, T["line"])
    nav_w = 290
    b.rect(dx, dy + 57, nav_w, dh - 58, T["canvas"])
    b.line(dx + nav_w, dy + 56, dx + nav_w, dy + dh, T["line"])
    b.text(dx + 20, dy + 84, "ON THIS PAGE", 11, T["ink-3"], 600)
    for i, head in enumerate(DOC_HEADINGS):
        hy = dy + 110 + 30 * i
        lit = i == 0
        if lit:
            b.rect(dx + 12, hy - 15, nav_w - 24, 26, T["accent-wash"], r=6)
        b.text(dx + 20, hy + 3, head, 13, T["accent-ink"] if lit else T["ink-2"], 500 if lit else 400)
    cx = dx + nav_w + 28
    b.text(cx, dy + 92, "Proxy scripts", 22, T["ink"], 600)
    body = [
        "A proxy script is a PAC file with two optional hooks. FindProxyForURL routes",
        "each request. acquire returns a lease: an upstream proxy and its expiry.",
        "renew replaces a lease after a fault or before it expires.",
    ]
    for i, line in enumerate(body):
        b.text(cx, dy + 124 + 22 * i, line, 14, T["ink"])
    b.text(cx, dy + 214, "What a script is", 17, T["ink"], 600)
    b.rect(cx, dy + 230, dx + dw - 28 - cx, 120, T["sunken"], r=8)
    for i, line in enumerate(SOURCE[:5]):
        b.text(cx + 14, dy + 256 + 20 * i, code_line(line), 13, T["ink"], font=MONO)
    b.text(cx, dy + 384, "The meta object declares the hosts a lease may name and the secrets", 14, T["ink"])
    b.text(cx, dy + 406, "that ctx.secret may read.", 14, T["ink"])
    b.pin(dx + nav_w - 18, dy + 84, 3)
    b.pin(dx + dw - 70, dy + 28, 4)
    b.legend(GUTTER, legend_y, [
        (1, "Script format", "A button with a book icon beside New script. It opens the dialog.", "D7"),
        (2, "Help section gone", "The secrets move to Config. The warm-up help moves to its dialog.", "D7, D9"),
        (3, "Heading list", "The ## headings of the document. A click scrolls to its section.", "D7"),
        (4, "Dialog", "Renders docs/proxy-scripts.md. No repository path shows anywhere.", "D8"),
    ], WIN_W, cols=3)
    b.save(OUT / "scripts-tab.svg")
    return b


if __name__ == "__main__":
    built = {"config-tab": board_config(), "secret-row-states": board_states(), "scripts-tab": board_scripts()}
    if len(sys.argv) > 1:
        for name, board in built.items():
            render(OUT / f"{name}.svg", Path(sys.argv[1]) / f"{name}.png", board.w, board.h)
