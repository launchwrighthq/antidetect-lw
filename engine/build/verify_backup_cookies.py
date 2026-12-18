"""The headless cookie read of profile-backup-transfer spec 2.6 on a built engine.

  python3 -I verify_backup_cookies.py <chrome-binary> [--windowed]

It launches a profile, sets cookies through the automation socket and closes
it. It copies Local State and Default/Cookies into a 0700 temp folder, starts
the engine with --headless=new on the copy (the switches of engineCommand.ts
buildHeadlessEngineCommand) and reads getCookies. The persistent cookies must
equal the original set, and no file of the original folder may change.
--windowed runs the first launch as a window on a private Xvfb. The headless
read needs no display and runs with no DISPLAY. Prints PASS or FAIL per check.
"""

import hashlib
import json
import os
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import time

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(ROOT, "packages/device-catalog/python"))
from antidetect_device_catalog import get_device, render  # noqa: E402
from automation_client import (ENGINE_MAJOR, EngineClient, launch_engine,  # noqa: E402
                               stop_engine, wait_for_socket)

DEVICE = "dell-xps-15-9530-win11"
MAC = sys.platform == "darwin"
FAR_EXPIRY = int(time.time()) + 30 * 86400
# Set on the original profile. The session cookie is reported, not compared:
# Chromium writes it to disk only when the profile restores its session.
COOKIES = [
    {"name": "auth", "value": "token-1", "url": "https://shop.example/",
     "httpOnly": True, "secure": True, "sameSite": "Strict",
     "expires": FAR_EXPIRY},
    {"name": "prefs", "value": "theme=dark", "domain": ".shop.example",
     "path": "/", "secure": True, "sameSite": "None", "expires": FAR_EXPIRY},
    {"name": "lang", "value": "de", "url": "http://news.example/a/",
     "path": "/a", "sameSite": "Lax", "expires": FAR_EXPIRY},
    {"name": "visit", "value": "s1", "url": "https://shop.example/"},
]
# The display variables the engine host drops for a headless run
# (engineCommand.ts HEADLESS_ENGINE_UNSET_ENV).
HEADLESS_UNSET_ENV = ("DISPLAY", "XAUTHORITY", "WAYLAND_DISPLAY",
                      "WAYLAND_SOCKET")
# engineCommand.ts GOOGLE_DISABLE_FLAGS.
GOOGLE_DISABLE_FLAGS = [
    "--disable-sync", "--disable-background-networking",
    "--disable-domain-reliability",
    "--disable-features=OptimizationHints,NetworkTimeServiceQuerying,AimEnabled,"
    "AutofillServerCommunication,NtpOneGoogleBar,NtpMiddleSlotPromo,ZeroSuggestPrefetching,"
    "ZeroSuggestPrefetchingOnSRP,ZeroSuggestPrefetchingOnWeb,PreconnectToSearch",
    "--disable-component-update", "--no-pings", "--antidetect-google-services-off",
]


class CheckFailed(Exception):
    pass


def expect(condition, detail):
    if not condition:
        raise CheckFailed(detail)


def host_args():
    """The core engineArgs of a Linux host, and the macOS keychain switch of
    automation_client.launch_engine, so both runs read one cookie key."""
    args = ["--no-sandbox", "--password-store=basic"]
    if MAC:
        args.append("--use-mock-keychain")
    return args


def headless_command(binary, user_data_dir, socket_path, config_json):
    return [
        binary,
        "--headless=new",
        "--user-data-dir=" + user_data_dir,
        "--antidetect-ipc-socket=" + socket_path,
        "--antidetect-device-config=" + config_json,
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-field-trial-config",
    ] + GOOGLE_DISABLE_FLAGS + host_args() + ["about:blank"]


def folder_hashes(folder):
    """SHA-256 of every regular file under folder, by relative path."""
    hashes = {}
    for parent, _dirs, files in os.walk(folder):
        for name in files:
            path = os.path.join(parent, name)
            if not stat.S_ISREG(os.lstat(path).st_mode):
                continue
            digest = hashlib.sha256()
            with open(path, "rb") as handle:
                for block in iter(lambda: handle.read(1 << 20), b""):
                    digest.update(block)
            hashes[os.path.relpath(path, folder)] = digest.hexdigest()
    return hashes


def cookie_key(cookie):
    return (cookie["name"], cookie["domain"], cookie["path"])


def cookie_row(cookie):
    return (cookie["name"], cookie["value"], cookie["domain"],
            cookie["path"], int(cookie["expires"]), cookie["httpOnly"],
            cookie["secure"], cookie["sameSite"])


def persistent(cookies):
    return sorted(cookie_row(c) for c in cookies if c["expires"] > 0)


def close_engine(process, client):
    """The close of engineHost.ts: the engine shuts its windows and writes
    its cookies, then the signal makes sure."""
    try:
        client.call("close")
        process.wait(timeout=15)
    except (subprocess.TimeoutExpired, OSError) as error:
        print("NOTE close did not end the engine (%s); stopping it" % error)
    finally:
        client.close()
        stop_engine(process)


def connect(path, process, config, user_data_dir):
    wait_for_socket(path, process)
    client = EngineClient(path)
    client.call("launch", {"deviceConfig": config, "proxy": None,
                           "userDataDir": user_data_dir})
    return client


def seed_profile(binary, work, config, windowed):
    """Launches the original profile, sets COOKIES and closes it. Returns the
    cookies the engine reported before the close."""
    profile = os.path.join(work, "profile")
    path = os.path.join(work, "original.sock")
    process = launch_engine(binary, profile, path, config, windowed,
                            extra=["--restore-last-session"],
                            log=os.path.join(work, "original.log"))
    client = connect(path, process, config, profile)
    try:
        results = client.call("setCookies", {"cookies": COOKIES})["results"]
        expect(all(r["ok"] for r in results), "setCookies refused: %r" % results)
        cookies = client.call("getCookies")["cookies"]
    finally:
        close_engine(process, client)
    print("PASS seed: %d cookies set and the profile closed" % len(cookies))
    return profile, cookies


def copy_cookie_files(profile, work):
    """Step 1 of spec 2.6: Local State and Default/Cookies into a 0700 folder."""
    copy = tempfile.mkdtemp(prefix="cookie-read-", dir=work)
    os.chmod(copy, 0o700)
    os.makedirs(os.path.join(copy, "Default"), mode=0o700)
    for relative in ("Local State", os.path.join("Default", "Cookies")):
        source = os.path.join(profile, relative)
        expect(os.path.isfile(source), "the closed profile has no " + relative)
        shutil.copy2(source, os.path.join(copy, relative))
    mode = stat.S_IMODE(os.stat(copy).st_mode)
    expect(mode == 0o700, "the copy folder has mode %o" % mode)
    return copy


def headless_read(binary, work, copy, config):
    """Steps 2 and 3 of spec 2.6: --headless=new on the copy, getCookies."""
    path = os.path.join(work, "headless.sock")
    config_json = json.dumps(config, separators=(",", ":"))
    env = {k: v for k, v in os.environ.items() if k not in HEADLESS_UNSET_ENV}
    with open(os.path.join(work, "headless.log"), "wb") as log:
        process = subprocess.Popen(
            headless_command(binary, copy, path, config_json),
            env=env, stdout=subprocess.DEVNULL, stderr=log)
    client = connect(path, process, config, copy)
    try:
        return client.call("getCookies", {})["cookies"]
    finally:
        close_engine(process, client)


def check_round(binary, work, config, windowed):
    profile, original = seed_profile(binary, work, config, windowed)
    before = folder_hashes(profile)
    copy = copy_cookie_files(profile, work)
    read = headless_read(binary, work, copy, config)
    shutil.rmtree(copy)
    expect(persistent(read) == persistent(original),
           "the headless read differs:\n  original %r\n  read     %r" %
           (persistent(original), persistent(read)))
    print("PASS cookie_set: %d persistent cookies read back equal" %
          len(persistent(read)))
    session = [c for c in read if cookie_key(c) == ("visit", "shop.example", "/")]
    print("NOTE session cookie %s the close" %
          ("survived" if session else "did not survive"))
    after = folder_hashes(profile)
    expect(after == before, "the original folder changed: %r" % sorted(
        k for k in set(before) | set(after) if before.get(k) != after.get(k)))
    print("PASS original_untouched: %d files hash the same" % len(after))


def main():
    if len(sys.argv) < 2 or not os.access(sys.argv[1], os.X_OK):
        print("usage: verify_backup_cookies.py <chrome-binary> [--windowed]",
              file=sys.stderr)
        return 2
    binary = sys.argv[1]
    windowed = "--windowed" in sys.argv[2:]
    if windowed and MAC:
        print("verify-backup-cookies: --windowed needs Xvfb, Linux only",
              file=sys.stderr)
        return 2
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))
    desktop = None
    work = tempfile.mkdtemp(prefix="antidetect-backup-cookies-")
    try:
        if windowed:
            from private_desktop import PrivateDesktop
            desktop = PrivateDesktop()
            desktop.start()
            desktop.apply(os.environ)
        else:
            # Never the person's desktop: headless runs need no display.
            for name in HEADLESS_UNSET_ENV:
                os.environ.pop(name, None)
        check_round(binary, work, render(get_device(DEVICE), ENGINE_MAJOR),
                    windowed)
        return 0
    except CheckFailed as error:
        print("FAIL %s" % error)
        return 1
    finally:
        if desktop:
            desktop.stop()
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
