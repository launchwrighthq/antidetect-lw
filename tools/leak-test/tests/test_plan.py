import pytest
from antidetect_client_python import AntidetectError

from fakecore import DEVICES, PHONE_DEVICE, FakeTransport
from leak_test import plan


def core_of(transport: FakeTransport) -> plan.Core:
    return plan.Core(transport)


def test_phone_device_is_the_first_complete_current_android():
    assert plan.pick_phone_device(DEVICES) == PHONE_DEVICE


def test_no_presentable_phone_device_stops_the_run():
    with pytest.raises(plan.StartError, match="--phone-device"):
        plan.pick_phone_device(DEVICES[:3])


def test_a_source_with_no_proxy_stops_the_run():
    with pytest.raises(plan.StartError, match="no proxy"):
        plan.load_source(core_of(FakeTransport(source_proxy=False)), "src")


def test_an_unknown_source_stops_the_run():
    with pytest.raises(plan.StartError, match="no profile nope"):
        plan.load_source(core_of(FakeTransport()), "nope")


def test_launch_sends_display_hidden():
    transport = FakeTransport()
    plan.launch_hidden(core_of(transport), "clone-1")
    [(_, path, body)] = transport.calls_to("POST", "/launch")
    assert path == "/api/profiles/clone-1/launch"
    assert body["display"] == "hidden"


def test_display_unavailable_stops_the_run():
    error = AntidetectError("display_unavailable", "no Wayland compositor", 422)
    transport = FakeTransport(fail_launch={1: error})
    with pytest.raises(plan.StartError, match="no hidden display"):
        plan.launch_hidden(core_of(transport), "clone-1")


def test_a_launch_that_is_not_hidden_is_stopped_and_stops_the_run():
    transport = FakeTransport(display="visible")
    with pytest.raises(plan.StartError, match="not hidden"):
        plan.launch_hidden(core_of(transport), "clone-1")
    assert transport.calls_to("POST", "clone-1/stop")


def test_clone_set_plans_a_twice_b_and_phone_and_deletes_every_clone():
    transport = FakeTransport(leftovers=("leak-test-A-old", "someone else"))
    logs: list[str] = []
    with plan.clone_set(core_of(transport), plan.PlanOptions("src"), logs.append) as launches:
        assert [(x.id, x.kind, x.profile_id) for x in launches] == [
            ("A1", "desktop", "clone-1"),
            ("A2", "desktop", "clone-1"),
            ("B", "desktop", "clone-2"),
            ("P", "phone", "clone-3"),
        ]
    renames = [body["name"] for _, _, body in transport.calls if body and "name" in body]
    assert all(name.startswith(plan.PREFIX) for name in renames) and len(renames) == 3
    assert transport.presets == {"clone-3": PHONE_DEVICE}
    assert transport.deleted() == ["old-0", "clone-1", "clone-2", "clone-3"]
    assert all(path.endswith("?permanent=true") for m, path, _ in transport.calls if m == "DELETE")
    assert logs == ["deleted the leftover clone leak-test-A-old"]


def test_a_desktop_device_sets_the_device_of_a_and_b():
    transport = FakeTransport()
    options = plan.PlanOptions("src", desktop_device="desk-1", phone=False)
    with plan.clone_set(core_of(transport), options, print) as launches:
        assert [x.id for x in launches] == ["A1", "A2", "B"]
    assert transport.presets == {"clone-1": "desk-1", "clone-2": "desk-1"}


def test_an_unknown_desktop_device_stops_before_any_clone():
    transport = FakeTransport()
    options = plan.PlanOptions("src", desktop_device="nope")
    with pytest.raises(plan.StartError, match="no device nope"):
        with plan.clone_set(core_of(transport), options, print):
            pass
    assert transport.clones == []


def test_a_failure_inside_the_set_still_deletes_every_clone():
    transport = FakeTransport()
    with pytest.raises(RuntimeError):
        with plan.clone_set(core_of(transport), plan.PlanOptions("src"), print):
            raise RuntimeError("the run broke")
    assert transport.deleted() == ["clone-1", "clone-2", "clone-3"]


def test_keep_profiles_deletes_nothing():
    transport = FakeTransport()
    logs: list[str] = []
    options = plan.PlanOptions("src", keep_profiles=True)
    with plan.clone_set(core_of(transport), options, logs.append):
        pass
    assert transport.deleted() == []
    assert "clone-1, clone-2, clone-3" in logs[-1]


def test_a_failed_delete_is_logged_and_the_rest_are_deleted():
    class FailFirstDelete(FakeTransport):
        def request(self, method, path, body=None, timeout_s=None):
            if method == "DELETE" and "clone-1" in path:
                self.calls.append((method, path, body))
                raise AntidetectError("conflict", "busy", 409)
            return super().request(method, path, body, timeout_s)

    transport = FailFirstDelete()
    logs: list[str] = []
    with plan.clone_set(core_of(transport), plan.PlanOptions("src"), logs.append):
        pass
    assert transport.deleted() == ["clone-1", "clone-2", "clone-3"]
    assert any("clone-1 failed" in line for line in logs)
