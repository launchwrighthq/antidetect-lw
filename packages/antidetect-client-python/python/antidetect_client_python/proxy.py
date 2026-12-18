"""The proxies that a profile, a tab or a domain rule takes. No repr shows a password."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Literal


@dataclass(frozen=True)
class Proxy:
    type: Literal["HTTP", "HTTPS", "SOCKS5"]
    host: str
    port: int
    username: str | None = None
    password: str | None = field(default=None, repr=False)

    def to_json(self) -> dict[str, Any]:
        body: dict[str, Any] = {"type": self.type, "host": self.host, "port": self.port}
        if self.username is not None:
            body["username"] = self.username
        if self.password is not None:
            body["password"] = self.password
        return body


@dataclass(frozen=True)
class ProviderProxy:
    """A lease from a provider account that the core holds. country is a two-letter code."""

    provider: Literal["iproyal", "webshare"]
    country: str
    account: str | None = None
    lifetime_minutes: int | None = None

    def to_json(self) -> dict[str, Any]:
        body: dict[str, Any] = {
            "source": "provider", "provider": self.provider, "country": self.country,
        }
        if self.account is not None:
            body["account"] = self.account
        if self.lifetime_minutes is not None:
            body["lifetimeMinutes"] = self.lifetime_minutes
        return body


@dataclass(frozen=True)
class ScriptProxy:
    """A proxy script of the core. The repr hides params, because a script can take a secret."""

    script_id: str
    country: str | None = None
    params: dict[str, Any] | None = field(default=None, repr=False)

    def to_json(self) -> dict[str, Any]:
        body: dict[str, Any] = {"source": "script", "scriptId": self.script_id}
        if self.country is not None:
            body["country"] = self.country
        if self.params is not None:
            body["params"] = dict(self.params)
        return body


# A str is a proxy line, such as "http://user:pass@host:port" or "host:port".
ProxyInput = str | Proxy | ProviderProxy | ScriptProxy


def proxy_argument(proxy: ProxyInput) -> str | dict[str, Any]:
    """The proxy argument of a tool. The error names the type only: the value can hold a login."""
    if isinstance(proxy, str):
        return proxy
    if isinstance(proxy, (Proxy, ProviderProxy, ScriptProxy)):
        return proxy.to_json()
    raise TypeError(
        "proxy is a proxy line, a Proxy, a ProviderProxy or a ScriptProxy, "
        f"not {type(proxy).__name__}"
    )
