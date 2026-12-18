"""ProxyRouteTable of the engine: the order of spec D1 and the match of D3.

The table uses the standard library only, so the host compiler builds it with no
Chromium tree. net/base/net_export.h is the one Chromium header it names; a
stub defines the export macro.
"""

import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

TESTS = Path(__file__).resolve().parent
OVERRIDES = TESTS.parents[1] / "overrides"
CASES = TESTS.parents[2] / "contracts" / "conformance" / "proxy-domain-match.json"
# The key ids and the rule numbers of the order tests.
TAB, OTHER_TAB, DOWNLOAD = 1, 2, 3
TAB_RULE, DOMAIN_RULE, NEXT_RULE = 1, 2, 3
NO_ROUTE = "0 0"


def host_compiler():
    for name in (os.environ.get("CXX"), "g++", "clang++"):
        if name and shutil.which(name):
            return name
    return None


class ProxyRouteTableTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        compiler = host_compiler()
        if not compiler:
            raise unittest.SkipTest("no host C++ compiler (g++ or clang++)")
        cls.work = Path(tempfile.mkdtemp(prefix="proxy-route-table-"))
        cls.addClassCleanup(shutil.rmtree, cls.work)
        stub = cls.work / "net" / "base" / "net_export.h"
        stub.parent.mkdir(parents=True)
        stub.write_text("#define NET_EXPORT\n")
        cls.binary = cls.work / "table"
        built = subprocess.run(
            [compiler, "-std=c++20", "-Wall", "-Wextra", "-Werror", f"-I{cls.work}", f"-I{OVERRIDES}",
             str(TESTS / "fixtures" / "proxy_route_table_main.cc"),
             str(OVERRIDES / "net" / "antidetect" / "proxy_route_table.cc"), "-o", str(cls.binary)],
            capture_output=True, text=True)
        if built.returncode != 0:
            raise AssertionError(built.stderr)

    def run_table(self, *lines):
        done = subprocess.run([str(self.binary)], input="\n".join(lines) + "\n", capture_output=True,
                              text=True)
        self.assertEqual(done.returncode, 0, done.stderr)
        return done.stdout.splitlines()

    def route(self, setup, host, tab=0, epoch=0, rule=0):
        return self.run_table(*setup, f"route {host} {tab} {epoch} {rule}")[0]

    def test_the_shared_match_cases(self):
        cases = json.loads(CASES.read_text())
        numbers = {entry["rule"]: index + 1 for index, entry in enumerate(cases["domains"])}
        setup = [f"domain {entry['domain']} {numbers[entry['rule']]}" for entry in cases["domains"]]
        answers = self.run_table(*setup, *(f"route {case['host']} 0 0 0" for case in cases["cases"]))
        for case, answer in zip(cases["cases"], answers, strict=True):
            with self.subTest(case["name"]):
                self.assertEqual(int(answer.split()[0]), numbers.get(case["rule"], 0))

    def test_the_order_is_domain_then_tab_then_launch(self):
        setup = [f"port {TAB_RULE} 4001", f"port {DOMAIN_RULE} 4002", f"domain example.com {DOMAIN_RULE}",
                 f"key {TAB} 1 {TAB_RULE} 1"]
        self.assertEqual(self.route(setup, "www.example.com", TAB), f"{DOMAIN_RULE} 4002")
        self.assertEqual(self.route(setup, "www.example.com"), f"{DOMAIN_RULE} 4002")
        self.assertEqual(self.route(setup, "other.test", TAB), f"{TAB_RULE} 4001")
        self.assertEqual(self.route(setup, "other.test", OTHER_TAB), NO_ROUTE)
        self.assertEqual(self.route(setup, "other.test"), NO_ROUTE)

    def test_loopback_hosts_follow_the_same_order(self):
        setup = [f"port {TAB_RULE} 4001", f"key {TAB} 1 {TAB_RULE} 1"]
        for host in ("127.0.0.1", "localhost", "[::1]"):
            self.assertEqual(self.route(setup, host, TAB), f"{TAB_RULE} 4001")

    def test_a_missing_rule_keeps_its_route_and_has_no_port(self):
        self.assertEqual(self.route([f"key {TAB} 1 {TAB_RULE} 1"], "other.test", TAB), f"{TAB_RULE} 0")
        setup = [f"port {TAB_RULE} 4001", f"key {TAB} 1 {TAB_RULE} 1", f"domain example.com {DOMAIN_RULE}"]
        self.assertEqual(self.route(setup, "example.com", TAB), f"{DOMAIN_RULE} 0")

    def test_a_request_that_overtakes_the_change_takes_the_new_rule(self):
        setup = [f"port {TAB_RULE} 4001", f"port {NEXT_RULE} 4003", f"key {TAB} 1 {TAB_RULE} 1"]
        self.assertEqual(self.route(setup, "other.test", TAB, 2, NEXT_RULE), f"{NEXT_RULE} 4003")
        self.assertEqual(self.route(setup, "other.test", TAB, 2, 0), NO_ROUTE)
        # A tab that the table does not know yet, as a popup that just opened.
        self.assertEqual(self.route(setup, "other.test", OTHER_TAB, 1, TAB_RULE), f"{TAB_RULE} 4001")

    def test_an_old_document_follows_the_newer_rule_of_its_tab(self):
        setup = [f"port {TAB_RULE} 4001", f"port {NEXT_RULE} 4003", f"key {TAB} 2 {NEXT_RULE} 1"]
        self.assertEqual(self.route(setup, "other.test", TAB, 1, TAB_RULE), f"{NEXT_RULE} 4003")
        self.assertEqual(self.route([f"key {TAB} 2 0 1"], "other.test", TAB, 1, TAB_RULE), NO_ROUTE)

    def test_a_closed_tab_keeps_its_rule_and_stops_counting(self):
        setup = [f"port {TAB_RULE} 4001", f"key {TAB} 1 {TAB_RULE} 0"]
        self.assertEqual(self.route(setup, "other.test", TAB), f"{TAB_RULE} 4001")
        self.assertEqual(self.run_table(*setup, "any"), ["0"])
        self.assertEqual(self.run_table(*setup, f"key {OTHER_TAB} 1 {TAB_RULE} 1", "any"), ["1"])

    def test_a_domain_or_an_open_tab_makes_a_rule(self):
        self.assertEqual(self.run_table(f"port {TAB_RULE} 4001", f"key {TAB} 1 0 1", "anyrule"), ["0"])
        self.assertEqual(self.run_table(f"domain example.com {DOMAIN_RULE}", "anyrule"), ["1"])
        self.assertEqual(self.run_table(f"key {TAB} 1 {TAB_RULE} 1", "anyrule"), ["1"])
        self.assertEqual(self.run_table(f"key {TAB} 1 {TAB_RULE} 0", "anyrule"), ["0"])

    def test_a_download_token_takes_the_rule_that_it_names(self):
        # The resume of a download has a key that the table never holds.
        setup = [f"port {TAB_RULE} 4001", f"port {DOMAIN_RULE} 4002", f"domain example.com {DOMAIN_RULE}",
                 f"key {TAB} 5 {NEXT_RULE} 1"]
        self.assertEqual(self.route(setup, "other.test", DOWNLOAD, 0, TAB_RULE), f"{TAB_RULE} 4001")
        self.assertEqual(self.route(setup, "example.com", DOWNLOAD, 0, TAB_RULE), f"{DOMAIN_RULE} 4002")
        self.assertEqual(self.route(setup, "other.test", DOWNLOAD, 0, NEXT_RULE), f"{NEXT_RULE} 0")


if __name__ == "__main__":
    unittest.main()
