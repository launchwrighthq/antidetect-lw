"""The public device collector (spec section 2.3, A8, D4).

A WSGI app serves one page that reads the device surface and posts it to the
/collect endpoint. The endpoint strips the surface to the fingerprint fields,
tags the device class and stores one sample. It keeps no personal data and holds
no session state, so two app replicas share the one device store.
"""

import json
import uuid
from collections.abc import Callable, Iterable
from datetime import UTC, datetime
from pathlib import Path

from antidetect_data.collector_sample import CollectorSampleRecord
from antidetect_data.collector_surface import device_class_for_surface, strip_to_surface
from antidetect_data.store import DeviceStore

_MAX_BODY_BYTES = 262144

StartResponse = Callable[[str, list[tuple[str, str]]], object]

# The served page is a static asset, not Python source.
COLLECTOR_PAGE = Path(__file__).with_name("collector_page.html").read_bytes()


def _respond(
    start_response: StartResponse, status: str, content_type: str, body: bytes
) -> list[bytes]:
    start_response(status, [("Content-Type", content_type), ("Content-Length", str(len(body)))])
    return [body]


def _read_body(environ: dict) -> bytes:
    try:
        length = int(environ.get("CONTENT_LENGTH") or 0)
    except (TypeError, ValueError):
        length = 0
    if length <= 0:
        return b""
    return environ["wsgi.input"].read(min(length, _MAX_BODY_BYTES))


def _json_response(start_response: StartResponse, status: str, payload: dict) -> list[bytes]:
    body = json.dumps(payload).encode("utf-8")
    return _respond(start_response, status, "application/json", body)


def _handle_collect(
    environ: dict, start_response: StartResponse, store: DeviceStore
) -> list[bytes]:
    try:
        payload = json.loads(_read_body(environ) or b"{}")
    except json.JSONDecodeError:
        return _json_response(start_response, "400 Bad Request", {"error": "bad json"})
    surface = strip_to_surface(payload)
    if not surface.get("navigator", {}).get("userAgent"):
        return _json_response(start_response, "400 Bad Request", {"error": "no surface"})
    device_class = device_class_for_surface(surface)
    record = CollectorSampleRecord(
        id=uuid.uuid4().hex,
        device_class=device_class,
        collected_at=datetime.now(UTC).isoformat(),
        surface_json=json.dumps(surface, sort_keys=True),
    )
    store.add_collector_sample(record)
    return _json_response(
        start_response, "201 Created", {"stored": record.id, "deviceClass": device_class}
    )


def make_collector_app(store: DeviceStore) -> Callable[[dict, StartResponse], Iterable[bytes]]:
    def app(environ: dict, start_response: StartResponse) -> Iterable[bytes]:
        method = environ.get("REQUEST_METHOD", "GET")
        path = environ.get("PATH_INFO", "/")
        if method == "GET" and path == "/":
            return _respond(start_response, "200 OK", "text/html; charset=utf-8", COLLECTOR_PAGE)
        if method == "POST" and path == "/collect":
            return _handle_collect(environ, start_response, store)
        return _json_response(start_response, "404 Not Found", {"error": "not found"})

    return app
