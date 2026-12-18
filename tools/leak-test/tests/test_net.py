"""Judges and collectors of check group net (spec 2.4 C1 to C6, 3.3, R2)."""

from __future__ import annotations

import copy
from typing import Any

import pytest
from antidetect_client_python import NavigationFailed

from leak_test.checks import net, net_dns, net_filters, net_hints, net_ip, net_tls, net_webrtc
from leak_test.model import Context, Exit, Host, Row

EXIT_IP = "203.0.113.7"
HOST_V4 = "198.51.100.20"
HOST_V6 = "2001:db8:1:2::5"
LAN = "192.168.1.23"  # publish-audit: allow LAN range that net_addr classifies
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) "
      "Chrome/149.0.0.0 Safari/537.36")  # publish-audit: allow version string
BRANDS = [{"brand": "Google Chrome", "version": "149"}, {"brand": "Chromium", "version": "149"},
          {"brand": "Not)A;Brand", "version": "24"}]
FULL = [{"brand": "Google Chrome", "version": "149.0.7827.196"},
        {"brand": "Chromium", "version": "149.0.7827.196"},
        {"brand": "Not)A;Brand", "version": "24.0.0.0"}]  # publish-audit: allow version string
CONFIG: dict[str, Any] = {
    "chromeVersion": "149.0.7827.196",
    "navigator": {
        "userAgent": UA,
        "languages": ["de-DE", "de", "en-US"],
        "deviceMemory": 8,
        "userAgentData": {
            "brands": BRANDS, "fullVersionList": FULL, "mobile": False, "model": "",
            "platform": "Windows", "platformVersion": "15.0.0", "architecture": "x86",
            "bitness": "64", "wow64": False,
        },
    },
    "screen": {"devicePixelRatio": 1},
}


def ctx(config: dict[str, Any] | None = None, extensions: tuple = ()) -> Context:
    return Context(
        launch="A1", kind="desktop", profile_id="p1", config=config or CONFIG,
        exit=Exit(ip=EXIT_IP, country="DE"),
        host=Host(public_ipv4=HOST_V4, public_ipv6=HOST_V6, local_addrs=(LAN, "127.0.0.1")),
        extensions=extensions,
    )


def verdicts(rows: list[Row]) -> dict[str, str]:
    return {r.signal: r.verdict for r in rows}


def only_broken(rows: list[Row]) -> bool:
    return len(rows) == 1 and rows[0].verdict == "broken"


def test_net_group_holds_c1_to_c6() -> None:
    assert [c.id for c in net.CHECKS] == ["C1", "C2", "C3", "C4", "C5", "C6"]
    assert {c.group for c in net.CHECKS} == {"net"}
    assert net_filters.URL == "https://browserleaks.com/proxy"


# C1 --------------------------------------------------------------------------------------------

def ip_reading(**changes: Any) -> dict[str, Any]:
    reading = {
        "ipv4": EXIT_IP, "country": "DE", "ipv6": "n/a", "rtcLocal": "n/a", "rtcPublic": EXIT_IP,
        "headers": {"User-Agent": UA, "Accept-Language": "de-DE,de;q=0.9,en-US;q=0.8"},
    }
    reading.update(changes)
    return reading


def test_ip_pass() -> None:
    rows = net_ip.judge(ip_reading(), ctx())
    assert set(verdicts(rows).values()) == {"pass"}, rows


def test_ip_other_exit_fails() -> None:
    assert verdicts(net_ip.judge(ip_reading(ipv4="203.0.113.99"), ctx()))["public IP"] == "fail"


def test_ip_headers_mismatch_fails() -> None:
    headers = {"User-Agent": "HeadlessChrome", "Accept-Language": "en-US,en;q=0.9"}
    got = verdicts(net_ip.judge(ip_reading(headers=headers), ctx()))
    assert got["User-Agent header"] == "fail"
    assert got["Accept-Language header"] == "fail"


@pytest.mark.parametrize("changes", [
    {"ipv6": HOST_V6},
    {"rtcLocal": LAN},
    {"headers": {"User-Agent": UA, "X-Forwarded-For": HOST_V4}},
])
def test_ip_host_address_fails(changes: dict[str, Any]) -> None:
    rows = net_ip.judge(ip_reading(**changes), ctx())
    assert verdicts(rows)["host address in the reading"] == "fail"


def test_ip_empty_is_broken() -> None:
    assert only_broken(net_ip.judge(None, ctx()))
    assert only_broken(net_ip.judge({"ipv4": None, "ipv6": None, "headers": {}}, ctx()))


def test_ip_missing_headers_is_broken() -> None:
    got = verdicts(net_ip.judge(ip_reading(headers={}), ctx()))
    assert got["HTTP headers"] == "broken"


# C2 --------------------------------------------------------------------------------------------

def dns_reading(*servers: tuple[str, str]) -> dict[str, Any]:
    rows = [{"ip": ip, "country": cc, "isp": "Example", "location": ""} for ip, cc in servers]
    return {"summary": f"Found {len(rows)} Server", "servers": rows, "done": True}


def test_dns_pass() -> None:
    rows = net_dns.judge(dns_reading(("203.0.113.53", "DE")), ctx())
    assert set(verdicts(rows).values()) == {"pass"}


@pytest.mark.parametrize("resolver", [HOST_V4, "198.51.100.1", "2001:db8:1:ffff::53", LAN])
def test_dns_host_resolver_fails(resolver: str) -> None:
    rows = net_dns.judge(dns_reading((resolver, "DE")), ctx())
    assert verdicts(rows)["resolver outside the host network"] == "fail"


def test_dns_other_country_warns() -> None:
    rows = net_dns.judge(dns_reading(("203.0.113.53", "NL")), ctx())
    assert verdicts(rows)["resolver 203.0.113.53 country"] == "warn"


def test_dns_empty_is_broken() -> None:
    assert only_broken(net_dns.judge(None, ctx()))
    assert only_broken(net_dns.judge({"summary": "", "servers": [], "done": False}, ctx()))


# C3 --------------------------------------------------------------------------------------------

MDNS_NAME = "00000000-0000-4000-8000-000000000001.local"  # publish-audit: allow mDNS name
MDNS = f"candidate:1 1 udp 2113937151 {MDNS_NAME} 48404 typ host"


def rtc_reading(*candidates: str, local: str = "-", public: str = "-") -> dict[str, Any]:
    return {"supported": "✔ True", "leak": "✔ No Leak", "local": local, "public": public,
            "candidates": list(candidates), "done": True}


def test_webrtc_pass_with_exit_candidate() -> None:
    srflx = f"candidate:2 1 udp 1677729535 {EXIT_IP} 50000 typ srflx raddr 0.0.0.0 rport 0"
    rows = net_webrtc.judge(rtc_reading(MDNS, srflx, public=EXIT_IP), ctx())
    assert {v for s, v in verdicts(rows).items() if s != "page leak verdict"} == {"pass"}


def test_webrtc_pass_with_no_candidate() -> None:
    assert verdicts(net_webrtc.judge(rtc_reading(MDNS), ctx()))["public address"] == "pass"


def test_webrtc_local_address_fails() -> None:
    lan_ip = "10.0.0.5"  # publish-audit: allow LAN range that net_webrtc classifies
    lan = f"candidate:3 1 udp 2113937151 {lan_ip} 50001 typ host"
    assert verdicts(net_webrtc.judge(rtc_reading(lan), ctx()))["local address"] == "fail"


def test_webrtc_other_public_fails() -> None:
    srflx = "candidate:2 1 udp 1677729535 203.0.113.99 50000 typ srflx raddr 0.0.0.0 rport 0"
    assert verdicts(net_webrtc.judge(rtc_reading(srflx), ctx()))["public address"] == "fail"


@pytest.mark.parametrize("reading", [
    rtc_reading(public=HOST_V4),
    rtc_reading(f"candidate:4 1 udp 1677729535 {EXIT_IP} 1 typ srflx raddr {LAN} rport 2"),
    rtc_reading(f"candidate:5 1 udp 2113937151 {HOST_V6} 50002 typ host"),
])
def test_webrtc_host_address_fails(reading: dict[str, Any]) -> None:
    rows = net_webrtc.judge(reading, ctx())
    assert verdicts(rows)["host address in the reading"] == "fail"


def test_webrtc_empty_is_broken() -> None:
    assert only_broken(net_webrtc.judge(None, ctx()))
    empty = {"supported": None, "leak": None, "local": None, "public": None, "candidates": []}
    assert only_broken(net_webrtc.judge(empty, ctx()))


# C4 --------------------------------------------------------------------------------------------

REF_149 = net_tls.reference_for(149)


def tls_reading(ja4: str | None = None, peet: dict | None = None) -> dict[str, Any]:
    assert REF_149 is not None
    main = {"ja4": ja4 or REF_149["ja4"], "ja3n": REF_149["ja3n"], "akamai": REF_149["akamai_h2"],
            "akamaiHash": "52d84b11737d980aef856699f885ca86", "userAgent": UA}
    default_peet = {"ja4": REF_149["ja4"], "akamai": REF_149["akamai_h2"], "userAgent": UA}
    return {"browserleaks": main, "peet": default_peet if peet is None else peet}


def test_tls_reference_is_recorded() -> None:
    assert REF_149 is not None
    assert REF_149["source"].startswith("stock google-chrome 149")
    assert REF_149["ja4"].startswith("t13d1516h2_")


def test_tls_pass() -> None:
    assert set(verdicts(net_tls.judge(tls_reading(), ctx())).values()) == {"pass"}


def test_tls_other_ja4_fails() -> None:
    rows = net_tls.judge(tls_reading(ja4="t13d1715h2_5b57614c22b0_3d5424432f57"), ctx())
    assert verdicts(rows)["JA4"] == "fail"


def test_tls_missing_reference_warns() -> None:
    config = copy.deepcopy(CONFIG)
    config["chromeVersion"] = "120.0.6099.71"
    got = verdicts(net_tls.judge(tls_reading(), ctx(config)))
    assert got["JA4"] == "warn"
    assert got["Akamai HTTP/2"] == "warn"


def test_tls_empty_is_broken() -> None:
    assert only_broken(net_tls.judge(None, ctx()))
    assert only_broken(net_tls.judge({"browserleaks": {"error": "no JSON"}}, ctx()))


def test_tls_peet_error_is_broken_row() -> None:
    rows = net_tls.judge(tls_reading(peet={"error": "net::ERR_TIMED_OUT"}), ctx())
    assert verdicts(rows)["JA4 (tls.peet.ws)"] == "broken"
    assert verdicts(rows)["JA4"] == "pass"


class FakePage:
    def __init__(self, fail_urls: set[str] | None = None) -> None:
        self.fail_urls = fail_urls or set()
        self.calls: list[tuple[str, Any]] = []

    def navigate(self, url: str, wait: str = "load") -> None:
        self.calls.append(("navigate", url))
        if url in self.fail_urls:
            raise NavigationFailed("navigation_failed", "net::ERR_TIMED_OUT", None)

    def evaluate(self, script: str, arg: Any = None, *, world: str = "isolated") -> Any:
        self.calls.append(("evaluate", world))
        return {"ja4": "x"}

    def content(self) -> str:
        return ""

    def screenshot(self) -> bytes:
        return b""


def test_tls_collector_reads_both_sources_in_main_world() -> None:
    page = FakePage()
    reading = net_tls.collect(page, ctx())
    assert reading == {"browserleaks": {"ja4": "x"}, "peet": {"ja4": "x"}}
    assert {w for kind, w in page.calls if kind == "evaluate"} == {"main"}


def test_tls_collector_ends_on_the_browserleaks_page() -> None:
    """The runner saves the page after the collector, so the last page must be browserleaks."""
    page = FakePage()
    net_tls.collect(page, ctx())
    navigations = [url for kind, url in page.calls if kind == "navigate"]
    assert navigations == [net_tls.PEET_URL, net_tls.URL]
    assert page.calls[-1] == ("evaluate", "main")


def test_tls_collector_keeps_a_peet_failure() -> None:
    page = FakePage(fail_urls={net_tls.PEET_URL})
    reading = net_tls.collect(page, ctx())
    assert reading is not None
    assert "ERR_TIMED_OUT" in reading["peet"]["error"]
    assert reading["browserleaks"] == {"ja4": "x"}
    assert verdicts(net_tls.judge(tls_reading(peet=reading["peet"]), ctx()))["JA4"] == "pass"


def test_tls_collector_failed_return_to_browserleaks_is_broken() -> None:
    reading = net_tls.collect(FakePage(fail_urls={net_tls.URL}), ctx())
    assert reading is not None
    assert reading["peet"] == {"ja4": "x"}
    rows = net_tls.judge(reading, ctx())
    assert only_broken(rows)
    assert "ERR_TIMED_OUT" in rows[0].expected


# C5 --------------------------------------------------------------------------------------------

def hints_reading() -> dict[str, Any]:
    js = {"brands": '[{"brand":"Google Chrome","version":"149"},\n{"brand":"Chromium",'
                    '"version":"149"},\n{"brand":"Not)A;Brand","version":"24"}]',
          "mobile": "false", "platform": "Windows", "platformVersion": "15.0.0",
          "architecture": "x86", "bitness": "64", "wow64": "false", "model": "",
          "uaFullVersion": "149.0.7827.196",
          "fullVersionList": '[{"brand":"Google Chrome","version":"149.0.7827.196"},'
                             '{"brand":"Chromium","version":"149.0.7827.196"},'
                             '{"brand":"Not)A;Brand",'
                           '"version":"24.0.0.0"}]',  # publish-audit: allow UA
          "formFactors": '["Desktop"]'}
    headers = {
        "Sec-CH-UA": '"Google Chrome";v="149", "Chromium";v="149", "Not)A;Brand";v="24"',
        "Sec-CH-UA-Mobile": "?0", "Sec-CH-UA-Platform": '"Windows"',
        "Sec-CH-UA-Platform-Version": '"15.0.0"', "Sec-CH-UA-Arch": '"x86"',
        "Sec-CH-UA-Bitness": '"64"', "Sec-CH-UA-Model": '""', "Sec-CH-UA-WoW64": "?0",
        "Sec-CH-UA-Full-Version": '"149.0.7827.196"',
        "Sec-CH-UA-Full-Version-List": '"Google Chrome";v="149.0.7827.196", '
                                       '"Chromium";v="149.0.7827.196", '
                                       '"Not)A;Brand";v="24.0.0.0"',  # publish-audit: allow UA
        "Sec-CH-UA-Form-Factors": '"Desktop"', "Sec-CH-Device-Memory": "8", "Sec-CH-DPR": "1",
        "Sec-CH-Lang": None,
    }
    return {"js": js, "headers": headers, "userAgent": UA}


def test_hints_pass() -> None:
    assert set(verdicts(net_hints.judge(hints_reading(), ctx())).values()) == {"pass"}


def test_hints_platform_mismatch_fails() -> None:
    reading = hints_reading()
    reading["headers"]["Sec-CH-UA-Platform"] = '"Linux"'
    reading["js"]["platform"] = "Linux"
    got = verdicts(net_hints.judge(reading, ctx()))
    assert got["Sec-CH-UA-Platform"] == "fail"
    assert got["userAgentData.platform"] == "fail"


def test_hints_missing_header_fails() -> None:
    reading = hints_reading()
    reading["headers"]["Sec-CH-UA-Arch"] = None
    assert verdicts(net_hints.judge(reading, ctx()))["Sec-CH-UA-Arch"] == "fail"


def test_hints_phone_wants_mobile_form_factor() -> None:
    config = copy.deepcopy(CONFIG)
    config["navigator"]["userAgentData"]["mobile"] = True
    got = verdicts(net_hints.judge(hints_reading(), ctx(config)))
    assert got["Sec-CH-UA-Mobile"] == "fail"
    assert got["Sec-CH-UA-Form-Factors"] == "fail"


def test_hints_empty_is_broken() -> None:
    assert only_broken(net_hints.judge(None, ctx()))
    assert only_broken(net_hints.judge({"js": {}, "headers": {}}, ctx()))


# C6 --------------------------------------------------------------------------------------------

def filter_reading(adguard: str = "✖ not detected") -> dict[str, Any]:
    rows = [{"name": "HTTP Proxy Headers", "status": "✖ not detected"},
            {"name": "Canvas Protection", "status": "✖ not detected"},
            {"name": "AdGuard", "status": adguard}]
    return {"rows": rows, "lists": [], "cspWarning": False, "done": True}


def test_filters_pass() -> None:
    assert set(verdicts(net_filters.judge(filter_reading(), ctx())).values()) == {"pass"}


def test_filters_blocker_without_extension_warns() -> None:
    rows = net_filters.judge(filter_reading("✔ Detected"), ctx())
    adguard = next(r for r in rows if r.signal == "AdGuard")
    assert adguard.verdict == "warn"
    assert "AdGuard" in adguard.note


def test_filters_blocker_with_extension_is_info() -> None:
    extensions = ({"name": "AdGuard AdBlocker"},)
    rows = net_filters.judge(filter_reading("✔ Detected"), ctx(extensions=extensions))
    assert verdicts(rows)["AdGuard"] == "info"


def subscriptions_reading(round_ms: int | None) -> dict[str, Any]:
    reading = filter_reading()
    reading["rows"].append({"name": "Subscriptions", "status": "✔ Detected 61 Filters"})
    if round_ms is not None:
        reading["roundMs"] = round_ms
    return reading


def test_filters_slow_proxy_round_names_the_proxy() -> None:
    rows = net_filters.judge(subscriptions_reading(1400), ctx())
    subscriptions = next(r for r in rows if r.signal == "Subscriptions")
    assert subscriptions.verdict == "info"
    assert "upstream proxy" in subscriptions.note
    assert "1400 ms" in subscriptions.note
    assert verdicts(rows)["probe round time"] == "info"


@pytest.mark.parametrize("round_ms", [None, 40, net_filters.SLOW_ROUND_MS - 1])
def test_filters_fast_round_keeps_the_warn(round_ms: int | None) -> None:
    rows = net_filters.judge(subscriptions_reading(round_ms), ctx())
    assert verdicts(rows)["Subscriptions"] == "warn"


class RoundPage:
    def __init__(self) -> None:
        self.scripts: list[str] = []

    def evaluate(self, script: str, arg: Any = None, *, world: str = "isolated") -> Any:
        self.scripts.append(script)
        if script == net_filters.ROUND_JS:
            return 1400
        return {"rows": [], "lists": [], "cspWarning": False, "done": True}


def test_filters_collect_measures_a_probe_round_after_the_reading() -> None:
    page = RoundPage()
    reading = net_filters.collect(page, ctx())
    assert reading is not None and reading["roundMs"] == 1400
    assert page.scripts == [net_filters.READ_JS, net_filters.ROUND_JS]


def test_filters_empty_is_broken() -> None:
    assert only_broken(net_filters.judge(None, ctx()))
    assert only_broken(net_filters.judge({"rows": [], "done": False}, ctx()))
