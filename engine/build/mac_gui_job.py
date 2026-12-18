"""Run a command in the console user's GUI session of a macOS host over ssh.

A process that ssh starts has no window server session, and `launchctl
asuser` needs root. A launchd agent bootstrapped into gui/<uid> runs in the
session. macOS asks for TCC access with a prompt on the screen when that
session starts an engine from an external volume. So prepare() copies the
engine app and its component-build dylibs to the run folder on the internal
disk, and builds the FocusTest app of mac_desktop.swift there.
"""

import plistlib
import shlex
import subprocess
import time


def ssh(host, command, **kwargs):
    return subprocess.run(["ssh", "-o", "BatchMode=yes", host, command],
                          **kwargs)


FOCUS_INFO = {
    "CFBundleIdentifier": "com.antidetect.focustest",
    "CFBundleExecutable": "mac_desktop",
    "CFBundlePackageType": "APPL",
    "CFBundleName": "FocusTest",
}


def prepare(host, base, chrome):
    """Copies the engine of `chrome` (a path in an out folder) to base/engine
    and builds base/FocusTest.app from the repo bundle that the caller
    extracts to base/w. Returns (engine binary, app, uid, home)."""
    out_dir = chrome.split("/Chromium.app/", 1)[0]
    app = base + "/FocusTest.app"
    q = shlex.quote
    script = " && ".join([
        "mkdir -p %s %s/Contents/MacOS" % (q(base + "/engine"), q(app)),
        "cp -R %s/Chromium.app %s" % (q(out_dir), q(base + "/engine/")),
        "cp %s/*.dylib %s" % (q(out_dir), q(base + "/engine/")),
        "swiftc -O %s -o %s/Contents/MacOS/mac_desktop" % (
            q(base + "/w/engine/build/mac_desktop.swift"), q(app)),
        "cat > %s/Contents/Info.plist" % q(app),
        "codesign -s - --force %s" % q(app),
        # The first start of copied dylibs registers each code signature,
        # which took more than the 60 s socket wait of a check.
        "%s/engine/Chromium.app/Contents/MacOS/Chromium --version" % q(base),
        "id -u",
        "echo $HOME",
    ])
    out = ssh(host, script, input=plistlib.dumps(FOCUS_INFO),
              capture_output=True, check=True)
    uid, home = out.stdout.decode().split()[-2:]
    return base + "/engine/Chromium.app/Contents/MacOS/Chromium", app, uid, home


def run(host, uid, label, command, out_path, env, timeout):
    """Runs `command` with bash in gui/<uid> and returns its output. The job
    ends at `timeout` seconds."""
    plist = plistlib.dumps({
        "Label": label,
        "ProgramArguments": ["/bin/bash", "-c", command],
        "RunAtLoad": True,
        "StandardOutPath": out_path,
        "StandardErrorPath": out_path,
        "EnvironmentVariables": env,
    })
    plist_path = out_path + ".plist"
    domain = "gui/%s" % uid
    ssh(host, "cat > %s && launchctl bootstrap %s %s" % (
        shlex.quote(plist_path), domain, shlex.quote(plist_path)),
        input=plist, check=True)
    deadline = time.time() + timeout
    try:
        while time.time() < deadline:
            time.sleep(3)
            state = ssh(host, "launchctl print %s/%s" % (domain, label),
                        capture_output=True, text=True)
            if "state = running" not in state.stdout:
                break
    finally:
        ssh(host, "launchctl bootout %s/%s" % (domain, label),
            capture_output=True)
    return ssh(host, "cat %s" % shlex.quote(out_path), capture_output=True,
               text=True, check=True).stdout
