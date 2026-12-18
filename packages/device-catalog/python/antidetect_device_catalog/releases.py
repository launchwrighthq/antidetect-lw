import re
from pathlib import Path
from typing import Any

from .device_check import CLASSES, PLATFORMS
from .errors import CatalogError
from .jsonfile import check_date, read_object
from .paths import DATA_DIR

RELEASE_FILE = re.compile(r"chrome-([0-9]+)\.json")
RELEASE_FIELDS = (
    "major",
    "fullVersion",
    "stableDate",
    "brands",
    "fullVersionList",
    "userAgent",
    "plugins",
    "mimeTypes",
    "impersonate",
    "source",
)
PER_PLATFORM = ("userAgent", "impersonate")
PER_CLASS = ("plugins", "mimeTypes")


def available_majors(root: Path = DATA_DIR) -> list[int]:
    """The Chrome majors that have a release file, ascending."""
    names = (RELEASE_FILE.fullmatch(path.name) for path in (root / "releases").glob("*.json"))
    return sorted(int(match.group(1)) for match in names if match)


def load_release(major: int, root: Path = DATA_DIR) -> dict[str, Any]:
    """The release file of one Chrome major. An unknown major names the majors on disk."""
    path = root / "releases" / f"chrome-{major}.json"
    if not path.is_file():
        available = ", ".join(str(known) for known in available_majors(root))
        raise CatalogError(
            f"no Chrome release {major} in the device catalog; available: {available}"
        )
    release = read_object(path)
    check_release(release, path.name, major)
    return release


def check_release(release: dict[str, Any], file_name: str, major: int) -> None:
    for field in RELEASE_FIELDS:
        if field not in release:
            raise CatalogError(f"{file_name}: missing required field {field}")
    if release["major"] != major:
        raise CatalogError(
            f"{file_name}: major is {release['major']!r}, the file name says {major}"
        )
    check_date(release["stableDate"], f"{file_name}: stableDate")
    _require_keys(release, PER_PLATFORM, PLATFORMS, file_name)
    _require_keys(release, PER_CLASS, CLASSES, file_name)


def _require_keys(
    release: dict[str, Any], fields: tuple[str, ...], keys: tuple[str, ...], file_name: str
) -> None:
    for field in fields:
        value = release[field]
        if not isinstance(value, dict):
            raise CatalogError(f"{file_name}: {field} must be an object")
        for key in keys:
            if key not in value:
                raise CatalogError(f"{file_name}: missing required field {field}.{key}")
