"""The scripts of engine/build/hardware-probe/probe.html as one function expression for a public
page (spec 2.4, C19). Only the probe parts that load a file from the probe server change."""

from __future__ import annotations

import json
import re
from pathlib import Path

from leak_test.checks.local_compare import NO_SERVER, PROBE_DIR

PAGE_SCRIPT = re.compile(r'<script src="/([\w.-]+)"></script>')
# frame.html loads these two. worker.js imports common.js, which a Blob worker cannot fetch.
FRAME_SCRIPTS = ("common.js", "page.js")
WORKER_IMPORT = 'importScripts("/common.js");'

# Called with the options of window.__probe. It starts the probe and returns at once, so no single
# evaluate call outlasts the probe. The outcome lands in window.__leakProbe.
START_TEMPLATE = """(options) => {
  const workerUrl = URL.createObjectURL(new Blob([__WORKER__], { type: "text/javascript" }));
  const fromBlob = (url) => (url === "/worker.js" ? workerUrl : url);
  // page.js starts both workers from /worker.js. These classes shadow the globals for it only.
  const Worker = class extends window.Worker {
    constructor(url, opts) { super(fromBlob(url), opts); }
  };
  const SharedWorker = window.SharedWorker && class extends window.SharedWorker {
    constructor(url, opts) { super(fromBlob(url), opts); }
  };
  const noServer = (why) => ({ error: __NO_SERVER__ + why });

  __PAGE__

  function blankFrameProbe(families) {
    const frame = document.createElement("iframe");
    document.body.appendChild(frame);
    const script = frame.contentDocument.createElement("script");
    script.textContent = __FRAME__;
    frame.contentDocument.head.appendChild(script);
    return frame.contentWindow.frameProbe(families);
  }
  // A non-null cross-site origin sends that section to iframeProbe, which then names the gap.
  crossSiteOrigin = () => "cross-site";
  iframeProbe = async (origin, families) => (origin === location.origin
    ? withTimeout(blankFrameProbe(families), 15000, "iframe about:blank")
    : noServer("the cross-site iframe needs a second host name of the probe server"));
  serviceWorker = async () => noServer("the service worker script is /sw.js of the probe server");
  headers = async () => noServer("the header echo is /echo of the probe server");

  window.__leakProbe = { state: "running" };
  window.__probe(options).then(
    (result) => { window.__leakProbe = { state: "done", result }; },
    (error) => { window.__leakProbe = { state: "error", error: String(error) }; });
  return true;
}"""


def read(probe_dir: Path, name: str) -> str:
    return (probe_dir / name).read_text(encoding="utf-8")


def page_scripts(probe_dir: Path) -> list[str]:
    """The script files of probe.html in their order."""
    names = PAGE_SCRIPT.findall(read(probe_dir, "probe.html"))
    if "page.js" not in names:
        raise ValueError(f"{probe_dir / 'probe.html'} loads no page.js")
    return names


def worker_source(probe_dir: Path) -> str:
    """common.js, then worker.js without its import of common.js."""
    worker = read(probe_dir, "worker.js")
    if WORKER_IMPORT not in worker:
        raise ValueError(f"{probe_dir / 'worker.js'} has no line {WORKER_IMPORT}")
    return read(probe_dir, "common.js") + "\n" + worker.replace(WORKER_IMPORT, "", 1)


def start_script(probe_dir: Path = PROBE_DIR) -> str:
    """The function expression to evaluate in the main world with {"fonts": [...]}. A missing
    probe file raises FileNotFoundError."""
    page = "\n".join(read(probe_dir, name) for name in page_scripts(probe_dir))
    frame = "\n".join(read(probe_dir, name) for name in FRAME_SCRIPTS)
    return (
        START_TEMPLATE.replace("__WORKER__", json.dumps(worker_source(probe_dir)))
        .replace("__FRAME__", json.dumps(frame))
        .replace("__NO_SERVER__", json.dumps(NO_SERVER))
        .replace("__PAGE__", page)
    )
