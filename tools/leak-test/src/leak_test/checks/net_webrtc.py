"""C3: browserleaks WebRTC. No local address and no host address in any candidate, and a public
candidate is the proxy exit (spec 2.4, R2)."""

from __future__ import annotations

from leak_test.checks.fp_page import poll, status_true
from leak_test.checks.net_addr import Address, addresses_in, host_leak_row, is_local, parse
from leak_test.model import Check, Context, PageLike, Reading, Row, broken, row

ID = "C3"
URL = "https://browserleaks.com/webrtc"
TIMEOUT_S = 25.0

# #rtc-leak gets its verdict when ICE gathering ends. The candidates come from the SDP log only,
# because its o= and c= lines hold 127.0.0.1 and 0.0.0.0 on every browser.
READ_JS = """(() => {
  const text = (id) => {
    const el = document.getElementById(id);
    return el ? el.innerText.trim() : null;
  };
  const leak = document.getElementById("rtc-leak");
  const extra = [...document.querySelectorAll("tr.rtc-leak-tr")].map((tr) => tr.innerText.trim());
  const sdp = document.getElementById("rtc-sdp");
  const candidates = (sdp ? sdp.value : "").split(/\\r?\\n/)
    .filter((line) => line.startsWith("a=candidate:")).map((line) => line.slice(2));
  return {
    supported: text("rtc-peerconnection"),
    leak: [text("rtc-leak"), ...extra].filter(Boolean).join(" | ") || null,
    local: text("rtc-local"),
    public: text("rtc-public"),
    candidates,
    done: !!leak && !leak.classList.contains("load-td") && leak.innerText.trim() !== "",
  };
})()"""


def collect(page: PageLike, ctx: Context) -> Reading | None:
    return poll(page, READ_JS, None, lambda v: bool(v.get("done")), TIMEOUT_S)


def judge(reading: Reading | None, ctx: Context) -> list[Row]:
    if not reading or not (reading.get("leak") or reading.get("candidates")):
        return [broken(ID, "WebRTC addresses", "#rtc-leak and the candidates of #rtc-sdp")]
    found = _addresses(reading)
    local = [a for a in found if is_local(a)]
    public = [a for a in found if not is_local(a)]
    rows = [
        row(ID, "local address", "none", [str(a) for a in local] or "none",
            "fail" if local else "pass"),
        host_leak_row(ID, reading, ctx),
        _public_row(public, ctx),
        row(ID, "page leak verdict", "", reading.get("leak"), "info"),
    ]
    if status_true(reading.get("supported")) is False:
        rows.append(row(ID, "RTCPeerConnection", "True", reading.get("supported"), "warn",
                        note="stock Chrome has WebRTC"))
    return rows


def _addresses(reading: Reading) -> list[Address]:
    """The addresses of the page cells and the candidates, raddr included. An mDNS name is no
    address, and 0.0.0.0 means none."""
    values = [reading.get("local"), reading.get("public"), *(reading.get("candidates") or [])]
    return [a for a in addresses_in(values) if not a.is_unspecified]


def _public_row(public: list[Address], ctx: Context) -> Row:
    exit_ip = parse(ctx.exit.ip)
    if not public:
        return row(ID, "public address", ctx.exit.ip, "none", "pass", note="no public candidate")
    others = [str(a) for a in public if a != exit_ip]
    verdict = "fail" if others else "pass"
    return row(ID, "public address", ctx.exit.ip, [str(a) for a in public], verdict)


CHECK = Check(id=ID, name="browserleaks WebRTC", group="net", url=URL, collect=collect, judge=judge)
