from typing import Any

from .errors import CatalogError

PLATFORMS = ("Windows", "macOS", "Linux", "Android")
CLASSES = ("desktop", "mobile")
TOP_FIELDS = ("id", "label", "class", "platform", "source", "device")
DEVICE_FIELDS = (
    "navigator",
    "screen",
    "webgl",
    "noiseSeeds",
    "fonts",
    "timezone",
    "locale",
    "firstDayOfWeek",
    "mediaDevices",
    "networkInfo",
    "sensors",
    "battery",
)
NAVIGATOR_FIELDS = (
    "platform",
    "vendor",
    "hardwareConcurrency",
    "deviceMemory",
    "languages",
    "maxTouchPoints",
    "userAgentData",
)
RELEASE_FIELDS = (
    ("chromeVersion",),
    ("plugins",),
    ("mimeTypes",),
    ("tls",),
    ("navigator", "userAgent"),
    ("navigator", "appVersion"),
    ("navigator", "userAgentData", "brands"),
    ("navigator", "userAgentData", "fullVersionList"),
)


def check_device(entry: dict[str, Any], file_name: str) -> None:
    """Refuse a device file that breaks the format of spec 2.3. The error names the file."""
    _require(entry, TOP_FIELDS, file_name, "")
    if entry["id"] + ".json" != file_name:
        raise CatalogError(f"{file_name}: the file name must be {entry['id']}.json")
    if entry["platform"] not in PLATFORMS:
        raise CatalogError(f"{file_name}: unknown platform {entry['platform']!r}")
    if entry["class"] not in CLASSES:
        raise CatalogError(f"{file_name}: unknown class {entry['class']!r}")
    if not isinstance(entry.get("retired", False), bool):
        raise CatalogError(f"{file_name}: retired must be true or false")
    device = _object(entry["device"], file_name, "device")
    _require(device, DEVICE_FIELDS, file_name, "device.")
    navigator = _object(device["navigator"], file_name, "device.navigator")
    _require(navigator, NAVIGATOR_FIELDS, file_name, "device.navigator.")
    _object(navigator["userAgentData"], file_name, "device.navigator.userAgentData")
    _refuse_release_fields(device, file_name)


def _require(value: dict[str, Any], fields: tuple[str, ...], file_name: str, prefix: str) -> None:
    for field in fields:
        if field not in value:
            raise CatalogError(f"{file_name}: missing required field {prefix}{field}")


def _object(value: Any, file_name: str, where: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise CatalogError(f"{file_name}: {where} must be an object")
    return value


def _refuse_release_fields(device: dict[str, Any], file_name: str) -> None:
    for path in RELEASE_FIELDS:
        node: Any = device
        for key in path[:-1]:
            node = node[key]
        if path[-1] in node:
            dotted = ".".join(("device", *path))
            raise CatalogError(f"{file_name}: {dotted} is a Chrome release field")
