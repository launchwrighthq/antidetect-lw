"""The HTTP header and user agent rows that the IP, TLS and client hints checks share."""

from __future__ import annotations

from typing import Any

from leak_test.model import Row, broken, row


def accept_language(languages: list[str]) -> str:
    """The Accept-Language header Chromium builds from the language list: q drops by 0.1 per
    entry down to 0.1 (net::HttpUtil::GenerateAcceptLanguageHeader)."""
    parts = [
        lang if i == 0 else f"{lang};q={max(10 - i, 1) / 10:g}" for i, lang in enumerate(languages)
    ]
    return ",".join(parts)


def language_tags(header: str) -> list[str]:
    return [part.split(";")[0].strip() for part in header.split(",") if part.strip()]


def navigator(cfg: dict[str, Any]) -> dict[str, Any]:
    return cfg.get("navigator", {})


def user_agent_row(check: str, signal: str, observed: str | None, cfg: dict[str, Any]) -> Row:
    want = navigator(cfg).get("userAgent")
    if not observed:
        return broken(check, signal, "the user agent the page received")
    return row(check, signal, want, observed, "pass" if observed == want else "fail")


def accept_language_row(check: str, observed: str | None, cfg: dict[str, Any]) -> Row:
    languages = navigator(cfg).get("languages", [])
    want = accept_language(languages)
    if not observed:
        return row(check, "Accept-Language header", want, "not received", "fail")
    verdict = "pass" if language_tags(observed) == list(languages) else "fail"
    return row(check, "Accept-Language header", want, observed, verdict)


def header(headers: dict[str, str], name: str) -> str | None:
    """A header value by case-insensitive name, or None."""
    wanted = name.lower()
    for key, value in headers.items():
        if key.lower() == wanted:
            return value
    return None
