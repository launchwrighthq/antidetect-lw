"""Run the hardware probe against a chrome.exe on a Windows host over ssh.

  run_windows.py --out FILE --host HOST [--chrome PATH] [--fonts FILE | --catalog-fonts]
                 [--config FILE --host-record FILE --remote-font-store DIR [--font-store DIR] [--reseed TAG]]
                 [--engine-arg=A]...

The CDP pipe needs POSIX, so Chrome runs headless there with --remote-debugging-port
on 127.0.0.1. One ssh session forwards that port here and the page server there, and
runs a PowerShell script that starts Chrome with a temp profile, waits until the page
server stops, then stops that Chrome and removes every temp file. --config builds the
launch with launch-plan.ts for win32, with the files of --remote-font-store.
"""

import argparse
import json
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE))
from cdp import WsCdp  # noqa: E402
from run import CONFIG_FLAG, CORE, TSX, catalog_fonts, probe, reseed  # noqa: E402
from server import make_server  # noqa: E402

DEFAULT_CHROME = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
WINDOWS_COMMAND_LINE_MAX = 32767
UD_TOKEN, FONT_SET_TOKEN = "@HWPROBE_UD@", "@HWPROBE_FONT_SET@"
# The temp folder of the ssh user in the msys bash of the ssh login: a POSIX
# path for cat, a Windows path for powershell -File.
REMOTE_TEMP_SH = '"$(cygpath -u "$LOCALAPPDATA")/Temp"'
REMOTE_TEMP_WIN = '"$(cygpath -w "$LOCALAPPDATA")\\Temp\\'
PS1_NAME, FONT_SET_NAME = "hwprobe-launch.ps1", "hwprobe-font-set.json"

PS1 = (HERE / "windows-launch.ps1").read_text()


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def ssh_write(host, name, data):
    subprocess.run(["ssh", "-o", "BatchMode=yes", host, f"cat > {REMOTE_TEMP_SH}/{name}"], input=data, check=True)


def windows_plan(cfg, opts):
    """The profile flags of launch-plan.ts for a Windows host, with the remote paths as tokens."""
    work = Path(tempfile.mkdtemp(prefix="hardware-probe-win-"))
    (work / "config.json").write_text(json.dumps(cfg))
    cmd = [str(TSX), str(HERE / "launch-plan.ts"), "plan", "--config", str(work / "config.json"),
           "--user-data-dir", str(work / "profile"), "--engine", opts.chrome, "--host", opts.host_record,
           "--font-store", opts.font_store, "--platform", "win32", "--remote-font-store", opts.remote_font_store]
    for arg in opts.engine_arg:
        cmd += ["--engine-arg", arg]
    out = subprocess.run(cmd, cwd=CORE, capture_output=True, text=True)
    if out.returncode != 0:
        raise RuntimeError(f"launch-plan.ts failed: {out.stderr.strip()[-2000:]}")
    plan = json.loads(out.stdout)
    font_set = work / "profile" / "antidetect-font-set.json"
    plan["fontSetBytes"] = font_set.read_bytes() if font_set.is_file() else None
    args = []
    for arg in plan["args"]:
        if arg.startswith("--user-data-dir="):
            continue
        if arg.startswith("--antidetect-font-set="):
            arg = "--antidetect-font-set=" + FONT_SET_TOKEN
        args.append(arg)
    plan["args"] = args
    return plan


def wait_for_devtools(port, timeout=90):
    end = time.time() + timeout
    while time.time() < end:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/version", timeout=3) as res:
                return json.loads(res.read())["webSocketDebuggerUrl"]
        except OSError:
            time.sleep(1)
    raise RuntimeError(f"no DevTools endpoint on the forwarded port {port} within {timeout} s")


def wait_for_gpu(cdp, timeout=20):
    """The GPU feature status once WebGL is on. From an ssh session (session 0) the
    GPU process can start late: a page that loads first then gets no WebGL context
    and a null WebGPU adapter."""
    started = time.time()
    while True:
        status = cdp.call("SystemInfo.getInfo")["gpu"]["featureStatus"]
        if status.get("webgl", "").startswith("enabled") or time.time() - started > timeout:
            return {"ms": round((time.time() - started) * 1000), "webgl": status.get("webgl"),
                    "webgpu": status.get("webgpu")}
        time.sleep(0.5)


def parse_args():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--host", required=True, help="the ssh host of the Windows machine")
    ap.add_argument("--chrome", default=DEFAULT_CHROME)
    ap.add_argument("--config")
    ap.add_argument("--host-record", help="launch-plan.ts host output of the Windows engine (--config)")
    ap.add_argument("--font-store", default=str(Path.home() / ".antidetect-lw" / "fonts"))
    ap.add_argument("--remote-font-store", help=r"the font store on the Windows host, such as C:\Users\<user>\.antidetect-lw\fonts (--config)")
    ap.add_argument("--fonts")
    ap.add_argument("--catalog-fonts", action="store_true")
    ap.add_argument("--reseed")
    ap.add_argument("--engine-arg", action="append", default=[], help="ANTIDETECT_ENGINE_ARGS of the core on the host")
    ap.add_argument("--page-port", type=int, default=18765, help="the page server port on the Windows host")
    ap.add_argument("--debug-port", type=int, default=19222, help="the DevTools port on the Windows host")
    opts = ap.parse_args()
    if opts.config and not (opts.host_record and opts.remote_font_store):
        ap.error("--config needs --host-record and --remote-font-store")
    return opts


def command_line(opts, plan):
    args = [f"--user-data-dir={UD_TOKEN}", "--headless=new", "--no-first-run", "--no-default-browser-check",
            "--password-store=basic", f"--remote-debugging-port={opts.debug_port}",
            *(plan["args"] if plan else opts.engine_arg), "about:blank"]
    line = subprocess.list2cmdline(args)
    if len(line) + len(opts.chrome) + 3 > WINDOWS_COMMAND_LINE_MAX:
        raise RuntimeError(f"the Chrome command line has {len(line)} characters; Windows allows "
                           f"{WINDOWS_COMMAND_LINE_MAX} (CreateProcess), so this config cannot launch on Windows")
    if "\n" in line or line.startswith("'@"):
        raise RuntimeError("the command line cannot sit in a PowerShell here-string")
    return args, line


def main():
    opts = parse_args()
    plan, fonts = None, []
    if opts.config:
        cfg = json.loads(Path(opts.config).read_text())
        if opts.reseed:
            reseed(cfg, opts.reseed)
        plan = windows_plan(cfg, opts)
        fonts = cfg.get("fonts", [])
    elif opts.fonts or opts.catalog_fonts:
        fonts = json.loads(Path(opts.fonts).read_text()) if opts.fonts else catalog_fonts()
    args, line = command_line(opts, plan)
    script = (PS1.replace("@UD_TOKEN@", UD_TOKEN).replace("@FONT_SET_TOKEN@", FONT_SET_TOKEN)
              .replace("@CHROME@", opts.chrome.replace("'", "''")).replace("@PAGE_PORT@", str(opts.page_port))
              .replace("@FONT_SET_NAME@", FONT_SET_NAME).replace("@PS1_NAME@", PS1_NAME).replace("@LINE@", line))

    server = make_server(0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    local_debug = free_port()
    if plan and plan["fontSetBytes"]:
        ssh_write(opts.host, FONT_SET_NAME, plan["fontSetBytes"])
    ssh_write(opts.host, PS1_NAME, script.encode("utf-8-sig"))
    tunnel = subprocess.Popen(
        ["ssh", "-o", "BatchMode=yes", "-o", "ExitOnForwardFailure=yes",
         "-L", f"{local_debug}:127.0.0.1:{opts.debug_port}",
         "-R", f"{opts.page_port}:127.0.0.1:{server.server_address[1]}", opts.host,
         f'powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -File {REMOTE_TEMP_WIN}{PS1_NAME}"'],
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    cdp = None
    try:
        ws_url = wait_for_devtools(local_debug)
        cdp = WsCdp("127.0.0.1", local_debug, "/" + ws_url.split("/", 3)[3])
        gpu_wait = wait_for_gpu(cdp)
        result = probe(cdp, f"http://127.0.0.1:{opts.page_port}/", {"fonts": fonts}, box=plan is not None)
        result["launch"] = {"mode": "headless", "host": opts.host, "chrome": opts.chrome, "transport": "websocket",
                            "gpuWait": gpu_wait,
                            "configSwitchAscii": all(a.isascii() for a in args if a.startswith(CONFIG_FLAG)),
                            "args": [a for a in args if not a.startswith(CONFIG_FLAG)]}
        if plan:
            result["launch"].update(osKey=plan["osKey"], fit=plan["fit"], fontSet=plan["fontSet"],
                                    hostSignals=plan["hostSignals"])
        Path(opts.out).write_text(json.dumps(result, indent=1))
        print("wrote", opts.out)
    finally:
        if cdp:
            cdp.close()
        server.shutdown()
        server.server_close()
        try:
            remote_log, _ = tunnel.communicate(timeout=120)
        except subprocess.TimeoutExpired:
            tunnel.kill()
            remote_log, _ = tunnel.communicate()
        if tunnel.returncode != 0:
            print(f"run_windows: the remote cleanup exited {tunnel.returncode}: {remote_log[-2000:]}", file=sys.stderr)


if __name__ == "__main__":
    main()
