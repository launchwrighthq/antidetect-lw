import json

import pytest
from antidetect_client_python import AntidetectError

from fakecore import EXIT_IP, HOST_IPV4, FakePage, FakeTransport
from leak_test import cli, context, plan
from leak_test.model import Check, Host, broken, row


def ip_check(verdict):
    def judge(reading, ctx):
        if verdict == "broken":
            return [broken("C1", "ip", "the IP on the page")]
        return [row("C1", "ip", ctx.exit.ip, reading["ip"], verdict)]

    return Check(
        id="C1",
        name="ip",
        group="net",
        url="https://example.test/ip",
        collect=lambda page, ctx: {"ip": EXIT_IP},
        judge=judge,
    )


@pytest.fixture
def fake_run(monkeypatch, tmp_path):
    """Wire cli.main to a fake core, a fake host and a fake page. Returns a setup function."""

    def setup(verdict="pass", **transport_options):
        transport = FakeTransport(**transport_options)
        monkeypatch.setattr(cli, "Transport", lambda base_url, timeout_s: transport)
        monkeypatch.setattr(cli, "catalogue", lambda: (ip_check(verdict),))
        monkeypatch.setattr(context, "host_addresses", lambda log: Host(HOST_IPV4, None, ()))
        monkeypatch.setattr(plan, "attach_session", lambda core, profile_id: FakePage())
        monkeypatch.setattr(context, "engine_config", lambda profile_id: {"profile": profile_id})
        return transport

    return setup


def main(tmp_path, *extra):
    return cli.main(["--from", "src", "--out", str(tmp_path), *extra])


def test_help_prints_the_options_of_spec_2_2(capsys):
    with pytest.raises(SystemExit) as stopped:
        cli.main(["--help"])
    assert stopped.value.code == 0
    text = capsys.readouterr().out
    for option in (
        "--from",
        "--core",
        "--checks",
        "--groups",
        "--desktop-device",
        "--phone-device",
        "--no-phone",
        "--out",
        "--keep-profiles",
    ):
        assert option in text


@pytest.mark.parametrize(("verdict", "code"), [("pass", 0), ("fail", 1), ("broken", 2)])
def test_exit_code_follows_the_rows(fake_run, tmp_path, verdict, code):
    transport = fake_run(verdict)
    assert main(tmp_path) == code
    assert transport.closed
    assert transport.deleted() == ["clone-1", "clone-2", "clone-3"]


def test_core_down_exits_3(fake_run, tmp_path):
    fake_run(down=True)
    assert main(tmp_path) == 3


def test_source_with_no_proxy_exits_3_and_clones_nothing(fake_run, tmp_path):
    transport = fake_run(source_proxy=False)
    assert main(tmp_path) == 3
    assert transport.clones == []


def test_no_hidden_display_exits_3_and_deletes_every_clone(fake_run, tmp_path):
    error = AntidetectError("display_unavailable", "no compositor", 422)
    transport = fake_run(fail_launch={1: error})
    assert main(tmp_path) == 3
    assert transport.deleted() == ["clone-1", "clone-2", "clone-3"]


def test_a_bad_option_exits_3_not_2(fake_run, tmp_path):
    fake_run()
    assert main(tmp_path, "--checks", "C99") == 3
    assert main(tmp_path, "--groups", "nope") == 3
    assert cli.main(["--out", str(tmp_path)]) == 3


def test_a_run_writes_the_report_and_masks_the_exit_on_stdout(fake_run, tmp_path, capsys):
    fake_run("pass")
    assert main(tmp_path, "--no-phone") == 0
    [folder] = [p for p in tmp_path.iterdir() if p.is_dir()]
    data = json.loads((folder / "report.json").read_text())
    assert [r["launch"] for r in data["rows"]] == ["A1", "A2", "B"]
    assert data["source_profile"] == "src" and data["checks"] == ["C1"]
    assert (folder / "report.md").exists() and (folder / "A1" / "C1.png").exists()
    out = capsys.readouterr().out
    assert EXIT_IP not in out and "203.0.x.x" in out


def test_select_checks_by_id_and_group():
    checks = (ip_check("pass"),)
    assert cli.select_checks(checks, "C1", None) == list(checks)
    assert cli.select_checks(checks, None, "fp") == []
    assert cli.select_checks(checks, None, None) == list(checks)
