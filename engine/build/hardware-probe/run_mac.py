"""Run the hardware probe against an engine on a macOS host over ssh.

  run_mac.py --out FILE --chrome PATH --remote-dir DIR --host HOST
             [--config FILE --host-record FILE --remote-font-store DIR [--font-store DIR] [--reseed TAG]]
             [--engine-arg=A]...

run.py needs launch-plan.ts, and a macOS host may have no Node. As in run_windows.py, the plan
runs here for darwin with the files of --remote-font-store. One ssh session forwards the DevTools
port here and the page server there. It runs a bash script that starts the engine headless with a
temp profile under --remote-dir, waits until the page server stops, then stops the engine and
removes the temp folder.
"""

import argparse
import json
import shlex
import shutil
import subprocess
import sys
import tempfile
import threading
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE))
from cdp import WsCdp  # noqa: E402
from run import CONFIG_FLAG, CORE, TSX, catalog_fonts, probe, reseed  # noqa: E402
from run_windows import free_port, wait_for_devtools, wait_for_gpu  # noqa: E402
from server import make_server  # noqa: E402

# --use-mock-keychain: no keychain prompt on the Mac desktop for the cookie key.
BASE_ARGS = ["--headless=new", "--no-first-run", "--no-default-browser-check", "--password-store=basic",
             "--use-mock-keychain"]
FONT_SET_FLAG = "--antidetect-font-set="

LAUNCH_SCRIPT = """#!/bin/bash
set -u
work=@WORK@
mkdir -p "$work/tmp"
@FONT_SET@
args=(@ARGS@)
TMPDIR="$work/tmp" @CHROME@ "${args[@]}" >"$work/engine.log" 2>&1 &
pid=$!
for _ in $(seq 1 150); do
  sleep 2
  curl -sf -m 3 -o /dev/null http://127.0.0.1:@PAGE_PORT@/options.json || break
done
for _ in $(seq 1 10); do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
kill "$pid" 2>/dev/null && sleep 3
pkill -9 -f -- "--user-data-dir=$work/profile" 2>/dev/null
grep -v -e '^$' "$work/engine.log" | tail -n 20
rm -rf "$work" "$0"
"""


def mac_plan(cfg, opts, work):
    """The profile flags of launch-plan.ts for a macOS host and the font set JSON, if any."""
    local = Path(tempfile.mkdtemp(prefix="hardware-probe-mac-"))
    (local / "config.json").write_text(json.dumps(cfg))
    cmd = [str(TSX), str(HERE / "launch-plan.ts"), "plan", "--config", str(local / "config.json"),
           "--user-data-dir", str(local / "profile"), "--engine", opts.chrome, "--host", opts.host_record,
           "--font-store", opts.font_store, "--platform", "darwin", "--remote-font-store", opts.remote_font_store]
    for arg in opts.engine_arg:
        cmd += ["--engine-arg", arg]
    out = subprocess.run(cmd, cwd=CORE, capture_output=True, text=True)
    if out.returncode != 0:
        raise RuntimeError(f"launch-plan.ts failed: {out.stderr.strip()[-2000:]}")
    plan = json.loads(out.stdout)
    font_set = local / "profile" / "antidetect-font-set.json"
    plan["fontSetText"] = font_set.read_text() if font_set.is_file() else None
    shutil.rmtree(local)
    args = []
    for arg in plan["args"]:
        if arg.startswith("--user-data-dir="):
            continue
        if arg.startswith(FONT_SET_FLAG):
            arg = f"{FONT_SET_FLAG}{work}/font-set.json"
        args.append(arg)
    plan["args"] = args
    return plan


def launch_script(opts, plan, work):
    args = [f"--user-data-dir={work}/profile", *BASE_ARGS, f"--remote-debugging-port={opts.debug_port}",
            *(plan["args"] if plan else opts.engine_arg), "about:blank"]
    font_set = ""
    if plan and plan["fontSetText"]:
        font_set = f"cat > \"$work/font-set.json\" <<'HWPROBE_FONT_SET'\n{plan['fontSetText']}HWPROBE_FONT_SET"
    script = (LAUNCH_SCRIPT.replace("@WORK@", shlex.quote(work)).replace("@FONT_SET@", font_set)
              .replace("@CHROME@", shlex.quote(opts.chrome)).replace("@PAGE_PORT@", str(opts.page_port))
              .replace("@ARGS@", " ".join(shlex.quote(a) for a in args)))
    return args, script


def parse_args():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", required=True)
    ap.add_argument("--host", required=True, help="the ssh host of the macOS machine")
    ap.add_argument("--chrome", required=True)
    ap.add_argument("--remote-dir", required=True, help="a folder on the host for the temp profile")
    ap.add_argument("--config")
    ap.add_argument("--host-record", help="the host record of the macOS engine (--config)")
    ap.add_argument("--font-store", default=str(Path.home() / ".antidetect-lw" / "fonts"))
    ap.add_argument("--remote-font-store", help="the operator font store on the host (--config)")
    ap.add_argument("--fonts")
    ap.add_argument("--catalog-fonts", action="store_true")
    ap.add_argument("--reseed")
    ap.add_argument("--engine-arg", action="append", default=[], help="ANTIDETECT_ENGINE_ARGS of the core on the host")
    ap.add_argument("--page-port", type=int, default=18766, help="the page server port on the host")
    ap.add_argument("--debug-port", type=int, default=19223, help="the DevTools port on the host")
    opts = ap.parse_args()
    if opts.config and not (opts.host_record and opts.remote_font_store):
        ap.error("--config needs --host-record and --remote-font-store")
    return opts


def main():
    opts = parse_args()
    work = f"{opts.remote_dir}/hwprobe-{uuid.uuid4().hex[:12]}"
    plan, fonts = None, []
    if opts.config:
        cfg = json.loads(Path(opts.config).read_text())
        if opts.reseed:
            reseed(cfg, opts.reseed)
        plan = mac_plan(cfg, opts, work)
        fonts = cfg.get("fonts", [])
    elif opts.fonts or opts.catalog_fonts:
        fonts = json.loads(Path(opts.fonts).read_text()) if opts.fonts else catalog_fonts()
    args, script = launch_script(opts, plan, work)
    script_path = f"{work}.sh"
    subprocess.run(["ssh", "-o", "BatchMode=yes", opts.host, f"cat > {shlex.quote(script_path)}"],
                   input=script.encode(), check=True)

    server = make_server(0)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    local_debug = free_port()
    tunnel = subprocess.Popen(
        ["ssh", "-o", "BatchMode=yes", "-o", "ExitOnForwardFailure=yes",
         "-L", f"{local_debug}:127.0.0.1:{opts.debug_port}",
         "-R", f"{opts.page_port}:127.0.0.1:{server.server_address[1]}", opts.host,
         f"bash {shlex.quote(script_path)}"],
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
            cdp.send("Browser.close")
            cdp.close()
        server.shutdown()
        server.server_close()
        try:
            remote_log, _ = tunnel.communicate(timeout=120)
        except subprocess.TimeoutExpired:
            tunnel.kill()
            remote_log, _ = tunnel.communicate()
        print(f"run_mac: engine log tail (remote exit {tunnel.returncode}):\n{remote_log[-3000:]}", file=sys.stderr)


if __name__ == "__main__":
    main()
