"""The context managers of expect_response, expect_navigation and expect_popup (spec 2.3, D3).

Each one reads or arms on enter, before the action in the with block, so a fast answer is not
lost. On a clean exit it waits and sets value. When the block raises, it does not wait.
"""

from __future__ import annotations

import base64
import time
from typing import Any, Protocol

from .driver import ToolDriver, field, without_none
from .errors import AntidetectError, TimeoutError
from .network import Request, Response
from .results import NavigationResult

# The engine drops an armed wait with no outcome call expireMs after the arm (engine-ipc.md).
# The with block runs between the arm and the outcome call, so it gets this much time on top of
# timeout_ms, up to the engine maximum.
BLOCK_MARGIN_MS = 120000
EXPIRE_MS_MAX = 600000
POPUP_POLL_S = 0.1


class TabLister(Protocol):
    def tabs(self) -> list[Any]: ...


class Expectation[T]:
    def __init__(self, driver: ToolDriver, timeout_ms: int) -> None:
        self.timeout_ms = timeout_ms
        self._driver = driver
        self._value: T | None = None
        self._done = False

    @property
    def value(self) -> T:
        if not self._done:
            raise RuntimeError("value is set when the with block ends without an error")
        return self._value  # type: ignore[return-value]

    def __exit__(self, exc_type: object, exc: BaseException | None, tb: object) -> None:
        if exc is not None:
            self._abandon()
            return
        self._value = self._finish()
        self._done = True

    def _finish(self) -> T:
        raise NotImplementedError

    def _abandon(self) -> None:
        return None


class ResponseWait(Expectation[Response]):
    def __init__(
        self,
        driver: ToolDriver,
        url: str,
        method: str | None,
        status: int | None,
        timeout_ms: int,
        max_body_bytes: int | None,
    ) -> None:
        super().__init__(driver, timeout_ms)
        self._arm_args = without_none({
            "url": url, "method": method, "status": status, "maxBodyBytes": max_body_bytes,
            "expireMs": min(timeout_ms + BLOCK_MARGIN_MS, EXPIRE_MS_MAX),
        })
        self._wait_id: str | None = None

    def __enter__(self) -> ResponseWait:
        result = self._driver._tool("arm_response_wait", self._arm_args)
        self._wait_id = field(result, "waitId", "arm_response_wait")
        return self

    def _finish(self) -> Response:
        args = {"waitId": self._wait_id, "timeoutMs": self.timeout_ms}
        try:
            outcome = self._driver._tool("response_wait_outcome", args, wait_ms=self.timeout_ms)
        except AntidetectError as error:
            if error.code != "no_such_wait":
                raise
            raise AntidetectError(
                "no_such_wait",
                f"the response wait {self._wait_id} is gone: it expires "
                f"{self._arm_args['expireMs']} ms after the arm, so the with block ran too long, "
                f"or the session closed ({error.message})",
                error.status,
            ) from error
        body_info = field(outcome, "body", "response_wait_outcome")
        body = base64.b64decode(body_info["dataBase64"], validate=True)
        request = Request(field(outcome, "request", "response_wait_outcome"), lambda: body)
        return Response(request, body, bool(body_info.get("truncated")))

    def _abandon(self) -> None:
        # timeoutMs 0 reads at once and clears the wait; timeout is the answer when no match came,
        # and no_such_wait when the wait expired already. Both leave no wait behind.
        try:
            self._driver._tool("response_wait_outcome", {"waitId": self._wait_id, "timeoutMs": 0})
        except TimeoutError:
            return
        except AntidetectError as error:
            if error.code != "no_such_wait":
                raise


class NavigationWait(Expectation[NavigationResult]):
    def __init__(self, driver: ToolDriver, wait: str, timeout_ms: int) -> None:
        super().__init__(driver, timeout_ms)
        self._wait = wait
        self._count = 0

    def __enter__(self) -> NavigationWait:
        state: Any = self._driver._tool("load_state", {})
        self._count = field(state, "navigationCount", "load_state")
        return self

    def _finish(self) -> NavigationResult:
        args = {
            "state": self._wait,
            "minNavigationCount": self._count + 1,
            "timeoutMs": self.timeout_ms,
        }
        state = self._driver._tool("wait_for_load_state", args, wait_ms=self.timeout_ms)
        return NavigationResult(field(state, "url", "wait_for_load_state"), state.get("status"))


class PopupWait(Expectation[Any]):
    """Lists the tab ids on enter. On exit, polls list_tabs for an id that was not there and
    gives the first such tab in list order (tabs spec 2.3, D2)."""

    def __init__(self, host: TabLister, timeout_ms: int) -> None:
        super().__init__(host, timeout_ms)  # type: ignore[arg-type]
        self._host = host
        self._known: set[str] = set()

    def __enter__(self) -> PopupWait:
        self._known = {tab.id for tab in self._host.tabs()}
        return self

    def _finish(self) -> Any:
        deadline = time.monotonic() + self.timeout_ms / 1000
        while True:
            for tab in self._host.tabs():
                if tab.id not in self._known:
                    return tab
            if time.monotonic() >= deadline:
                raise TimeoutError(
                    "timeout", f"no tab opened within {self.timeout_ms} ms after the block", None
                )
            time.sleep(POPUP_POLL_S)
