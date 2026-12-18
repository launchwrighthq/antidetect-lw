"""integrate_google_services_off on stock Chromium 159 excerpts (app spec D44)."""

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

STOCK = {
    integrate.GAIA_COOKIE_MANAGER: (
        "#include <vector>\n"
        "\n"
        '#include "base/feature_list.h"\n'
        "\n"
        "void GaiaCookieManagerService::TriggerListAccounts() {\n"
        "  requests_.push_back(GaiaCookieRequest::CreateListAccountsRequest());\n"
        "}\n"
    ),
    integrate.FM_TOKEN_UPLOADER_FACTORY: (
        '#include "build/build_config.h"\n'
        '#include "chrome/browser/profiles/profile.h"\n'
        "\n"
        "  policy::CloudPolicyManager* policy_manager = profile->GetCloudPolicyManager();\n"
        "\n"
        "  if (!policy_manager) {\n"
        "    return nullptr;\n"
        "  }\n"
    ),
    integrate.NTP_HANDLER: (
        '#include "base/command_line.h"\n'
        "\n"
        "void NewTabPageHandler::GetDoodle(GetDoodleCallback callback) {\n"
        "  search_provider_logos::LogoCallbacks callbacks;\n"
        "}\n"
    ),
}

SWITCH_CHECK = 'HasSwitch(\n          "antidetect-google-services-off")'


class IntegrateGoogleServicesOffTest(unittest.TestCase):
    def setUp(self):
        self.src = Path(tempfile.mkdtemp(prefix="integrate-google-off-"))
        self.addCleanup(shutil.rmtree, self.src)
        for rel, text in STOCK.items():
            target = self.src / rel
            target.parent.mkdir(parents=True)
            target.write_text(text)

    def integrate(self):
        done = subprocess.run(
            [sys.executable, str(BUILD / "integrate.py"), "--only", "integrate_google_services_off"],
            env=dict(os.environ, CHROMIUM_SRC=str(self.src)), capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr)
        return {rel: (self.src / rel).read_text() for rel in STOCK}

    def test_list_accounts_returns_before_it_queues_a_request(self):
        text = self.integrate()[integrate.GAIA_COOKIE_MANAGER]
        self.assertEqual(text.count('#include "base/command_line.h"'), 1)
        self.assertLess(text.index(SWITCH_CHECK), text.index("requests_.push_back"))
        self.assertLess(text.index("    return;\n"), text.index("requests_.push_back"))

    def test_the_policy_token_uploader_is_not_built(self):
        text = self.integrate()[integrate.FM_TOKEN_UPLOADER_FACTORY]
        self.assertEqual(text.count('#include "base/command_line.h"'), 1)
        self.assertIn("if (!policy_manager || base::CommandLine::ForCurrentProcess()->" + SWITCH_CHECK + ") {\n"
                      "    return nullptr;\n", text)

    def test_the_doodle_answers_none_before_the_logo_service(self):
        text = self.integrate()[integrate.NTP_HANDLER]
        self.assertEqual(text.count('#include "base/command_line.h"'), 1)
        self.assertLess(text.index("std::move(callback).Run(nullptr);"),
                        text.index("search_provider_logos::LogoCallbacks"))

    def test_rerun_changes_nothing(self):
        first = self.integrate()
        self.assertEqual(self.integrate(), first)


if __name__ == "__main__":
    unittest.main()
