import pytest
from antidetect_client_python import AntidetectError

from fakecore import EXIT_IP, HOST_IPV4, FakePage, FakeTransport
from leak_test import plan, runner
from leak_test.checks import local
from leak_test.context import ContextSource, EngineConfigError
from leak_test.model import Check, Host, broken, row

LAN = "192.168.1.20"  # publish-audit: allow LAN range that the checks classify
HOST = Host(public_ipv4=HOST_IPV4, public_ipv6=None, local_addrs=(LAN,))


def engine_config(profile_id):
    return {"engine": True, "profile": profile_id, "locale": "en-GB"}


def judge_ip(reading, ctx):
    if reading is None:
        return [broken("C1", "ip", "the IP on the page")]
    verdict = "pass" if reading["ip"] == ctx.exit.ip else "fail"
    return [row("C1", "ip", ctx.exit.ip, reading["ip"], verdict)]


def check(check_id="C1", **fields):
    defaults = dict(
        name="ip page",
        group="net",
        url="https://example.test/ip",
        collect=lambda page, ctx: {"ip": EXIT_IP},
        judge=judge_ip,
    )
    return Check(id=check_id, **{**defaults, **fields})


def run(transport, checks, tmp_path, pages=None, options=None, read_config=engine_config):
    core = plan.Core(transport)
    pages = pages if pages is not None else []
    logs: list[str] = []

    def attach(profile_id):
        pages.append(FakePage())
        return pages[-1]

    with plan.clone_set(core, options or plan.PlanOptions("src"), logs.append) as launches:
        source = ContextSource(core, HOST, "http://127.0.0.1:5555/")
        return runner.run(
            core, launches, checks, source.for_launch, attach, read_config, tmp_path, logs.append
        )


def test_every_launch_is_hidden(tmp_path):
    transport = FakeTransport()
    run(transport, [check()], tmp_path)
    bodies = [body for _, _, body in transport.calls_to("POST", "/launch")]
    assert len(bodies) == 4
    assert all(body["display"] == "hidden" for body in bodies)


def test_rows_carry_the_launch_and_the_context_holds_the_exit(tmp_path):
    result = run(FakeTransport(), [check()], tmp_path)
    assert [(r.launch, r.verdict) for r in result.rows] == [
        ("A1", "pass"),
        ("A2", "pass"),
        ("B", "pass"),
        ("P", "pass"),
    ]
    ctx = result.contexts["P"]
    assert ctx.kind == "phone" and ctx.exit.ip == EXIT_IP and ctx.exit.city == "Berlin"
    assert ctx.extra["device_id"] == "pixel-ok"
    assert ctx.config == {"engine": True, "profile": "clone-3", "locale": "en-GB"}
    assert ctx.extra["catalog_config"]["mobile"] is True
    assert ctx.extensions == ({"id": "ext-1", "name": "Example"},)


def test_a_failure_in_launch_two_still_deletes_every_clone(tmp_path):
    transport = FakeTransport(fail_launch={2: RuntimeError("the engine crashed")})
    with pytest.raises(RuntimeError):
        run(transport, [check()], tmp_path)
    assert transport.deleted() == ["clone-1", "clone-2", "clone-3"]


def test_a_refused_launch_is_a_broken_row_and_the_run_goes_on(tmp_path):
    transport = FakeTransport(fail_launch={2: AntidetectError("conflict", "busy", 409)})
    result = run(transport, [check()], tmp_path)
    launch_row = next(r for r in result.rows if r.launch == "A2")
    assert (launch_row.check, launch_row.verdict) == ("launch", "broken")
    assert "busy" in launch_row.note
    assert [r.launch for r in result.rows if r.check == "C1"] == ["A1", "B", "P"]
    assert transport.deleted() == ["clone-1", "clone-2", "clone-3"]


def test_display_unavailable_stops_the_run_and_deletes_every_clone(tmp_path):
    error = AntidetectError("display_unavailable", "no compositor", 422)
    transport = FakeTransport(fail_launch={1: error})
    with pytest.raises(plan.StartError):
        run(transport, [check()], tmp_path)
    assert transport.deleted() == ["clone-1", "clone-2", "clone-3"]


def test_each_launch_stops_before_the_next_starts(tmp_path):
    transport = FakeTransport()
    run(transport, [check()], tmp_path)
    kinds = [
        path.rsplit("/", 1)[1]
        for m, path, _ in transport.calls
        if m == "POST" and path.endswith(("/launch", "/stop"))
    ]
    assert kinds == ["launch", "stop"] * 4


def test_a_check_outside_its_kinds_gives_one_skip_row(tmp_path):
    result = run(FakeTransport(), [check(kinds=("desktop",))], tmp_path)
    phone_rows = [r for r in result.rows if r.launch == "P"]
    assert [(r.signal, r.verdict) for r in phone_rows] == [("kind", "skip")]


def test_a_collector_exception_is_a_broken_row_with_the_error(tmp_path):
    def collect(page, ctx):
        raise KeyError("no #ip element")

    result = run(
        FakeTransport(),
        [check(collect=collect)],
        tmp_path,
        options=plan.PlanOptions("src", phone=False),
    )
    assert {r.verdict for r in result.rows} == {"broken"}
    assert all("no #ip element" in r.note for r in result.rows)


def test_a_missing_reading_never_passes(tmp_path):
    lying = check(
        collect=lambda page, ctx: None,
        judge=lambda reading, ctx: [row("C1", "ip", "x", "", "pass")],
    )
    result = run(FakeTransport(), [lying], tmp_path)
    assert {r.verdict for r in result.rows} == {"broken"}


def test_a_judge_with_no_rows_gives_broken(tmp_path):
    result = run(FakeTransport(), [check(judge=lambda reading, ctx: [])], tmp_path)
    assert {r.verdict for r in result.rows} == {"broken"}


def test_a_judge_exception_gives_broken(tmp_path):
    def judge(reading, ctx):
        raise ValueError("bad shape")

    result = run(FakeTransport(), [check(judge=judge)], tmp_path)
    assert {(r.signal, r.verdict) for r in result.rows} == {("judge", "broken")}


def test_cross_gets_the_readings_keyed_by_launch(tmp_path):
    seen = {}
    hashes = iter(["h1", "h1", "h2", "h3"])

    def cross(readings, contexts):
        seen.update(readings)
        assert set(contexts) == set(readings)
        stable = readings["A1"]["hash"] == readings["A2"]["hash"]
        return [row("C8", "stable", "equal", stable, "pass" if stable else "fail")]

    canvas = check(
        "C8",
        collect=lambda page, ctx: {"hash": next(hashes)},
        judge=lambda reading, ctx: [row("C8", "hash", "", reading["hash"], "info")],
        cross=cross,
    )
    result = run(FakeTransport(), [canvas], tmp_path)
    assert seen == {
        "A1": {"hash": "h1"},
        "A2": {"hash": "h1"},
        "B": {"hash": "h2"},
        "P": {"hash": "h3"},
    }
    assert result.rows[-1].launch == "cross" and result.rows[-1].verdict == "pass"


def test_each_visit_saves_page_text_and_a_screenshot(tmp_path):
    pages: list[FakePage] = []
    run(FakeTransport(), [check()], tmp_path, pages)
    assert pages[0].urls == ["https://example.test/ip"]
    assert (tmp_path / "A1" / "C1.txt").read_text() == "text of https://example.test/ip"
    assert (tmp_path / "P" / "C1.png").read_bytes().startswith(b"\x89PNG")


def test_a_relative_url_loads_from_the_local_probe_server(tmp_path):
    pages: list[FakePage] = []
    run(FakeTransport(), [check("C30", group="fp", url="probe.html")], tmp_path, pages)
    assert pages[0].urls == ["http://127.0.0.1:5555/probe.html"]


def test_c19_loads_the_public_page_and_gives_broken_without_a_probe_result(tmp_path):
    pages: list[FakePage] = []
    result = run(FakeTransport(), [local.CHECK], tmp_path, pages)
    assert [(r.launch, r.check, r.verdict) for r in result.rows] == [
        (launch, "C19", "broken") for launch in ("A1", "A2", "B", "P")
    ]
    assert all(page.urls == ["https://example.com/"] for page in pages)
    assert (tmp_path / "A1" / "C19.txt").exists()


def test_judges_see_the_engine_config_of_their_own_launch(tmp_path):
    seen = []

    def judge(reading, ctx):
        seen.append((ctx.launch, ctx.config["profile"], ctx.extra["catalog_config"]["device"]))
        return [row("C1", "ip", "", "", "info")]

    run(FakeTransport(), [check(judge=judge)], tmp_path)
    assert seen == [
        ("A1", "clone-1", "desk-1"),
        ("A2", "clone-1", "desk-1"),
        ("B", "clone-2", "desk-1"),
        ("P", "clone-3", "pixel-ok"),
    ]


def test_an_unreadable_engine_config_is_a_broken_launch_and_the_run_goes_on(tmp_path):
    def read_config(profile_id):
        if profile_id == "clone-2":
            raise EngineConfigError("no process has the config arg")
        return engine_config(profile_id)

    transport = FakeTransport()
    pages: list[FakePage] = []
    result = run(transport, [check()], tmp_path, pages, read_config=read_config)
    [launch_row] = [r for r in result.rows if r.launch == "B"]
    assert (launch_row.check, launch_row.signal, launch_row.verdict) == (
        "launch",
        "engine device config",
        "broken",
    )
    assert "no process has the config arg" in launch_row.note
    assert [r.launch for r in result.rows if r.check == "C1"] == ["A1", "A2", "P"]
    assert pages[2].urls == []
    kinds = [p.rsplit("/", 1)[1] for m, p, _ in transport.calls if p.endswith(("/launch", "/stop"))]
    assert kinds == ["launch", "stop"] * 4
    assert result.contexts["B"].config == {"device": "desk-1", "mobile": False}


def test_page_url_with_no_url_leaves_navigation_to_the_collector():
    ctx_source = ContextSource(plan.Core(FakeTransport()), HOST, None)
    ctx = ctx_source.for_launch(plan.Launch("A1", "desktop", "src"))
    assert runner.page_url(check(url=""), ctx) is None
    assert runner.page_url(check(url="probe.html"), ctx) is None


def test_runner_writes_nothing_outside_the_run_folder(tmp_path):
    run(FakeTransport(), [check()], tmp_path / "run")
    assert sorted(p.name for p in tmp_path.iterdir()) == ["run"]
    assert sorted(p.name for p in (tmp_path / "run").iterdir()) == ["A1", "A2", "B", "P"]


def test_ip_page_fills_a_missing_exit_country():
    from leak_test.model import Context, Exit, Host
    from leak_test.runner import with_page_exit

    ctx = Context("A1", "desktop", "p", {}, Exit(ip="203.0.113.7"), Host(None, None))
    filled = with_page_exit(ctx, "C1", {"country": "de"})
    assert filled.exit.country == "DE"
    assert with_page_exit(ctx, "C7", {"country": "de"}).exit.country is None
    known = with_page_exit(filled, "C1", {"country": "US"})
    assert known.exit.country == "DE"
