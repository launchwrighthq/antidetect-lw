"""Design boards for the team sharing spec (2026-11-22-team-sharing.md, section 2.15).

Colours come from app/ui/src/styles/tokens.css, sizes from the shipped screens,
icons from app/ui/src/ui/icons.tsx. Run: python3 docs/specs/assets/2026-11-22-team-sharing-boards.py
It writes the SVGs only. Pass --render <dir> to also write PNGs for the visual check.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / ".claude/skills/lw-spec-mockup"))

from boards import GUTTER, ICON_LOADERS, Board, Frame, render, text_width  # noqa: E402
from boards import tokens as load_tokens  # noqa: E402

OUT = Path(__file__).resolve().parent / "2026-11-22-team-sharing"
UI = ROOT / "app/ui/src"
T = load_tokens(str(UI / "styles/tokens.css"), "light")
ROLES = {"muted": "ink-3", "control": "sunken", "success": "accent"}

APP_W, BAR_H = 1440, 56
TILE_W, TILE_H = 370, 159
MONO = "ui-monospace, 'IBM Plex Mono', Menlo, monospace"
# Profile colours are profile data (the sample profiles of app/ui/tests/fakeClient.ts).
COLORS = ["#4fd1a5", "#7c3aed", "#d97706", "#2563eb", "#db2777", "#0891b2"]
MAIN = Path(__file__).resolve().parents[6] if ".claude/worktrees" in str(ROOT) else ROOT
UI_MODULES = next(p for p in (ROOT / "app/ui/node_modules", MAIN / "app/ui/node_modules") if p.exists())
FLAG = {c: UI_MODULES / f"country-flag-icons/3x2/{c}.svg" for c in ("US", "DE", "GB", "NL")}


def app_icon(source: Path, name: str) -> tuple[str, str, bool]:
    """One entry of the PATHS table of icons.tsx as SVG nodes on its 16-unit grid."""
    table = source.read_text()
    found = re.search(rf"^  {name}: (.*?)(?=^  \w+: |^\}} satisfies)", table, re.S | re.M)
    if not found:
        raise KeyError(f"no icon {name!r} in {source}")
    jsx = found.group(1).replace("{...FILL}", 'fill="currentColor" stroke="none"')
    return "".join(re.findall(r"<(?:path|circle|rect)\b[^>]*/>", jsx)), "0 0 16 16", False


ICON_LOADERS["app-tsx"] = app_icon


def new_board(w: float, h: float, head: str, sub: str) -> Board:
    b = Board(int(w), int(h), icons=str(UI / "ui/icons.tsx"), icon_source="app-tsx", roles=ROLES)
    plex = b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-400.woff2", "400")
    b.font = f"{plex}, system-ui, sans-serif"
    b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-500.woff2", "500")
    b.embed_font("IBM Plex Sans", UI / "fonts/ibm-plex-sans-latin-600.woff2", "600")
    b.title(head, sub)
    return b


# ---- kit pieces --------------------------------------------------------------------------------

TONES = {
    "ok": ("accent-wash", "accent-ink", "accent"),
    "neutral": ("sunken", "ink-2", "ink-3"),
    "warn": ("warn-wash", "warn", "caution"),
    "danger": ("danger-wash", "danger", "danger"),
}


def chip(b: Board, x: float, y: float, label: str, tone: str) -> float:
    """A kit status chip: a dot and a word. Gives its width."""
    fill, ink, dot = (T[k] for k in TONES[tone])
    w = 7 + 6 + 6 + text_width(label, 12, 500) + 7
    b.rect(x, y, w, 20, fill, r=6)
    b.circle(x + 10, y + 10, 3, dot)
    b.text(x + 19, y + 14, label, 12, ink, 500)
    return w


def button(b: Board, x: float, y: float, label: str, icon: str | None = None, kind: str = "secondary",
           disabled: bool = False) -> float:
    """A small kit button, 28 high. Gives its width."""
    w = 10 + (22 if icon else 0) + text_width(label, 13, 500) + 10
    fill, ink, stroke = {
        "primary": (T["accent"], T["on-accent"], None),
        "secondary": (T["surface"], T["ink"], T["line-strong"]),
        "danger": (T["surface"], T["danger"], T["danger"]),
    }[kind]
    if disabled:
        fill, ink, stroke = T["sunken"], T["ink-3"], T["line"]
    b.rect(x, y, w, 28, fill, r=6, stroke=stroke)
    tx = x + 10
    if icon:
        b.icon(icon, tx, y + 6, 16, ink, sw=1.5)
        tx += 22
    b.text(tx, y + 18.5, label, 13, ink, 500)
    return w


def select(b: Board, x: float, y: float, w: float, value: str, h: float = 32) -> None:
    b.rect(x, y, w, h, T["surface"], r=6, stroke=T["line-strong"])
    b.text(x + 10, y + h / 2 + 4.5, value, 13, T["ink"], 500, max_w=w - 34)
    cx = x + w - 15
    b.path(f"M{cx - 3.5} {y + h / 2 - 1.5} L{cx} {y + h / 2 + 2} L{cx + 3.5} {y + h / 2 - 1.5}",
           fill=T["ink"], stroke=T["ink"], sw=1)


def history_glyph(b: Board, x: float, y: float, color: str) -> None:
    """The Activity place mark, a clock on the 16-unit grid (a new entry for icons.tsx)."""
    b.circle(x + 8, y + 8, 6, "none", stroke=color, sw=1.5)
    b.path(f"M{x + 8} {y + 4.5} L{x + 8} {y + 8} L{x + 10.5} {y + 9.5}", stroke=color, sw=1.5)


def topbar(b: Board, x: float, y: float, active: str, team: bool = True) -> float:
    """The shipped top bar of TopBar.tsx, with the Activity place in a team. Gives the y under it."""
    b.rect(x, y, APP_W, BAR_H, T["surface"])
    b.line(x, y + BAR_H, x + APP_W, y + BAR_H, T["line"])
    b.image(UI / "brand/app-icon.png", x + 32, y + 14, 28, 28, r=6)
    b.text(x + 70, y + 33, "Antidetect LW", 14, T["ink"], 600)
    places = [("Profiles", "user"), ("Devices", "laptop"), ("Proxy scripts", "code")]
    if team:
        places.append(("Activity", None))
    places.append(("Settings", "settings"))
    px = x + 192
    for label, icon in places:
        w = 10 + 16 + 8 + text_width(label, 13, 500) + 10
        on = label == active
        if on:
            b.rect(px, y + 12, w, 32, T["accent-wash"], r=6)
        ink = T["accent-ink"] if on else T["ink-2"]
        if icon:
            b.icon(icon, px + 10, y + 20, 16, ink, sw=1.5)
        else:
            history_glyph(b, px + 10, y + 20, ink)
        b.text(px + 34, y + 32.5, label, 13, ink, 500)
        px += w + 6
    right = x + APP_W - 32
    np_w = 10 + 22 + text_width("New profile", 13, 500) + 10
    button(b, right - np_w, y + 14, "New profile", "plus", "primary")
    imp_w = 10 + 22 + text_width("Import", 13, 500) + 10
    button(b, right - np_w - 8 - imp_w, y + 14, "Import", "download")
    return y + BAR_H


# ---- board 1: home tiles -----------------------------------------------------------------------


def tile(b: Board, x: float, y: float, spec: dict) -> dict[str, tuple[float, float, float]]:
    """One profile tile in a team state. Gives the boxes of the changed elements."""
    running = spec.get("running", False)
    color = spec["color"]
    b.rect(x, y, TILE_W, TILE_H, T["surface"], r=8, stroke=T["accent"] if running else T["line"],
           sw=2 if running else 1)
    b.clip(x, y, TILE_W, TILE_H, 8)
    b.rect(x, y, 4, TILE_H, color)
    b.clip_end()
    cx = x + 20
    initials = "".join(part[0] for part in spec["name"].split("-")[:2]).upper()
    b.circle(cx + 18, y + 35, 18, color)
    b.text(cx + 18, y + 40, initials, 14, T["on-accent"], 600, anchor="middle")
    b.text(cx + 48, y + 32, spec["name"], 14, T["ink"], 600)
    flag_x = cx + 48 + text_width(spec["name"], 14, 600) + 8
    b.image(FLAG[spec["flag"]], flag_x, y + 21, 18, 12, r=2)
    b.text(cx + 48, y + 49, spec["sub"], 12, T["ink-2"])

    boxes: dict[str, tuple[float, float, float]] = {}
    chip_x, chip_y = cx, y + 67
    for label, tone, key in spec["chips"]:
        w = chip(b, chip_x, chip_y, label, tone)
        if key:
            boxes[key] = (chip_x, chip_y, w)
        chip_x += w + 6
    if "progress" in spec:
        bar_w = TILE_W - 40
        b.rect(cx, y + 93, bar_w, 4, T["sunken"], r=2)
        b.rect(cx, y + 93, bar_w * spec["progress"], 4, T["accent"], r=2)
    b.line(cx, y + 101, x + TILE_W - 17, y + 101, T["line"])
    bx = cx
    for label, icon, kind, disabled, key in spec["buttons"]:
        w = button(b, bx, y + 114, label, icon, kind, disabled)
        if key:
            boxes[key] = (bx, y + 114, w)
        bx += w + 8
    b.icon("more", x + TILE_W - 17 - 22, y + 120, 16, T["ink-2"], sw=1.5)
    return boxes


TILES = [
    {"name": "Shopper-US-01", "flag": "US", "sub": "Windows 11, Chrome 141", "color": COLORS[0],
     "running": True,
     "chips": [("running", "ok", None), ("Sales", "neutral", "group"), ("US 42 ms", "ok", None)],
     "buttons": [("Stop", "stop", "secondary", False, None)]},
    {"name": "Seller-DE-02", "flag": "DE", "sub": "macOS 15, Chrome 141", "color": COLORS[1],
     "chips": [("on desk-2, Alex, 13:40", "warn", "other"), ("Sales", "neutral", None)],
     "buttons": [("Launch", "play", "primary", True, None), ("Take over", "lock", "secondary", False, "takeover")]},
    {"name": "Ads-UK-03", "flag": "GB", "sub": "Windows 10, Chrome 141", "color": COLORS[2],
     "chips": [("stopping on desk-2", "warn", "stopping"), ("Ads", "neutral", None)],
     "buttons": [("Launch", "play", "primary", True, None)]},
    {"name": "Support-NL-04", "flag": "NL", "sub": "Android 15, Chrome 141", "color": COLORS[3],
     "chips": [("uploading 64%", "neutral", "upload"), ("Support", "neutral", None)], "progress": 0.64,
     "buttons": [("Launch", "play", "primary", True, None)]},
    {"name": "Seller-DE-07", "flag": "DE", "sub": "Windows 11, Chrome 141", "color": COLORS[4],
     "chips": [("conflict", "danger", "conflict"), ("Sales", "neutral", None)],
     "buttons": [("Resolve", "warn", "danger", False, "resolve")]},
    {"name": "Shopper-US-09", "flag": "US", "sub": "Windows 11, Chrome 141", "color": COLORS[5],
     "chips": [("offline since 14:02", "neutral", "offline"), ("not on this machine", "neutral", "absent")],
     "buttons": [("Launch", "play", "primary", True, None)]},
]


def board_home() -> Board:
    gap = 16
    width = 3 * TILE_W + 2 * gap
    b = new_board(width + 2 * GUTTER, 720, "Home tiles: team profiles and the run lock",
                  "Six team profiles seen from the laptop. A local profile keeps today's tile.")
    top = 150
    frame = Frame(GUTTER, top, width, 2 * TILE_H + gap, top, top + 2 * TILE_H + gap)
    b.column_head(frame, "Target")
    for i, spec in enumerate(TILES):
        x = GUTTER + (i % 3) * (TILE_W + gap)
        y = top + (i // 3) * (TILE_H + gap)
        tile(b, x, y, spec)
        b.pin(x + TILE_W - 22, y + 22, i + 1)
    b.legend(GUTTER, top + 2 * TILE_H + gap + 48, [
        (1, "Running here", "A neutral chip names the team group. Stop uploads, then frees the lock.", "R212"),
        (2, "Locked elsewhere", "Holder machine, user and start time. Take over asks it to stop.", "R202, R206"),
        (3, "Stopping", "A takeover is under way. The launch waits for the release, 180 s at most.", "R206"),
        (4, "Upload progress", "The last session's archive goes to the server. The lock holds.", "R204"),
        (5, "Conflict", "An upload lost the race. Resolve opens the conflict dialog.", "R208"),
        (6, "Offline, not here", "No team launch offline. The first launch downloads the head.", "R209, R204"),
    ], width, cols=3)
    b.save(OUT / "home-tiles.svg")
    return b


# ---- board 2: Settings, Team section -----------------------------------------------------------

COL_X, COL_W = 32, 760


def section(b: Board, x: float, y: float, title: str) -> float:
    b.text(x, y + 22, title, 16, T["ink"], 600)
    b.line(x, y + 44, x + COL_W, y + 44, T["line"])
    return y + 44


def row(b: Board, x: float, y: float, label: str, hint: str | None, h: float = 56) -> float:
    b.text(x, y + (24 if hint else 32), label, 14, T["ink"], 600)
    if hint:
        b.text(x, y + 45, hint, 14, T["ink-2"])
    b.line(x, y + h, x + COL_W, y + h, T["line"])
    return y + h


def board_settings() -> Board:
    page_h = 1180
    b = new_board(APP_W + 2 * GUTTER, page_h + 360, "Settings: the Team section",
                  "A new section above Engine. The owner's laptop, signed in, online.")
    x0, y0 = GUTTER, 150
    frame = Frame(x0, y0, APP_W, page_h, y0, y0 + page_h)
    b.column_head(frame, "Target (page scrolled to the Team section)")
    b.rect(x0, y0, APP_W, page_h, T["surface"], stroke=T["line"])
    y = topbar(b, x0, y0, "Settings")
    x = x0 + COL_X
    b.text(x, y + 50, "Settings", 22, T["ink"], 600)
    y = section(b, x, y + 80, "Team")

    y = row(b, x, y, "Server", "The team server this core syncs with.", 66)
    b.rect(x + COL_W - 300, y - 50, 300, 32, T["sunken"], r=6, stroke=T["line-strong"])
    b.text(x + COL_W - 290, y - 29, "https://team.example.com", 13, T["ink-2"], font=MONO)
    b.pin(x + COL_W + 22, y - 34, 1)

    y = row(b, x, y, "Signed in as", "owner@example.com, Owner", 66)
    so_w = 10 + text_width("Sign out", 13, 500) + 10
    button(b, x + COL_W - so_w, y - 47, "Sign out")

    y = row(b, x, y, "This machine", "laptop, key 4F2A 91C0 7DE3 0B55", 66)
    cw = text_width("online, 4 s ago", 12, 500) + 26
    chip(b, x + COL_W - cw, y - 43, "online, 4 s ago", "ok")
    b.pin(x + COL_W + 22, y - 33, 2)

    y = row(b, x, y, "Recovery code", "Shown once at team creation. Store it offline.", 66)
    nc_w = 10 + text_width("Make a new code", 13, 500) + 10
    button(b, x + COL_W - nc_w, y - 47, "Make a new code")

    # Members table.
    y += 28
    b.text(x, y + 14, "Members", 14, T["ink"], 600)
    inv_w = 10 + 22 + text_width("Invite", 13, 500) + 10
    button(b, x + COL_W - inv_w, y - 6, "Invite", "plus")
    b.pin(x + COL_W + 22, y + 8, 3)
    y += 34
    cols = [("User", 0), ("Role", 280), ("Groups", 430), ("Machines", 640)]
    b.rect(x, y, COL_W, 32, T["sunken"], r=6)
    for label, cx in cols:
        b.text(x + 12 + cx, y + 21, label, 12, T["ink-3"], 600)
    y += 32
    members = [
        ("owner@example.com", "Owner", "All groups", "2"),
        ("alex@example.com", "Admin", "All groups", "1"),
        ("sam@example.com", "Member", "Sales (member), Ads (viewer)", "1"),
        ("contractor.lena@agency-partner.example", "Viewer", "Support (viewer)", "0"),
    ]
    for email, role, groups, machines in members:
        b.text(x + 12, y + 30, email, 13, T["ink"], 500, max_w=262)
        if role == "Owner":
            b.text(x + 12 + 280, y + 30, role, 13, T["ink-2"], 500)
        else:
            select(b, x + 12 + 280, y + 10, 120, role, 30)
        b.text(x + 12 + 430, y + 30, groups, 13, T["ink-2"], max_w=200)
        b.text(x + 12 + 640, y + 30, machines, 13, T["ink-2"])
        b.line(x, y + 48, x + COL_W, y + 48, T["line"])
        y += 48
    b.pin(x + 12 + 280 + 132, y - 48 * 2 + 25, 4)

    # Machines.
    y += 28
    b.text(x, y + 14, "Machines", 14, T["ink"], 600)
    y += 34
    machines = [
        ("laptop", "owner@example.com", "approved", None),
        ("desk-2", "owner@example.com", "approved", None),
        ("alex-thinkpad", "alex@example.com", "waiting for approval", "Approve"),
    ]
    for name, user, state, action in machines:
        b.icon("laptop", x + 12, y + 16, 16, T["ink-2"], sw=1.5)
        b.text(x + 38, y + 29, name, 13, T["ink"], 600)
        b.text(x + 200, y + 29, user, 13, T["ink-2"])
        cw = chip(b, x + 430, y + 14, state, "ok" if state == "approved" else "warn")
        if action:
            aw = 10 + text_width(action, 13, 500) + 10
            button(b, x + COL_W - aw, y + 10, action, kind="primary")
            b.pin(x + COL_W + 22, y + 24, 5)
            del cw
        else:
            rw = 10 + text_width("Revoke", 13, 500) + 10
            button(b, x + COL_W - rw, y + 10, "Revoke", kind="danger")
        b.line(x, y + 48, x + COL_W, y + 48, T["line"])
        y += 48

    # Agent tokens.
    y += 28
    b.text(x, y + 14, "Agent tokens", 14, T["ink"], 600)
    nt_w = 10 + 22 + text_width("New token", 13, 500) + 10
    button(b, x + COL_W - nt_w, y - 6, "New token", "plus")
    b.pin(x + COL_W + 22, y + 8, 6)
    y += 34
    tokens = [
        ("worker-agent", "Member, Sales", "used 3 min ago, expires 2027-02-20"),
        ("warmup-laptop", "Member, Ads", "never used, expires 2026-12-22"),
    ]
    for name, cap, use in tokens:
        b.text(x + 12, y + 29, name, 13, T["ink"], 600, font=MONO)
        b.text(x + 200, y + 29, cap, 13, T["ink-2"])
        b.text(x + 380, y + 29, use, 13, T["ink-3"])
        rw = 10 + text_width("Revoke", 13, 500) + 10
        button(b, x + COL_W - rw, y + 10, "Revoke", kind="danger")
        b.line(x, y + 48, x + COL_W, y + 48, T["line"])
        y += 48
    y = section(b, x, y + 24, "Engine")

    b.legend(GUTTER, y0 + page_h + 40, [
        (1, "Server", "Set at connect. Shown read-only while signed in.", "R109"),
        (2, "Machine state", "Online, offline or waiting for approval, with the key fingerprint.", "R105"),
        (3, "Invite", "Makes a one-time code with a role, valid 7 days.", "R103"),
        (4, "Role", "Admins change roles here. A row click opens its group grants.", "R104"),
        (5, "Approve", "Opens the fingerprint dialog. The approver's core wraps the keys.", "R105"),
        (6, "Agent tokens", "Capped at a role and groups. The secret shows once.", "R112"),
    ], APP_W, cols=3)
    b.save(OUT / "settings-team.svg")
    return b


# ---- board 3: Activity -------------------------------------------------------------------------


def board_activity() -> Board:
    page_h = 760
    b = new_board(APP_W + 2 * GUTTER, page_h + 330, "Activity: the team log",
                  "A new top bar place in a team. An admin sees every group.")
    x0, y0 = GUTTER, 150
    frame = Frame(x0, y0, APP_W, page_h, y0, y0 + page_h)
    b.column_head(frame, "Target")
    b.rect(x0, y0, APP_W, page_h, T["surface"], stroke=T["line"])
    y = topbar(b, x0, y0, "Activity")
    activity_x = x0 + 192 + sum(
        10 + 16 + 8 + text_width(label, 13, 500) + 10 + 6 for label in ("Profiles", "Devices", "Proxy scripts"))
    b.pin(activity_x + 4, y0 + 12, 1)
    x, w = x0 + 32, APP_W - 64
    b.text(x, y + 50, "Activity", 22, T["ink"], 600)
    b.text(x + text_width("Activity", 22, 600) + 12, y + 50, "1,284 events", 12, T["ink-3"])
    csv_w = 10 + 22 + text_width("Download CSV", 13, 500) + 10
    button(b, x + w - csv_w, y + 28, "Download CSV", "download")
    b.pin(x + w - csv_w - 18, y + 42, 4)

    fy = y + 76
    b.rect(x, fy, 300, 32, T["surface"], r=6, stroke=T["line-strong"])
    b.icon("search", x + 10, fy + 8, 16, T["ink-3"], sw=1.5)
    b.text(x + 34, fy + 21, "Search profiles", 14, T["ink-3"])
    fx = x + 316
    for label, value, sw in (("User", "All users", 150), ("Machine", "All machines", 150),
                             ("Action", "All actions", 150), ("From", "2026-11-15", 120),
                             ("To", "2026-11-22", 120)):
        b.text(fx, fy + 21, label, 13, T["ink-2"], 600)
        lx = fx + text_width(label, 13, 600) + 8
        select(b, lx, fy, sw, value)
        fx = lx + sw + 14
    b.pin(x - 16, fy + 16, 2)

    ty = fy + 52
    cols = [("Time", 0), ("User", 190), ("Machine", 420), ("Action", 560), ("Profile", 760), ("Detail", 940)]
    b.rect(x, ty, w, 32, T["sunken"], r=6)
    for label, cx in cols:
        b.text(x + 12 + cx, ty + 21, label, 12, T["ink-3"], 600)
    ty += 32
    events = [
        ("2026-11-22 14:31", "alex@example.com", "desk-2", "profile.launched", "Seller-DE-02", "hidden, revision 18 downloaded", None),
        ("2026-11-22 14:30", "owner@example.com", "laptop", "profile.stopped", "Seller-DE-02", "user, revision 18 uploaded, 41 MB", None),
        ("2026-11-22 14:12", "worker-agent (token)", "desk-2", "profile.launched", "Shopper-US-01", "hidden, via agent-token", None),
        ("2026-11-22 14:02", "sam@example.com", "laptop", "profile.edited", "Ads-UK-03", "proxy, timezoneOverride", "sent 14:29"),
        ("2026-11-22 13:58", "alex@example.com", "desk-2", "lock.takeover_requested", "Ads-UK-03", "holder laptop, sam", None),
        ("2026-11-22 13:41", "owner@example.com", "laptop", "profile.exported", "Support-NL-04", "backup", None),
        ("2026-11-22 13:20", "owner@example.com", "laptop", "machine.approved", "", "alex-thinkpad", None),
        ("2026-11-22 12:55", "owner@example.com", "laptop", "profile.deleted", "Old-Test-11", "revision 4", None),
        ("2026-11-22 12:40", "alex@example.com", "desk-2", "sync.resolved", "Seller-DE-07", "kept server, revision 9", None),
        ("2026-11-22 12:31", "server", "", "member.role_changed", "", "sam: viewer to member", None),
    ]
    for when, user, machine, action, profile, detail, skew in events:
        b.text(x + 12, ty + 27, when, 13, T["ink"], font=MONO)
        b.text(x + 12 + 190, ty + 27, user, 13, T["ink"], max_w=220)
        b.text(x + 12 + 420, ty + 27, machine, 13, T["ink-2"])
        b.text(x + 12 + 560, ty + 27, action, 13, T["ink"], font=MONO)
        b.text(x + 12 + 760, ty + 27, profile, 13, T["ink"], 500)
        b.text(x + 12 + 940, ty + 27, detail, 13, T["ink-2"], max_w=w - 960)
        if skew:
            sx = x + 12 + 940 + text_width(detail, 13) + 12
            cw = chip(b, sx, ty + 11, skew, "warn")
            b.pin(sx + cw + 18, ty + 21, 3)
        b.line(x, ty + 42, x + w, ty + 42, T["line"])
        ty += 42

    b.legend(GUTTER, y0 + page_h + 40, [
        (1, "Activity place", "Shown only when the core is in a team.", "R304"),
        (2, "Filters", "Profile search, user, machine, action and a date range.", "R304"),
        (3, "Offline time", "An event sent more than 120 s after it happened shows both times.", "R302"),
        (4, "Download CSV", "Admins and the owner. The core decrypts the names first.", "R304"),
    ], APP_W, cols=4)
    b.save(OUT / "activity.svg")
    return b


# ---- board 4: dialogs --------------------------------------------------------------------------


def card(b: Board, x: float, y: float, w: float, h: float, head: str) -> float:
    b.rect(x, y, w, h, T["surface"], r=12, stroke=T["line"])
    b.text(x + 24, y + 40, head, 18, T["ink"], 600, max_w=w - 48)
    b.icon("close", x + w - 40, y + 26, 16, T["ink-3"], sw=1.5)
    return y + 64


def actions(b: Board, right: float, y: float, labels: list[tuple[str, str]]) -> None:
    for label, kind in reversed(labels):
        w = 10 + text_width(label, 13, 500) + 10
        right -= w
        button(b, right, y, label, kind=kind)
        right -= 8


def para(b: Board, x: float, y: float, text: str, width: float) -> float:
    from boards import wrap

    for line in wrap(text, width, 14):
        b.text(x, y, line, 14, T["ink-2"])
        y += 21
    return y


def board_dialogs() -> Board:
    dw, gap, dh = 440, 32, 330
    width = 3 * dw + 2 * gap
    b = new_board(width + 2 * GUTTER, dh + 330, "Dialogs: takeover, conflict and machine approval",
                  "Each opens over the current screen with the kit scrim.")
    top = 150
    b.rect(GUTTER - 16, top - 16, width + 32, dh + 32, T["scrim"], r=12)

    # Takeover.
    x = GUTTER
    y = card(b, x, top, dw, dh, "Take over Seller-DE-02?")
    y = para(b, x + 24, y + 4, "desk-2 runs this profile for Alex since 13:40. Its last "
             "heartbeat came 12 s ago.", dw - 48)
    y = para(b, x + 24, y + 10, "Take over asks desk-2 to stop the browser and upload its "
             "data. Then the profile launches here. This takes up to 3 minutes.", dw - 48)
    b.rect(x + 24, y + 10, dw - 48, 64, T["warn-wash"], r=8)
    b.icon("warn", x + 36, y + 22, 16, T["warn"], sw=1.5)
    para_y = y + 35
    b.text(x + 60, para_y, "Alex loses any page she has open.", 14, T["warn"], 500)
    b.text(x + 60, para_y + 21, "The log records the takeover.", 14, T["warn"], 500)
    actions(b, x + dw - 24, top + dh - 52, [("Cancel", "secondary"), ("Ask to stop", "primary")])
    b.pin(x + dw - 16, top + dh - 56, 1)

    # Conflict.
    x = GUTTER + dw + gap
    y = card(b, x, top, dw, dh, "Seller-DE-07 has two versions")
    y = para(b, x + 24, y + 4, "This machine could not upload before another machine saved a "
             "newer version. Keep one. The other stays in the revision list.", dw - 48)
    half = (dw - 48 - 12) / 2
    for i, (head, lines) in enumerate((
        ("This machine", ["laptop, sam", "ended 2026-11-22 11:58", "38 MB"]),
        ("Server", ["desk-2, Alex", "revision 9, 12:31", "41 MB"]),
    )):
        cx = x + 24 + i * (half + 12)
        b.rect(cx, y + 12, half, 112, T["sunken"], r=8, stroke=T["line"])
        b.text(cx + 14, y + 38, head, 14, T["ink"], 600)
        for j, line in enumerate(lines):
            b.text(cx + 14, y + 62 + j * 20, line, 13, T["ink-2"])
    actions(b, x + dw - 24, top + dh - 52, [("Keep server", "secondary"), ("Keep mine", "primary")])
    b.pin(x + dw - 16, top + dh - 56, 2)

    # Machine approval.
    x = GUTTER + 2 * (dw + gap)
    y = card(b, x, top, dw, dh, "Approve alex-thinkpad?")
    y = para(b, x + 24, y + 4, "alex@example.com signed in on a new machine. Compare this "
             "key with the one on that machine's screen.", dw - 48)
    b.rect(x + 24, y + 12, dw - 48, 64, T["sunken"], r=8, stroke=T["line"])
    groups = ["7C1E", "03BA", "F94D", "22A0", "6E8F", "B517"]
    gx = x + 24 + 18
    for g in groups:
        b.text(gx, y + 50, g, 18, T["ink"], 600, font=MONO)
        gx += 62
    b.pin(x + dw - 16, y + 12, 3)
    y = para(b, x + 24, y + 104, "Approve only when all six groups match. The machine then gets "
             "the keys of the groups Alex may read.", dw - 48)
    actions(b, x + dw - 24, top + dh - 52, [("Refuse", "danger"), ("Approve", "primary")])

    b.legend(GUTTER, top + dh + 56, [
        (1, "Ask to stop", "Sets the stop request. The holder stops within one heartbeat, 30 s.", "R206"),
        (2, "Keep one side", "Keep server moves the local folder aside for 30 days. Keep mine uploads.", "R208"),
        (3, "Key fingerprint", "The new machine shows the same six groups. A mismatch means refuse.", "R105"),
    ], width, cols=3)
    b.save(OUT / "dialogs.svg")
    return b


# ---- board 5: sign-in and recovery code --------------------------------------------------------


def input_field(b: Board, x: float, y: float, w: float, label: str, value: str, hint: str = "",
                mono: bool = False, placeholder: bool = False, error: bool = False) -> float:
    """A kit form field: label, 36 px input, optional hint line. Gives the y under it."""
    b.text(x, y + 13, label, 13, T["ink"], 600)
    y += 20
    b.rect(x, y, w, 36, T["surface"], r=6, stroke=T["danger"] if error else T["line-strong"],
           sw=2 if error else 1)
    ink = T["ink-3"] if placeholder else T["ink"]
    b.text(x + 10, y + 23, value, 13 if mono else 14, ink, font=MONO if mono else None, max_w=w - 20)
    y += 36
    if hint:
        b.text(x, y + 17, hint, 12, T["danger"] if error else T["ink-3"])
        y += 22
    return y + 12


def sign_in(b: Board, x: float, top: float, dw: float, dh: float, error: bool) -> None:
    y = card(b, x, top, dw, dh, "Join a team")
    fw = dw - 48
    fx = x + 24
    y = input_field(b, fx, y, fw, "Server", "https://team.example.com", mono=True)
    y = input_field(b, fx, y, fw, "E-mail", "sam@example.com")
    y = input_field(b, fx, y, fw, "Password", "•" * 14, error=error,
                    hint="Wrong e-mail or password." if error else "")
    y = input_field(b, fx, y, fw, "Invite code", "Only for your first sign-in", placeholder=True)
    y = input_field(b, fx, y, fw, "This machine", "laptop", hint="Other members see this name in the log.")
    actions(b, x + dw - 24, top + dh - 52, [("Cancel", "secondary"), ("Sign in", "primary")])


def board_join() -> Board:
    dw, gap, dh = 440, 32, 520
    width = 3 * dw + 2 * gap
    b = new_board(width + 2 * GUTTER, dh + 330, "Dialogs: sign-in and the recovery code",
                  "Sign-in opens from Settings, Team. The recovery code shows once, when the owner creates the team.")
    top = 150
    b.rect(GUTTER - 16, top - 16, width + 32, dh + 32, T["scrim"], r=12)

    sign_in(b, GUTTER, top, dw, dh, error=False)
    b.pin(GUTTER + dw - 16, top + 294 + 24, 1)
    x = GUTTER + dw + gap
    sign_in(b, x, top, dw, dh, error=True)
    b.pin(x + dw - 16, top + 236 + 24, 2)

    # Recovery code.
    x = GUTTER + 2 * (dw + gap)
    y = card(b, x, top, dw, dh, "Save the recovery code")
    y = para(b, x + 24, y + 4, "Store this code offline, for example on paper. It is the only "
             "way to read team data if every machine is lost.", dw - 48)
    y = para(b, x + 24, y + 6, "The server cannot read the code and cannot show it again.", dw - 48)
    b.rect(x + 24, y + 12, dw - 48, 64, T["sunken"], r=8, stroke=T["line"])
    groups = ["K7QF", "2M9X", "HD4T", "W8RN", "B3PZ", "6CJ5", "QA"]
    gx = x + 24 + 16
    for g in groups:
        b.text(gx, y + 49, g, 16, T["ink"], 600, font=MONO)
        gx += 55
    b.pin(x + dw - 16, y + 12, 3)
    y += 100
    y = input_field(b, x + 24, y, 160, "Type its last 4 characters", "J5QA", mono=True,
                    hint="Matches. You can close this step.")
    b.rect(x + 24, y + 4, dw - 48, 64, T["warn-wash"], r=8)
    b.icon("warn", x + 36, y + 16, 16, T["warn"], sw=1.5)
    b.text(x + 60, y + 29, "Without this code or a machine,", 14, T["warn"], 500)
    b.text(x + 60, y + 50, "nobody can read the profiles.", 14, T["warn"], 500)
    actions(b, x + dw - 24, top + dh - 52, [("I saved the code", "primary")])
    b.pin(x + dw - 16, top + dh - 56, 4)

    b.legend(GUTTER, top + dh + 56, [
        (1, "Invite code", "Needed once, for a new user. A member signs in with e-mail and password.", "R103"),
        (2, "Refused sign-in", "One message for a wrong e-mail or password. Ten failures block 15 min.", "R102"),
        (3, "Recovery code", "26 characters, shown once. It wraps every group key for the owner.", "R108"),
        (4, "Confirm step", "The button turns on only when the last 4 characters match.", "R108"),
    ], width, cols=4)
    b.save(OUT / "dialogs-join.svg")
    return b


# ---- board 6: offline checkout tile ------------------------------------------------------------

CHECKOUT_TILES = [
    {"name": "Seller-DE-02", "flag": "DE", "sub": "macOS 15, Chrome 141", "color": COLORS[1],
     "chips": [("checked out here until 2026-11-29", "ok", None), ("offline", "neutral", None)],
     "buttons": [("Launch", "play", "primary", False, None), ("Check in", None, "secondary", False, None)]},
    {"name": "Seller-DE-02", "flag": "DE", "sub": "macOS 15, Chrome 141", "color": COLORS[1],
     "chips": [("checked out to laptop until 2026-11-29", "warn", None)],
     "buttons": [("Launch", "play", "primary", True, None), ("Cancel checkout", None, "danger", False, None)]},
]


def board_checkout() -> Board:
    gap = 64
    width = 2 * TILE_W + gap
    b = new_board(width + 2 * GUTTER, 520, "Home tile: a profile in offline checkout",
                  "Phase 4. The laptop checked the profile out for a trip. Left the laptop, right desk-2.")
    top = 150
    heads = ("Target: on the laptop, offline", "Target: on desk-2, seen by an admin")
    for i, spec in enumerate(CHECKOUT_TILES):
        x = GUTTER + i * (TILE_W + gap)
        b.column_head(Frame(x, top, TILE_W, TILE_H, top, top + TILE_H), heads[i])
        tile(b, x, top, spec)
        b.pin(x + TILE_W - 22, top + 22, i + 1)
    b.legend(GUTTER, top + TILE_H + 56, [
        (1, "Checked out here", "Launch works with no server. Check in uploads and frees the lock.", "R401, R402"),
        (2, "Checked out elsewhere", "Locked until the end date. An admin can cancel the checkout.", "R401, R402"),
    ], width, cols=2)
    b.save(OUT / "tile-checkout.svg")
    return b


if __name__ == "__main__":
    names = ("home-tiles", "settings-team", "activity", "dialogs", "dialogs-join", "tile-checkout")
    boards = [board_home(), board_settings(), board_activity(), board_dialogs(), board_join(), board_checkout()]
    if len(sys.argv) > 2 and sys.argv[1] == "--render":
        dest = Path(sys.argv[2])
        dest.mkdir(parents=True, exist_ok=True)
        for name, board in zip(names, boards):
            render(OUT / f"{name}.svg", dest / f"{name}.png", board.w, board.h)
