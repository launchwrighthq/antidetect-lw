"""The proxy of a tab and of a domain (tab-and-domain-proxy spec 2.9): the answer types, with the
field names of contracts/src/proxyRules.ts, and the calls of the three profile members."""

from __future__ import annotations

from collections.abc import Sequence
from typing import TYPE_CHECKING, Any, Literal, NotRequired, Protocol, TypedDict

from .driver import field
from .proxy import ProxyInput, proxy_argument

if TYPE_CHECKING:
    from .tab import Tab

# The profile-wide proxy tools: PROXY_PROFILE_TOOL_NAMES of contracts/src/mcpProxyTools.ts.
PROXY_PROFILE_TOOLS = frozenset({"set_domain_proxy", "clear_domain_proxy", "list_proxies"})
# A set takes a lease, runs its exit gate and checks the proxy before it answers.
PROXY_SET_WAIT_MS = 120_000

ProxyRuleWarning = Literal["timezone_mismatch", "site_open_in_other_tab"]


class ProxyRuleProxy(TypedDict):
    """The proxy of a rule, with no username and no password."""

    source: Literal["static", "provider", "script"]
    label: str
    type: NotRequired[str]
    host: NotRequired[str]
    port: NotRequired[int]
    hasLogin: NotRequired[bool]
    provider: NotRequired[str]
    account: NotRequired[str]
    lifetimeMinutes: NotRequired[int]
    scriptId: NotRequired[str]
    country: NotRequired[str | None]


class ProxyRule(TypedDict):
    id: str
    kind: Literal["domain", "tab"]
    domains: list[str]
    tabs: list[str]
    proxy: ProxyRuleProxy | None
    state: Literal["unchecked", "starting", "ok", "failed", "missing"]
    reason: str | None
    exitIp: str | None
    exitCountry: str | None


class ProfileProxy(TypedDict):
    label: str
    exitIp: str | None
    exitCountry: str | None


class ProxyRules(TypedDict):
    """profile is None for a profile with no proxy and no TOR."""

    profile: ProfileProxy | None
    domainRules: list[ProxyRule]
    tabRules: list[ProxyRule]


class DomainProxyResult(TypedDict):
    rule: ProxyRule
    exitIp: str | None
    exitCountry: str | None
    warnings: list[ProxyRuleWarning]


class TabProxyResult(DomainProxyResult):
    """tab is a new Tab with the state after the change."""

    tab: Tab


class ToolRunner(Protocol):
    def _tool(self, name: str, args: dict[str, Any], wait_ms: int | None = None) -> Any: ...


def set_domain_proxy(
    driver: ToolRunner, domains: Sequence[str], proxy: ProxyInput
) -> DomainProxyResult:
    args = {"domains": _domain_list(domains), "proxy": proxy_argument(proxy)}
    result = driver._tool("set_domain_proxy", args, PROXY_SET_WAIT_MS)
    field(result, "rule", "set_domain_proxy")
    return result


def clear_domain_proxy(driver: ToolRunner, domains: Sequence[str]) -> list[str]:
    result = driver._tool("clear_domain_proxy", {"domains": _domain_list(domains)})
    return field(result, "removed", "clear_domain_proxy")


def list_proxies(driver: ToolRunner) -> ProxyRules:
    result = driver._tool("list_proxies", {})
    field(result, "domainRules", "list_proxies")
    return result


def _domain_list(domains: Sequence[str]) -> list[str]:
    if isinstance(domains, str):
        raise TypeError("domains is a list of names, not one name")
    if not domains:
        raise ValueError("domains needs at least one name")
    return list(domains)
