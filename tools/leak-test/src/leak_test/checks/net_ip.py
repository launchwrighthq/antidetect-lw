"""C1: browserleaks IP. The IP is the proxy exit, no host address shows, and the User-Agent and
Accept-Language headers equal the config (spec 2.4, R2)."""

from __future__ import annotations

from leak_test.checks.fp_page import poll
from leak_test.checks.net_addr import host_hits, host_leak_row, parse, same_address
from leak_test.checks.net_headers import accept_language_row, header, user_agent_row
from leak_test.model import Check, Context, PageLike, Reading, Row, broken, row

ID = "C1"
URL = "https://browserleaks.com/ip"

# The IPv6 test and the WebRTC row fill in after the load. "n/a" is a final value.
READ_JS = """(() => {
  const text = (sel) => {
    const el = document.querySelector(sel);
    if (!el || el.querySelector(".load-div")) return null;
    return el.innerText.trim() || null;
  };
  const v4 = document.getElementById("client-ipv4");
  const headers = {};
  document.querySelectorAll("#headers tr").forEach((tr) => {
    const td = tr.querySelectorAll("td");
    if (td.length === 2) headers[td[0].innerText.trim()] = td[1].innerText.trim();
  });
  return {
    ipv4: v4 ? v4.dataset.ip || null : null,
    country: v4 ? v4.dataset.iso_code || null : null,
    ipv6: text("#client-ipv6"),
    rtcLocal: text("#rtc-local"),
    rtcPublic: text("#rtc-public"),
    headers,
  };
})()"""


def collect(page: PageLike, ctx: Context) -> Reading | None:
    return poll(page, READ_JS, None, _ready)


def _ready(value: Reading) -> bool:
    return bool(value.get("ipv4") and value.get("ipv6") and value.get("headers"))


def judge(reading: Reading | None, ctx: Context) -> list[Row]:
    if not reading or not (reading.get("ipv4") or reading.get("ipv6")):
        return [broken(ID, "public IP", "#client-ipv4 data-ip and #client-ipv6")]
    headers = reading.get("headers") or {}
    rows = [_ip_row(reading, ctx), _ipv6_row(reading.get("ipv6"), ctx),
            host_leak_row(ID, reading, ctx), _country_row(reading.get("country"), ctx)]
    if not headers:
        return [*rows, broken(ID, "HTTP headers", "the #headers table")]
    rows.append(user_agent_row(ID, "User-Agent header", header(headers, "User-Agent"), ctx.config))
    rows.append(accept_language_row(ID, header(headers, "Accept-Language"), ctx.config))
    return rows


def _ip_row(reading: Reading, ctx: Context) -> Row:
    """The page shows the exit in the IPv4 cell, or in the IPv6 cell for an IPv6 exit."""
    shown = [a for a in (reading.get("ipv4"), reading.get("ipv6")) if parse(a or "")]
    verdict = "pass" if any(same_address(a, ctx.exit.ip) for a in shown) else "fail"
    return row(ID, "public IP", ctx.exit.ip, shown or "none", verdict)


def _ipv6_row(ipv6: str | None, ctx: Context) -> Row:
    address = parse(ipv6 or "")
    if address is None:
        return row(ID, "IPv6 address", "none or the exit", ipv6 or "none", "pass")
    if same_address(ipv6, ctx.exit.ip):
        return row(ID, "IPv6 address", ctx.exit.ip, ipv6, "pass")
    if host_hits(ipv6, ctx.host):
        return row(ID, "IPv6 address", "none or the exit", ipv6, "fail", note="host IPv6 address")
    note = "an IPv6 exit that the proxy check did not report"
    return row(ID, "IPv6 address", "none or the exit", ipv6, "warn", note=note)


def _country_row(country: str | None, ctx: Context) -> Row:
    want = ctx.exit.country
    if not want or not country:
        return row(ID, "IP country", want, country, "info")
    verdict = "pass" if country.upper() == want.upper() else "warn"
    return row(ID, "IP country", want, country, verdict)


CHECK = Check(id=ID, name="browserleaks IP", group="net", url=URL, collect=collect, judge=judge)
