"""Check group net: C1 to C6 of spec 2.4."""

from __future__ import annotations

from leak_test.checks import net_dns, net_filters, net_hints, net_ip, net_tls, net_webrtc
from leak_test.model import Check

CHECKS: tuple[Check, ...] = (
    net_ip.CHECK,
    net_dns.CHECK,
    net_webrtc.CHECK,
    net_tls.CHECK,
    net_hints.CHECK,
    net_filters.CHECK,
)
