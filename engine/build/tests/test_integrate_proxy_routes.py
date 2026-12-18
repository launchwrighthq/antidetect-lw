"""integrate_proxy_routes (tab-and-domain-proxy spec 2.4 to 2.6, 2.8 and 2.10).

fixtures/integrate/proxy_routes_stock.txt holds an excerpt of each stock file of
Chromium 159.0.8154.58 that the step edits, one "==> path <==" line before each.
"""

import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

TESTS = Path(__file__).resolve().parent
BUILD = TESTS.parent
sys.path.insert(0, str(BUILD))
import integrate  # noqa: E402

OVERRIDES = Path(integrate.OVERRIDES)
STOCK_FILE = TESTS / "fixtures" / "integrate" / "proxy_routes_stock.txt"
JOB_CONTROLLER = "net/http/http_stream_factory_job_controller.cc"
CONTEXT = "services/network/network_context.cc"
P2P_MANAGER = "services/network/p2p/socket_manager.cc"
WEB_CONTENTS = "content/browser/web_contents/web_contents_impl.cc"
NETWORK_SERVICE_START = "content/browser/network_service_instance_impl.cc"
FRAME_HOST = "content/browser/renderer_host/render_frame_host_impl.cc"
DOWNLOADS = "content/browser/download/download_manager_impl.cc"
PROXY_SOCKET = "services/network/proxy_resolving_client_socket.cc"
SHARED_WORKER = "content/browser/worker_host/shared_worker_host.cc"
SHARED_WORKER_SERVICE = "content/browser/worker_host/shared_worker_service_impl.cc"


def stock():
    parts = re.split(r"^==> (.+) <==\n", STOCK_FILE.read_text(), flags=re.MULTILINE)
    return dict(zip(parts[1::2], parts[2::2], strict=True))


class IntegrateProxyRoutesTest(unittest.TestCase):
    def setUp(self):
        self.src = Path(tempfile.mkdtemp(prefix="integrate-proxy-routes-"))
        self.addCleanup(shutil.rmtree, self.src)
        self.stock = stock()
        for rel, text in self.stock.items():
            path = self.src / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text)

    def integrate(self, *extra):
        return subprocess.run(
            [sys.executable, str(BUILD / "integrate.py"), "--only", "integrate_proxy_routes", *extra],
            env=dict(os.environ, CHROMIUM_SRC=str(self.src)), capture_output=True, text=True)

    def integrated(self, rel):
        done = self.integrate()
        self.assertEqual(done.returncode, 0, done.stderr)
        return (self.src / rel).read_text()

    def assert_in_order(self, text, *parts):
        place = -1
        for part in parts:
            found = text.find(part, place + 1)
            self.assertGreater(found, place, f"{part!r} is missing or too early")
            place = found

    def test_edits_every_file_once_and_a_rerun_changes_nothing(self):
        done = self.integrate()
        self.assertEqual(done.returncode, 0, done.stderr)
        first = {rel: (self.src / rel).read_text() for rel in self.stock}
        unchanged = [rel for rel, text in first.items() if text == self.stock[rel]]
        self.assertEqual(unchanged, [])
        again = self.integrate()
        self.assertEqual(again.returncode, 0, again.stderr)
        self.assertNotIn("edited", again.stdout)
        self.assertNotIn("copied", again.stdout)
        self.assertEqual({rel: (self.src / rel).read_text() for rel in self.stock}, first)

    def test_each_copied_source_is_in_a_build_file(self):
        done = self.integrate()
        self.assertEqual(done.returncode, 0, done.stderr)
        listed = "".join((self.src / rel).read_text() for rel in self.stock if rel.endswith("BUILD.gn"))
        copied = re.findall(r"^copied (.+)$", done.stdout, flags=re.MULTILINE)
        self.assertGreater(len(copied), 10)
        for rel in copied:
            self.assertEqual((self.src / rel).read_text(), (OVERRIDES / rel).read_text())
            target = rel.removeprefix("services/network/").removeprefix("net/")
            target = target.removeprefix("content/public/browser/").removeprefix("content/browser/")
            self.assertIn(target + '"', listed)

    def test_a_rule_takes_the_place_of_the_proxy_resolution(self):
        # D1, D6: after the PAC and DNS over HTTPS requests that ask for no
        # proxy, and before the launch proxy, an extension or a bypass list.
        self.assert_in_order(self.integrated(JOB_CONTROLLER), "LOAD_BYPASS_PROXY", "ProxyRoutes::Get().Apply(",
                             "return *routed;", "->ResolveProxy(")

    def test_the_rules_reach_the_network_service_before_any_context(self):
        # D9: SetParams is the first message, also after a crash of the service.
        self.assertIn("          CreateNetworkServiceParams());\n      AntidetectSendProxyRoutes(",
                      self.integrated(NETWORK_SERVICE_START))

    def test_a_bad_routes_file_stops_the_launch(self):
        self.assert_in_order(self.integrated(integrate.CHROME_MAIN), "PreCreateThreadsImpl() {",
                             "if (!antidetect::LoadProxyRoutesFile(", "return CHROME_RESULT_CODE_MISSING_DATA;",
                             "actual_locale()")

    def test_a_popup_has_the_rule_before_its_first_renderer(self):
        self.assert_in_order(self.integrated(WEB_CONTENTS), "InheritAntidetectTabRule(new_contents.get()",
                             "new_contents->Init(params, frame_policy);")

    def test_a_page_with_a_route_gets_no_udp_socket_and_no_local_lookup(self):
        self.assert_in_order(self.integrated(P2P_MANAGER), "GetHostAddressCallback callback) {",
                             "if (AntidetectRouted())", "dns_requests_.size()", "P2PSocketClient> client,",
                             "if (type == P2P_SOCKET_UDP && AntidetectRouted())", "port_range.min_port")

    def test_a_preconnect_and_a_lookup_ask_for_the_route_first(self):
        text = self.integrated(CONTEXT)
        self.assert_in_order(text, "antidetect_routes.AllowsSpeculative(",
                             "if (optional_parameters && optional_parameters->direct_only) {")
        self.assert_in_order(text, "ProxyRoutes::Get().AllowsSpeculative(", "net::HttpRequestInfo request_info;",
                             "request_info.antidetect_route_key = antidetect_route_key;")

    def test_no_worker_keeps_a_network_id_with_no_key(self):
        done = self.integrate()
        self.assertEqual(done.returncode, 0, done.stderr)
        for rel in self.stock:
            if "worker" in rel:
                with self.subTest(rel):
                    self.assertNotRegex((self.src / rel).read_text(),
                                        r"network_restrictions_id[^;]*base::UnguessableToken::Create\(\)")

    def test_a_payment_manifest_takes_the_route_of_its_page(self):
        text = self.integrated("components/payments/content/service_worker_payment_app_finder.cc")
        self.assertIn("content::AntidetectPageRequestFactory(&render_frame_host()),", text)
        self.assertNotIn("GetURLLoaderFactoryForBrowserProcess", text)
        self.assert_in_order((self.src / "content/browser/payments/payment_app_installer.cc").read_text(),
                             "AntidetectStartServiceWorker(", "service_worker_context_->RegisterServiceWorker(")

    def test_a_download_keeps_the_rule_of_its_tab_for_a_resume(self):
        # D6: each of the three ways to start a download stores the rule, and
        # each factory that has no frame asks for it.
        text = self.integrated(DOWNLOADS)
        self.assertEqual(len(re.findall(r"AntidetectDownloadData\(\n", text)), 3)
        self.assertEqual(text.count("params->antidetect_proxy_rule())"), 3)
        self.assertNotIn("CreatePendingSharedURLLoaderFactory(storage_partition, rfh)", text)
        self.assert_in_order(text, "AntidetectRuleToken(antidetect_rule)", "RequiresFreshFactory() || antidetect_token")
        self.assert_in_order(text, "params->set_antidetect_proxy_rule(AntidetectDownloadRuleOf(*item));",
                             "BeginDownloadInternal(std::move(params),")
        for rel in self.stock:
            if rel.startswith("chrome/browser/") and "download" in rel and "history" not in rel:
                with self.subTest(rel):
                    self.assertIn("set_antidetect_proxy_rule(", (self.src / rel).read_text())

    def test_a_routed_connection_fetches_no_certificate(self):
        self.assert_in_order(self.integrated(JOB_CONTROLLER), "ProxyRoutes::Get().Apply(",
                             "request_info_.load_flags |= LOAD_DISABLE_CERT_NETWORK_FETCHES;", "return *routed;")
        self.assertNotIn("const StreamRequestInfo request_info_;",
                         (self.src / JOB_CONTROLLER.replace(".cc", ".h")).read_text())
        self.assert_in_order((self.src / PROXY_SOCKET).read_text(), "if (antidetect_routed_ && use_tls_) {",
                             "/*disable_cert_network_fetches=*/true", "return connect_job_->Connect();",
                             "use_tls_, net::HostPortPair::FromURL(url_)")
        self.assert_in_order((self.src / CONTEXT).read_text(), "VERIFY_SXG_CT_REQUIREMENTS;", ".AnyRule()",
                             "VERIFY_DISABLE_NETWORK_FETCHES;", "cert_verifier->Verify(")

    def test_the_page_of_an_empty_popup_has_the_id_and_the_loader_of_its_tab(self):
        self.assert_in_order(self.integrated(FRAME_HOST), "creator_rfh->delegate_ != delegate_",
                             "AntidetectFrameToken(this)", "RestrictNetworkForIdsInNetworkContext(",
                             "} else if (creator_rfh) {", "ShareNetworkRestrictionsId(",
                             "CreateSubresourceLoaderFactoriesForInitialEmptyDocument()")
        self.assert_in_order((self.src / "content/renderer/render_frame_impl.cc").read_text(),
                             "CloneLoaderFactories()->Clone().release()",
                             "std::move(reply->antidetect_loader_factories);")

    def test_a_background_fetch_has_the_key_of_its_service_worker(self):
        self.assert_in_order(self.integrated("content/browser/background_fetch/background_fetch_job_controller.cc"),
                             "CreateURLLoaderFactoryParams();", "factory_params->network_restrictions_id =",
                             "AntidetectServiceWorkerToken(registration_id_.storage_key());")

    def test_a_shared_worker_has_its_rule_before_its_script_and_until_its_end(self):
        self.assert_in_order(self.integrated(SHARED_WORKER_SERVICE), "shared_worker_hosts_[host->token()] = host;",
                             "AntidetectSharedWorkerToken(host->token(), creator.GetGlobalId())")
        self.assert_in_order((self.src / SHARED_WORKER).read_text(), "NotifyBeforeWorkerDestroyed(token_);",
                             "AntidetectSharedWorkerDestroyed(token_);")
        # The last client can go while the worker lives on (extendedLifetime).
        keys = (OVERRIDES / "content/browser/antidetect/proxy_route_keys.cc").read_text()
        self.assertEqual(re.findall(r"^.*shared_workers_\.erase.*$", keys, flags=re.MULTILINE),
                         ["    shared_workers_.erase(worker);"])

    def test_the_reporting_source_is_read_after_the_document_token_exists(self):
        self.assert_in_order(self.integrated("content/browser/renderer_host/navigation_request.cc"),
                             "document_token_.emplace(", "AntidetectDocumentCommits(this);")
        keys = (OVERRIDES / "content/browser/antidetect/proxy_route_keys.cc").read_text()
        ready = keys[keys.index("void TabRoute::ReadyToCommitNavigation("):]
        self.assertNotIn("GetDocumentToken", ready[:ready.index("\n}\n")])

    def test_a_tab_with_a_rule_matches_registrations_and_gets_no_controller(self):
        client = self.integrated("content/browser/service_worker/service_worker_client.cc")
        self.assert_in_order(client, "if (!AntidetectMatchesRegistrations()) {\n    return;",
                             "} else if (AntidetectTabHasRule(web_contents)) {", "SetDisallowsServiceWorkerControl();",
                             "antidetect_matches_registrations_ = true;",
                             "SetControllerRegistration(nullptr, /*notify_controllerchange=*/false);",
                             "if (!AntidetectMatchesRegistrations()) {\n      RemoveAllMatchingRegistrations();",
                             "IsEligibleForServiceWorkerController() const {",
                             "if (disallows_service_worker_control_) {\n    return false;",
                             "return AntidetectMatchesRegistrations();",
                             "HasValidSandboxFlags()")

    def test_no_request_of_a_mac_page_goes_to_apple_url_session(self):
        client = self.integrated("chrome/browser/chrome_content_browser_client.cc")
        self.assertNotIn("enterprise_auth::ProxyingURLLoaderFactory::MaybeProxyRequest(", client)
        self.assert_in_order(client, "#if BUILDFLAG(IS_MAC)", "no request leaves the network service", "#endif")

    def test_a_moved_anchor_stops_the_run_and_names_the_file(self):
        path = self.src / JOB_CONTROLLER
        path.write_text(path.read_text().replace("CompletionOnceCallback io_callback", "auto io_callback"))
        done = self.integrate()
        self.assertEqual(done.returncode, 1)
        self.assertIn("anchor not found in " + JOB_CONTROLLER, done.stderr)

    def test_the_report_names_an_anchor_that_lost_a_copy(self):
        rel = "content/browser/service_worker/service_worker_register_job.cc"
        path = self.src / rel
        old = "              ? base::UnguessableToken::Create()\n"
        path.write_text(path.read_text().replace(old, "              ? MakeId()\n", 1))
        report = self.src / "report.json"
        self.assertEqual(self.integrate("--report", str(report)).returncode, 1)
        entries = json.loads(report.read_text())
        self.assertEqual([(e["file"], e["reason"]) for e in entries], [(rel, "anchor found 1 times, not 2")])


if __name__ == "__main__":
    unittest.main()
