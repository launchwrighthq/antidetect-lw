"""integrate_extension_policy and setExtensionPolicy (extension-settings spec 2.2, 2.3).

The stock text is an excerpt of Chromium 159.0.8154.58.
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

BUILD = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BUILD))
import integrate  # noqa: E402

OVERRIDES = Path(integrate.OVERRIDES)
POLICY_BUILD = "chrome/browser/policy/BUILD.gn"
EXTENSIONS_BUILD = "chrome/browser/extensions/BUILD.gn"

STOCK = {
    POLICY_BUILD: (
        'source_set("impl") {\n'
        "  sources = [\n"
        '    "browsing_history_policy_handler.cc",\n'
        '    "chrome_browser_policy_connector.cc",\n'
        '    "chrome_policy_blocklist_service_factory.cc",\n'
        "  ]\n"
        "}\n"
    ),
    integrate.POLICY_CONNECTOR: (
        '#include "chrome/browser/policy/chrome_browser_policy_connector.h"\n'
        "\n"
        "#include <memory>\n"
        '#include "chrome_browser_policy_connector.h"\n'
        "\n"
        "std::vector<std::unique_ptr<policy::ConfigurationPolicyProvider>>\n"
        "ChromeBrowserPolicyConnector::CreatePolicyProviders() {\n"
        "  auto providers = BrowserPolicyConnector::CreatePolicyProviders();\n"
        "  std::unique_ptr<ConfigurationPolicyProvider> platform_provider =\n"
        "      CreatePlatformProvider();\n"
        "  if (platform_provider) {\n"
        "    platform_provider_ = platform_provider.get();\n"
        "    providers.insert(providers.begin(), std::move(platform_provider));\n"
        "  }\n"
        "\n"
        "  std::unique_ptr<CommandLinePolicyProvider> command_line_provider =\n"
        "      CommandLinePolicyProvider::CreateIfAllowed(\n"
        "          *base::CommandLine::ForCurrentProcess(), chrome::GetChannel());\n"
        "  if (command_line_provider) {\n"
        "    command_line_provider_ = command_line_provider.get();\n"
        "    providers.push_back(std::move(command_line_provider));\n"
        "  }\n"
        "\n"
        "  local_test_provider_ =\n"
        "      LocalTestPolicyProvider::CreateIfAllowed(chrome::GetChannel());\n"
        "  return providers;\n"
        "}\n"
    ),
    integrate.PROFILE_POLICY_CONNECTOR: (
        '#include "chrome/browser/policy/profile_policy_connector.h"\n'
        "\n"
        "#include <algorithm>\n"
        "\n"
        "  ConfigurationPolicyProvider* platform_provider =\n"
        "      connector->GetPlatformProvider();\n"
        "  if (platform_provider) {\n"
        "    AppendPolicyProviderWithSchemaTracking(platform_provider, schema_registry);\n"
        "  }\n"
        "\n"
        "#if BUILDFLAG(IS_CHROMEOS)\n"
    ),
    EXTENSIONS_BUILD: (
        'source_set("extensions") {\n'
        "  sources = [\n"
        '    "api/side_panel/side_panel_service.h",\n'
        '    "api/storage/managed_value_store_cache.cc",\n'
        '    "api/storage/managed_value_store_cache.h",\n'
        '    "api/storage/policy_value_store.cc",\n'
        "  ]\n"
        "}\n"
    ),
    integrate.MANAGED_STORE_CACHE: (
        '#include "chrome/browser/extensions/api/storage/managed_value_store_cache.h"\n'
        "\n"
        '#include "base/types/expected.h"\n'
        '#include "build/chromeos_buildflags.h"\n'
        '#include "chrome/browser/extensions/api/storage/policy_value_store.h"\n'
        "\n"
        "void ManagedValueStoreCache::RunWithValueStoreForExtension(\n"
        "    StorageCallback callback,\n"
        "    scoped_refptr<const Extension> extension) {\n"
        "  DCHECK_CALLED_ON_VALID_SEQUENCE(backend_sequence_checker_);\n"
        "\n"
        "  if (is_policy_service_initialized_) {\n"
        "    std::move(callback).Run(&GetOrCreateStore(extension->id()));\n"
        "  } else {\n"
        "    // Delay invoking the callback if the store has not been initialized yet.\n"
        "    pending_storage_callbacks_.emplace_back(extension->id(),\n"
        "                                            std::move(callback));\n"
        "  }\n"
        "}\n"
    ),
}


class IntegrateExtensionPolicyTest(unittest.TestCase):
    def setUp(self):
        self.src = Path(tempfile.mkdtemp(prefix="integrate-extension-policy-"))
        self.addCleanup(shutil.rmtree, self.src)
        for rel, text in STOCK.items():
            path = self.src / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text)

    def integrate(self, *extra):
        return subprocess.run(
            [sys.executable, str(BUILD / "integrate.py"), "--only", "integrate_extension_policy", *extra],
            env=dict(os.environ, CHROMIUM_SRC=str(self.src)), capture_output=True, text=True)

    def tree(self):
        return {rel: (self.src / rel).read_text() for rel in STOCK}

    def test_adds_the_provider_to_the_build_and_both_connectors(self):
        done = self.integrate()
        self.assertEqual(done.returncode, 0, done.stderr)
        for suffix in (".h", ".cc"):
            copied = self.src / (integrate.EXTENSION_POLICY + suffix)
            self.assertEqual(copied.read_text(), (OVERRIDES / (integrate.EXTENSION_POLICY + suffix)).read_text())
        tree = self.tree()
        build = tree[POLICY_BUILD]
        self.assertLess(build.index('"chrome_browser_policy_connector.cc"'),
                        build.index('"//chrome/browser/antidetect/extension_policy_provider.cc"'))
        self.assertIn('"//chrome/browser/antidetect/extension_policy_provider.h"', build)
        include = '#include "chrome/browser/antidetect/extension_policy_provider.h"\n'
        connector = tree[integrate.POLICY_CONNECTOR]
        self.assertEqual(connector.count(include), 1)
        create = connector.index("antidetect::ExtensionPolicyProvider::CreateFromCommandLine(")
        self.assertLess(connector.index("providers.push_back(std::move(command_line_provider));"), create)
        self.assertLess(create, connector.index("local_test_provider_ ="))
        profile = tree[integrate.PROFILE_POLICY_CONNECTOR]
        self.assertEqual(profile.count(include), 1)
        self.assertLess(profile.index("AppendPolicyProviderWithSchemaTracking(platform_provider"),
                        profile.index("AppendPolicyProviderWithSchemaTracking(extension_policy"))

    def test_the_provider_is_not_a_provider_that_marks_the_browser_managed(self):
        # Spec D6: HasMachineLevelPolicies() reads platform_provider_,
        # command_line_provider_ and the machine-level cloud manager.
        self.assertEqual(self.integrate().returncode, 0)
        connector = self.tree()[integrate.POLICY_CONNECTOR]
        added = connector[connector.index("// Antidetect LW"):connector.index("local_test_provider_ =")]
        for member in ("platform_provider_ =", "command_line_provider_ =", "proxy_policy_provider_"):
            self.assertNotIn(member, added)

    def test_rerun_changes_nothing(self):
        self.assertEqual(self.integrate().returncode, 0)
        first = self.tree()
        done = self.integrate()
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(self.tree(), first)
        self.assertNotIn("edited", done.stdout)

    def test_a_moved_anchor_stops_the_run_and_names_the_file(self):
        path = self.src / integrate.PROFILE_POLICY_CONNECTOR
        path.write_text(path.read_text().replace("platform_provider, schema_registry", "provider, registry"))
        done = self.integrate()
        self.assertEqual(done.returncode, 1)
        self.assertIn("anchor not found in " + integrate.PROFILE_POLICY_CONNECTOR, done.stderr)
        report = self.src.parent / (self.src.name + "-report.json")
        self.addCleanup(lambda: report.unlink(missing_ok=True))
        self.assertEqual(self.integrate("--report", str(report)).returncode, 1)
        entries = json.loads(report.read_text())
        self.assertEqual([(e["file"], e["reason"]) for e in entries],
                         [(integrate.PROFILE_POLICY_CONNECTOR, "anchor not found")])


class ManagedStorageFirstReadTest(unittest.TestCase):
    """Spec 3.3, R6: a read before the policy service is ready."""

    def setUp(self):
        self.src = Path(tempfile.mkdtemp(prefix="integrate-managed-first-read-"))
        self.addCleanup(shutil.rmtree, self.src)
        for rel in (EXTENSIONS_BUILD, integrate.MANAGED_STORE_CACHE):
            path = self.src / rel
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(STOCK[rel])
        self.old_src = integrate.SRC
        integrate.SRC = str(self.src)
        self.addCleanup(setattr, integrate, "SRC", self.old_src)

    def text(self, rel):
        return (self.src / rel).read_text()

    def test_adds_the_snapshot_to_the_extensions_target(self):
        integrate.integrate_managed_storage_first_read()
        for suffix in (".h", ".cc"):
            copied = self.src / (integrate.EXTENSION_POLICY_SNAPSHOT + suffix)
            self.assertEqual(copied.read_text(),
                             (OVERRIDES / (integrate.EXTENSION_POLICY_SNAPSHOT + suffix)).read_text())
        build = self.text(EXTENSIONS_BUILD)
        entry = '"//chrome/browser/antidetect/extension_policy_snapshot.cc"'
        self.assertEqual(build.count(entry), 1)
        self.assertLess(build.index('"api/storage/managed_value_store_cache.h"'), build.index(entry))
        self.assertLess(build.index(entry), build.index('"api/storage/policy_value_store.cc"'))

    def test_a_read_with_values_runs_at_once_and_others_still_wait(self):
        integrate.integrate_managed_storage_first_read()
        cache = self.text(integrate.MANAGED_STORE_CACHE)
        self.assertEqual(cache.count('#include "chrome/browser/antidetect/extension_policy_snapshot.h"\n'), 1)
        initialized = cache.index("if (is_policy_service_initialized_) {")
        early = cache.index("antidetect::ExtensionPolicySnapshot(extension->id())")
        queued = cache.index("pending_storage_callbacks_.emplace_back(")
        self.assertLess(initialized, early)
        self.assertLess(early, queued)
        branch = cache[early:queued]
        self.assertIn("!antidetect_policy.empty()", branch)
        self.assertLess(branch.index("store.SetCurrentPolicy(antidetect_policy);"),
                        branch.index("std::move(callback).Run(&store);"))
        self.assertEqual(cache.count("std::move(callback).Run("), 2)

    def test_rerun_changes_nothing(self):
        integrate.integrate_managed_storage_first_read()
        first = {rel: self.text(rel) for rel in (EXTENSIONS_BUILD, integrate.MANAGED_STORE_CACHE)}
        integrate.integrate_managed_storage_first_read()
        self.assertEqual({rel: self.text(rel) for rel in first}, first)

    def test_a_moved_anchor_stops_the_run_and_names_the_file(self):
        path = self.src / integrate.MANAGED_STORE_CACHE
        path.write_text(path.read_text().replace("  } else {\n", "  } else {  // moved\n"))
        with self.assertRaises(SystemExit) as stop:
            integrate.integrate_managed_storage_first_read()
        self.assertEqual(stop.exception.code, 1)
        self.assertNotIn("ExtensionPolicySnapshot(extension", path.read_text())

    def test_the_extension_policy_step_runs_it(self):
        import inspect
        self.assertIn("integrate_managed_storage_first_read()",
                      inspect.getsource(integrate.integrate_extension_policy))


class AutomationExtensionPolicyTest(unittest.TestCase):
    def setUp(self):
        self.src = Path(tempfile.mkdtemp(prefix="integrate-set-extension-policy-"))
        self.addCleanup(shutil.rmtree, self.src)
        self.build = self.src / integrate.AUTOMATION_BUILD
        self.build.parent.mkdir(parents=True)
        self.build.write_text(
            "  sources = [\n"
            '    "//chrome/browser/antidetect/automation/set_extension_site_access_method.cc",\n'
            '    "//chrome/browser/antidetect/automation/unload_extensions_method.cc",\n'
            '    "chrome_browser_main.cc",\n'
            "  ]\n")
        self.old_src = integrate.SRC
        integrate.SRC = str(self.src)
        self.addCleanup(setattr, integrate, "SRC", self.old_src)

    def test_lists_the_method_file_after_the_extension_methods(self):
        integrate.integrate_automation_extension_policy()
        build = self.build.read_text()
        entry = '"//chrome/browser/antidetect/automation/set_extension_policy_method.cc"'
        self.assertEqual(build.count(entry), 1)
        self.assertLess(build.index("unload_extensions_method.cc"), build.index(entry))
        self.assertTrue((self.src / integrate.AUTOMATION_DIR / "set_extension_policy_method.cc").is_file())
        integrate.integrate_automation_extension_policy()
        self.assertEqual(self.build.read_text(), build)

    def test_the_endpoint_step_runs_it(self):
        import inspect
        self.assertIn("integrate_automation_extension_policy()",
                      inspect.getsource(integrate.integrate_automation_endpoint))

    def test_the_method_is_registered(self):
        automation = OVERRIDES / integrate.AUTOMATION_DIR
        methods = (automation / "automation_methods.cc").read_text()
        self.assertEqual(methods.count('{"setExtensionPolicy", &SetExtensionPolicy},'), 1)
        self.assertIn("void SetExtensionPolicy(", (automation / "extension_methods.h").read_text())
        self.assertIn("void SetExtensionPolicy(", (automation / "set_extension_policy_method.cc").read_text())


class ProviderSourceTest(unittest.TestCase):
    def setUp(self):
        self.text = (OVERRIDES / (integrate.EXTENSION_POLICY + ".cc")).read_text()
        self.header = (OVERRIDES / (integrate.EXTENSION_POLICY + ".h")).read_text()

    def test_reads_the_switch_into_the_extension_domain_only(self):
        self.assertIn('"antidetect-extension-policy"', self.header)
        self.assertIn("policy::POLICY_DOMAIN_EXTENSIONS", self.text)
        self.assertNotIn("POLICY_DOMAIN_CHROME", self.text)
        self.assertIn("policy::POLICY_LEVEL_MANDATORY, policy::POLICY_SCOPE_USER", self.text)

    def test_every_bundle_reaches_the_snapshot(self):
        replace = self.text[self.text.index("void ExtensionPolicyProvider::Replace("):]
        replace = replace[:replace.index("\n}\n")]
        self.assertIn("SetExtensionPolicySnapshot(policies());", replace)
        constructor = self.text[self.text.index("ExtensionPolicyProvider::ExtensionPolicyProvider("):]
        self.assertIn("Replace(std::move(bundle));", constructor[:constructor.index("\n}\n")])
        destructor = self.text[self.text.index("ExtensionPolicyProvider::~ExtensionPolicyProvider("):]
        self.assertIn("SetExtensionPolicySnapshot(policy::PolicyBundle());",
                      destructor[:destructor.index("\n}\n")])

    def test_the_snapshot_reads_under_its_lock(self):
        snapshot = (OVERRIDES / (integrate.EXTENSION_POLICY_SNAPSHOT + ".cc")).read_text()
        self.assertEqual(snapshot.count("base::AutoLock hold(snapshot.lock);"), 2)
        self.assertIn("std::as_const(snapshot.bundle).Get(ns).Clone()", snapshot)

    def test_a_bad_file_logs_one_error_and_gives_an_empty_bundle(self):
        read = self.text[self.text.index("policy::PolicyBundle ReadPolicyFile("):]
        read = read[:read.index("\n}\n")]
        self.assertEqual(read.count("LOG(ERROR)"), 2)
        self.assertEqual(read.count("return policy::PolicyBundle();"), 2)


if __name__ == "__main__":
    unittest.main()
