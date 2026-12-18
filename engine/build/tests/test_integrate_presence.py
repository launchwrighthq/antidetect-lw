"""The desktop presence and claimed display edits (agent-display spec 2.3, 2.5)."""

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
import presence_linux  # noqa: E402

FRAME_SINK_STOCK = (
    '#include "base/containers/flat_set.h"\n'
    "\n"
    "std::unique_ptr<RootCompositorFrameSinkImpl>\n"
    "RootCompositorFrameSinkImpl::Create(\n"
    "    mojom::RootCompositorFrameSinkParamsPtr params) {\n"
    "    if (params->disable_frame_rate_limit) {\n"
    "      synthetic_begin_frame_source = BackToBack();\n"
    "    } else {\n"
    "      external_begin_frame_source = ExternalWin();\n"
    "    }\n"
    "  return impl;\n"
    "}\n"
    "\n"
    "void RootCompositorFrameSinkImpl::SetDisplayVSyncParameters(\n"
    "    base::TimeTicks timebase,\n"
    "    base::TimeDelta interval) {\n"
    "  display_frame_interval_ = interval;\n"
    "}\n"
)
STOCK = {
    "ui/base/BUILD.gn": '  sources = [\n    "accelerators/command.cc",\n  ]\n',
    presence_linux.WAYLAND_HOST + "wayland_output.cc": (
        '#include "ui/display/display.h"\n'
        "\n"
        "void WaylandOutput::OnMode(void* data, uint32_t flags, int32_t width,\n"
        "                           int32_t height, int32_t refresh) {\n"
        "  auto* self = static_cast<WaylandOutput*>(data);\n"
        "  if (self && (flags & WL_OUTPUT_MODE_CURRENT)) {\n"
        "    self->physical_size_ = gfx::Size(width, height);\n"
        "  }\n"
        "}\n"
    ),
    "content/browser/BUILD.gn": (
        '  sources = [\n    "antidetect/mobile_emulation.cc",\n'
        '    "antidetect/mobile_emulation.h",\n  ]\n'
    ),
    integrate.GPU_PROCESS_HOST: (
        '#include "content/browser/gpu/gpu_process_host.h"\n'
        "\n"
        "static const char* const kSwitchNames[] = {\n"
        "    switches::kNoSandbox,\n"
        "};\n"
        "\n"
        "bool GpuProcessHost::LaunchGpuProcess() {\n"
        "  cmd_line->CopySwitchesFrom(browser_command_line, kSwitchNames);\n"
        "}\n"
    ),
    integrate.FRAME_SINK: FRAME_SINK_STOCK,
    "content/browser/web_contents/web_contents_impl.cc": (
        '#include "content/browser/web_contents/web_contents_impl.h"\n'
        "\n"
        "  prefs.prefers_reduced_motion = gfx::Animation::PrefersReducedMotion();\n"
    ),
}


class IntegrateClaimedDisplayTest(unittest.TestCase):
    def setUp(self):
        self.src = Path(tempfile.mkdtemp(prefix="integrate-presence-"))
        self.addCleanup(shutil.rmtree, self.src)
        for rel, text in STOCK.items():
            target = self.src / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(text)

    def integrate(self):
        done = subprocess.run(
            [sys.executable, str(BUILD / "integrate.py"),
             "--only", "integrate_claimed_display_signals"],
            env=dict(os.environ, CHROMIUM_SRC=str(self.src)),
            capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr)
        return {rel: (self.src / rel).read_text() for rel in STOCK}

    def test_the_browser_gives_the_gpu_process_the_capped_rate(self):
        host = self.integrate()[integrate.GPU_PROCESS_HOST]
        self.assertNotIn('"antidetect-frame-rate"', host)
        self.assertLess(host.index("CopySwitchesFrom(browser_command_line"),
                        host.index("antidetect::AppendClaimedFrameRate(*cmd_line)"))
        self.assertTrue((self.src / "content/browser/antidetect/"
                         "claimed_frame_rate.cc").is_file())

    def test_a_claimed_rate_takes_a_timer_source_before_the_external_one(self):
        sink = self.integrate()[integrate.FRAME_SINK]
        claimed = sink.index("AntidetectFrameInterval().is_positive() &&\n"
                             "        !params->disable_frame_rate_limit")
        self.assertLess(claimed, sink.index("ExternalWin()"))
        self.assertIn("} else if (params->disable_frame_rate_limit) {", sink)
        self.assertLess(sink.index("base::TimeDelta AntidetectFrameInterval()"),
                        sink.index("RootCompositorFrameSinkImpl::Create("))

    def test_a_wayland_output_records_its_rate(self):
        output = self.integrate()[presence_linux.WAYLAND_HOST + "wayland_output.cc"]
        self.assertIn("ui::antidetect::NoteMonitorRate(refresh / 1000.0f);", output)
        build = (self.src / "ui/base/BUILD.gn").read_text()
        self.assertIn('"antidetect/monitor_rate.cc"', build)

    def test_reduced_motion_reads_the_config(self):
        contents = self.integrate()["content/browser/web_contents/web_contents_impl.cc"]
        self.assertIn("antidetect::GetConfigPrefersReducedMotion().value_or(", contents)

    def test_rerun_changes_nothing(self):
        first = self.integrate()
        self.assertEqual(self.integrate(), first)


class RecordingTree:
    """Stands in for integrate.py and keeps each edit that a presence module
    asks for."""

    DESKTOP_PRESENCE_INCLUDE = integrate.DESKTOP_PRESENCE_INCLUDE
    GPU_PROCESS_HOST = integrate.GPU_PROCESS_HOST

    def __init__(self):
        self.edits = []

    def insert_after(self, rel, anchor, addition, marker):
        self.edits.append(("insert_after", rel, anchor, addition, marker))

    def replace_once(self, rel, old, new, marker):
        self.edits.append(("replace_once", rel, old, new, marker))

    def copy_override(self, rel_src, rel_dst):
        self.edits.append(("copy_override", rel_dst, rel_src, "", ""))

    def add_include(self, rel, anchor):
        self.edits.append(("add_include", rel, anchor, "", ""))

    def fail(self, message, *args, **kwargs):
        raise AssertionError(message)


class PresenceModulesTest(unittest.TestCase):
    def test_integrate_calls_every_system(self):
        self.assertEqual([m.__name__ for m in integrate.PRESENCE_SYSTEMS],
                         ["presence_linux", "presence_win", "presence_mac"])

    def assertWrites(self, written, marker, where):
        # The marker may run on into the stock text after the edit.
        self.assertTrue(marker in written or any(
            written.endswith(marker[:size]) for size in range(1, len(marker))),
            "%s: the edit does not write its marker %r" % (where, marker))

    def test_each_edit_carries_its_marker(self):
        # A marker that the edit does not write makes a second run edit twice.
        for system in integrate.PRESENCE_SYSTEMS:
            tree = RecordingTree()
            system.integrate(tree)
            for kind, rel, anchor, text, marker in tree.edits:
                where = "%s %s" % (system.__name__, rel)
                if kind == "insert_after":
                    self.assertWrites(anchor + text, marker, where)
                elif kind == "replace_once":
                    self.assertWrites(text, marker, where)
                    self.assertNotIn(marker, anchor, where)

    def test_the_linux_module_edits_wayland_and_x11(self):
        tree = RecordingTree()
        presence_linux.integrate(tree)
        files = {edit[1] for edit in tree.edits}
        self.assertIn(presence_linux.WAYLAND_HOST + "wayland_window_manager.cc", files)
        self.assertIn(presence_linux.X11_HOST + ".cc", files)
        markers = [edit[4] for edit in tree.edits]
        self.assertEqual(len(markers), len(set(zip([e[1] for e in tree.edits], markers))))

    def linux_source(self, rel):
        """What the Linux module writes into one file."""
        tree = RecordingTree()
        presence_linux.integrate(tree)
        return "".join(edit[3] for edit in tree.edits if edit[1] == rel)

    def test_every_native_dialog_of_linux_waits_for_the_desktop(self):
        for source in (presence_linux.FILE_DIALOG + ".cc",
                       "components/printing/common/print_dialog_linux_portal.cc",
                       "chrome/browser/ui/views/eye_dropper/eye_dropper_portal.cc"):
            text = self.linux_source(source)
            self.assertIn("antidetect::IsOffDesktop()", text, source)
            self.assertIn("antidetect::RunOnDesktop(", text, source)

    def test_a_bubble_draws_after_the_configure_of_its_window(self):
        text = self.linux_source(
            presence_linux.WAYLAND_HOST + "wayland_toplevel_window.cc")
        move = text[text.index("::AntidetectMove(bool off)"):
                    text.index("::AntidetectDrawBubbles()")]
        self.assertIn("antidetect_blank_bubbles_ = std::move(shown);", move)
        self.assertTrue(text.count("    AntidetectDrawBubbles();\n"))

    def test_an_x11_state_off_the_desktop_sets_the_window_size(self):
        text = self.linux_source(presence_linux.X11_HOST + ".cc")
        state = text[text.index("::AntidetectSetState("):
                     text.index("::AntidetectRedraw()")]
        self.assertLess(state.index("AntidetectConfigureWindow(bounds);"),
                        state.index("SetBoundsWithWmSync(bounds);"))

    def test_x11_presents_no_frame_off_the_desktop_on_both_backends(self):
        tree = RecordingTree()
        presence_linux.x11_frames_off_desktop(tree)
        written = {}
        for _, rel, _, new, _ in tree.edits:
            written[rel] = written.get(rel, "") + new
        for device in ("skia_output_device_gl.cc", "skia_output_device_vulkan.cc"):
            self.assertIn("AntidetectOffDesktop()", written[presence_linux.VIZ_DEVICES + device])
        self.assertIn("AntidetectSetOffDesktop(bool off);",
                      written["services/viz/privileged/mojom/gl/gpu_service.mojom"])
        self.assertIn("AppendGpuOffDesktop(*cmd_line)", written[integrate.GPU_PROCESS_HOST])


if __name__ == "__main__":
    unittest.main()
