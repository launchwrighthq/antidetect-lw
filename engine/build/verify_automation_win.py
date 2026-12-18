"""Run checks of verify_automation.py on a Windows host over ssh.

  verify_automation_win.py --host HOST --chrome PATH --python PATH
                           [--extensions] [--only a,b]

The host needs an ssh login into msys bash and the Python of depot_tools.
Each check of --only runs in its own verify_automation.py run, with one
result line per check. Every engine runs headless, so no window opens on the
host desktop. Then the runner stops every engine of the run and removes its
temp folder. It exits 1 on a failed check. --extensions runs the checks of
extension_automation_probe.py (extension-automation spec 3.3) in place of
verify_automation.py, every check when --only is absent.

desktop_presence runs presence_probe.py (agent-display spec 3.3) with real
windows on a desktop of its own. It needs the DWM of a logged-in session of
the ssh user, so it starts from a scheduled task there. The session can be
disconnected.
"""

import argparse
import io
import os
import shlex
import subprocess
import sys
import tarfile
import time
import uuid

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from mac_gui_job import ssh  # noqa: E402
from verify_automation_mac import (ROOT, bundle_bytes,  # noqa: E402
                                   extension_checks, only_list, result_line)

# One check runs at most this long; a pipe read has no timeout.
CHECK_TIMEOUT_S = 600
PRESENCE_CHECK = "desktop_presence"
PRESENCE_FILES = ("presence_probe.py", "presence_desk_win.py")
# Every row, a claimed rate above the monitor, and the rows of Windows alone.
PRESENCE_RUNS = (
    ("presence_probe.py",),
    ("presence_probe.py", "--rate", "144", "--only", "rate"),
    ("presence_desk_win.py",),
)
# The headless console host runs the .cmd with no window in the session.
START_TASK_PS1 = (
    "$ErrorActionPreference = 'Stop'; "
    "$a = New-ScheduledTaskAction -Execute 'conhost.exe' "
    "-Argument '--headless cmd.exe /c %(cmd)s'; "
    "$p = New-ScheduledTaskPrincipal -LogonType Interactive -UserId "
    "([Security.Principal.WindowsIdentity]::GetCurrent().Name); "
    "$s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries "
    "-DontStopIfGoingOnBatteries; "
    "Register-ScheduledTask -TaskName '%(task)s' -Action $a -Principal $p "
    "-Settings $s -Force | Out-Null; "
    "Start-ScheduledTask -TaskName '%(task)s'\n")
END_TASK_PS1 = ("Unregister-ScheduledTask -TaskName '%s' -Confirm:$false\n")
# Stops the engines and the Python of the run whose command line names the
# tag. One line: powershell -Command - runs a stdin pipeline line by line.
CLEANUP_PS1 = ("Get-CimInstance Win32_Process | Where-Object { $_.Name -in "
               "'chrome.exe', 'python3.exe' -and $_.CommandLine -like '*%s*' "
               "} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }\n")


def remote_dirs(opts, run_id):
    """The msys and the Windows path of the run folder in the user's temp."""
    out = ssh(opts.host, 'cygpath -u "$LOCALAPPDATA"; cygpath -w "$LOCALAPPDATA"',
              capture_output=True, text=True, check=True)
    posix, windows = out.stdout.split()
    name = "adx-verify-" + run_id
    return "%s/Temp/%s" % (posix, name), "%s\\Temp\\%s" % (windows, name)


def run_check(opts, base, base_win, check):
    name = ("extension_automation_probe.py" if opts.extensions
            else "verify_automation.py")
    script = base_win + "\\w\\engine\\build\\" + name
    command = ("cd %s/w && TMP=%s TEMP=%s MSYS2_ARG_CONV_EXCL='*' "
               "%s -I %s %s --only %s") % (
                   shlex.quote(base), shlex.quote(base_win + "\\t"),
                   shlex.quote(base_win + "\\t"), shlex.quote(opts.python),
                   shlex.quote(script), shlex.quote(opts.chrome),
                   shlex.quote(only_list(check, extensions=opts.extensions)))
    try:
        out = ssh(opts.host, command, capture_output=True, text=True,
                  timeout=CHECK_TIMEOUT_S)
    except subprocess.TimeoutExpired:
        return "FAIL %s: no result after %d s" % (check, CHECK_TIMEOUT_S)
    return result_line(check, out.stdout + out.stderr, out.returncode)


def powershell(opts, script, **kwargs):
    return ssh(opts.host, "powershell.exe -NoProfile -Command -", input=script,
               text=True, capture_output=True, **kwargs)


def presence_bundle():
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode="w:gz") as tar:
        for name in PRESENCE_FILES:
            rel = "engine/build/" + name
            tar.add(os.path.join(ROOT, rel), arcname=rel)
    return buffer.getvalue()


def run_in_session(opts, base, base_win, index, arguments):
    """Runs one Python script of engine/build in the logged-in session.
    Returns its output, which ends in a line exit=CODE."""
    script, *options = arguments
    task = "%s-%d" % (os.path.basename(base), index)
    log = "presence-%d.txt" % index
    lines = ["@echo off", "cd /d %s\\w" % base_win, "set TMP=%s\\t" % base_win,
             "set TEMP=%s\\t" % base_win,
             '"%s" -I -u %s\\w\\engine\\build\\%s "%s" %s > ..\\%s 2>&1' % (
                 opts.python, base_win, script, opts.chrome, " ".join(options), log),
             # cmd.exe takes a number before >> for a file handle.
             ">> ..\\%s echo exit=%%ERRORLEVEL%%" % log]
    ssh(opts.host, "cat > %s" % shlex.quote("%s/%d.cmd" % (base, index)),
        input="\r\n".join(lines) + "\r\n", text=True, check=True)
    started = powershell(opts, START_TASK_PS1 % {
        "cmd": "%s\\%d.cmd" % (base_win, index), "task": task})
    if started.stderr.strip():
        return "FAIL the scheduled task did not start: " + started.stderr
    text = ""
    deadline = time.time() + CHECK_TIMEOUT_S
    while time.time() < deadline and "\nexit=" not in "\n" + text:
        time.sleep(5)
        text = ssh(opts.host, "cat %s" % shlex.quote("%s/%s" % (base, log)),
                   capture_output=True, text=True).stdout
    powershell(opts, END_TASK_PS1 % task)
    return text


def run_presence(opts, base, base_win):
    ssh(opts.host, "tar -xzf - -C %s" % shlex.quote(base + "/w"),
        input=presence_bundle(), check=True)
    texts = []
    for index, arguments in enumerate(PRESENCE_RUNS):
        text = run_in_session(opts, base, base_win, index, arguments)
        code = text.rpartition("exit=")[2].strip() or "missing"
        if code != "0" and "\nFAIL " not in "\n" + text:
            text += "\nFAIL %s: %s, exit code %s after at most %d s" % (
                PRESENCE_CHECK, " ".join(arguments), code, CHECK_TIMEOUT_S)
        texts.append("$ %s\n%s" % (" ".join(arguments), text))
    output = "\n".join(texts)
    failed = "\nFAIL " in output
    if not failed:
        output += "\nPASS " + PRESENCE_CHECK
    return result_line(PRESENCE_CHECK, output, int(failed))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--host", required=True,
                    help="the ssh host of the Windows machine")
    ap.add_argument("--chrome", required=True,
                    help="the engine binary on the host, for example "
                         "<chromium src>/out/win-x64/chrome.exe")
    ap.add_argument("--python", required=True,
                    help="python3.exe on the host, for example the one of depot_tools")
    ap.add_argument("--extensions", action="store_true",
                    help="run the extension-automation checks")
    ap.add_argument("--only")
    opts = ap.parse_args()
    if not opts.only and not opts.extensions:
        ap.error("--only is required without --extensions")
    if not opts.only:
        opts.only = ",".join(extension_checks())
    run_id = uuid.uuid4().hex[:12]
    base, base_win = remote_dirs(opts, run_id)
    results = []
    try:
        ssh(opts.host, "mkdir -p %s %s && tar -xzf - -C %s" % (
            shlex.quote(base + "/w"), shlex.quote(base + "/t"),
            shlex.quote(base + "/w")), input=bundle_bytes(), check=True)
        for check in opts.only.split(","):
            results.append(
                run_presence(opts, base, base_win) if check == PRESENCE_CHECK
                else run_check(opts, base, base_win, check))
    finally:
        powershell(opts, CLEANUP_PS1 % ("adx-verify-" + run_id))
        cleaned = ssh(opts.host, "rm -rf %s" % shlex.quote(base),
                      capture_output=True, text=True)
    print("==== Windows checks on %s" % opts.host)
    for line in results:
        print(line)
    if cleaned.returncode != 0:
        print("FAIL cleanup: ssh exit %d removing %s on %s: %s" % (
            cleaned.returncode, base, opts.host, cleaned.stderr.strip()),
            file=sys.stderr)
        return 1
    return 1 if any(line.startswith("FAIL") for line in results) else 0


if __name__ == "__main__":
    sys.exit(main())
