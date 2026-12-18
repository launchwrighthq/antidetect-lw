import datetime
import json
from pathlib import Path
from typing import Any

from .errors import CatalogError


def read_object(path: Path) -> dict[str, Any]:
    """Read one JSON file that must hold an object. The error names the file."""
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError as err:
        raise CatalogError(f"{path}: file not found") from err
    except json.JSONDecodeError as err:
        raise CatalogError(f"{path.name}: invalid JSON: {err}") from err
    if not isinstance(value, dict):
        raise CatalogError(f"{path.name}: the file must hold a JSON object")
    return value


def check_date(value: Any, where: str) -> None:
    """Refuse a value that is not a calendar day in the form YYYY-MM-DD."""
    try:
        valid = isinstance(value, str) and datetime.date.fromisoformat(value).isoformat() == value
    except ValueError:
        valid = False
    if not valid:
        raise CatalogError(f"{where} must be a date YYYY-MM-DD, not {value!r}")
