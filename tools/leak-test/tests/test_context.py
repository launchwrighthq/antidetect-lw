import base64
import gzip
import json

import httpx
import pytest
from antidetect_client_python import AntidetectError

from fakecore import FakeTransport
from leak_test import context, plan
from leak_test.model import Context, Exit, Host

LAN = "192.168.1.20"  # publish-audit: allow LAN range that the checks classify
IP_ADDR = json.dumps(
    [
        {
            "ifname": "lo",
            "addr_info": [
                {"family": "inet", "local": "127.0.0.1", "scope": "host"},
                {"family": "inet6", "local": "::1", "scope": "host"},
            ],
        },
        {
            "ifname": "wlan0",
            "addr_info": [
                {"family": "inet", "local": LAN, "scope": "global"},
                {"family": "inet6", "local": "fe80::1", "scope": "link"},
            ],
        },
        {"ifname": "down0"},
    ]
)


def answers(by_host):
    def handle(request):
        status, text = by_host[request.url.host]
        return httpx.Response(status, text=text)

    return httpx.Client(transport=httpx.MockTransport(handle))


def test_local_addresses_skip_loopback():
    assert context.parse_ip_addr(IP_ADDR) == (LAN, "fe80::1")


def test_host_addresses_read_both_families(monkeypatch):
    monkeypatch.setattr(context, "local_addresses", lambda: (LAN,))
    client = answers(
        {"api.ipify.org": (200, "198.51.100.9\n"), "api6.ipify.org": (200, "2001:db8::9")}
    )
    host = context.host_addresses(print, client)
    assert (host.public_ipv4, host.public_ipv6) == ("198.51.100.9", "2001:db8::9")
    assert host.addresses() == {"198.51.100.9", "2001:db8::9", LAN}


def test_no_ipv6_is_logged_and_none(monkeypatch):
    monkeypatch.setattr(context, "local_addresses", lambda: ())
    client = answers({"api.ipify.org": (200, "198.51.100.9"), "api6.ipify.org": (503, "")})
    logs: list[str] = []
    assert context.host_addresses(logs.append, client).public_ipv6 is None
    assert "no host public IPv6" in logs[0]


def test_no_ipv4_stops_the_run(monkeypatch):
    monkeypatch.setattr(context, "local_addresses", lambda: ())
    client = answers(
        {"api.ipify.org": (200, "2001:db8::9"), "api6.ipify.org": (200, "2001:db8::9")}
    )
    with pytest.raises(plan.StartError, match="IPv4"):
        context.host_addresses(print, client)


def test_an_unreachable_proxy_stops_the_run():
    class DeadProxy(FakeTransport):
        def request(self, method, path, body=None, timeout_s=None):
            if path.endswith("/proxy/check"):
                return {"reachable": False, "exitIp": None, "error": "auth rejected"}
            return super().request(method, path, body, timeout_s)

    with pytest.raises(plan.StartError, match="auth rejected"):
        context.proxy_exit(plan.Core(DeadProxy()), "src")


def test_a_preset_id_outside_the_catalog_reads_the_preset_list():
    class Presets(FakeTransport):
        def request(self, method, path, body=None, timeout_s=None):
            if path == "/api/presets":
                return [{"id": "my-preset", "deviceConfig": {"preset": True}}]
            return super().request(method, path, body, timeout_s)

    assert context.device_config(plan.Core(Presets()), "my-preset") == {"preset": True}


def test_a_core_with_no_extension_library_gives_no_extensions():
    class NoLibrary(FakeTransport):
        def request(self, method, path, body=None, timeout_s=None):
            if path.endswith("/extensions"):
                raise AntidetectError("http_501", "not set up", 501)
            return super().request(method, path, body, timeout_s)

    assert context.extensions(plan.Core(NoLibrary()), "src") == ()


ENGINE_CONFIG = {"chromeVersion": "141.0.7390.54", "locale": "en-GB", "name": "Café"}
DATA_ROOT = "/home/user/.antidetect-lw"


def plain_switch(config):
    return json.dumps(config, ensure_ascii=True)


def compact_switch(config):
    raw = gzip.compress(plain_switch(config).encode("ascii"))
    return context.COMPACT_CONFIG_PREFIX + base64.b64encode(raw).decode("ascii")


def fake_proc(tmp_path, processes):
    """A proc root with one numbered folder per process, holding its NUL-joined cmdline."""
    for pid, args in processes.items():
        (tmp_path / str(pid)).mkdir()
        (tmp_path / str(pid) / "cmdline").write_bytes("\0".join(args).encode() + b"\0")
    (tmp_path / "self").mkdir()
    return tmp_path


def browser_args(profile_id, switch):
    return [
        "/opt/engine/chrome",
        f"--user-data-dir={DATA_ROOT}/user-data/{profile_id}",
        f"--antidetect-device-config={switch}",
        "--no-first-run",
    ]


@pytest.mark.parametrize("encode", [plain_switch, compact_switch])
def test_engine_config_reads_the_browser_process_of_the_profile(tmp_path, encode):
    proc = fake_proc(
        tmp_path,
        {
            10: ["/usr/bin/bash"],
            11: browser_args("other", plain_switch({"locale": "de-DE"})),
            12: browser_args("clone-1", encode(ENGINE_CONFIG)),
            13: [
                "/opt/engine/chrome",
                "--type=renderer",
                f"--antidetect-device-config={encode(ENGINE_CONFIG)}",
            ],
        },
    )
    assert context.engine_config("clone-1", proc) == ENGINE_CONFIG


def test_no_engine_process_is_an_engine_config_error(tmp_path):
    proc = fake_proc(tmp_path, {11: browser_args("other", plain_switch(ENGINE_CONFIG))})
    with pytest.raises(context.EngineConfigError, match="/user-data/clone-1"):
        context.engine_config("clone-1", proc)


def test_a_profile_process_without_the_config_arg_is_an_engine_config_error(tmp_path):
    args = ["/opt/engine/chrome", f"--user-data-dir={DATA_ROOT}/user-data/clone-1"]
    with pytest.raises(context.EngineConfigError, match="antidetect-device-config"):
        context.engine_config("clone-1", fake_proc(tmp_path, {12: args}))


def test_a_profile_id_that_only_prefixes_another_does_not_match(tmp_path):
    proc = fake_proc(tmp_path, {12: browser_args("clone-10", plain_switch(ENGINE_CONFIG))})
    with pytest.raises(context.EngineConfigError):
        context.engine_config("clone-1", proc)


def test_two_different_configs_for_one_profile_are_an_engine_config_error(tmp_path):
    proc = fake_proc(
        tmp_path,
        {
            12: browser_args("clone-1", plain_switch(ENGINE_CONFIG)),
            13: browser_args("clone-1", plain_switch({"locale": "de-DE"})),
        },
    )
    with pytest.raises(context.EngineConfigError, match="2 configs"):
        context.engine_config("clone-1", proc)


@pytest.mark.parametrize(
    "value", ["z:not base64!", "z:" + base64.b64encode(b"plain").decode(), "{", "[1]"]
)
def test_a_bad_switch_value_is_an_engine_config_error(value):
    with pytest.raises(context.EngineConfigError):
        context.decode_device_config(value)


def test_with_engine_config_keeps_the_catalog_config_in_extra():
    ctx = Context(
        "A1",
        "desktop",
        "p",
        {"locale": "en-US"},
        Exit(ip="203.0.113.7"),
        Host(None, None),
        extra={"device_id": "d"},
    )
    used = context.with_engine_config(ctx, ENGINE_CONFIG)
    assert used.config == ENGINE_CONFIG
    assert used.extra == {"device_id": "d", "catalog_config": {"locale": "en-US"}}


@pytest.mark.parametrize("encode", [plain_switch, compact_switch])
def test_engine_config_reads_a_rewritten_process_title(tmp_path, encode):
    """Chrome sets the browser process title to its args joined with spaces (one cmdline arg)."""
    config = {**ENGINE_CONFIG, "navigator": {"vendor": "Google Inc. --not-a-flag"}}
    title = " ".join(browser_args("clone-1", encode(config)) + ["--class=x"])
    proc = fake_proc(tmp_path, {20: [title], 21: [" ".join(browser_args("clone-10", "{}"))]})
    assert context.engine_config("clone-1", proc) == config
