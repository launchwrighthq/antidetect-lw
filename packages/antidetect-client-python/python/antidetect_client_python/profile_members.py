"""The members that act on the whole profile: cookies, the tab list (tabs spec 2.2), the domain
proxies (proxy_rules.py) and the extensions (extension_members.py).

Session and FakeSession share this code. A profile-wide tool never takes a tab, so a Tab does not
have these members.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import TYPE_CHECKING, Any

from . import proxy_rules
from .driver import field, without_none
from .errors import NoSuchTab
from .extension_members import EXTENSION_PROFILE_TOOLS, ExtensionMembers
from .proxy import ProxyInput, proxy_argument
from .proxy_rules import PROXY_PROFILE_TOOLS, DomainProxyResult, ProxyRules

if TYPE_CHECKING:
    from .tab import Tab

# The tools that take no tab: profileWideTools of contracts/src/mcpTools.ts.
PROFILE_WIDE_TOOLS = frozenset(
    {"list_profiles", "get_cookies", "set_cookies", "clear_cookies", "list_tabs", "new_tab"}
) | EXTENSION_PROFILE_TOOLS | PROXY_PROFILE_TOOLS


class ProfileMembers(ExtensionMembers):
    def _tool(self, name: str, args: dict[str, Any], wait_ms: int | None = None) -> Any:
        raise NotImplementedError

    def _tab_for(self, info: dict[str, Any]) -> Any:
        raise NotImplementedError

    def add_cookies(self, cookies: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
        """Write cookies with every field, httpOnly included. One result per cookie."""
        if not cookies:
            raise ValueError("add_cookies needs at least one cookie")
        result = self._tool("set_cookies", {"cookies": [dict(cookie) for cookie in cookies]})
        return field(result, "results", "set_cookies")

    def clear_cookies(self, domain: str | None = None, name: str | None = None) -> int:
        result = self._tool("clear_cookies", without_none({"domain": domain, "name": name}))
        return field(result, "removed", "clear_cookies")

    def tabs(self) -> list[Tab]:
        """The open tabs in the order they opened."""
        infos = field(self._tool("list_tabs", {}), "tabs", "list_tabs")
        return [self._tab_for(info) for info in infos]

    def new_tab(
        self, url: str | None = None, window: bool = True, proxy: ProxyInput | None = None
    ) -> Tab:
        """Open a tab, in a new window by default, or in the background of the last active one.
        With url, return after the tab navigates to url and the page loads (tabs spec D5). With
        proxy, the tab has its own proxy before its first request, as Tab.set_proxy sets it."""
        args: dict[str, Any] = {"window": window}
        wait_ms = None
        if proxy is not None:
            args["proxy"] = proxy_argument(proxy)
            wait_ms = proxy_rules.PROXY_SET_WAIT_MS
        result = self._tool("new_tab", args, wait_ms)
        tab = self._tab_for(field(result, "tab", "new_tab"))
        if url is not None:
            tab.navigate(url)
        return tab

    def tab(self, id: str) -> Tab:
        for found in self.tabs():
            if found.id == id:
                return found
        raise NoSuchTab("no_such_tab", f"no open tab {id}", None)

    def set_domain_proxy(self, domains: Sequence[str], proxy: ProxyInput) -> DomainProxyResult:
        """Send each request to the domains and their subdomains through proxy, in every tab. The
        rule wins over a tab proxy and stays with the profile. The same domains again replace the
        proxy of their rule."""
        return proxy_rules.set_domain_proxy(self, domains, proxy)

    def clear_domain_proxy(self, domains: Sequence[str]) -> list[str]:
        """Take the domains out of their rules. Returns the domains that were in a rule."""
        return proxy_rules.clear_domain_proxy(self, domains)

    def list_proxies(self) -> ProxyRules:
        """The profile proxy, the domain rules and the tab proxies, with no username or password."""
        return proxy_rules.list_proxies(self)
