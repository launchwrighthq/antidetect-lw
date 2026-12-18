"""Value objects that Session members return: NavigationResult and Dialog (spec 2.6, 2.7)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any


class NavigationResult(str):
    """The committed URL and the HTTP status of the main document.

    It is a str of the URL, so 0.1.0 code that compares navigate() with a URL keeps working.
    """

    status: int | None

    def __new__(cls, url: str, status: int | None = None) -> NavigationResult:
        result = super().__new__(cls, url)
        result.status = status
        return result

    @property
    def url(self) -> str:
        return str(self)

    def __repr__(self) -> str:
        return f"NavigationResult(url={str(self)!r}, status={self.status!r})"

    @classmethod
    def from_json(cls, result: dict[str, Any]) -> NavigationResult:
        return cls(result["url"], result.get("status"))


@dataclass(frozen=True)
class Dialog:
    seq: int
    type: str
    message: str
    url: str
    action: str
    outcome: str
    opened_at: float
    default_prompt: str | None = None
    frame_id: str | None = None
    prompt_text: str | None = None
    closed_at: float | None = None

    @classmethod
    def from_json(cls, record: dict[str, Any]) -> Dialog:
        return cls(
            seq=record["seq"],
            type=record["type"],
            message=record["message"],
            url=record["url"],
            action=record["action"],
            outcome=record["outcome"],
            opened_at=record["openedAt"],
            default_prompt=record.get("defaultPrompt"),
            frame_id=record.get("frameId"),
            prompt_text=record.get("promptText"),
            closed_at=record.get("closedAt"),
        )
