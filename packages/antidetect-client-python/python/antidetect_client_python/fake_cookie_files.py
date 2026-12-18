"""The cookie file import and export of FakeClient (cookie-import-export spec 2.11).

A small codec stands in for the core one: JSON arrays, an object with a cookies array, and
Netscape lines. It gives the report shape of the core with no country or size checks, so a
consumer test can drive both methods and read the jar.
"""

from __future__ import annotations

import json
from typing import Any

from .cookie_files import write_private_file

SAME_SITE = {"no_restriction": "None", "none": "None", "lax": "Lax", "strict": "Strict",
             "unspecified": "Unspecified"}
EXTENSION_SAME_SITE = {"None": "no_restriction", "Lax": "lax", "Strict": "strict",
                       "Unspecified": "unspecified"}
NETSCAPE_HEADER = "# Netscape HTTP Cookie File"
HTTP_ONLY_PREFIX = "#HttpOnly_"


def parse_cookie_file(data: bytes, format: str) -> tuple[str, list[dict[str, Any]]]:
    """The file format and one entry per input: index, name, domain, path, and cookie or reason."""
    text = data.decode("utf-8-sig")
    if format == "json" or (format == "auto" and text.lstrip()[:1] in ("[", "{")):
        parsed = json.loads(text)
        items = parsed.get("cookies", []) if isinstance(parsed, dict) else parsed
        return "json", [_json_entry(index, item) for index, item in enumerate(items)]
    entries = [_netscape_entry(number, line) for number, line in enumerate(text.splitlines(), 1)]
    return "netscape", [entry for entry in entries if entry is not None]


def report(state: str, format: str, mode: str, entries: list[dict[str, Any]]) -> dict[str, Any]:
    rows = [{key: entry[key] for key in ("index", "name", "domain", "path", "status", "reason")
             if key in entry} for entry in entries]
    summary: dict[str, Any] = {status: 0 for status in
                               ("ready", "written", "refused", "skipped", "evicted")}
    for row in rows:
        summary[row["status"]] += 1
    summary["warnings"] = []
    return {"state": state, "format": format, "mode": mode, "entries": rows, "summary": summary}


def export_file(
    cookies: list[dict[str, Any]], path: str, format: str, domains: list[str] | None
) -> dict[str, Any]:
    """Write the cookies as the core export does and return path, count and leftOut."""
    kept = [c for c in cookies if domains is None or any(_matches(c["domain"], d) for d in domains)]
    left_out = {"partitioned": 0, "unrepresentable": 0, "sameSiteLost": 0}
    if format == "json":
        text = json.dumps([_extension_shape(cookie) for cookie in kept], indent=2)
        count = len(kept)
    else:
        lines = [NETSCAPE_HEADER]
        for cookie in kept:
            if cookie.get("partitionKey"):
                left_out["partitioned"] += 1
            elif any(ch in cookie["name"] + cookie["value"] for ch in "\t\r\n"):
                left_out["unrepresentable"] += 1
            else:
                lines.append(_netscape_line(cookie))
                if cookie.get("sameSite", "Unspecified") != "Unspecified":
                    left_out["sameSiteLost"] += 1
        text = "\n".join(lines) + "\n"
        count = len(lines) - 1
    write_private_file(path, text.encode())
    return {"path": path, "count": count, "leftOut": left_out}


def _json_entry(index: int, item: Any) -> dict[str, Any]:
    fields = item if isinstance(item, dict) else {}
    name, value = fields.get("name"), fields.get("value")
    domain = fields.get("domain") or ""
    entry = {"index": index, "name": name if isinstance(name, str) else "", "domain": domain,
             "path": fields.get("path") or "/"}
    if not isinstance(name, str) or not isinstance(value, str) or not (domain or fields.get("url")):
        return {**entry, "reason": "invalid_entry"}
    expires = fields.get("expirationDate", fields.get("expires", -1))
    cookie = {"name": name, "value": value, "domain": domain, "path": entry["path"],
              "expires": -1 if fields.get("session") else expires,
              "httpOnly": bool(fields.get("httpOnly")), "secure": bool(fields.get("secure")),
              "sameSite": SAME_SITE.get(str(fields.get("sameSite", "")).lower(), "Unspecified")}
    if isinstance(fields.get("partitionKey"), dict):
        cookie["partitionKey"] = fields["partitionKey"]
    if not domain:
        cookie["url"] = fields["url"]
    return {**entry, "cookie": cookie}


def _netscape_entry(number: int, line: str) -> dict[str, Any] | None:
    http_only = line.startswith(HTTP_ONLY_PREFIX)
    if http_only:
        line = line[len(HTTP_ONLY_PREFIX):]
    elif not line.strip() or line.startswith("#"):
        return None
    fields = line.split("\t")
    if len(fields) != 7:
        return {"index": number, "name": "", "domain": "", "path": "", "reason": "malformed_line"}
    domain, _subdomains, path, secure, expiry, name, value = fields
    cookie = {"name": name, "value": value, "domain": domain, "path": path,
              "expires": int(expiry) or -1, "httpOnly": http_only, "secure": secure == "TRUE",
              "sameSite": "Unspecified"}
    return {"index": number, "name": name, "domain": domain, "path": path, "cookie": cookie}


def _extension_shape(cookie: dict[str, Any]) -> dict[str, Any]:
    session = cookie.get("expires", -1) == -1
    shape = {"name": cookie["name"], "value": cookie["value"], "domain": cookie["domain"],
             "path": cookie["path"], "hostOnly": not cookie["domain"].startswith("."),
             "secure": bool(cookie.get("secure")), "httpOnly": bool(cookie.get("httpOnly")),
             "sameSite": EXTENSION_SAME_SITE[cookie.get("sameSite", "Unspecified")],
             "session": session}
    if not session:
        shape["expirationDate"] = cookie["expires"]
    if cookie.get("partitionKey"):
        shape["partitionKey"] = cookie["partitionKey"]
    return shape


def _netscape_line(cookie: dict[str, Any]) -> str:
    domain = cookie["domain"]
    prefix = HTTP_ONLY_PREFIX if cookie.get("httpOnly") else ""
    expires = cookie.get("expires", -1)
    expiry = str(0 if expires == -1 else int(expires))
    fields = [prefix + domain, "TRUE" if domain.startswith(".") else "FALSE", cookie["path"],
              "TRUE" if cookie.get("secure") else "FALSE", expiry,
              cookie["name"], cookie["value"]]
    return "\t".join(fields)


def _matches(cookie_domain: str, wanted: str) -> bool:
    bare = cookie_domain.lstrip(".")
    return bare == wanted or bare.endswith(f".{wanted}")
