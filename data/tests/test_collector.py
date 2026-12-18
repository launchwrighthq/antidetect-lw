"""Tests for the public collector: surface stripping and the store endpoint."""

import io
import json
from pathlib import Path

from antidetect_data.collector_app import make_collector_app
from antidetect_data.collector_surface import device_class_for_surface, strip_to_surface
from antidetect_data.joint_model import JointModel
from antidetect_data.store import DeviceStore

_ANDROID_PAYLOAD = {
    "navigator": {
        "userAgent": (
            "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36"  # publish-audit: allow UA
        ),
        "platform": "Linux armv8l",
        "vendor": "Google Inc.",
        "hardwareConcurrency": 8,
        "deviceMemory": 8,
        "languages": ["en-GB", "en"],
        "maxTouchPoints": 5,
        "userAgentData": {"mobile": True, "platform": "Android", "model": "Pixel 9"},
        "connectionType": "wifi",
    },
    "screen": {"width": 412, "height": 915, "devicePixelRatio": 2.625},
    "webgl": {"unmaskedVendor": "Qualcomm", "unmaskedRenderer": "Adreno (TM) 735"},
    "mediaDevices": [{"kind": "audioinput", "label": "Internal Mic", "groupId": "person-123"}],
    "timezone": "Europe/London",
    "locale": "en-GB",
    "clientIp": "203.0.113.4",
    "cookies": "session=secret",
}


def _call(app, method: str, path: str, body: bytes = b""):
    captured: dict[str, str] = {}

    def start_response(status, headers):
        captured["status"] = status

    environ = {
        "REQUEST_METHOD": method,
        "PATH_INFO": path,
        "CONTENT_LENGTH": str(len(body)),
        "wsgi.input": io.BytesIO(body),
    }
    chunks = app(environ, start_response)
    return captured["status"], b"".join(chunks)


def test_strip_drops_personal_data() -> None:
    surface = strip_to_surface(_ANDROID_PAYLOAD)
    assert "clientIp" not in surface
    assert "cookies" not in surface
    assert "connectionType" not in surface["navigator"]
    assert surface["mediaDevices"] == [{"kind": "audioinput", "label": "", "groupId": ""}]
    assert surface["navigator"]["userAgentData"]["model"] == "Pixel 9"


def test_classifies_android_surface() -> None:
    surface = strip_to_surface(_ANDROID_PAYLOAD)
    assert device_class_for_surface(surface) == "android-phone"


def test_collect_endpoint_stores_a_sample(tmp_path: Path) -> None:
    store = DeviceStore(tmp_path / "device.db")
    app = make_collector_app(store)
    status, body = _call(app, "POST", "/collect", json.dumps(_ANDROID_PAYLOAD).encode("utf-8"))
    assert status.startswith("201")
    result = json.loads(body)
    assert result["deviceClass"] == "android-phone"
    samples = store.list_collector_samples()
    assert len(samples) == 1
    assert samples[0].device_class == "android-phone"


def test_collected_class_is_known_to_the_generator(tmp_path: Path) -> None:
    store = DeviceStore(tmp_path / "device.db")
    app = make_collector_app(store)
    _call(app, "POST", "/collect", json.dumps(_ANDROID_PAYLOAD).encode("utf-8"))
    sample = store.list_collector_samples()[0]
    assert sample.device_class in JointModel.from_reference().class_names()


def test_collect_rejects_an_empty_surface(tmp_path: Path) -> None:
    store = DeviceStore(tmp_path / "device.db")
    app = make_collector_app(store)
    status, _ = _call(app, "POST", "/collect", b"{}")
    assert status.startswith("400")
    assert store.list_collector_samples() == []


def test_root_serves_the_page(tmp_path: Path) -> None:
    store = DeviceStore(tmp_path / "device.db")
    app = make_collector_app(store)
    status, body = _call(app, "GET", "/")
    assert status.startswith("200")
    assert b"Share your device profile" in body
