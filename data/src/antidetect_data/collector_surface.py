"""The collector surface sanitizer (spec section 2.3, A8).

The public collector records only the fingerprint surface of spec section 2.2.
This module keeps an allowlist of surface keys and drops every other field, so a
stored sample carries no personal data. It also tags a surface with its device
class from the OS and the mobile flag.
"""

from typing import Any

from antidetect_data import knowledge

_NAVIGATOR_KEYS = (
    "userAgent",
    "appVersion",
    "platform",
    "vendor",
    "hardwareConcurrency",
    "deviceMemory",
    "languages",
    "maxTouchPoints",
)
_UA_DATA_KEYS = (
    "brands",
    "mobile",
    "model",
    "platform",
    "platformVersion",
    "fullVersionList",
    "architecture",
    "bitness",
    "wow64",
)
_SCREEN_KEYS = (
    "width",
    "height",
    "availWidth",
    "availHeight",
    "colorDepth",
    "pixelDepth",
    "devicePixelRatio",
    "orientation",
)
_WEBGL_KEYS = ("unmaskedVendor", "unmaskedRenderer", "parameters", "extensions", "shaderPrecision")
_NETWORK_KEYS = ("effectiveType", "downlink", "rtt", "saveData")
_SENSOR_KEYS = (
    "available",
    "sampleRateHz",
    "deviceMotion",
    "deviceOrientation",
    "accelerometer",
    "gyroscope",
    "magnetometer",
)
_BATTERY_KEYS = ("charging", "level", "chargingTime", "dischargingTime")
_PLUGIN_KEYS = ("name", "description", "filename")
_MIME_KEYS = ("type", "description", "suffixes")
_VOICE_KEYS = ("name", "lang", "default")


def _pick(source: Any, keys: tuple[str, ...]) -> dict[str, Any]:
    if not isinstance(source, dict):
        return {}
    return {key: source[key] for key in keys if key in source}


def _pick_list(source: Any, keys: tuple[str, ...]) -> list[dict[str, Any]]:
    if not isinstance(source, list):
        return []
    return [_pick(item, keys) for item in source]


def _media_devices(source: Any) -> list[dict[str, Any]]:
    # Keep the kind only. A label or a groupId can identify a person's hardware.
    if not isinstance(source, list):
        return []
    result = []
    for item in source:
        if isinstance(item, dict) and "kind" in item:
            result.append({"kind": item["kind"], "label": "", "groupId": ""})
    return result


def strip_to_surface(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, dict):
        return {}
    navigator = payload.get("navigator", {})
    surface: dict[str, Any] = {}
    for key in ("chromeVersion", "timezone", "locale", "firstDayOfWeek", "fonts"):
        if key in payload:
            surface[key] = payload[key]
    nav = _pick(navigator, _NAVIGATOR_KEYS)
    if isinstance(navigator, dict) and "userAgentData" in navigator:
        nav["userAgentData"] = _pick(navigator["userAgentData"], _UA_DATA_KEYS)
    surface["navigator"] = nav
    surface["screen"] = _pick(payload.get("screen"), _SCREEN_KEYS)
    surface["webgl"] = _pick(payload.get("webgl"), _WEBGL_KEYS)
    surface["networkInfo"] = _pick(payload.get("networkInfo"), _NETWORK_KEYS)
    surface["sensors"] = _pick(payload.get("sensors"), _SENSOR_KEYS)
    surface["battery"] = _pick(payload.get("battery"), _BATTERY_KEYS)
    surface["mediaDevices"] = _media_devices(payload.get("mediaDevices"))
    surface["plugins"] = _pick_list(payload.get("plugins"), _PLUGIN_KEYS)
    surface["mimeTypes"] = _pick_list(payload.get("mimeTypes"), _MIME_KEYS)
    surface["voices"] = _pick_list(payload.get("voices"), _VOICE_KEYS)
    return surface


def device_class_for_surface(surface: dict[str, Any]) -> str:
    navigator = surface.get("navigator", {})
    ua_data = navigator.get("userAgentData", {}) if isinstance(navigator, dict) else {}
    platform = ua_data.get("platform") or ""
    mobile = bool(ua_data.get("mobile"))
    if platform:
        return knowledge.classify_device(platform, mobile)
    user_agent = navigator.get("userAgent", "") if isinstance(navigator, dict) else ""
    os_name = knowledge.os_from_user_agent(user_agent)
    is_mobile = "Mobile" in user_agent
    if os_name is None:
        return "android-phone" if is_mobile else "windows-desktop"
    return knowledge.classify_device(os_name, is_mobile)
