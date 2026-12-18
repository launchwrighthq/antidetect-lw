"""The session factories of the contract suite (spec D7).

The fake backend hands out FakeSession objects, and a test scripts the answers that the fake
engine gives. The daemon backend opens real Sessions on a daemon with the fake engine: the one at
ANTIDETECT_CLIENT_DAEMON_URL, or one that daemon_process starts. Select it with -m daemon.
"""

from __future__ import annotations

import os
from collections.abc import Callable, Iterator
from dataclasses import dataclass
from itertools import count
from pathlib import Path
from typing import Any

import httpx
import pytest
from base_page import URL, script_base_page
from challenge_page import CHALLENGE_URL, QUOTED_SELECTOR, TOKEN_INPUT
from daemon_process import data_dir, running_daemon

from antidetect_client_python import Client
from antidetect_client_python.testing import FakeClient

DAEMON_URL_ENV = "ANTIDETECT_CLIENT_DAEMON_URL"


@dataclass
class Backend:
    name: str
    open: Callable[[], Any]
    # The Client (or FakeClient) that open uses, for the profile members of spec 2.7.
    client: Any
    device_id: str
    # True when the session answers only what a test scripts.
    scripted: bool
    # The daemon, or None on the fake.
    url: str | None = None

    def script(self, session: Any, method: str, value: Any) -> None:
        if self.scripted:
            session.answer(method, value)

    def challenge_page(self, session: Any) -> None:
        """Show the challenge page: the scripted copy on the fake, a navigation on the daemon."""
        if self.scripted:
            session.page(text="Welcome", inputs={TOKEN_INPUT: "", QUOTED_SELECTOR: None})
        else:
            session.navigate(CHALLENGE_URL)

    def base_page(self, session: Any, url: str = URL) -> Any:
        """Navigate to url; on the fake, script the page the fake engine builds first."""
        if self.scripted:
            script_base_page(session, url)
        return session.navigate(url)

    def save_domain_rule(self, profile_id: str, domains: list[str], proxy: str) -> None:
        """Save a domain rule of a stopped profile, which the core does not check. A Session
        needs a running profile, so this posts the tool. The fake has no stopped profile."""
        if self.scripted:
            return
        path = f"/api/profiles/{profile_id}/tools/set_domain_proxy"
        body = {"domains": domains, "proxy": proxy}
        httpx.post(f"{self.url}{path}", json=body, timeout=30).raise_for_status()

    def fake_only(self, session: Any, call: Callable[[Any], Any]) -> None:
        """Script fake state that the fake engine builds by itself."""
        if self.scripted:
            call(session)


@dataclass(frozen=True)
class DaemonTarget:
    url: str
    device_id: str
    # The daemon's data folder, or None for a daemon that ANTIDETECT_CLIENT_DAEMON_URL names.
    data_dir: Path | None


def desktop_device(url: str) -> str:
    health = httpx.get(f"{url}/api/health", timeout=10).json()
    if health.get("engine") != "fake":
        raise RuntimeError(f"the daemon at {url} runs the {health.get('engine')} engine, not fake")
    devices = httpx.get(f"{url}/api/devices", timeout=30).json()
    for device in devices:
        if device.get("formFactor") == "desktop":
            return device["id"]
    raise RuntimeError(f"the daemon at {url} lists no desktop device")


@pytest.fixture(scope="session")
def daemon_target(tmp_path_factory: pytest.TempPathFactory) -> Iterator[DaemonTarget]:
    url = os.environ.get(DAEMON_URL_ENV)
    if url:
        yield DaemonTarget(url, desktop_device(url), None)
        return
    workdir: Path = tmp_path_factory.mktemp("daemon")
    with running_daemon(workdir) as started:
        yield DaemonTarget(started, desktop_device(started), data_dir(workdir))


@pytest.fixture(
    params=["fake", pytest.param("daemon", marks=pytest.mark.daemon)],
)
def backend(request: pytest.FixtureRequest) -> Iterator[Backend]:
    if request.param == "fake":
        fake_client = FakeClient()

        def open_fake() -> Any:
            return fake_client.open_ephemeral(device_id="dev")

        yield Backend("fake", open_fake, fake_client, "dev", True)
        return
    target: DaemonTarget = request.getfixturevalue("daemon_target")
    numbers = count(1)
    with Client(target.url) as client:

        def open_session() -> Any:
            name = f"contract-{request.node.name}-{next(numbers)}"
            return client.open_ephemeral(device_id=target.device_id, name=name)

        yield Backend("daemon", open_session, client, target.device_id, False, target.url)


@pytest.fixture
def session(backend: Backend) -> Iterator[Any]:
    session = backend.open()
    try:
        yield session
    finally:
        session.close()
