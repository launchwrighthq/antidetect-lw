"""Run the macOS input checks of verify_automation.py on a macOS host over ssh.

  verify_automation_mac.py --chrome PATH --host HOST [--remote-dir DIR]
                           [--python PATH] [--windowed] [--extensions]
                           [--only a,b]

The host may have no Node, so the checks run there in python3, each check of
--only in its own verify_automation.py run, with one result line per check.
By default every engine runs headless over ssh. --windowed runs the window and
OS focus checks in the console user's GUI session (mac_gui_job.py), with
windows on the host's screen. Then it stops every engine and removes its temp
folder. It exits 1 on a failed check. --extensions runs the checks of
extension_automation_probe.py (extension-automation spec 3.3) in place of
verify_automation.py, headless, every check by default.
"""

import argparse
import io
import os
import shlex
import sys
import tarfile
import uuid

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mac_gui_job  # noqa: E402
from mac_gui_job import ssh  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
# The files that the checks read, by path from the repo root.
BUNDLE = [
    "engine/build/CHROMIUM_TAG",
    "engine/build/automation_client.py",
    "engine/build/capture_probe.py",
    "engine/build/extension_automation_probe.py",
    "engine/build/fake_proxy.py",
    "engine/build/file_probe.py",
    "engine/build/form_fill_probe.py",
    "engine/build/input_probe.py",
    "engine/build/leader_probe.py",
    "engine/build/mac_desktop.py",
    "engine/build/mac_desktop.swift",
    "engine/build/page_probe.py",
    "engine/build/png_codec.py",
    "engine/build/presence_desk_mac.py",
    "engine/build/presence_probe.py",
    "engine/build/private_desktop.py",
    "engine/build/proxy_route_probe.py",
    "engine/build/replay_probe.py",
    "engine/build/user_extensions_probe.py",
    "engine/build/verify_automation.py",
    "contracts/src/engineIpc.ts",
    "packages/device-catalog/python/antidetect_device_catalog",
    "packages/device-catalog/data",
]
# The input checks of spec 3.3 "macOS input" that run headless, and the
# profile bar and setOneWindow calls of one-window-in-engine spec 2.4 and
# 2.12. A check may not post a key event on the host
# (CGPreflightPostEventAccess is false over ssh and in the GUI session), so
# no check presses the profile bar keys, and one_window_bar runs its
# headless part.
MAC_CHECKS = [
    "profile_bar",
    "one_window_bar",
    "human_click",
    "key_timing",
    "human_scroll",
    "emoji_text",
    "drop",
    "background_tab",
    "one_window_lane",
    "every_method",
    "touch_profile",
]
# The checks that need real windows and OS focus.
WINDOWED_CHECKS = [
    "page_focus",
    "long_gesture_hold",
    "fullscreen_hold",
    "covered_window",
    "two_agents",
    "omnibox_click",
    "key_redispatch",
    "pointer_lock_release",
    "desktop_presence",
    "one_window_bar",
]
# The checks that open the main session; a check of the main engine needs
# them first.
SESSION_CHECKS = ["socket_access", "launch_first"]
# The windowed checks of the main engine; the others start an engine each.
WINDOWED_MAIN_ENGINE = {"covered_window"}
# A check that reads the state an earlier check leaves: key_timing loads the
# input probe and focuses its field, navigate loads the probe page, and
# stable_refs finds the red box that screenshot crops.
PREREQUISITES = {"human_scroll": ["key_timing"], "emoji_text": ["key_timing"],
                 "stable_refs": ["navigate"],
                 "contenteditable_snapshot": ["navigate"],
                 "snapshot_states": ["navigate"],
                 "screenshot": ["navigate", "stable_refs"],
                 "console": ["navigate"], "network": ["navigate"],
                 "isolated_evaluate": ["navigate"],
                 "main_evaluate": ["navigate"],
                 "every_method": ["navigate"]}
# A windowed check runs at most this long.
WINDOWED_TIMEOUT_S = 1200
VERIFY_SCRIPT = "engine/build/verify_automation.py"
EXTENSION_SCRIPT = "engine/build/extension_automation_probe.py"
# desktop_presence runs this file: verify_automation.py has it on a private
# KWin only.
PRESENCE_SCRIPT = "engine/build/presence_desk_mac.py"


def extension_checks():
    """The check names of extension_automation_probe.py, which runs each
    one on its own."""
    from extension_automation_probe import CHECK_NAMES
    return CHECK_NAMES


def bundle_bytes():
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz") as tar:
        for rel in BUNDLE:
            tar.add(os.path.join(ROOT, rel), arcname=rel,
                    filter=lambda info: None if "__pycache__" in info.name
                    else info)
    return buffer.getvalue()


def only_list(check, windowed=False, extensions=False):
    if extensions:
        return check
    own_engine = windowed and check not in WINDOWED_MAIN_ENGINE
    before = [] if check in SESSION_CHECKS or own_engine else SESSION_CHECKS
    return ",".join(before + PREREQUISITES.get(check, []) + [check])


def result_line(check, text, code):
    print("---- %s (exit %s)" % (check, code))
    print(text.rstrip())
    for line in text.splitlines():
        for verdict in ("PASS", "FAIL", "SKIP"):
            if line.startswith("%s %s" % (verdict, check)):
                return line
    failed = [line for line in text.splitlines() if line.startswith("FAIL ")]
    return failed[0] if failed else "FAIL %s: no result, exit %s" % (
        check, code)


def run_headless(opts, work, tmp, check):
    command = "cd %s && HOME=%s TMPDIR=%s %s -I %s %s --only %s" % (
        shlex.quote(work), shlex.quote(work + "/home"), shlex.quote(tmp),
        shlex.quote(opts.python),
        EXTENSION_SCRIPT if opts.extensions else VERIFY_SCRIPT,
        shlex.quote(opts.chrome),
        shlex.quote(only_list(check, extensions=opts.extensions)))
    out = ssh(opts.host, command, capture_output=True, text=True)
    return result_line(check, out.stdout + out.stderr, out.returncode)


def headless(opts, run_id):
    work = "%s/adx-verify-%s" % (opts.remote_dir, run_id)
    # A Unix socket path holds 104 bytes on macOS, so the engines take a
    # short link to the temp folder under --remote-dir.
    tmp = "/tmp/adx-%s" % run_id
    setup = "mkdir -p %s %s && ln -s %s %s && tar -xzf - -C %s" % (
        shlex.quote(work + "/tmp"), shlex.quote(work + "/home"),
        shlex.quote(work + "/tmp"), shlex.quote(tmp), shlex.quote(work))
    results = []
    try:
        ssh(opts.host, setup, input=bundle_bytes(), check=True)
        for check in opts.only.split(","):
            results.append(run_headless(opts, work, tmp, check))
    finally:
        # pkill exits 1 when no engine is left, so only rm gives the status.
        cleaned = ssh(opts.host, "pkill -9 -f -- %s; rm -rf %s %s" % (
            shlex.quote(tmp), shlex.quote(work), shlex.quote(tmp)),
            capture_output=True, text=True)
    return results, cleaned, "%s and %s" % (work, tmp)


def windowed_command(opts, base, chrome, check):
    """The shell command of one windowed check, in the run folder base."""
    q = shlex.quote
    if check == "desktop_presence":
        script = "%s %s" % (PRESENCE_SCRIPT, q(chrome))
    else:
        script = "%s %s --headful --only %s" % (
            VERIFY_SCRIPT, q(chrome), q(only_list(check, windowed=True)))
    return "cd %s && %s -I %s; echo exit=$?" % (
        q(base + "/w"), q(opts.python), script)


def build_desk(opts, base):
    """Builds the tools of presence_desk_mac.py over ssh. Returns their folder."""
    folder = base + "/desk"
    ssh(opts.host, "mkdir -p %s && cd %s && %s -I %s --build %s" % (
        shlex.quote(folder), shlex.quote(base + "/w"),
        shlex.quote(opts.python), PRESENCE_SCRIPT, shlex.quote(folder)),
        check=True)
    return folder


def windowed(opts, run_id):
    # The GUI session reads the internal disk only.
    base = "/tmp/adx-gui-%s" % run_id
    results = []
    try:
        ssh(opts.host, "mkdir -p %s %s && tar -xzf - -C %s" % (
            shlex.quote(base + "/w"), shlex.quote(base + "/t"),
            shlex.quote(base + "/w")),
            input=bundle_bytes(), check=True)
        chrome, app, uid, home = mac_gui_job.prepare(opts.host, base,
                                                     opts.chrome)
        env = {"PATH": home + "/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
               "TMPDIR": base + "/t", "ANTIDETECT_MAC_DESKTOP": app}
        checks = opts.only.split(",")
        if "desktop_presence" in checks:
            env["ANTIDETECT_PRESENCE_DESK"] = build_desk(opts, base)
        for check in checks:
            command = windowed_command(opts, base, chrome, check)
            text = mac_gui_job.run(
                opts.host, uid, "com.antidetect.verify.%s.%s" % (run_id, check),
                command, "%s/out-%s.txt" % (base, check), env,
                WINDOWED_TIMEOUT_S)
            results.append(result_line(check, text, "in the log"))
    finally:
        cleaned = ssh(opts.host, "pkill -9 -f -- %s; rm -rf %s" % (
            shlex.quote(base), shlex.quote(base)),
            capture_output=True, text=True)
    return results, cleaned, base


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--chrome", required=True,
                    help="the engine binary on the host")
    ap.add_argument("--host", required=True,
                    help="the ssh host of the macOS machine")
    ap.add_argument("--remote-dir",
                    help="a folder on the host for the headless temp files")
    ap.add_argument("--python", default="python3",
                    help="the Python on the host; the device catalog needs "
                         "3.10 or later, and macOS ships 3.9")
    ap.add_argument("--windowed", action="store_true",
                    help="run in the GUI session, with windows on screen")
    ap.add_argument("--extensions", action="store_true",
                    help="run the extension-automation checks, headless")
    ap.add_argument("--only")
    opts = ap.parse_args()
    if not opts.windowed and not opts.remote_dir:
        ap.error("a headless run needs --remote-dir")
    if opts.extensions and opts.windowed:
        ap.error("the extension-automation checks run headless only")
    if not opts.only:
        opts.only = ",".join(
            extension_checks() if opts.extensions else
            WINDOWED_CHECKS if opts.windowed else MAC_CHECKS)
    run_id = uuid.uuid4().hex[:12]
    results, cleaned, removed = (windowed if opts.windowed else headless)(
        opts, run_id)
    print("==== macOS %s checks on %s" % (
        "extension" if opts.extensions else
        "windowed" if opts.windowed else "input", opts.host))
    for line in results:
        print(line)
    if cleaned.returncode != 0:
        print("FAIL cleanup: ssh exit %d removing %s on %s: %s" % (
            cleaned.returncode, removed, opts.host, cleaned.stderr.strip()),
            file=sys.stderr)
        return 1
    return 1 if any(line.startswith("FAIL") for line in results) else 0


if __name__ == "__main__":
    sys.exit(main())
