"""Design boards for the per-profile extensions spec (2026-11-22-profile-extensions.md, section 2.10).

Colours come from app/ui/src/styles/tokens.css, sizes from ui/kit.css and styles.css, icons from
app/ui/src/ui/icons.tsx. The puzzle glyph of the new Extensions place is lucide `puzzle`, which
the build adds to icons.tsx. Run: python3 docs/specs/assets/2026-11-22-profile-extensions-boards.py
It writes the SVG only. Render it with boards.render() and look at the PNG before a commit.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / ".claude/skills/lw-spec-mockup"))

from boards import GUTTER, ICON_LOADERS, Board, Frame, text_width  # noqa: E402
from boards import tokens as load_tokens  # noqa: E402

OUT = Path(__file__).resolve().parent / "2026-11-22-profile-extensions"
UI = ROOT / "app/ui/src"
T = load_tokens(str(UI / "styles/tokens.css"), "light")
ROLES = {"muted": "ink-3", "control": "surface", "success": "accent"}

APP_W = 1440
PUZZLE = (
    "M15.39 4.39a1 1 0 0 0 1.68-.474 2.5 2.5 0 1 1 3.014 3.015 1 1 0 0 0-.474 1.68l1.683 1.682a2.414 "
    "2.414 0 0 1 0 3.414L19.61 15.39a1 1 0 0 1-1.68-.474 2.5 2.5 0 1 0-3.014 3.015 1 1 0 0 1 .474 "
    "1.68l-1.683 1.682a2.414 2.414 0 0 1-3.414 0L8.61 19.61a1 1 0 0 0-1.68.474 2.5 2.5 0 1 1-3.014-3.015 "
    "1 1 0 0 0 .474-1.68l-1.683-1.682a2.414 2.414 0 0 1 0-3.414L4.39 8.61a1 1 0 0 1 1.68.474 2.5 2.5 0 "
    "1 0 3.014-3.015 1 1 0 0 1-.474-1.68l1.683-1.682a2.414 2.414 0 0 1 3.414 0z"
)

# Library sample data. Ids are the public Chrome Web Store ids of these extensions.
LIBRARY = [
    ("MetaMask", "nkbihfbeogaeaoehlefnkodbefgpgknn", "Web Store", "13.5.0", "Update 13.6.0", "ok",
     "8 profiles, group Wallets"),
    ("Bitwarden Password Manager", "nngceckbapebfimnlniiiahkandclblb", "Web Store", "2025.10.1", "", "",
     "11 profiles"),
    ("uBlock Origin Lite", "ddkjiahejlhfcafbddmgiahcphecmpfh", "Web Store", "2025.1102.1500", "", "",
     "3 profiles"),
    ("Unpacked sample", "abcdefghijklmnopabcdefghijklmnop", "Folder", "1.3.0", "Needs review", "warn",
     "1 profile"),
]


def app_icon(source: Path, name: str) -> tuple[str, str, bool]:
    """One entry of the PATHS table of icons.tsx as SVG nodes on its 16-unit grid."""
    table = source.read_text()
    found = re.search(rf"^  {name}: (.*?)(?=^  \w+: |^\}} satisfies)", table, re.S | re.M)
    if not found:
        raise KeyError(f"no icon {name!r} in {source}")
    jsx = found.group(1).replace("{...FILL}", 'fill="currentColor" stroke="none"')
    return "".join(re.findall(r"<(?:path|circle|rect)\b[^>]*/>", jsx)), "0 0 16 16", False


ICON_LOADERS["app-tsx"] = app_icon


def new_board(w: int, h: int) -> Board:
    b = Board(w, h, icons=str(UI / "ui/icons.tsx"), icon_source="app-tsx", roles=ROLES)
    plex = b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-400.woff2", "400")
    b.font = f"{plex}, system-ui, sans-serif"
    b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-500.woff2", "500")
    b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-600.woff2", "600")
    b.embed_font("IBM Plex Mono", UI / "fonts/ibm-plex-mono-latin-400.woff2", "400")
    return b


def mono(b: Board, x, y, s: str, size=12, fill=None) -> None:
    b.text(x, y, s, size, fill or T["ink-3"], 400, font="'IBM Plex Mono', monospace")


def btn(b: Board, x, y, label: str, icon: str | None = None, primary=False, disabled=False) -> float:
    """A kit button, 32 px high. Gives its width."""
    lead = 22 if icon else 0
    w = 12 + lead + text_width(label, 13, 500) + 12
    if primary and not disabled:
        b.rect(x, y, w, 32, T["accent"], r=6)
        ink = T["on-accent"]
    else:
        b.rect(x, y, w, 32, T["surface"] if not disabled else T["sunken"], r=6, stroke=T["line-strong"])
        ink = T["ink"] if not disabled else T["ink-3"]
    if icon == "puzzle":
        b.glyph(PUZZLE, x + 12, y + 8, 16, ink, sw=2)
    elif icon:
        b.icon(icon, x + 12, y + 8, 16, ink, sw=1.5)
    b.text(x + 12 + lead, y + 21, label, 13, ink, 500)
    return w


def chip(b: Board, x, y, label: str, tone: str) -> float:
    fill, ink, dot = {
        "ok": (T["accent-wash"], T["accent-ink"], T["accent"]),
        "warn": (T["warn-wash"], T["warn"], T["caution"]),
        "neutral": (T["sunken"], T["ink-2"], T["ink-3"]),
    }[tone]
    w = 7 + 6 + 6 + text_width(label, 12, 500) + 7
    b.rect(x, y, w, 20, fill, r=6)
    b.circle(x + 10, y + 10, 3, dot)
    b.text(x + 19, y + 14, label, 12, ink, 500)
    return w


def ext_icon(b: Board, x, y, name: str, size=32) -> None:
    """The slot of the manifest icon. The board draws the initial: store icons are third-party art."""
    b.rect(x, y, size, size, T["sunken"], r=8, stroke=T["line"])
    b.text(x + size / 2, y + size / 2 + 5, name[0], 14, T["ink-2"], 600, anchor="middle")


def banner(b: Board, x, y, w, text: str, tone: str, action: str = "") -> float:
    fill, ink = {"warn": (T["warn-wash"], T["warn"]), "danger": (T["danger-wash"], T["danger"]),
                 "info": (T["accent-wash"], T["accent-ink"])}[tone]
    b.rect(x, y, w, 40, fill, r=6)
    b.icon("warn" if tone != "info" else "info", x + 12, y + 12, 16, ink, sw=1.5)
    b.text(x + 36, y + 25, text, 13, ink, 500, max_w=w - 60 - text_width(action, 13, 600))
    if action:
        b.text(x + w - 14, y + 25, action, 13, ink, 600, anchor="end")
    return y + 40


def topbar(b: Board, x, y, active: str) -> dict[str, tuple[float, float, float]]:
    b.rect(x, y, APP_W, 56, T["surface"])
    b.line(x, y + 56, x + APP_W, y + 56, T["line"])
    b.image(UI / "brand/app-icon.png", x + 32, y + 14, 28, 28, r=6)
    b.text(x + 70, y + 33, "Antidetect LW", 15, T["ink"], 600)
    places = [("Profiles", "user"), ("Devices", "laptop"), ("Proxy scripts", "code"),
              ("Extensions", "puzzle"), ("Settings", "settings")]
    px, boxes = x + 192, {}
    for label, icon in places:
        w = 10 + 22 + text_width(label, 13, 500) + 10
        if label == active:
            b.rect(px, y + 12, w, 32, T["accent-wash"], r=6)
        ink = T["accent-ink"] if label == active else T["ink-2"]
        if icon == "puzzle":
            b.glyph(PUZZLE, px + 10, y + 20, 16, ink, sw=2)
        else:
            b.icon(icon, px + 10, y + 20, 16, ink, sw=1.5)
        b.text(px + 32, y + 33, label, 13, ink, 500)
        boxes[label] = (px, y + 12, w)
        px += w + 4
    right = x + APP_W - 32
    w2 = 12 + 22 + text_width("New profile", 13, 500) + 12
    btn(b, right - w2, y + 12, "New profile", "plus", primary=True)
    w1 = 12 + 22 + text_width("Import", 13, 500) + 12
    btn(b, right - w2 - 8 - w1, y + 12, "Import", "download")
    return boxes


def board_library() -> Board:
    list_h, empty_h = 500, 360
    b = new_board(APP_W + 2 * GUTTER, 150 + list_h + 70 + empty_h + 300)
    b.title("Extensions library", "One shared library. Each extension is added once and enabled per group or profile.")

    top = 150
    frame = Frame(GUTTER, top, APP_W, list_h, top, top + list_h)
    b.column_head(frame, "Target: library with four extensions")
    x0 = GUTTER
    b.rect(x0, top, APP_W, list_h, T["surface"], r=8, stroke=T["line"])
    nav = topbar(b, x0, top, "Extensions")
    nx, ny, nw = nav["Extensions"]
    b.pin(nx + nw - 4, ny - 2, 1)

    cx, cw = x0 + 32, APP_W - 64
    b.text(cx, top + 108, "Extensions", 24, T["ink"], 600)
    b.text(cx + text_width("Extensions", 24, 600) + 12, top + 108, "4 extensions", 13, T["ink-3"])
    add_w = 12 + 22 + text_width("Add extension", 13, 500) + 12
    btn(b, cx + cw - add_w, top + 84, "Add extension", "plus", primary=True)
    b.pin(cx + cw - add_w / 2, top + 74, 2)
    chk_w = 12 + text_width("Check for updates", 13, 500) + 12
    btn(b, cx + cw - add_w - 12 - chk_w, top + 84, "Check for updates")

    banner(b, cx, top + 132, cw,
           "8 profiles share the same sites-visible set: MetaMask and Bitwarden Password Manager. Sites can link them.",
           "warn", "Show profiles")
    b.pin(cx + cw + 6, top + 132, 3)

    hy = top + 196
    cols = [("Extension", cx + 16), ("Source", cx + 560), ("Version", cx + 700), ("Used in", cx + 960)]
    for label, colx in cols:
        b.text(colx, hy, label, 12, T["ink-3"], 600)
    b.line(cx, hy + 12, cx + cw, hy + 12, T["line"])
    ry = hy + 12
    for name, ext_id, source, version, flag, tone, used in LIBRARY:
        ext_icon(b, cx + 16, ry + 16, name)
        b.text(cx + 60, ry + 30, name, 14, T["ink"], 600)
        mono(b, cx + 60, ry + 48, ext_id)
        chip(b, cx + 560, ry + 22, source, "neutral")
        b.text(cx + 700, ry + 36, version, 13, T["ink"])
        if flag:
            fx = cx + 700 + text_width(version, 13) + 10
            fw = chip(b, fx, ry + 22, flag, tone)
            b.pin(fx + fw + 4, ry + 18, 4 if tone == "ok" else 5)
        b.text(cx + 960, ry + 36, used, 13, T["ink-2"])
        aw = 12 + text_width("Assign", 13, 500) + 12
        btn(b, cx + cw - 40 - aw, ry + 16, "Assign")
        b.icon("more", cx + cw - 28, ry + 24, 16, T["ink-2"], sw=1.5)
        ry += 64
        b.line(cx, ry, cx + cw, ry, T["line"])
    b.pin(cx + cw - 40 - 70, top + 208 + 16, 6)

    # Empty state.
    et = top + list_h + 70
    eframe = Frame(GUTTER, et, APP_W, empty_h, et, et + empty_h)
    b.column_head(eframe, "Target: empty library")
    b.rect(x0, et, APP_W, empty_h, T["surface"], r=8, stroke=T["line"])
    topbar(b, x0, et, "Extensions")
    b.text(cx, et + 108, "Extensions", 24, T["ink"], 600)
    mid = x0 + APP_W / 2
    b.rect(mid - 24, et + 150, 48, 48, T["sunken"], r=12)
    b.glyph(PUZZLE, mid - 12, et + 162, 24, T["ink-3"], sw=1.6)
    b.text(mid, et + 228, "No extensions yet", 16, T["ink"], 600, anchor="middle")
    b.text(mid, et + 252, "Add a wallet, a password manager or an ad blocker from the Chrome Web Store, a .crx file or a folder.",
           13, T["ink-3"], anchor="middle")
    ew = 12 + 22 + text_width("Add extension", 13, 500) + 12
    btn(b, mid - ew / 2, et + 276, "Add extension", "plus", primary=True)

    b.legend(
        GUTTER,
        et + empty_h + 50,
        [
            (1, "Extensions place", "A new top-bar place between Proxy scripts and Settings, with the puzzle icon.", "D12"),
            (2, "Add extension", "Opens the add dialog: Web Store link or id, .crx file, or folder.", "D5"),
            (3, "Shared set warning", "Two or more sites-visible extensions shared by 5 or more profiles.", "D11"),
            (4, "Update chip", "A newer store version is downloaded and verified. Each profile gets it at its next launch.", "D8"),
            (5, "Needs review", "The new version asks for more permissions. It waits until the user accepts.", "D8"),
            (6, "Assign", "Opens the group dialog. A profile turns the extension on or off in its editor.", "D4"),
        ],
        APP_W,
        cols=3,
    )
    b.save(OUT / "library.svg")
    return b


def dialog_frame(b: Board, x, y, w, h, head: str) -> None:
    b.rect(x, y, w, h, T["surface"], r=12, stroke=T["line"])
    b.text(x + 24, y + 38, head, 18, T["ink"], 600)
    b.icon("close", x + w - 40, y + 24, 16, T["ink-2"], sw=1.5)


def tabs(b: Board, x, y, active: str) -> None:
    tx = x
    for label in ("Web Store", ".crx file", "Folder"):
        w = text_width(label, 13, 500) + 24
        if label == active:
            b.rect(tx, y, w, 30, T["accent-wash"], r=6)
        b.text(tx + 12, y + 20, label, 13, T["accent-ink"] if label == active else T["ink-2"], 500)
        tx += w + 4


def input_box(b: Board, x, y, w, value: str, label: str) -> None:
    b.text(x, y, label, 13, T["ink"], 600)
    b.rect(x, y + 10, w, 34, T["surface"], r=6, stroke=T["line-strong"])
    b.text(x + 10, y + 32, value, 13, T["ink"], max_w=w - 20)


def board_dialogs() -> Board:
    dw, dh, gap = 560, 520, 48
    width = 3 * dw + 2 * gap
    b = new_board(width + 2 * GUTTER, 150 + dh + 300)
    b.title("Add and assign dialogs", "Add from the Web Store with a preview, a refused add, and the group assignment.")
    top = 150
    fa = Frame(GUTTER, top, dw, dh, top, top + dh)
    fb = Frame(GUTTER + dw + gap, top, dw, dh, top, top + dh)
    fc = Frame(GUTTER + 2 * (dw + gap), top, dw, dh, top, top + dh)
    b.column_head(fa, "Target: Web Store preview")
    b.column_head(fb, "Target: refused, Manifest V2")
    b.column_head(fc, "Target: assign to groups")

    # A: preview.
    x, y = fa.x, top
    dialog_frame(b, x, y, dw, dh, "Add extension")
    tabs(b, x + 24, y + 60, "Web Store")
    input_box(b, x + 24, y + 116, dw - 48,
              "https://chromewebstore.google.com/detail/metamask/nkbihfbeogaeaoehlefnkodbefgpgknn",
              "Store link or extension id")
    b.rect(x + 24, y + 176, dw - 48, 196, T["sunken"], r=8, stroke=T["line"])
    ext_icon(b, x + 40, y + 192, "MetaMask", 40)
    b.text(x + 92, y + 208, "MetaMask 13.5.0", 15, T["ink"], 600)
    mono(b, x + 92, y + 226, "nkbihfbeogaeaoehlefnkodbefgpgknn")
    chip(b, x + 40, y + 246, "Manifest V3", "ok")
    b.pin(x + 40 + 108, y + 246, 1)
    rows = [
        ("eye", "Runs on every site. Sites can see what it adds to pages."),
        ("lock", "Stores data in each profile that turns it on."),
        ("info", "Needs Chrome 120 or later. This engine is Chrome 141."),
    ]
    for i, (icon, line) in enumerate(rows):
        b.icon(icon, x + 40, y + 282 + i * 28, 16, T["ink-2"], sw=1.5)
        b.text(x + 64, y + 295 + i * 28, line, 13, T["ink-2"], max_w=dw - 110)
    b.pin(x + dw - 36, y + 290, 2)
    b.text(x + 24, y + 400, "Downloads from Google's Chrome Web Store over this computer's connection.", 12, T["ink-3"])
    b.pin(x + dw - 36, y + 396, 3)
    add_w = 12 + text_width("Add to library", 13, 500) + 12
    btn(b, x + dw - 24 - add_w, y + dh - 56, "Add to library", primary=True)
    cw = 12 + text_width("Cancel", 13, 500) + 12
    btn(b, x + dw - 24 - add_w - 8 - cw, y + dh - 56, "Cancel")

    # B: refused.
    x = fb.x
    dialog_frame(b, x, y, dw, dh, "Add extension")
    tabs(b, x + 24, y + 60, ".crx file")
    input_box(b, x + 24, y + 116, dw - 48, "old-proxy-switcher-2.4.crx", "File")
    b.rect(x + 24, y + 176, dw - 48, 96, T["danger-wash"], r=8)
    b.icon("warn", x + 40, y + 192, 16, T["danger"], sw=1.5)
    b.text(x + 64, y + 205, "This extension uses Manifest V2.", 13, T["danger"], 600)
    b.text(x + 64, y + 227, "Chrome 141 runs Manifest V3 extensions only, so a site", 13, T["danger"])
    b.text(x + 64, y + 247, "would see a Chrome that cannot exist.", 13, T["danger"])
    b.pin(x + dw - 36, y + 176, 4)
    b.text(x + 24, y + 304, "Other refusals use the same box:", 13, T["ink-2"], 600)
    for i, line in enumerate([
        "It can change the proxy, so the profile proxy would stop applying.",
        "The file is not a signed CRX3 package.",
        "It needs a newer Chrome than this engine.",
    ]):
        b.circle(x + 32, y + 328 + i * 24, 2.5, T["ink-3"])
        b.text(x + 42, y + 332 + i * 24, line, 13, T["ink-2"])
    btn(b, x + dw - 24 - add_w, y + dh - 56, "Add to library", primary=True, disabled=True)
    btn(b, x + dw - 24 - add_w - 8 - cw, y + dh - 56, "Cancel")

    # C: assign.
    x = fc.x
    dialog_frame(b, x, y, dw, dh, "Assign MetaMask")
    b.text(x + 24, y + 72, "Every profile of a checked group gets it at its next launch.", 13, T["ink-2"])
    groups = [("Wallets", "8 profiles", True), ("Shopping US", "5 profiles", False),
              ("Ads accounts", "12 profiles", False)]
    gy = y + 96
    for name, count, on in groups:
        b.rect(x + 24, gy, dw - 48, 48, T["surface"], r=6, stroke=T["line"])
        box_fill = T["accent"] if on else T["surface"]
        b.rect(x + 40, gy + 15, 18, 18, box_fill, r=4, stroke=None if on else T["line-strong"])
        if on:
            b.icon("check", x + 41, gy + 16, 16, T["on-accent"], sw=2)
        b.text(x + 70, gy + 29, name, 14, T["ink"], 500)
        b.text(x + dw - 40, gy + 29, count, 13, T["ink-3"], anchor="end")
        gy += 56
    b.pin(x + dw - 30, y + 96, 5)
    b.text(x + 24, gy + 24, "A profile can still turn it on or off in its editor.", 13, T["ink-3"])
    sw_ = 12 + text_width("Save", 13, 500) + 12
    btn(b, x + dw - 24 - sw_, y + dh - 56, "Save", primary=True)
    btn(b, x + dw - 24 - sw_ - 8 - cw, y + dh - 56, "Cancel")

    b.legend(
        GUTTER,
        top + dh + 56,
        [
            (1, "Manifest version", "The core reads manifest_version from the verified package before it shows Add.", "D7"),
            (2, "What sites can see", "Content-script reach, per-profile storage and the minimum Chrome version.", "D11"),
            (3, "Download network", "The core downloads directly. No profile proxy applies to a shared entry.", "D6"),
            (4, "Refusal", "MV2, the proxy permission, an unsigned package or a newer minimum Chrome.", "D7"),
            (5, "Group assignment", "Checked groups enable it. Bulk work on many profiles belongs to bulk actions.", "D4"),
        ],
        width,
        cols=3,
    )
    b.save(OUT / "dialogs.svg")
    return b


def select_box(b: Board, x, y, w, value: str) -> None:
    b.rect(x, y, w, 32, T["surface"], r=6, stroke=T["line-strong"])
    b.text(x + 10, y + 21, value, 13, T["ink"])
    b.icon("chevron", x + w - 24, y + 8, 16, T["ink-2"], sw=1.5)


def board_editor() -> Board:
    fh = 720
    b = new_board(APP_W + 2 * GUTTER, 150 + fh + 70 + 220 + 300)
    b.title("Profile editor: the Extensions section", "Per-profile state on top of the group set, with the warnings.")
    top = 150
    frame = Frame(GUTTER, top, APP_W, fh, top, top + fh)
    b.column_head(frame, "Target: a desktop profile in the Wallets group, running")
    x0 = GUTTER
    b.rect(x0, top, APP_W, fh, T["surface"], r=8, stroke=T["line"])
    topbar(b, x0, top, "Profiles")

    # Page header.
    b.circle(x0 + 52, top + 104, 20, "#0e7490")
    b.text(x0 + 52, top + 109, "WE", 14, T["on-accent"], 600, anchor="middle")
    b.text(x0 + 84, top + 100, "Wallet-EU-01", 22, T["ink"], 600)
    b.text(x0 + 84, top + 122, "Edit profile", 13, T["ink-3"])
    sw_ = 12 + text_width("Save", 13, 500) + 12
    btn(b, x0 + APP_W - 32 - sw_, top + 88, "Save", primary=True)
    cw = 12 + text_width("Cancel", 13, 500) + 12
    btn(b, x0 + APP_W - 32 - sw_ - 8 - cw, top + 88, "Cancel")

    # Rail.
    ry = top + 156
    for label in ("Identity", "Device & platform", "Proxy", "Automation", "Extensions", "Self-test"):
        if label == "Extensions":
            b.rect(x0 + 32, ry, 200, 32, T["accent-wash"], r=6)
            b.pin(x0 + 232, ry + 4, 1)
        b.text(x0 + 42, ry + 21, label, 13, T["accent-ink"] if label == "Extensions" else T["ink-2"], 500)
        ry += 34

    cx, cw2 = x0 + 272, 760
    b.text(cx, top + 176, "Extensions", 18, T["ink"], 600)
    b.text(cx, top + 198, "Group Wallets turns on 2. Changes apply at the next launch.", 13, T["ink-3"])
    banner(b, cx, top + 214, cw2, "Wallet-EU-01 is running. Restart it to apply these changes.", "info", "Restart")
    b.pin(cx + cw2 + 6, top + 214, 2)
    banner(b, cx, top + 262, cw2,
           "7 other profiles share this sites-visible set. Sites can link them.", "warn", "Show profiles")
    b.pin(cx + cw2 + 6, top + 262, 3)

    rows = [
        ("MetaMask", "13.5.0", "From group Wallets", "From group: on"),
        ("Bitwarden Password Manager", "2025.10.1", "From group Wallets", "From group: on"),
        ("uBlock Origin Lite", "2025.1102.1500", "Set in this profile", "On"),
        ("Unpacked sample", "1.3.0", "Off. Its data stays in this profile.", "Off"),
    ]
    yy = top + 318
    b.line(cx, yy, cx + cw2, yy, T["line"])
    for i, (name, ver, origin, state) in enumerate(rows):
        ext_icon(b, cx, yy + 14, name)
        b.text(cx + 44, yy + 28, name, 14, T["ink"], 600)
        b.text(cx + 44, yy + 47, f"{ver}. {origin}", 12, T["ink-3"])
        select_box(b, cx + cw2 - 40 - 180, yy + 14, 180, state)
        b.icon("more", cx + cw2 - 24, yy + 22, 16, T["ink-2"], sw=1.5)
        if i == 0:
            b.pin(cx + cw2 - 40 - 180 - 6, yy + 12, 4)
        if i == 3:
            b.pin(cx + cw2 + 6, yy + 20, 5)
        yy += 60
        b.line(cx, yy, cx + cw2, yy, T["line"])
    b.icon("lock", cx, yy + 22, 16, T["accent"], sw=1.5)
    b.text(cx + 24, yy + 35, "Hide extensions is on: sites cannot probe these extensions by id.", 13, T["ink-2"])
    b.text(cx + cw2, yy + 35, "Privacy settings", 13, T["accent"], 600, anchor="end")
    b.pin(cx + cw2 + 22, yy + 30, 6)
    aw = 12 + 22 + text_width("Add from library", 13, 500) + 12
    btn(b, cx, yy + 60, "Add from library", "plus")

    # Mobile warning frame.
    mt = top + fh + 70
    mframe = Frame(GUTTER, mt, APP_W, 220, mt, mt + 220)
    b.column_head(mframe, "Target: a mobile profile")
    b.rect(x0, mt, APP_W, 220, T["surface"], r=8, stroke=T["line"])
    b.text(cx, mt + 44, "Extensions", 18, T["ink"], 600)
    banner(b, cx, mt + 64, cw2,
           "Chrome on Android runs no extensions. A site that sees one here can tell this is not a phone.", "warn")
    b.pin(cx + cw2 + 6, mt + 64, 7)
    ext_icon(b, cx, mt + 124, "MetaMask")
    b.text(cx + 44, mt + 138, "MetaMask", 14, T["ink"], 600)
    b.text(cx + 44, mt + 157, "Off. Turning it on asks for a confirmation.", 12, T["ink-3"])
    select_box(b, cx + cw2 - 40 - 180, mt + 124, 180, "Off")

    b.legend(
        GUTTER,
        mt + 220 + 50,
        [
            (1, "Extensions section", "A new editor section between Automation and Self-test.", "D12"),
            (2, "Restart to apply", "A running profile keeps its launch set. Restart stops and launches it.", "D4"),
            (3, "Shared set warning", "The same rule as the library, for this profile's sites-visible set.", "D11"),
            (4, "Per-profile state", "From group, On or Off. Off keeps the extension data.", "D4"),
            (5, "Off keeps data", "The menu holds Remove data, which clears it at the next launch.", "D9"),
            (6, "Hide extensions", "The existing Privacy toggle covers every user extension.", "D11"),
            (7, "Mobile warning", "A phone profile shows the warning and asks before an extension turns on.", "D11"),
        ],
        APP_W,
        cols=3,
    )
    b.save(OUT / "editor-extensions.svg")
    return b


if __name__ == "__main__":
    board_library()
    board_dialogs()
    board_editor()
