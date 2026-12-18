"""IP address rules shared by the IP, DNS and WebRTC checks (spec R2)."""

from __future__ import annotations

import ipaddress
import re
from collections.abc import Iterable
from typing import Any

from leak_test.model import Context, Host, Row, row

Address = ipaddress.IPv4Address | ipaddress.IPv6Address

_V4 = r"\b(?:\d{1,3}\.){3}\d{1,3}\b"
_V6 = r"(?<![\w:])(?:[0-9A-Fa-f]{0,4}:){2,7}[0-9A-Fa-f]{0,4}(?![\w:])"
_TOKEN = re.compile(f"{_V4}|{_V6}")
LOCAL_NETWORKS = tuple(
    ipaddress.ip_network(n)
    for n in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "127.0.0.0/8",
              "169.254.0.0/16", "fc00::/7", "fe80::/10", "::1/128")
)


def parse(text: str) -> Address | None:
    try:
        return ipaddress.ip_address(text.strip().strip("[]"))
    except ValueError:
        return None


def addresses_in(value: Any) -> list[Address]:
    """Every IP address in the strings of value, nested dicts and lists included, in order."""
    found: list[Address] = []
    for text in _strings(value):
        for token in _TOKEN.findall(text):
            address = parse(token)
            if address is not None and address not in found:
                found.append(address)
    return found


def is_local(address: Address) -> bool:
    """A LAN, carrier NAT, loopback, link-local or unique-local address: never on a public page.
    ipaddress.is_private also holds the documentation ranges, so it is not used here."""
    return any(address in network for network in LOCAL_NETWORKS)


def host_set(host: Host) -> set[Address]:
    """The host addresses that a page must never show. Loopback and the unspecified address sit
    in every SDP and mean nothing about the host."""
    parsed = (parse(a) for a in host.addresses())
    return {a for a in parsed if a is not None and not a.is_loopback and not a.is_unspecified}


def host_hits(value: Any, host: Host) -> list[Address]:
    own = host_set(host)
    return [a for a in addresses_in(value) if a in own]


def same_host_network(address: Address, host: Host) -> bool:
    """address is in the /24 (IPv4) or /48 (IPv6) of a host public address."""
    for public in (host.public_ipv4, host.public_ipv6):
        mine = parse(public) if public else None
        if mine is None or mine.version != address.version:
            continue
        prefix = 24 if mine.version == 4 else 48
        if address in ipaddress.ip_network(f"{mine}/{prefix}", strict=False):
            return True
    return False


def host_leak_row(check: str, value: Any, ctx: Context) -> Row:
    hits = host_hits(value, ctx.host)
    observed = [str(a) for a in hits] or "none"
    return row(check, "host address in the reading", "none", observed, "fail" if hits else "pass")


def same_address(a: str | None, b: str | None) -> bool:
    left, right = parse(a or ""), parse(b or "")
    return left is not None and left == right


def _strings(value: Any) -> Iterable[str]:
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for item in value.values():
            yield from _strings(item)
    elif isinstance(value, (list, tuple)):
        for item in value:
            yield from _strings(item)
