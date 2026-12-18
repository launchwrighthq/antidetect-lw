"""A fake core transport and a fake page for the runner tests. No test reaches the live core."""

from __future__ import annotations

from typing import Any

from antidetect_client_python import AntidetectError, DaemonUnreachable

EXIT_IP = "203.0.113.7"
HOST_IPV4 = "198.51.100.9"
DESKTOP_DEVICE = "desk-1"
PHONE_DEVICE = "pixel-ok"
DEVICES = [
    {
        "id": DESKTOP_DEVICE,
        "os": "Windows",
        "formFactor": "desktop",
        "complete": True,
        "stale": False,
        "needsVersionBump": False,
    },
    {
        "id": "pixel-stale",
        "os": "Android",
        "formFactor": "mobile",
        "complete": True,
        "stale": True,
        "needsVersionBump": False,
    },
    {
        "id": "pixel-partial",
        "os": "Android",
        "formFactor": "mobile",
        "complete": False,
        "stale": False,
        "needsVersionBump": False,
    },
    {
        "id": PHONE_DEVICE,
        "os": "Android",
        "formFactor": "mobile",
        "complete": True,
        "stale": False,
        "needsVersionBump": False,
    },
]


class FakeTransport:
    """Answers the core routes of a run and records each call as (method, path, body).

    fail_launch maps the launch number (1 for the first POST .../launch) to the error it raises.
    """

    def __init__(
        self,
        *,
        source_proxy: bool = True,
        leftovers: tuple[str, ...] = (),
        fail_launch: dict[int, Exception] | None = None,
        down: bool = False,
        display: str = "hidden",
    ) -> None:
        self.calls: list[tuple[str, str, Any]] = []
        self.source_proxy = source_proxy
        self.leftovers = leftovers
        self.fail_launch = fail_launch or {}
        self.down = down
        self.display = display
        self.clones: list[str] = []
        self.presets: dict[str, str] = {}
        self.launch_count = 0
        self.closed = False

    def request(
        self,
        method: str,
        path: str,
        body: dict[str, Any] | None = None,
        timeout_s: float | None = None,
    ) -> Any:
        self.calls.append((method, path, body))
        if self.down:
            raise DaemonUnreachable("daemon_unreachable", "no daemon answers", None)
        return self._answer(method, path.split("?")[0], body)

    def close(self) -> None:
        self.closed = True

    def calls_to(self, method: str, suffix: str) -> list[tuple[str, str, Any]]:
        return [call for call in self.calls if call[0] == method and call[1].endswith(suffix)]

    def deleted(self) -> list[str]:
        return [
            path.split("/")[3].split("?")[0] for method, path, _ in self.calls if method == "DELETE"
        ]

    def _answer(self, method: str, path: str, body: Any) -> Any:
        parts = path.strip("/").split("/")
        if path == "/api/health":
            return {"status": "ok"}
        if path == "/api/profiles":
            names = [{"id": f"old-{i}", "name": n} for i, n in enumerate(self.leftovers)]
            return [{"id": "src", "name": "my profile"}, *names]
        if path == "/api/devices":
            return DEVICES
        if parts[:2] == ["api", "devices"]:
            return self._device(parts[2])
        if parts[:2] == ["api", "profiles"] and len(parts) >= 3:
            return self._profile(method, parts[2], parts[3:], body)
        raise AssertionError(f"the fake core has no route {method} {path}")

    def _device(self, device_id: str) -> Any:
        if device_id not in {d["id"] for d in DEVICES}:
            raise AntidetectError("not_found", f"no device {device_id}", 404)
        mobile = device_id.startswith("pixel")
        return {"id": device_id, "config": {"device": device_id, "mobile": mobile}}

    def _profile(self, method: str, profile_id: str, rest: list[str], body: Any) -> Any:
        route = (method, "/".join(rest))
        if route == ("GET", ""):
            return self._detail(profile_id)
        if route == ("POST", "clone"):
            clone_id = f"clone-{len(self.clones) + 1}"
            self.clones.append(clone_id)
            return {"id": clone_id}
        if route == ("PATCH", ""):
            preset = (body.get("options") or {}).get("hardwarePresetId")
            if preset:
                self.presets[profile_id] = preset
            return {"id": profile_id}
        if route == ("POST", "launch"):
            return self._launch()
        if route in {("POST", "stop"), ("DELETE", "")}:
            return None
        if route == ("POST", "proxy/check"):
            return {
                "reachable": True,
                "exitIp": EXIT_IP,
                "country": "DE",
                "timezone": "Europe/Berlin",
                "error": None,
                "intel": {"city": "Berlin", "geo": {"lat": 52.5, "lon": 13.4}},
            }
        if route == ("GET", "extensions"):
            return {"launchSet": [{"id": "ext-1", "name": "Example"}]}
        raise AssertionError(f"the fake core has no route {method} {profile_id}/{'/'.join(rest)}")

    def _detail(self, profile_id: str) -> dict[str, Any]:
        if profile_id not in {"src", *self.clones}:
            raise AntidetectError("not_found", f"no profile {profile_id}", 404)
        proxy = {"id": "px", "host": "proxy.example"} if self.source_proxy else None
        return {
            "id": profile_id,
            "proxy": proxy,
            "deviceProfileId": DESKTOP_DEVICE,
            "options": {"hardwarePresetId": self.presets.get(profile_id)},
            "engine": {"major": 141},
        }

    def _launch(self) -> dict[str, Any]:
        self.launch_count += 1
        error = self.fail_launch.get(self.launch_count)
        if error is not None:
            raise error
        return {"display": self.display, "sessionId": f"s{self.launch_count}"}


class FakePage:
    def __init__(self) -> None:
        self.urls: list[str] = []

    def navigate(self, url: str, wait: str = "load") -> str:
        self.urls.append(url)
        return url

    def evaluate(self, script: str, arg: Any = None, *, world: str = "isolated") -> Any:
        return f"text of {self.urls[-1] if self.urls else 'nothing'}"

    def content(self) -> str:
        return "<html></html>"

    def screenshot(self) -> bytes:
        return b"\x89PNG fake"
