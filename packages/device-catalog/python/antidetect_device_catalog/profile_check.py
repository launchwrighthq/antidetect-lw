import math
import re
from collections.abc import Callable
from typing import Any

from .device_check import PLATFORMS
from .errors import CatalogError

Check = Callable[[Any], bool]

OS_PROFILE_FIELDS = ("voices", "firstCallVoiceCount", "voiceTiming", "emojiFamily", "genericFonts")
GENERIC_FONTS = ("sansSerif", "serif", "monospace", "systemUi")
SPEAK_EVENTS = ("start", "boundary", "end")
GPU_OVERRIDE_FIELDS = ("webgl", "webgl2", "webgpu")
OVERRIDE_KEYS = (*GPU_OVERRIDE_FIELDS, "check", "source")


def _is_string(value: Any) -> bool:
    return isinstance(value, str) and value != ""


def _is_number(value: Any) -> bool:
    return isinstance(value, int | float) and not isinstance(value, bool) and math.isfinite(value)


def _is_text(value: Any) -> bool:
    return isinstance(value, str)


def _is_bool(value: Any) -> bool:
    return isinstance(value, bool)


def _is_object(value: Any) -> bool:
    return isinstance(value, dict)


def _is_string_list(value: Any) -> bool:
    return isinstance(value, list) and all(isinstance(item, str) for item in value)


SOURCE_FIELDS: tuple[tuple[str, Check], ...] = (
    ("source", _is_string),
    ("chromeVersion", _is_string),
    ("date", _is_string),
    ("file", _is_string),
    ("inferred", _is_bool),
)
VOICE_FIELDS: tuple[tuple[str, Check], ...] = (
    ("name", _is_string),
    ("lang", _is_string),
    ("localService", _is_bool),
    ("default", _is_bool),
    ("voiceURI", _is_string),
)


# Chrome on Android with the passthrough command decoder reports the driver renderer inside
# "ANGLE (<vendor>, <renderer>, OpenGL ES <version>)"; the validating decoder reports <renderer>
# alone. Both forms give one gpu key.
ANGLE_GLES = re.compile(r"ANGLE \(([^,]+), (.+), OpenGL ES [0-9.]+\)")


def gpu_key(unmasked_renderer: str) -> str:
    """The gpu key of a WebGL renderer: lowercase, each run of other characters a "-"."""
    wrapped = ANGLE_GLES.fullmatch(unmasked_renderer)
    renderer = wrapped.group(2) if wrapped else unmasked_renderer
    return re.sub(r"[^a-z0-9]+", "-", renderer.lower()).strip("-")


def _field_errors(value: Any, fields: tuple[tuple[str, Check], ...], where: str) -> list[str]:
    if not isinstance(value, dict):
        return [f"{where} must be an object"]
    return [f"invalid field {where}.{name}" for name, check in fields if not check(value.get(name))]


WEBGL_FIELDS: tuple[tuple[str, Check], ...] = (
    ("parameters", _is_object),
    ("extensions", _is_string_list),
)


def _webgl_errors(value: Any, where: str) -> list[str]:
    return _field_errors(value, WEBGL_FIELDS, where)


def _webgpu_errors(value: Any, where: str) -> list[str]:
    """architecture may be "": Dawn reports that for a device id outside its table."""
    if value is None:
        return []
    fields = (("info", _is_object), ("features", _is_string_list), ("limits", _is_object))
    errors = _field_errors(value, fields, where)
    if errors:
        return errors
    info = (("vendor", _is_string), ("architecture", _is_text))
    errors += _field_errors(value["info"], info, f"{where}.info")
    errors += [
        f"invalid field {where}.limits.{name}"
        for name, limit in value["limits"].items()
        if not _is_number(limit)
    ]
    return errors


def _override_errors(value: Any) -> list[str]:
    if value is None:
        return []
    if not isinstance(value, dict):
        return ["osOverrides must be an object"]
    errors = []
    for os_key, override in value.items():
        where = f"osOverrides.{os_key}"
        if not isinstance(override, dict):
            errors.append(f"{where} must be an object")
            continue
        unknown = [name for name in override if name not in OVERRIDE_KEYS]
        errors += [f"unknown field {where}.{name}" for name in unknown]
        for name in ("webgl", "webgl2"):
            if name in override:
                errors += _webgl_errors(override[name], f"{where}.{name}")
        errors += _webgpu_errors(override.get("webgpu"), f"{where}.webgpu")
        errors += _field_errors(override.get("source"), SOURCE_FIELDS, f"{where}.source")
    return errors


def _speak_event_errors(value: Any) -> list[str]:
    if value is None:
        return []
    if isinstance(value, list) and value and all(event in SPEAK_EVENTS for event in value):
        return []
    return [f"invalid field profile.speakEvents, expected a list of {', '.join(SPEAK_EVENTS)}"]


def _extra_font_errors(value: Any) -> list[str]:
    if value is None:
        return []
    if not isinstance(value, list):
        return ["invalid field profile.extraFonts, expected a list"]
    fields = (("family", _is_string), ("source", _is_string))
    errors = [
        error
        for index, entry in enumerate(value)
        for error in _field_errors(entry, fields, f"extraFonts[{index}]")
    ]
    families = [
        entry["family"]
        for entry in value
        if isinstance(entry, dict) and _is_string(entry.get("family"))
    ]
    if len(set(families)) != len(families):
        errors.append("profile.extraFonts names a family twice")
    return errors


def _os_errors(value: dict[str, Any], key: str) -> list[str]:
    top = (
        ("osKey", _is_string),
        ("label", _is_string),
        ("firstCallVoiceCount", _is_number),
        ("emojiFamily", _is_string),
    )
    errors = _field_errors(value, top, "profile")
    if value.get("osKey") != key:
        errors.append(f"osKey {value.get('osKey')} differs from the file name")
    voices = value.get("voices")
    if not isinstance(voices, list):
        errors.append("invalid field profile.voices")
    else:
        for index, voice in enumerate(voices):
            errors += _field_errors(voice, VOICE_FIELDS, f"voices[{index}]")
    timing = (("charsPerSecond", _is_number),)
    errors += _field_errors(value.get("voiceTiming"), timing, "voiceTiming")
    errors += _speak_event_errors(value.get("speakEvents"))
    fonts = tuple((name, _is_string) for name in GENERIC_FONTS)
    errors += _field_errors(value.get("genericFonts"), fonts, "genericFonts")
    errors += _extra_font_errors(value.get("extraFonts"))
    check = (("emojiShapeHash", _is_string), ("fontWidths", _is_string))
    errors += _field_errors(value.get("check"), check, "check")
    sources = value.get("sources") if isinstance(value.get("sources"), dict) else {}
    for field in OS_PROFILE_FIELDS:
        errors += _field_errors(sources.get(field), SOURCE_FIELDS, f"sources.{field}")
    return errors


def _gpu_errors(value: dict[str, Any], key: str) -> list[str]:
    top = (("gpuKey", _is_string), ("unmaskedVendor", _is_string), ("unmaskedRenderer", _is_string))
    errors = _field_errors(value, top, "profile")
    if value.get("gpuKey") != key:
        errors.append(f"gpuKey {value.get('gpuKey')} differs from the file name")
    renderer = value.get("unmaskedRenderer")
    if isinstance(renderer, str) and gpu_key(renderer) != key:
        errors.append(f"file name differs from the gpu key of the renderer, {gpu_key(renderer)}")
    errors += _webgl_errors(value.get("webgl"), "webgl")
    errors += _webgl_errors(value.get("webgl2"), "webgl2")
    errors += _webgpu_errors(value.get("webgpu"), "webgpu")
    errors += _override_errors(value.get("osOverrides"))
    errors += _field_errors(value.get("source"), SOURCE_FIELDS, "source")
    return errors


def _raise_on(errors: list[str], kind: str, file_name: str) -> None:
    if errors:
        raise CatalogError(f"{kind} file {file_name} is invalid: {'; '.join(errors)}")


def check_os_profile(value: dict[str, Any], file_name: str) -> None:
    _raise_on(_os_errors(value, file_name.removesuffix(".json")), "OS profile", file_name)


def check_gpu_profile(value: dict[str, Any], file_name: str) -> None:
    _raise_on(_gpu_errors(value, file_name.removesuffix(".json")), "GPU profile", file_name)


def _rule_errors(rule: Any, index: int) -> list[str]:
    where = f"rules[{index}]"
    errors = _field_errors(rule, (("osKey", _is_string),), where)
    if not isinstance(rule, dict):
        return errors
    if rule.get("platform") not in PLATFORMS:
        errors.append(f"unknown platform {rule.get('platform')} in {where}")
    for bound in ("minMajor", "maxMajor"):
        if bound in rule and (not isinstance(rule[bound], int) or isinstance(rule[bound], bool)):
            errors.append(f"invalid field {where}.{bound}")
    if "modelPrefix" in rule and not _is_string(rule["modelPrefix"]):
        errors.append(f"invalid field {where}.modelPrefix")
    return errors


def check_os_key_rules(value: dict[str, Any], file_name: str) -> list[dict[str, Any]]:
    rules = value.get("rules")
    if not isinstance(rules, list):
        raise CatalogError(f"OS key file {file_name} must hold a rules list")
    errors = [error for index, rule in enumerate(rules) for error in _rule_errors(rule, index)]
    _raise_on(errors, "OS key", file_name)
    return rules
