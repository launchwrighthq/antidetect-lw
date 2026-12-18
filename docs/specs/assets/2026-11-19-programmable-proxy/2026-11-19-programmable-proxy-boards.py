"""The board of the programmable proxy spec (2026-11-19-programmable-proxy.md, R3).

Colours come from app/ui/src/styles/tokens.css, the light UI kit the app ships.
Run: python3 docs/specs/assets/2026-11-19-programmable-proxy/2026-11-19-programmable-proxy-boards.py [--render]
--render writes a PNG to $SCRATCH for the visual check. It needs google-chrome on PATH.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
sys.path.insert(0, str(ROOT / ".claude/skills/lw-spec-mockup"))

from boards import GUTTER, Board, render, text_width  # noqa: E402
from boards import tokens as load_tokens  # noqa: E402

T = load_tokens(str(ROOT / "app/ui/src/styles/tokens.css"), "light")
FONTS = ROOT / "app/ui/src/fonts"
OUT = HERE / "proxy-board.svg"

FW, GAP = 1040, 72
COL2 = GUTTER + FW + GAP
BOARD_W = COL2 + FW + GUTTER
SANS, MONO = "'IBM Plex Sans'", "'IBM Plex Mono'"


def today_gap(b, x, y, w, h):
    """A plain box in the Today column: the repository keeps no capture of a live install."""
    b.rect(x, y, w, h, T["surface"], r=12, stroke=T["line"], dash="6 6")
    b.text(x + w / 2, y + h / 2, "Capture of the shipped screen: not kept in the repository", 14,
           "#71717a", 500, "middle")


class Kit:
    """The kit pieces of app/ui/src/ui, drawn at 1x CSS pixels."""

    def __init__(self, b: Board):
        self.b = b

    def text(self, x, y, s, size=14, fill=None, weight=400, anchor="start", mono=False, max_w=None):
        self.b.text(x, y, s, size, fill or T["ink"], weight, anchor, MONO if mono else SANS, max_w)

    def button(self, x, y, label, kind="secondary", small=False):
        h = 28 if small else 32
        w = text_width(label, 13, 500) + 24
        fill, ink, line = {
            "primary": (T["accent"], T["on-accent"], T["accent"]),
            "secondary": (T["surface"], T["ink"], T["line-strong"]),
            "danger": (T["surface"], T["danger"], T["line-strong"]),
        }[kind]
        self.b.rect(x, y, w, h, fill, r=6, stroke=line)
        self.text(x + w / 2, y + h / 2 + 4.5, label, 13, ink, 500, "middle")
        return w

    def segmented(self, x, y, options, active):
        widths = [text_width(o, 13, 500) + 24 for o in options]
        total = sum(widths) + 2 * (len(options) - 1) + 4
        self.b.rect(x, y, total, 34, T["sunken"], r=8, stroke=T["line"])
        sx = x + 3
        for o, w in zip(options, widths):
            if o == active:
                self.b.rect(sx, y + 3, w, 28, T["surface"], r=6, stroke=T["line"])
            self.text(sx + w / 2, y + 21.5, o, 13, T["ink"] if o == active else T["ink-2"], 500, "middle")
            sx += w + 2
        return total

    def label(self, x, y, s):
        self.text(x, y, s, 13, T["ink-2"], 500)

    def hint(self, x, y, s, max_w=None, tone="ink-3"):
        self.text(x, y, s, 12, T[tone], 400, max_w=max_w)

    def input(self, x, y, w, value, label=None, mono=False, select=False, faint=False, h=32):
        if label:
            self.label(x, y + 12, label)
            y += 20
        self.b.rect(x, y, w, h, T["surface"], r=6, stroke=T["line-strong"])
        ink = T["ink-3"] if faint else T["ink"]
        self.text(x + 10, y + h / 2 + 5, value, 13 if mono else 14, ink, mono=mono, max_w=w - 34)
        if select:
            cx, cy = x + w - 15, y + h / 2
            self.b.path(f"M{cx-4} {cy-2} L{cx} {cy+2} L{cx+4} {cy-2}", stroke=T["ink-2"], sw=1.5)
        return y + h

    def chip(self, x, y, label, tone="neutral"):
        fill, ink, dot = {
            "neutral": (T["sunken"], T["ink-2"], T["ink-3"]),
            "ok": (T["accent-wash"], T["accent-ink"], T["accent"]),
            "warn": (T["warn-wash"], T["warn"], T["warn"]),
            "danger": (T["danger-wash"], T["danger"], T["danger"]),
        }[tone]
        w = text_width(label, 12, 500) + 26
        self.b.rect(x, y, w, 20, fill, r=6)
        self.b.circle(x + 10, y + 10, 3, dot)
        self.text(x + 19, y + 14, label, 12, ink, 500)
        return w

    def section(self, x, y, title):
        self.text(x, y + 18, title, 16, T["ink"], 600)
        return y + 36

    def switch(self, x, y, on):
        self.b.rect(x, y, 36, 20, T["accent"] if on else T["line-strong"], r=10)
        self.b.circle(x + (26 if on else 10), y + 10, 7, T["surface"])

    def item(self, x, y, label, value, mono=False, tone=None):
        self.text(x, y, label, 12, T["ink-3"])
        self.text(x, y + 20, value, 13 if mono else 14, T[tone] if tone else T["ink"], 500, mono=mono)

    def banner(self, x, y, w, text, tone):
        fill, ink = {"danger": (T["danger-wash"], T["danger"]), "warn": (T["warn-wash"], T["warn"])}[tone]
        self.b.rect(x, y, w, 40, fill, r=8)
        self.b.circle(x + 18, y + 20, 7, "none", stroke=ink, sw=1.5)
        self.b.line(x + 18, y + 16, x + 18, y + 21, ink, 1.5)
        self.text(x + 34, y + 25, text, 13, ink, 500, max_w=w - 48)


def frame(b: Board, k: Kit, x, y, h, place):
    """The app window: the top bar with the four places. Gives the y under the bar."""
    b.rect(x, y, FW, h, T["surface"], r=12, stroke=T["line"])
    b.line(x, y + 56, x + FW, y + 56, T["line"])
    b.rect(x + 24, y + 14, 28, 28, T["ink"], r=7)
    b.rect(x + 31, y + 21, 14, 14, T["accent"], r=3)
    k.text(x + 62, y + 33, "Antidetect LW", 14, T["ink"], 600)
    px = x + 196
    for name in ("Profiles", "Devices", "Proxy scripts", "Settings"):
        w = text_width(name, 13, 500) + 20
        if name == place:
            b.rect(px, y + 12, w, 32, T["accent-wash"], r=6)
        k.text(px + 10, y + 32.5, name, 13, T["accent-ink"] if name == place else T["ink-2"], 500)
        px += w + 4
    return y + 56


def editor_shell(b, k, x, y, h):
    """The profile editor with the Proxy group open. Gives the x and y of the group body."""
    top = frame(b, k, x, y, h, "Profiles")
    b.circle(x + 56, top + 46, 24, "#4fd1a5")
    k.text(x + 56, top + 52, "PB", 16, T["on-accent"], 600, "middle")
    k.text(x + 92, top + 42, "Shopper-US-01", 22, T["ink"], 600)
    k.text(x + 92, top + 64, "Edit profile", 14, T["ink-2"])
    sw = text_width("Save", 13, 500) + 24
    k.button(x + FW - 32 - sw, top + 28, "Save", "primary")
    k.button(x + FW - 32 - sw - 8 - (text_width("Cancel", 13, 500) + 24), top + 28, "Cancel")
    ny = top + 108
    for name in ("Identity", "Device & platform", "Proxy", "Automation", "Self-test"):
        if name == "Proxy":
            b.rect(x + 32, ny, 200, 32, T["accent-wash"], r=6)
        k.text(x + 42, ny + 21, name, 13, T["accent-ink"] if name == "Proxy" else T["ink-2"], 500)
        ny += 34
    return x + 272, top + 100


def lease_events(k, x, y, rows):
    k.label(x, y + 12, "Last events")
    y += 24
    for at, fault, change in rows:
        k.text(x, y + 14, at, 13, T["ink-3"], mono=True)
        k.chip(x + 60, y + 1, fault, "danger" if fault == "auth_rejected" else "neutral")
        k.text(x + 190, y + 14, change, 13, T["ink-2"], mono=True)
        y += 26
    return y


# ---- row 1: Today, then the Provider source with a live lease ------------------------------


def row_provider(b, k, y):
    today_h = 720
    b.text(GUTTER, y - 16, "TODAY", 12, "#71717a", 700)
    today_gap(b, GUTTER, y, FW, today_h)

    H = 900
    b.text(COL2, y - 16, "TARGET: PROVIDER SOURCE", 12, "#71717a", 700)
    bx, by = editor_shell(b, k, COL2, y, H)
    gy = k.section(bx, by, "Proxy")
    k.label(bx, gy + 12, "Source")
    seg_y = gy + 22
    seg_w = k.segmented(bx, seg_y, ["Manual", "Provider", "Script"], "Provider")
    fy = seg_y + 50
    k.input(bx, fy, 300, "IPRoyal mobile", "Provider", select=True)
    k.input(bx + 316, fy, 150, "US", "Country", mono=True)
    k.input(bx + 482, fy, 120, "120", "Lifetime (min)", mono=True)
    k.hint(bx, fy + 72, "Reads the secrets iproyal.username and iproyal.password. Set them in Proxy scripts.")
    k.label(bx, fy + 106, "On launch")
    k.segmented(bx, fy + 116, ["Reuse the lease", "Fresh lease"], "Reuse the lease")
    k.hint(bx, fy + 170, "Reuse keeps the exit IP across launches while the lease is valid.")

    ly = k.section(bx, fy + 196, "Lease")
    b.rect(bx, ly, 720, 250, T["surface"], r=8, stroke=T["line"])
    k.chip(bx + 16, ly + 16, "Active", "ok")
    rw = text_width("Renew now", 13, 500) + 24
    k.button(bx + 720 - 16 - rw, ly + 12, "Renew now")
    cols = [("Exit IP", "198.51.100.9", True), ("Country", "US", False),
            ("Expires in", "1 h 52 min", False), ("Renewals", "3", False)]
    for i, (lab, val, mono) in enumerate(cols):
        k.item(bx + 16 + i * 170, ly + 66, lab, val, mono)
    k.item(bx + 16, ly + 112, "Upstream", "HTTP geo.iproyal.com:12321", True)
    k.item(bx + 356, ly + 112, "Last fault", "expired")
    b.line(bx + 16, ly + 146, bx + 704, ly + 146, T["line"])
    lease_events(k, bx + 16, ly + 154, [
        ("14:02", "expired", "198.51.100.1 -> 198.51.100.9"),
        ("12:02", "acquired", "-> 198.51.100.1"),
    ])

    b.pin(bx + seg_w + 20, seg_y + 17, 1)
    b.pin(bx + 620, fy + 40, 2)
    b.pin(bx + 300, fy + 136, 3)
    b.pin(bx + 720 - 16 - rw - 18, ly + 28, 4)
    b.pin(bx + 704, ly + 200, 5)
    return y + H


# ---- row 2: the Script source with a failed lease, the Webshare source with no lease ----------


def row_script(b, k, y):
    H = 760
    b.text(GUTTER, y - 16, "TARGET: SCRIPT SOURCE, EVERY RENEWAL FAILED", 12, "#71717a", 700)
    bx, by = editor_shell(b, k, GUTTER, y, H)
    gy = k.section(bx, by, "Proxy")
    k.label(bx, gy + 12, "Source")
    k.segmented(bx, gy + 22, ["Manual", "Provider", "Script"], "Script")
    fy = gy + 72
    k.input(bx, fy, 300, "IPRoyal mobile", "Script", select=True)
    k.input(bx + 316, fy, 150, "GB", "Country", mono=True)
    k.label(bx, fy + 84, "Parameters (JSON)")
    b.rect(bx, fy + 94, 466, 56, T["surface"], r=6, stroke=T["line-strong"])
    k.text(bx + 10, fy + 116, '{ "lifetimeMinutes": 60 }', 13, mono=True)
    k.hint(bx, fy + 168, "Merged over the params of the script meta.")
    ly = k.section(bx, fy + 190, "Lease")
    b.rect(bx, ly, 720, 214, T["surface"], r=8, stroke=T["line"])
    k.chip(bx + 16, ly + 16, "Failed", "danger")
    rw = text_width("Renew now", 13, 500) + 24
    k.button(bx + 720 - 16 - rw, ly + 12, "Renew now")
    k.text(bx + 16, ly + 70, "Every renewal failed. The browser gets 502 until a renewal works.", 14, T["danger"])
    k.item(bx + 16, ly + 96, "Last fault", "auth_rejected")
    k.item(bx + 186, ly + 96, "Renewals", "7")
    lease_events(k, bx + 16, ly + 130, [("09:41", "auth_rejected", "203.0.113.160 -> none")])
    b.pin(bx + 106, ly + 26, 6)

    H2 = 620
    b.text(COL2, y - 16, "TARGET: WEBSHARE SOURCE, NO LEASE YET", 12, "#71717a", 700)
    cx, cy = editor_shell(b, k, COL2, y, H2)
    gy = k.section(cx, cy, "Proxy")
    k.label(cx, gy + 12, "Source")
    k.segmented(cx, gy + 22, ["Manual", "Provider", "Script"], "Provider")
    fy = gy + 72
    k.input(cx, fy, 300, "Webshare", "Provider", select=True)
    k.input(cx + 316, fy, 150, "DE", "Country", mono=True)
    k.hint(cx, fy + 72, "Reads the secret webshare.apiKey. Webshare addresses do not expire.")
    ly = k.section(cx, fy + 100, "Lease")
    b.rect(cx, ly, 720, 92, T["sunken"], r=8)
    k.text(cx + 16, ly + 34, "No lease yet", 14, T["ink"], 600)
    k.text(cx + 16, ly + 58, "Launch the profile or press Renew now to acquire one.", 14, T["ink-2"])
    rw = text_width("Renew now", 13, 500) + 24
    k.button(cx + 720 - 16 - rw, ly + 30, "Renew now")
    b.pin(cx + 486, fy + 36, 7)
    b.pin(cx + 160, ly + 30, 8)
    return y + H


# ---- row 3: the Proxy scripts screen and its secrets -----------------------------------------


CODE = [
    "var meta = {",
    '  name: "IPRoyal mobile",',
    '  upstreamHosts: ["geo.iproyal.com"],',
    '  secrets: ["iproyal.username", "iproyal.password"],',
    '  params: { country: "us", lifetimeMinutes: 120 }',
    "};",
    "",
    "function acquire(ctx, request) {",
    "  var country = (request.country || ctx.params.country);",
    "  return { type: \"HTTP\", host: \"geo.iproyal.com\", port: 12321,",
    '    username: ctx.secret("iproyal.username"), ... };',
    "}",
]


def script_list(b, k, x, y, selected):
    rows = [("IPRoyal mobile", "geo.iproyal.com", "2 secrets"), ("Office split", "Plain PAC", "")]
    for name, hosts, secrets in rows:
        on = name == selected
        b.rect(x, y, 250, 64, T["accent-wash"] if on else T["surface"], r=8,
               stroke=T["accent"] if on else T["line"])
        k.text(x + 14, y + 26, name, 14, T["ink"], 600)
        k.text(x + 14, y + 48, hosts, 12, T["ink-2"], mono=hosts != "Plain PAC")
        if secrets:
            k.text(x + 236, y + 48, secrets, 12, T["ink-3"], anchor="end")
        y += 72
    return y


def row_scripts(b, k, y):
    H = 1000
    b.text(GUTTER, y - 16, "TARGET: PROXY SCRIPTS, EDIT AND TEST", 12, "#71717a", 700)
    top = frame(b, k, GUTTER, y, H, "Proxy scripts")
    x0 = GUTTER + 32
    k.text(x0, top + 44, "Proxy scripts", 22, T["ink"], 600)
    k.text(x0, top + 68, "PAC files with acquire and renew hooks. A profile picks one as its source.", 14, T["ink-2"])
    nw = text_width("New script", 13, 500) + 24
    k.button(GUTTER + FW - 32 - nw, top + 28, "New script", "primary")
    ly = top + 100
    script_list(b, k, x0, ly, "IPRoyal mobile")

    ex = x0 + 274
    ew = FW - 32 - (ex - GUTTER)
    k.input(ex, ly, 320, "IPRoyal mobile", "Name")
    k.label(ex, ly + 70, "Source")
    cy = ly + 80
    b.rect(ex, cy, ew, 244, T["sunken"], r=6, stroke=T["line-strong"])
    for i, row in enumerate(CODE):
        b.spans(ex + 12, cy + 22 + i * 18.5, [(row, 400, T["ink"])], 12.5, font=MONO)
    my = cy + 262
    k.text(ex, my, "Hosts", 12, T["ink-3"])
    k.text(ex + 60, my, "geo.iproyal.com", 13, T["ink"], mono=True)
    k.text(ex, my + 24, "Secrets", 12, T["ink-3"])
    k.text(ex + 60, my + 24, "iproyal.username, iproyal.password", 13, T["ink"], mono=True)
    by = my + 44
    sw = k.button(ex, by, "Save", "primary")
    k.button(ex + sw + 8, by, "Delete", "danger")

    ty = k.section(ex, by + 56, "Test")
    k.input(ex, ty, 120, "US", "Country", mono=True)
    k.switch(ex + 140, ty + 26, True)
    k.text(ex + 184, ty + 40, "Run the proxy check", 14)
    k.button(ex + 360, ty + 20, "Test")
    ry = ty + 70
    b.rect(ex, ry, ew, 222, T["surface"], r=8, stroke=T["line"])
    k.chip(ex + 16, ry + 16, "Lease acquired", "ok")
    k.item(ex + 16, ry + 62, "Lease", "HTTP geo.iproyal.com:12321", True)
    k.item(ex + 300, ry + 62, "Country", "US")
    k.item(ex + 420, ry + 62, "Expires", "16:02")
    k.item(ex + 16, ry + 110, "Route for example.com", "PROXY UPSTREAM", True)
    k.item(ex + 300, ry + 110, "Exit IP", "198.51.100.9", True)
    k.item(ex + 420, ry + 110, "DNS and WebRTC", "through the proxy", tone="accent-ink")
    k.text(ex + 16, ry + 160, "Logs", 12, T["ink-3"])
    k.text(ex + 16, ry + 180, "acquire country us", 12.5, T["ink-2"], mono=True)
    k.text(ex + 16, ry + 199, "session for [secret]", 12.5, T["ink-2"], mono=True)

    b.pin(x0 + 236, ly + 22, 9)
    b.pin(ex + ew - 14, cy + 20, 10)
    b.pin(ex + 380, my - 4, 11)
    b.pin(ex + ew - 14, ry + 26, 12)
    return y + H


def row_secrets(b, k, y):
    H = 1000
    b.text(COL2, y - 16, "TARGET: SECRETS, A SAVE ERROR AND THE HELP ENTRY", 12, "#71717a", 700)
    top = frame(b, k, COL2, y, H, "Proxy scripts")
    x0 = COL2 + 32
    k.text(x0, top + 44, "Proxy scripts", 22, T["ink"], 600)
    ly = top + 100
    script_list(b, k, x0, ly, "Office split")
    ex = x0 + 274
    ew = FW - 32 - (ex - COL2)
    k.banner(ex, ly, ew, "SyntaxError: unexpected token '}' at line 3. The script was not saved.", "danger")
    k.input(ex, ly + 52, 320, "Office split", "Name")
    b.rect(ex, ly + 132, ew, 76, T["sunken"], r=6, stroke=T["danger"])
    k.text(ex + 12, ly + 154, "function FindProxyForURL(url, host) {", 12.5, mono=True)
    for i, row in enumerate(['  if (dnsDomainIs(host, ".corp")) return "DIRECT";', "  }}"]):
        b.spans(ex + 12, ly + 172 + i * 18, [(row, 400, T["ink"])], 12.5, font=MONO)

    sy = k.section(ex, ly + 236, "Secrets")
    k.hint(ex, sy + 2, "Write-only. A stored value never comes back to this screen.")
    sy += 20
    rows = [("iproyal.username", True), ("iproyal.password", True), ("webshare.apiKey", False)]
    for name, is_set in rows:
        b.rect(ex, sy, ew, 52, T["surface"], r=8, stroke=T["line"])
        k.text(ex + 14, sy + 31, name, 13, T["ink"], mono=True)
        k.chip(ex + 190, sy + 16, "set" if is_set else "empty", "ok" if is_set else "neutral")
        k.input(ex + 270, sy + 10, 180, "New value", faint=True)
        w = k.button(ex + 462, sy + 10, "Save")
        if is_set:
            k.button(ex + 462 + w + 8, sy + 10, "Clear")
        sy += 60

    hy = k.section(ex, sy + 16, "Help")
    b.rect(ex, hy, ew, 128, T["sunken"], r=8)
    k.text(ex + 16, hy + 28, "Proxy scripts", 14, T["ink"], 600)
    lines = [
        "A script is a PAC file. FindProxyForURL routes each request.",
        "acquire(ctx, request) returns a lease. renew(ctx, lease, fault) replaces it.",
        "ctx.secret reads a secret that meta.secrets lists.",
    ]
    for i, line in enumerate(lines):
        k.text(ex + 16, hy + 52 + i * 20, line, 13, T["ink-2"], max_w=ew - 32)
    k.text(ex + 16, hy + 114, "docs/proxy-scripts.md", 13, T["accent-ink"], mono=True)

    b.pin(ex + ew - 14, ly + 20, 13)
    b.pin(ex + 254, sy - 3 * 60 + 26, 14)
    b.pin(ex + 220, hy + 110, 15)
    return y + H


def main():
    rows_y = [128, 128 + 900 + 72, 128 + 900 + 72 + 760 + 72]
    legend_y = rows_y[2] + 1000 + 40
    b = Board(BOARD_W, legend_y + 3 * 86 + 40)
    for weight, name in (("400", "400"), ("500", "500"), ("600", "600")):
        b.embed_font("IBM Plex Sans", FONTS / f"ibm-plex-sans-latin-{name}.woff2", weight)
    b.embed_font("IBM Plex Mono", FONTS / "ibm-plex-mono-latin-400.woff2", "400")
    k = Kit(b)
    b.title("Programmable proxy: the proxy source, the lease and the Proxy scripts screen",
            "Today is the shipped proxy group. Each target frame is one state of R3.")
    row_provider(b, k, rows_y[0])
    row_script(b, k, rows_y[1])
    row_scripts(b, k, rows_y[2])
    row_secrets(b, k, rows_y[2])
    b.legend(GUTTER, legend_y, [
        (1, "Source selector", "Manual keeps today's form. Provider and Script take a source.", "R3"),
        (2, "Provider fields", "Provider, country, and the lifetime for IPRoyal mobile.", "R3"),
        (3, "Launch policy", "Reuse the stored lease or acquire a fresh one at launch.", "D3"),
        (4, "Renew now", "POST /proxy/renew. The running relay switches to the new lease.", "R3"),
        (5, "Lease events", "Time, fault and the exit change, newest first.", "D3"),
        (6, "Fail closed", "After the last failed attempt the lease shows Failed.", "D4"),
        (7, "Webshare", "No lifetime field: a Webshare address has no expiry.", "D6"),
        (8, "No lease yet", "The lease route answers 404 until a launch or a renew.", "R3"),
        (9, "Script list", "Name, upstream hosts and the number of secrets.", "R3"),
        (10, "Editor", "The source as text. Save parses it and stores the meta.", "D7"),
        (11, "Hosts and secrets", "Read from meta. The guard allows only these.", "D9"),
        (12, "Test result", "Lease without credentials, the route, the logs and the check.", "R3"),
        (13, "Save error", "A 422 shows its message and keeps the text.", "R3"),
        (14, "Secrets", "Set or empty only. A new value is written, never read back.", "D10"),
        (15, "Help entry", "Names docs/proxy-scripts.md and the hooks.", "R4"),
    ], BOARD_W - 2 * GUTTER, cols=5)
    b.save(OUT)
    print("saved", OUT)
    if "--render" in sys.argv:
        scratch = Path(os.environ.get("SCRATCH", "/tmp"))
        png = scratch / "proxy-board.png"
        render(OUT, png, b.w, b.h)
        print("rendered", png)


if __name__ == "__main__":
    main()
