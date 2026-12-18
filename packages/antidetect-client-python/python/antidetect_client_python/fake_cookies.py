"""The profile-wide cookie jar of FakeSession and its set_cookies and clear_cookies tools (2.7)."""

from __future__ import annotations

from typing import Any
from urllib.parse import urlsplit

from .errors import AntidetectError
from .fake_page import Handler

COOKIE_DEFAULTS = {"expires": -1, "httpOnly": False, "sameSite": "Unspecified"}


class FakeCookieJar:
    def __init__(self) -> None:
        self.cookies: list[dict[str, Any]] = []

    def tools(self) -> dict[str, Handler]:
        return {"set_cookies": self._set_cookies, "clear_cookies": self._clear_cookies}

    def matching_cookies(self, urls: list[str] | None) -> list[dict[str, Any]]:
        if urls is None:
            return list(self.cookies)
        hosts = [urlsplit(url).hostname or "" for url in urls]
        return [c for c in self.cookies if any(_domain_matches(c["domain"], h) for h in hosts)]

    def _set_cookies(self, args: dict[str, Any]) -> dict[str, Any]:
        for index, cookie in enumerate(args["cookies"]):
            if not cookie.get("url") and not cookie.get("domain"):
                raise AntidetectError(
                    "invalid_argument", f"cookies[{index}] needs a url or a domain", 400
                )
        return {"results": [self._set(cookie) for cookie in args["cookies"]]}

    def _set(self, cookie: dict[str, Any]) -> dict[str, Any]:
        url = cookie.get("url")
        domain = cookie.get("domain") or urlsplit(url).hostname or ""
        path = cookie.get("path") or "/"
        secure = cookie.get("secure", bool(url) and urlsplit(url).scheme == "https")
        stored = {**COOKIE_DEFAULTS, **cookie, "domain": domain, "path": path, "secure": secure}
        stored.pop("url", None)
        key = (stored["name"], domain, path)
        self.cookies = [c for c in self.cookies if (c["name"], c["domain"], c["path"]) != key]
        self.cookies.append(stored)
        return {"name": stored["name"], "domain": domain, "path": path, "ok": True}

    def _clear_cookies(self, args: dict[str, Any]) -> dict[str, Any]:
        def removed(cookie: dict[str, Any]) -> bool:
            if args.get("name") is not None and cookie["name"] != args["name"]:
                return False
            domain = args.get("domain")
            return domain is None or _domain_matches(domain, cookie["domain"].lstrip("."))

        kept = [cookie for cookie in self.cookies if not removed(cookie)]
        count = len(self.cookies) - len(kept)
        self.cookies = kept
        return {"removed": count}


def _domain_matches(cookie_domain: str, host: str) -> bool:
    bare = cookie_domain.lstrip(".")
    return host == bare or host.endswith(f".{bare}")
