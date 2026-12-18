"""The board of the proxy exit gate spec (2026-11-20-proxy-exit-gate.md, 2.9, R2).

It reuses the kit of the programmable proxy board, so both boards draw the same app.
Run: python3 docs/specs/assets/2026-11-20-proxy-exit-gate/2026-11-20-proxy-exit-gate-boards.py [--render]
--render writes a PNG to $SCRATCH for the visual check. It needs google-chrome on PATH.
"""

from __future__ import annotations

import importlib.util
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
sys.path.insert(0, str(ROOT / ".claude/skills/lw-spec-mockup"))

from boards import GUTTER, Board, render, text_width  # noqa: E402

_KIT_PATH = ROOT / "docs/specs/assets/2026-11-19-programmable-proxy/2026-11-19-programmable-proxy-boards.py"
_spec = importlib.util.spec_from_file_location("proxy_board_kit", _KIT_PATH)
kit = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(kit)

T, FW, COL2, BOARD_W, MONO, FONTS = kit.T, kit.FW, kit.COL2, kit.BOARD_W, kit.MONO, kit.FONTS
OUT = HERE / "exit-gate-board.svg"
TODAY_H = 650
BODY_W = 720
HEAD = "#71717a"


class GateKit(kit.Kit):
    def checkbox(self, x, y, label, on):
        self.b.rect(x, y, 16, 16, T["accent"] if on else T["surface"], r=4,
                    stroke=T["accent"] if on else T["line-strong"])
        if on:
            self.b.path(f"M{x+4} {y+8.5} L{x+7} {y+11.5} L{x+12} {y+5}", stroke=T["on-accent"], sw=2)
        self.text(x + 24, y + 13, label, 14)
        return text_width(label, 14) + 48

    def checks(self, x, y, items):
        for label, on in items:
            x += self.checkbox(x, y, label, on)


def gate_group(b, k, x, y, intel, hint, pin, on=True):
    """The Reputation gate group of the Proxy section. Gives the y under it."""
    gy = k.section(x, y, "Reputation gate")
    k.switch(x, gy, on)
    k.text(x + 48, gy + 15, "Check each new exit before use", 14)
    k.hint(x, gy + 42, hint, max_w=BODY_W)
    if pin:
        b.pin(x + text_width("Reputation gate", 16, 600) + 24, y + 12, pin)
    if not on:
        return gy + 60
    k.label(x, gy + 74, "Probes")
    k.checks(x, gy + 86, [("IPv4 only", True), ("IP intel", True), ("Google search", True),
                          ("Microsoft login", True)])
    k.label(x, gy + 130, "Reject exits flagged as")
    k.checks(x, gy + 142, intel)
    return gy + 170


def lease_box(b, k, x, y, chip, exit_ip, renewals, fault, gate, events):
    """The lease panel with the Gate line. gate is (tone, head, detail lines). Gives the y of
    the Gate line and of each event row."""
    at = len(b.parts)
    k.chip(x + 16, y + 16, *chip)
    rw = text_width("Renew now", 13, 500) + 24
    k.button(x + BODY_W - 16 - rw, y + 12, "Renew now")
    for i, (lab, val, mono) in enumerate([("Exit IP", exit_ip, True), ("Country", "US", False),
                                         ("Expires in", "23 h 58 min", False), ("Renewals", renewals, False)]):
        k.item(x + 16 + i * 170, y + 66, lab, val, mono)
    tone, head, lines = gate
    k.text(x + 16, y + 112, "Gate", 12, T["ink-3"])
    k.chip(x + 16, y + 120, head, tone)
    for i, line in enumerate(lines):
        k.text(x + 16 + text_width(head, 12, 500) + 40, y + 134 + i * 20, line, 13,
               T["danger"] if tone == "danger" else T["ink-2"], mono=tone == "danger")
    gy = y + 150 + max(1, len(lines)) * 20
    k.item(x + 16, gy, "Upstream", "HTTP geo.iproyal.com:12321", True)
    k.item(x + 356, gy, "Last fault", fault)
    b.line(x + 16, gy + 36, x + BODY_W - 16, gy + 36, T["line"])
    ey = gy + 44
    k.label(x + 16, ey + 12, "Last events")
    ey += 24
    rows = []
    for when, name, change, note in events:
        rows.append(ey)
        routine = name in ("acquired", "reused", "expired", "manual")
        k.text(x + 16, ey + 14, when, 13, T["ink-3"], mono=True)
        k.chip(x + 76, ey + 1, name, "neutral" if routine else "danger")
        k.text(x + 206, ey + 14, change, 13, T["ink-2"], mono=True)
        if note:
            k.text(x + 206, ey + 34, note, 13, T["ink-3"], max_w=BODY_W - 222)
            ey += 20
        ey += 28
    b.rect(x, y, BODY_W, ey + 8 - y, T["surface"], r=8, stroke=T["line"])
    b.parts.insert(at, b.parts.pop())
    return y + 112, rows


def source_head(b, k, x, y, source, select_label, select_value, country):
    gy = k.section(x, y, "Proxy")
    k.label(x, gy + 12, "Source")
    k.segmented(x, gy + 22, ["Manual", "Provider", "Script"], source)
    fy = gy + 72
    k.input(x, fy, 300, select_value, select_label, select=True)
    k.input(x + 316, fy, 150, country, "Country", mono=True, faint=country == "Any")
    return fy


# ---- row 1: Today, and the script source with a gate that passed after a silent change -----


def row_script_source(b, k, y):
    b.text(GUTTER, y - 16, "TODAY: PROFILE EDITOR, PROXY", 12, HEAD, 700)
    kit.today_gap(b, GUTTER, y, FW, TODAY_H)
    ty = y + TODAY_H + 72
    b.text(GUTTER, ty - 16, "TODAY: PROXY SCRIPTS", 12, HEAD, 700)
    kit.today_gap(b, GUTTER, ty, FW, TODAY_H)

    H = 1050
    b.text(COL2, y - 16, "TARGET: SCRIPT SOURCE, THE GATE PASSED AFTER A CHANGED EXIT", 12, HEAD, 700)
    bx, by = kit.editor_shell(b, k, COL2, y, H)
    fy = source_head(b, k, bx, by, "Script", "Script", "IPRoyal sticky, gated", "US")
    k.hint(bx, fy + 72, "Built-in. Reads the secrets iproyal.username and iproyal.password.")
    k.label(bx, fy + 106, "On launch")
    k.segmented(bx, fy + 116, ["Reuse the lease", "Fresh lease"], "Reuse the lease")
    hint = "Starts from the meta.gate of the script. A change here overrides it."
    gate_y = gate_group(b, k, bx, fy + 170, [("VPN", True), ("Proxy", True), ("Tor", True),
                                              ("Hosting", True), ("Datacenter", True)], hint, 1)
    ly = k.section(bx, gate_y + 20, "Lease")
    gate_line, rows = lease_box(b, k, bx, ly, ("Active", "ok"), "198.51.100.40", "2", "reputation",
                             ("ok", "passed", ["at 14:02, all four probes"]), [
        ("14:02", "reputation", "203.0.113.17 -> 198.51.100.40", "google: 302 to /sorry/index"),
        ("14:02", "exit_changed", "198.51.100.9 -> 203.0.113.17", None),
        ("09:15", "acquired", "none -> 198.51.100.9", None),
    ])
    b.pin(bx + text_width(hint, 12) + 20, fy + 170 + 36 + 38, 2)
    b.pin(bx + 470, gate_y - 30, 3)
    b.pin(bx + 260 + text_width("at 14:02, all four probes", 13), gate_line + 18, 4)
    b.pin(bx + BODY_W - 28, rows[0] + 10, 5)
    b.pin(bx + BODY_W - 28, rows[1] + 10, 6)
    return y + 2 * TODAY_H + 72


# ---- row 2: a Webshare provider that fails the gate, and a built-in script --------------------


def row_provider_failed(b, k, y):
    H = 940
    b.text(GUTTER, y - 16, "TARGET: PROVIDER SOURCE, EVERY ATTEMPT FAILED THE GATE", 12, HEAD, 700)
    bx, by = kit.editor_shell(b, k, GUTTER, y, H)
    fy = source_head(b, k, bx, by, "Provider", "Provider", "Webshare", "DE")
    k.hint(bx, fy + 72, "Reads the secret webshare.apiKey. Webshare addresses do not expire.")
    gate_y = gate_group(b, k, bx, fy + 100, [("VPN", True), ("Proxy", True), ("Tor", True),
                                              ("Hosting", False), ("Datacenter", False)],
                        "A Webshare datacenter plan needs Hosting and Datacenter off.", None)
    ly = k.section(bx, gate_y + 20, "Lease")
    b.rect(bx, ly, BODY_W, 300, T["surface"], r=8, stroke=T["line"])
    k.chip(bx + 16, ly + 16, "Failed", "danger")
    rw = text_width("Renew now", 13, 500) + 24
    k.button(bx + BODY_W - 16 - rw, ly + 12, "Renew now")
    k.text(bx + 16, ly + 70, "Every renewal failed. The browser gets 502 until a renewal works.", 14, T["danger"])
    k.text(bx + 16, ly + 100, "Gate", 12, T["ink-3"])
    k.chip(bx + 16, ly + 108, "failed", "danger")
    k.text(bx + 84, ly + 122, "google: 429", 13, T["danger"], mono=True)
    k.text(bx + 84, ly + 142, "microsoft: timeout after 10 s", 13, T["danger"], mono=True)
    k.item(bx + 16, ly + 166, "Last fault", "reputation")
    k.item(bx + 186, ly + 166, "Renewals", "6")
    b.line(bx + 16, ly + 202, bx + BODY_W - 16, ly + 202, T["line"])
    k.label(bx + 16, ly + 222, "Last events")
    k.text(bx + 16, ly + 252, "10:31", 13, T["ink-3"], mono=True)
    k.chip(bx + 76, ly + 239, "acquire_failed", "danger")
    k.text(bx + 206, ly + 252, "none -> none", 13, T["ink-2"], mono=True)
    k.text(bx + 206, ly + 272, "6 attempts. Last: google: 429; microsoft: timeout", 13, T["ink-3"])
    b.pin(bx + 470, gate_y - 30, 7)
    b.pin(bx + 300, ly + 118, 8)
    return y + H


SOURCE = [
    "var meta = {",
    '  name: "IPRoyal sticky, gated",',
    '  upstreamHosts: ["geo.iproyal.com"],',
    '  secrets: ["iproyal.username", "iproyal.password"],',
    '  params: { country: "us", lifetimeMinutes: 1440 },',
    "  gate: {",
    '    probes: ["ipv4", "intel", "google", "microsoft"],',
    '    intel: { reject: ["vpn", "proxy", "tor", "hosting", "datacenter"] }',
    "  }",
    "};",
]

SOURCE_USER = [
    "var meta = {",
    '  name: "IPRoyal sticky",',
    '  upstreamHosts: ["geo.iproyal.com"],',
    '  secrets: ["iproyal.username", "iproyal.password"],',
    '  params: { country: "us", lifetimeMinutes: 1440 }',
    "};",
    "",
    "function acquire(ctx, request) {",
    "  var country = (request.country || ctx.params.country).toLowerCase();",
    "  var minutes = ctx.params.lifetimeMinutes;",
]

SCRIPTS = [
    ("IPRoyal sticky, gated", "geo.iproyal.com", True),
    ("DataImpulse sticky, gated", "gw.dataimpulse.com", True),
    ("IPRoyal sticky", "geo.iproyal.com", False),
]


def script_list(b, k, x, y, selected):
    for name, host, builtin in SCRIPTS:
        on = name == selected
        b.rect(x, y, 250, 64, T["accent-wash"] if on else T["surface"], r=8,
               stroke=T["accent"] if on else T["line"])
        k.text(x + 14, y + 26, name, 14, T["ink"], 600, max_w=222)
        k.text(x + 14, y + 48, host, 12, T["ink-2"], mono=True)
        if builtin:
            k.chip(x + 250 - 14 - (text_width("Built-in", 12, 500) + 26), y + 36, "Built-in")
        else:
            k.text(x + 236, y + 48, "2 secrets", 12, T["ink-3"], anchor="end")
        y += 72


def scripts_frame(b, k, x, y, H, selected, builtin):
    top = kit.frame(b, k, x, y, H, "Proxy scripts")
    x0 = x + 32
    k.text(x0, top + 44, "Proxy scripts", 22, T["ink"], 600)
    k.text(x0, top + 68, "PAC files with acquire and renew hooks. A profile picks one as its proxy source.",
           14, T["ink-2"])
    nw = text_width("New script", 13, 500) + 24
    k.button(x + FW - 32 - nw, top + 28, "New script", "primary")
    ly = top + 100
    script_list(b, k, x0, ly, selected)
    ex = x0 + 274
    ew = FW - 32 - (ex - x)
    if builtin:
        b.rect(ex, ly, ew, 40, T["sunken"], r=8)
        k.chip(ex + 12, ly + 10, "Built-in")
        k.text(ex + 100, ly + 25, "Read-only. Duplicate it to change it.", 13, T["ink-2"], 500)
        fy = ly + 56
    else:
        fy = ly
    k.label(ex, fy + 12, "Name")
    b.rect(ex, fy + 20, 320, 32, T["sunken"] if builtin else T["surface"], r=6, stroke=T["line-strong"])
    k.text(ex + 10, fy + 41, selected, 14, T["ink-2"] if builtin else T["ink"])
    k.label(ex, fy + 82, "Source")
    cy = fy + 92
    b.rect(ex, cy, ew, 206, T["sunken"], r=6, stroke=T["line-strong"])
    for i, row in enumerate(SOURCE if builtin else SOURCE_USER):
        b.spans(ex + 12, cy + 22 + i * 18.5, [(row, 400, T["ink-2"] if builtin else T["ink"])], 12.5, font=MONO)
    my = cy + 230
    for i, (lab, val) in enumerate([("Hosts", "geo.iproyal.com"),
                                    ("Secrets", "iproyal.username, iproyal.password"),
                                    ("Gate", "ipv4, intel, google, microsoft" if builtin else "none")]):
        k.text(ex, my + i * 24, lab, 12, T["ink-3"])
        k.text(ex + 60, my + i * 24, val, 13, T["ink"], mono=True)
    by = my + 82
    if builtin:
        end = ex + k.button(ex, by, "Duplicate", "primary")
    else:
        sw = k.button(ex, by, "Save", "primary")
        dw = k.button(ex + sw + 8, by, "Duplicate")
        end = ex + sw + dw + 16 + k.button(ex + sw + dw + 16, by, "Delete", "danger")
    return ex, ew, ly, fy, by, end


def row_builtin(b, k, y):
    H = 840
    b.text(COL2, y - 16, "TARGET: PROXY SCRIPTS, A BUILT-IN OPENS READ-ONLY", 12, HEAD, 700)
    ex, ew, ly, fy, by, end = scripts_frame(b, k, COL2, y, H, "IPRoyal sticky, gated", True)
    ty = k.section(ex, by + 56, "Test")
    k.input(ex, ty, 120, "US", "Country", mono=True)
    k.switch(ex + 140, ty + 26, True)
    k.text(ex + 184, ty + 40, "Run the proxy check and the gate", 14)
    k.button(ex + 184 + text_width("Run the proxy check and the gate", 14) + 20, ty + 20, "Test")
    b.pin(COL2 + 32 + 262, ly + 72 + 32, 9)
    b.pin(ex + ew - 14, ly + 20, 10)
    b.pin(ex + 360, fy + 36, 11)
    b.pin(end + 20, by + 16, 12)


def row_user_script(b, k, y):
    H = 620
    b.text(GUTTER, y - 16, "TARGET: PROXY SCRIPTS, A USER SCRIPT", 12, HEAD, 700)
    ex, ew, ly, fy, by, end = scripts_frame(b, k, GUTTER, y, H, "IPRoyal sticky", False)
    b.pin(end + 20, by + 16, 13)
    return y + H


def row_gate_off(b, k, y):
    H = 470
    b.text(COL2, y - 16, "TARGET: PROVIDER SOURCE, GATE OFF", 12, HEAD, 700)
    bx, by = kit.editor_shell(b, k, COL2, y, H)
    fy = source_head(b, k, bx, by, "Provider", "Provider", "IPRoyal mobile", "US")
    k.hint(bx, fy + 72, "Reads the secrets iproyal.username and iproyal.password. Set them in Proxy scripts.")
    gate_group(b, k, bx, fy + 100, [], "Off: the lease check reads the exit IP and the country only.", 14,
               on=False)
    return y + H


def main():
    r1 = 128
    r2 = r1 + 2 * TODAY_H + 72 + 96
    r3 = r2 + 940 + 96
    legend_y = r3 + 620 + 48
    b = Board(BOARD_W, legend_y + 3 * 86 + 40)
    for name in ("400", "500", "600"):
        b.embed_font("IBM Plex Sans", FONTS / f"ibm-plex-sans-latin-{name}.woff2", name)
    b.embed_font("IBM Plex Mono", FONTS / "ibm-plex-mono-latin-400.woff2", "400")
    k = GateKit(b)
    b.title("Proxy exit gate: the gate result, the built-in scripts and the Reputation gate group",
            "Today is the shipped profile editor and Proxy scripts screen. Each target frame is one state of 2.9.")
    row_script_source(b, k, r1)
    row_provider_failed(b, k, r2)
    row_builtin(b, k, r2)
    row_user_script(b, k, r3)
    row_gate_off(b, k, r3)
    b.legend(GUTTER, legend_y, [
        (1, "Reputation gate", "A new group in the Proxy section for a Provider or Script source.", "A1"),
        (2, "From the script", "A script source starts from meta.gate. A change overrides it.", "A1"),
        (3, "Probes and intel flags", "One check box per probe, and the intel flags that reject.", "D3"),
        (4, "Gate line", "Passed with its time, or the failed probes with their reasons.", "R2"),
        (5, "reputation event", "A failed gate renews. The note names each failed probe.", "D2"),
        (6, "exit_changed event", "A reused lease came back on another exit IP.", "D6"),
        (7, "Datacenter plan", "Hosting and Datacenter off, so a Webshare exit can pass.", "A1"),
        (8, "Fail closed", "Six gated attempts, then acquire_failed with the last reasons.", "D7"),
        (9, "Built-in label", "Each shipped script shows Built-in in the list.", "D5"),
        (10, "Read-only", "A built-in opens read-only, with no Save and no Delete.", "D5"),
        (11, "Locked fields", "The name and the source show, but take no edit.", "D5"),
        (12, "Duplicate", "Copies the script into a user script named \"<name> (copy)\".", "D5"),
        (13, "Duplicate on a user script", "A user script keeps Save and Delete, and gains Duplicate.", "R2"),
        (14, "Gate off", "The switch off hides the probes. No probe request leaves.", "A1"),
    ], BOARD_W - 2 * GUTTER, cols=5)
    b.save(OUT)
    print("saved", OUT)
    if "--render" in sys.argv:
        scratch = Path(os.environ.get("SCRATCH", "/tmp"))
        png = scratch / "exit-gate-board.png"
        render(OUT, png, b.w, b.h)
        print("rendered", png)


if __name__ == "__main__":
    main()
