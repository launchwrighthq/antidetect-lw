"""The window group removal and the one-window step order of integrate.py
(one-window-in-engine spec D13), and the method table of the engine.

A build host reuses its integrated tree, so the step takes the BUILD.gn lines
and the copies of the window group out of a tree that still holds them.
"""

import re
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

TESTS = Path(__file__).resolve().parent
BUILD = TESTS.parent
ROOT = BUILD.parent.parent
sys.path.insert(0, str(BUILD))
import integrate  # noqa: E402

DIR = integrate.AUTOMATION_DIR
CORE_LINE = '    "//' + DIR + '%s",\n'
MAC_LINE = '      "//' + DIR + '%s",\n'
STOCK_BUILD = (
    'source_set("core") {\n'
    "  sources = [\n"
    + CORE_LINE % "profile_bar_keys.cc"
    + CORE_LINE % "profile_bar_keys.h"
    + CORE_LINE % "profile_bar_methods.cc"
    + CORE_LINE % "tab_info.h"
    + "  ]\n"
    + integrate.AUTOMATION_BUILD_MAC
    + MAC_LINE % "profile_bar_keys_mac.h"
    + "    ]\n"
    "  }\n"
    "}\n"
)
# The BUILD.gn of a tree that the window group step integrated.
GROUP_BUILD = (
    'source_set("core") {\n'
    "  sources = [\n"
    + CORE_LINE % "profile_bar_keys.cc"
    + CORE_LINE % "profile_bar_keys.h"
    + CORE_LINE % "profile_bar_methods.cc"
    + CORE_LINE % "window_group.cc"
    + CORE_LINE % "window_group.h"
    + CORE_LINE % "window_group_methods.cc"
    + CORE_LINE % "window_group_x11.cc"
    + CORE_LINE % "window_group_x11.h"
    + CORE_LINE % "tab_info.h"
    + "  ]\n"
    + integrate.AUTOMATION_BUILD_MAC
    + MAC_LINE % "window_group_mac.h"
    + MAC_LINE % "window_group_mac.mm"
    + MAC_LINE % "profile_bar_keys_mac.h"
    + "    ]\n"
    "  }\n"
    + integrate.REMOVED_WINDOW_GROUP_X11_DEPS
    + "}\n"
)
GROUP_FILES = (integrate.REMOVED_WINDOW_GROUP_FILES
               + integrate.REMOVED_WINDOW_GROUP_MAC_FILES)


class RevertWindowGroupTest(unittest.TestCase):
    def setUp(self):
        self.src = Path(tempfile.mkdtemp(prefix="integrate-window-group-"))
        self.addCleanup(shutil.rmtree, self.src)
        patcher = mock.patch.object(integrate, "SRC", str(self.src))
        patcher.start()
        self.addCleanup(patcher.stop)
        self.build = self.src / integrate.AUTOMATION_BUILD
        self.build.parent.mkdir(parents=True)

    def test_an_integrated_tree_loses_the_group_lines_and_files(self):
        self.build.write_text(GROUP_BUILD)
        folder = self.src / DIR
        folder.mkdir(parents=True)
        for name in GROUP_FILES:
            (folder / name).write_text("// copy\n")
        integrate.revert_automation_window_group()
        self.assertEqual(self.build.read_text(), STOCK_BUILD)
        self.assertEqual([n for n in GROUP_FILES if (folder / n).exists()], [])

    def test_the_revert_is_idempotent_and_keeps_a_clean_tree(self):
        self.build.write_text(STOCK_BUILD)
        integrate.revert_automation_window_group()
        integrate.revert_automation_window_group()
        self.assertEqual(self.build.read_text(), STOCK_BUILD)

    def test_the_window_show_files_follow_the_profile_bar(self):
        self.build.write_text(STOCK_BUILD)
        integrate.integrate_automation_window_show()
        text = self.build.read_text()
        bar = text.index(CORE_LINE % "profile_bar_methods.cc")
        for name in integrate.AUTOMATION_WINDOW_SHOW_FILES:
            self.assertGreater(text.index(CORE_LINE % name), bar)
            self.assertTrue((self.src / DIR / name).is_file())
        integrate.integrate_automation_window_show()
        self.assertEqual(self.build.read_text(), text)


class OneWindowStepOrderTest(unittest.TestCase):
    def test_one_window_integrates_after_the_profile_bar_files(self):
        calls = []

        def record(name):
            return lambda *args, **kwargs: calls.append((name, args))

        with mock.patch.object(integrate, "copy_override", record("copy")), \
                mock.patch.object(integrate, "insert_after", record("insert")), \
                mock.patch.object(integrate, "add_automation_sources",
                                  record("sources")), \
                mock.patch.object(integrate, "revert_automation_window_group",
                                  record("revert")), \
                mock.patch.object(integrate.one_window_integrate, "integrate",
                                  record("one_window")), \
                mock.patch.object(integrate, "integrate_automation_window_show",
                                  record("window_show")):
            integrate.integrate_automation_profile_bar()
        names = [name for name, _ in calls]
        self.assertEqual(names[-3:], ["revert", "one_window", "window_show"])
        self.assertIn(("sources", (integrate.AUTOMATION_PROFILE_BAR_FILES,
                                   integrate.AUTOMATION_EXTENSION_POLICY_FILES[-1])),
                      calls)
        self.assertLess(names.index("sources"), names.index("one_window"))
        self.assertIs(calls[names.index("one_window")][1][0], integrate)

    def test_integrate_lists_no_window_group_step(self):
        source = (BUILD / "integrate.py").read_text()
        self.assertNotIn("def integrate_automation_window_group", source)
        self.assertNotIn("AUTOMATION_WINDOW_GROUP", source)


class MethodTableTest(unittest.TestCase):
    def test_the_engine_serves_the_contract_methods_in_order(self):
        contract = (ROOT / "contracts/src/engineIpc.ts").read_text()
        block = re.search(r"ENGINE_METHODS[^=]*=\s*\[(.*?)\]", contract, re.S)
        methods = re.findall(r'"(\w+)"', block.group(1))
        table = (Path(integrate.OVERRIDES) / DIR / "automation_methods.cc").read_text()
        served = re.findall(r'\{"(\w+)", &\w+\}', table)
        self.assertEqual(served, methods)
        self.assertIn("setOneWindow", served)
        for gone in ("setWindowState", "setTaskbarPresence", "setWindowOwner"):
            self.assertNotIn(gone, served)


if __name__ == "__main__":
    unittest.main()
