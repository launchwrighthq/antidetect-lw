"""The file chooser probe of verify_automation.py (agent-control spec 2.6,
checks of 3.3) and the test files it uploads. Standard library only.

The report server serves the page over http, because showOpenFilePicker
needs a secure context and a file:// page has an opaque origin.
"""

import os
import shutil
import subprocess
import time

# __events lists each change, input and cancel event of the two inputs with
# the files the input then holds. __picked is the showOpenFilePicker result.
FILE_HTML = b"""<!doctype html><html><head><title>file probe</title><style>
body { margin: 0; }
#pick, #nothing, #fsa { position: absolute; left: 100px; width: 160px;
  height: 40px; }
#pick { top: 100px; } #nothing { top: 240px; } #fsa { top: 300px; }
#single { position: absolute; left: 100px; top: 180px; width: 260px;
  height: 30px; }
</style></head><body>
<button id="pick">Add photos</button>
<input id="hidden" type="file" multiple style="display:none">
<input id="single" type="file" aria-label="Single file">
<button id="nothing">Does nothing</button>
<button id="fsa">Open picker</button>
<script>
window.__events = [];
window.__clicks = [];
window.__multiple = true;
function listed(input) {
  return Array.from(input.files, f => [f.name, f.size, f.type, f.lastModified]);
}
for (const input of document.querySelectorAll("input")) {
  for (const type of ["change", "input", "cancel"]) {
    input.addEventListener(type, e => window.__events.push(
        { type: e.type, target: input.id, trusted: e.isTrusted,
          files: listed(input) }));
  }
}
document.addEventListener("click", e => window.__clicks.push(
    { target: e.target.id, trusted: e.isTrusted }), true);
document.getElementById("pick").addEventListener("click",
    () => document.getElementById("hidden").click());
document.getElementById("fsa").addEventListener("click", async () => {
  window.__picked = null;
  try {
    const handles = await window.showOpenFilePicker(
        { multiple: window.__multiple });
    const out = [];
    for (const handle of handles) {
      const file = await handle.getFile();
      out.push([handle.kind, handle.name, file.name, file.size]);
    }
    window.__picked = { ok: true, handles: out };
  } catch (error) {
    window.__picked = { ok: false, name: error.name };
  }
});
</script></body></html>"""


def make_files(folder, specs):
    """Writes each (name, size) file into folder and returns the paths. A
    size of 1 MB or more makes a sparse file, as truncate(1) does."""
    os.makedirs(folder, exist_ok=True)
    paths = []
    for name, size in specs:
        path = os.path.join(folder, name)
        with open(path, "wb") as handle:
            if size < (1 << 20):
                handle.write(bytes((i * 7) & 0xFF for i in range(size)))
        if size >= (1 << 20):
            os.truncate(path, size)
        paths.append(path)
    return paths


class DialogWatch:
    """Sees a file dialog that the engine opens: a FileChooser call to the
    desktop portal on the session bus, or a new X11 client window of the
    engine process. Under a Wayland session the portal dialog is a Wayland
    window, which no X11 list holds."""

    def __init__(self, x11, pid):
        self.x11 = x11
        self.pid = pid
        self.windows = x11.client_windows(pid)
        self.monitor = None
        if shutil.which("dbus-monitor"):
            self.monitor = subprocess.Popen(
                ["dbus-monitor", "--session", "type='method_call',"
                 "interface='org.freedesktop.portal.FileChooser'"],
                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
            # The monitor subscribes before the page can open a chooser.
            time.sleep(0.5)

    def stop(self):
        """Ends the watch and lists each dialog seen."""
        seen = []
        if self.windows is not None:
            seen += ["X11 window " + w for w in
                     self.x11.client_windows(self.pid) - self.windows]
        if self.monitor:
            self.monitor.terminate()
            out, _ = self.monitor.communicate(timeout=5)
            if "member=OpenFile" in out or "member=SaveFile" in out:
                seen.append("a portal FileChooser call")
        return seen
