"""The domain and tab proxies of a FakeSession (tab-and-domain-proxy spec 2.2, 2.3). Every proxy
that parses answers: its rule is ok at once, with an exit address of the fake. A rule of a tab sits
on its page, so a popup shares the rule of its opener."""

from __future__ import annotations

import ipaddress
import re
from typing import Any
from urllib.parse import unquote

from .errors import AntidetectError, DomainTaken, InvalidDomain, InvalidProxy, TooManyRules
from .fake_page import Handler
from .fake_tabs import FakeTabSet

MAX_RULES = 50
MAX_DOMAINS = 50
SCHEMES = {"http": "HTTP", "https": "HTTPS", "socks5": "SOCKS5", "socks5h": "SOCKS5"}
STATIC_TYPES = ("HTTP", "HTTPS", "SOCKS5")
HOST_LABEL = re.compile(r"[a-z0-9_]([a-z0-9_-]*[a-z0-9_])?")
DEFAULT_COUNTRY = "US"


class FakeProxyRules:
    def __init__(self, tab_set: FakeTabSet) -> None:
        # The profile proxy of list_proxies, which FakeClient sets.
        self.profile: dict[str, Any] | None = None
        self._tab_set = tab_set
        self._domain_rules: list[dict[str, Any]] = []
        self._count = 0

    def tools(self) -> dict[str, Handler]:
        return {
            "set_tab_proxy": self._set_tab,
            "clear_tab_proxy": self._clear_tab,
            "set_domain_proxy": self._set_domain,
            "clear_domain_proxy": self._clear_domain,
            "list_proxies": self._list,
        }

    def new_tab_rule(self, proxy: Any) -> dict[str, Any]:
        """The rule of a tab that takes proxy, or the error that refuses it."""
        dto = proxy_dto(proxy)
        if len(self._tab_rules()) >= MAX_RULES:
            raise _too_many("tab")
        return self._rule("tab", [], dto)

    def _set_tab(self, args: dict[str, Any]) -> dict[str, Any]:
        self._tab_set.normal_page(args["tab"])
        rule = self.new_tab_rule(args["proxy"])
        self._tab_set.set_proxy_rule(args["tab"], rule)
        return {"tab": self._tab_set.info(args["tab"]), **self._set_result(rule)}

    def _clear_tab(self, args: dict[str, Any]) -> dict[str, Any]:
        self._tab_set.set_proxy_rule(args["tab"], None)
        return {"tab": self._tab_set.info(args["tab"])}

    def _set_domain(self, args: dict[str, Any]) -> dict[str, Any]:
        domains = rule_domains(args["domains"])
        dto = proxy_dto(args["proxy"])
        same = [rule for rule in self._domain_rules if set(rule["domains"]) == set(domains)]
        if same:
            same[0].update(self._exit(dto), proxy=dto)
            return self._set_result(same[0])
        held = {domain for rule in self._domain_rules for domain in rule["domains"]}
        for domain in domains:
            if domain in held:
                raise DomainTaken("domain_taken", f"{domain} is in another rule", 422)
        if len(self._domain_rules) >= MAX_RULES:
            raise _too_many("domain")
        rule = self._rule("domain", domains, dto)
        self._domain_rules.append(rule)
        return self._set_result(rule)

    def _clear_domain(self, args: dict[str, Any]) -> dict[str, Any]:
        removed = []
        for domain in rule_domains(args["domains"]):
            for rule in self._domain_rules:
                if domain in rule["domains"]:
                    rule["domains"].remove(domain)
                    removed.append(domain)
        self._domain_rules = [rule for rule in self._domain_rules if rule["domains"]]
        return {"removed": removed}

    def _list(self, args: dict[str, Any]) -> dict[str, Any]:
        return {
            "profile": self.profile,
            "domainRules": [self._dto(rule) for rule in self._domain_rules],
            "tabRules": [self._dto(rule) for rule in self._tab_rules()],
        }

    def _tab_rules(self) -> list[dict[str, Any]]:
        return list({rule["id"]: rule for _, rule in self._tab_set.proxy_rules()}.values())

    def _rule(self, kind: str, domains: list[str], proxy: dict[str, Any]) -> dict[str, Any]:
        self._count += 1
        return {
            "id": f"rule-{self._count}", "kind": kind, "domains": domains, "proxy": proxy,
            "state": "ok", "reason": None, **self._exit(proxy),
        }

    def _exit(self, proxy: dict[str, Any]) -> dict[str, Any]:
        return {"exitIp": f"203.0.113.{self._count % 254 + 1}",
                "exitCountry": proxy.get("country") or DEFAULT_COUNTRY}

    def _dto(self, rule: dict[str, Any]) -> dict[str, Any]:
        tabs = [tab for tab, held in self._tab_set.proxy_rules() if held["id"] == rule["id"]]
        return {**rule, "domains": list(rule["domains"]), "tabs": tabs,
                "proxy": dict(rule["proxy"])}

    def _set_result(self, rule: dict[str, Any]) -> dict[str, Any]:
        return {"rule": self._dto(rule), "exitIp": rule["exitIp"],
                "exitCountry": rule["exitCountry"], "warnings": []}


def proxy_dto(proxy: Any) -> dict[str, Any]:
    """A tool argument as an answer shows it. No error repeats the value."""
    if isinstance(proxy, str):
        proxy = _parse_line(proxy)
    source = proxy.get("source", "static")
    if source == "static":
        return _static_dto(proxy)
    name = proxy["provider"] if source == "provider" else proxy["scriptId"]
    country = proxy.get("country")
    country = None if country is None else country.upper()
    kept = ("provider", "account", "lifetimeMinutes", "scriptId")
    return {"source": source, "label": f"{name} {country}" if country else name,
            "country": country, **{key: proxy[key] for key in kept if key in proxy}}


def _static_dto(proxy: dict[str, Any]) -> dict[str, Any]:
    kind, host, port = proxy["type"], proxy["host"], proxy["port"]
    if kind not in STATIC_TYPES or not host or not 1 <= port <= 65535:
        raise _invalid_proxy()
    return {"source": "static", "label": f"{kind} {host}:{port}", "type": kind, "host": host,
            "port": port, "hasLogin": bool(proxy.get("username"))}


def _parse_line(line: str) -> dict[str, Any]:
    """scheme://user:pass@host:port, user:pass@host:port, host:port or host:port:user:pass."""
    scheme, marker, rest = line.strip().rpartition("://")
    kind = SCHEMES.get(scheme.lower()) if marker else "HTTP"
    login, at, endpoint = rest.rstrip("/").rpartition("@")
    if not at and endpoint.count(":") >= 3 and not endpoint.startswith("["):
        host, port, login = endpoint.split(":", 2)
    else:
        host, _, port = endpoint.rpartition(":")
    if kind is None or not host or not (port.isascii() and port.isdigit()):
        raise _invalid_proxy()
    return {"type": kind, "host": host, "port": int(port),
            "username": unquote(login.partition(":")[0])}


def _invalid_proxy() -> InvalidProxy:
    return InvalidProxy("invalid_proxy", "the proxy does not parse; use http://host:port", 422)


def rule_domains(names: list[str]) -> list[str]:
    if not 1 <= len(names) <= MAX_DOMAINS:
        raise AntidetectError("invalid_argument", f"domains holds 1 to {MAX_DOMAINS} names", 400)
    domains: list[str] = []
    for index, name in enumerate(names):
        domain = _rule_domain(name)
        if domain is None:
            raise InvalidDomain(
                "invalid_domain", f"domains[{index}] is not a name such as example.com", 422
            )
        if domain not in domains:
            domains.append(domain)
    return domains


def _rule_domain(text: str) -> str | None:
    """The saved form of a domain: the host of a URL, with no leading "*.", in punycode."""
    _, is_url, rest = text.strip().lower().rpartition("://")
    host, *path = re.split(r"[/?#]", rest, maxsplit=1)
    if path and not is_url:
        return None
    try:
        return str(ipaddress.ip_address(host.removeprefix("[").removesuffix("]")))
    except ValueError:
        host = host.removeprefix("*.").removesuffix(".")
    try:
        domain = host.encode("idna").decode()
    except UnicodeError:
        return None
    valid = all(HOST_LABEL.fullmatch(label) for label in domain.split("."))
    return domain if valid else None


def _too_many(kind: str) -> TooManyRules:
    return TooManyRules("too_many_rules", f"the profile holds {MAX_RULES} {kind} rules", 422)
