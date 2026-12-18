"""C2: browserleaks DNS. No resolver is a host address or in the host network, and a resolver
country other than the exit country is warn (spec 2.4, R2)."""

from __future__ import annotations

from leak_test.checks.fp_page import poll
from leak_test.checks.net_addr import host_set, parse, same_host_network
from leak_test.model import Check, Context, PageLike, Reading, Row, broken, row

ID = "C2"
URL = "https://browserleaks.com/dns"
# The test resolves 50 names. It ends when #dns-test drops the load-td class.
TIMEOUT_S = 45.0

READ_JS = """(() => {
  const test = document.getElementById("dns-test");
  const servers = [...document.querySelectorAll("#dns-list tr")].map((tr) => {
    const td = tr.querySelectorAll("td");
    const flag = tr.querySelector("img.flag-icon");
    return {
      ip: td[0] ? td[0].innerText.trim() : null,
      country: flag ? flag.alt : null,
      isp: td[1] ? td[1].innerText.trim() : null,
      location: td[2] ? td[2].innerText.trim() : null,
    };
  });
  const loading = !test || test.classList.contains("load-td");
  return { summary: test ? test.innerText.trim() : null, servers, done: !loading };
})()"""


def collect(page: PageLike, ctx: Context) -> Reading | None:
    return poll(page, READ_JS, None, _ready, TIMEOUT_S)


def _ready(value: Reading) -> bool:
    return bool(value.get("done") and str(value.get("summary") or "").startswith("Found"))


def judge(reading: Reading | None, ctx: Context) -> list[Row]:
    servers = [s for s in (reading or {}).get("servers") or [] if parse(s.get("ip") or "")]
    if not servers:
        return [broken(ID, "DNS resolvers", "the rows of #dns-list")]
    rows = [_network_row(servers, ctx)]
    return rows + [_country_row(server, ctx) for server in servers]


def _network_row(servers: list[dict], ctx: Context) -> Row:
    own = host_set(ctx.host)
    hits = []
    for server in servers:
        address = parse(server["ip"])
        if address in own or (address is not None and same_host_network(address, ctx.host)):
            hits.append(server["ip"])
    observed = hits or [s["ip"] for s in servers]
    verdict = "fail" if hits else "pass"
    note = "resolver in the host network" if hits else ""
    return row(ID, "resolver outside the host network", "no host resolver", observed, verdict, note)


def _country_row(server: dict, ctx: Context) -> Row:
    signal = f"resolver {server['ip']} country"
    want, got = ctx.exit.country, server.get("country")
    if not want or not got:
        return row(ID, signal, want, got or "page gives no country", "info")
    verdict = "pass" if got.upper() == want.upper() else "warn"
    return row(ID, signal, want, got, verdict, note=server.get("isp") or "")


CHECK = Check(id=ID, name="browserleaks DNS", group="net", url=URL, collect=collect, judge=judge)
