import json

from fakecore import EXIT_IP, HOST_IPV4
from leak_test import report
from leak_test.model import Context, Exit, Host, Row


def ctx(launch="A1"):
    return Context(
        launch=launch,
        kind="desktop",
        profile_id="clone-1",
        config={},
        exit=Exit(ip=EXIT_IP, country="DE"),
        host=Host(public_ipv4=HOST_IPV4, public_ipv6="2001:db8:5::1"),
        extra={"device_id": "desk-1"},
    )


def rows(c1="pass", c3="pass"):
    return [
        Row("C1", "ip", EXIT_IP, EXIT_IP, c1, launch="A1"),
        Row("C3", "candidates", "no host address", "none", c3, launch="A1"),
        Row("C8", "stable", "equal", "equal", "pass", launch="cross"),
    ]


def save(out, name, found):
    report.write(out / name, name, {"source_profile": "src"}, found, {"A1": ctx()}, None)


def test_exit_codes_follow_spec_2_2():
    assert report.exit_code(rows()) == 0
    assert report.exit_code(rows(c1="warn", c3="info")) == 0
    assert report.exit_code(rows(c1="fail", c3="broken")) == 1
    assert report.exit_code(rows(c3="broken")) == 2


def test_a_rerun_with_one_changed_verdict_gives_one_changed_row(tmp_path):
    save(tmp_path, "2026-11-28T100000Z", rows())
    save(tmp_path, "2026-11-28T110000Z", rows(c3="warn"))
    current = tmp_path / "2026-11-28T120000Z"
    previous = report.find_previous(tmp_path, current)
    assert previous is not None and previous.time == "2026-11-28T110000Z"
    changes = report.diff(previous, rows(c3="fail"))
    assert changes == [report.Change("C3", "A1", "candidates", "warn", "fail")]


def test_no_earlier_report_means_no_diff(tmp_path):
    assert report.find_previous(tmp_path, tmp_path / "2026-11-28T100000Z") is None


def test_report_md_has_counts_tables_and_the_changed_section(tmp_path):
    save(tmp_path, "2026-11-28T100000Z", rows())
    previous = report.find_previous(tmp_path, tmp_path / "2026-11-28T110000Z")
    text = report.report_md("2026-11-28T110000Z", rows(c1="fail"), previous)
    assert "2 pass, 1 fail, 0 warn, 0 broken, 0 skip, 0 info" in text
    assert text.index("## A1") < text.index("## cross") < text.index("## Changed since")
    assert "| C1 | A1 | ip | pass | fail |" in text


def test_report_json_keeps_full_values_and_the_exit(tmp_path):
    long_value = "x" * 500
    found = [Row("C11", "fonts", long_value, long_value, "fail", launch="A1")]
    report.write(tmp_path, "t", {"source_profile": "src"}, found, {"A1": ctx()}, None)
    data = json.loads((tmp_path / "report.json").read_text())
    assert data["rows"][0]["observed"] == long_value
    assert data["launches"]["A1"]["exit"]["ip"] == EXIT_IP
    assert data["counts"]["fail"] == 1
    md_cells = [line for line in (tmp_path / "report.md").read_text().splitlines() if "C11" in line]
    assert all(len(c.strip()) <= report.CELL_LIMIT for c in md_cells[0].strip("|").split(" | "))


def test_cell_caps_length_and_escapes_the_table():
    assert report.cell("a|b\nc") == "a\\|b c"
    capped = report.cell("y" * 300)
    assert len(capped) == report.CELL_LIMIT and capped.endswith("...")


def test_mask_ip_keeps_two_octets():
    assert report.mask_ip("203.0.113.7") == "203.0.x.x"
    assert report.mask_ip("2001:db8:5::1") == "2001:db8:x"


def test_summary_never_prints_the_exit_or_host_address_in_full(tmp_path):
    found = [
        Row("C1", "ip", EXIT_IP, HOST_IPV4, "fail", launch="A1"),
        Row("C3", "candidates", "none", "2001:db8:5::1", "fail", launch="A1"),
    ]
    text = report.summary(found, {"A1": ctx()}, tmp_path, None)
    assert EXIT_IP not in text and HOST_IPV4 not in text and "2001:db8:5::1" not in text
    assert "203.0.x.x" in text and "198.51.x.x" in text
    assert "0 pass, 2 fail" in text
    assert str(tmp_path / "report.md") in text
