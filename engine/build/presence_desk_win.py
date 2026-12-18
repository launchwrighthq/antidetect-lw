"""The Windows desk of presence_probe.py: a desktop of its own (CreateDesktop).

An engine on it has real windows that never reach the screen of the person.
Run it in the logged-in session, for example from a scheduled task: over ssh
the session has no DWM. The private desktop has no shell, no cursor and no
foreground window.

  python3 -I presence_desk_win.py <chrome> [--only a,b]

runs the rows that only Windows has: the taskbar calls, the mouse messages of
a move, the native file dialog, the native occlusion tracker and the timer.
"""

import ctypes
import msvcrt
import os
import subprocess
import sys
import threading
import time
import uuid
from ctypes import wintypes

GENERIC_ALL = 0x10000000
GWL_EXSTYLE = -20
GW_OWNER = 4
GA_ROOT = 2
WS_EX_TOOLWINDOW = 0x00000080
WS_EX_APPWINDOW = 0x00040000
WS_EX_NOACTIVATE = 0x08000000
DWMWA_CLOAKED = 14
STARTF_USESTDHANDLES = 0x00000100
CREATE_NO_WINDOW = 0x08000000
STILL_ACTIVE = 259
ERROR_NO_TOKEN = 1008
WM_MOUSEMOVE = 0x0200
VREFRESH = 116
PROCESS_SET_INFORMATION = 0x0200
PROCESS_POWER_THROTTLING, IGNORE_TIMER_RESOLUTION = 4, 4
SWP_NOMOVE, SWP_NOZORDER, SWP_NOACTIVATE = 0x0002, 0x0004, 0x0010

WTS_CONNECT_STATE = 8
WTS_ACTIVE = 0
# Stock native occlusion reads every window of a disconnected session as
# covered, and the page as hidden, with no move at all.
NO_NATIVE_OCCLUSION = "--disable-features=CalculateNativeWinOcclusion"
# The largest Windows screen of the catalog, for the smaller-desktop row.
LARGE_DEVICE = "custom-desktop-7800x3d-rtx4070s-win11"
# Text input makes them in each process. They have no pixels, as in stock Chrome.
INPUT_INDICATORS = ("UAC_InputIndicatorOverlayWnd", "UAC Input Indicator")

user32 = ctypes.WinDLL("user32", use_last_error=True)
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
dwmapi = ctypes.WinDLL("dwmapi")
wtsapi32 = ctypes.WinDLL("wtsapi32", use_last_error=True)
user32.CreateDesktopW.restype = wintypes.HANDLE
user32.GetWindow.restype = wintypes.HWND
user32.GetWindow.argtypes = [wintypes.HWND, wintypes.UINT]
user32.GetAncestor.restype = wintypes.HWND
user32.GetAncestor.argtypes = [wintypes.HWND, wintypes.UINT]
user32.WindowFromPoint.restype = wintypes.HWND
user32.WindowFromPoint.argtypes = [wintypes.POINT]
user32.GetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int]
user32.GetDC.restype = wintypes.HDC
user32.DefWindowProcW.restype = ctypes.c_ssize_t
user32.DefWindowProcW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM,
                                  wintypes.LPARAM]
user32.PostMessageW.argtypes = user32.DefWindowProcW.argtypes
user32.CreateWindowExW.restype = wintypes.HWND
user32.CreateWindowExW.argtypes = [
    wintypes.DWORD, wintypes.LPCWSTR, wintypes.LPCWSTR, wintypes.DWORD,
    ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.HWND,
    wintypes.HMENU, wintypes.HINSTANCE, wintypes.LPVOID]
user32.SetPropW.argtypes = [wintypes.HWND, wintypes.LPCWSTR, wintypes.HANDLE]
kernel32.GetModuleHandleW.restype = wintypes.HMODULE
kernel32.OpenProcess.restype = wintypes.HANDLE
WNDPROC = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, wintypes.HWND, wintypes.UINT,
                             wintypes.WPARAM, wintypes.LPARAM)
ENUM_PROC = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)


class STARTUPINFO(ctypes.Structure):
    _fields_ = [("cb", wintypes.DWORD), ("lpReserved", wintypes.LPWSTR),
                ("lpDesktop", wintypes.LPWSTR), ("lpTitle", wintypes.LPWSTR)] + [
        (name, wintypes.DWORD) for name in (
            "dwX", "dwY", "dwXSize", "dwYSize", "dwXCountChars",
            "dwYCountChars", "dwFillAttribute", "dwFlags")] + [
        ("wShowWindow", wintypes.WORD), ("cbReserved2", wintypes.WORD),
        ("lpReserved2", ctypes.c_void_p), ("hStdInput", wintypes.HANDLE),
        ("hStdOutput", wintypes.HANDLE), ("hStdError", wintypes.HANDLE)]


class WNDCLASS(ctypes.Structure):
    _fields_ = [("style", wintypes.UINT), ("lpfnWndProc", WNDPROC),
                ("cbClsExtra", ctypes.c_int), ("cbWndExtra", ctypes.c_int),
                ("hInstance", wintypes.HINSTANCE), ("hIcon", wintypes.HICON),
                ("hCursor", wintypes.HANDLE), ("hbrBackground", wintypes.HBRUSH),
                ("lpszMenuName", wintypes.LPCWSTR),
                ("lpszClassName", wintypes.LPCWSTR)]


class PROCESS_INFORMATION(ctypes.Structure):
    _fields_ = [("hProcess", wintypes.HANDLE), ("hThread", wintypes.HANDLE),
                ("dwProcessId", wintypes.DWORD), ("dwThreadId", wintypes.DWORD)]


def last_error(what):
    error = ctypes.get_last_error()
    return OSError(error, "%s: %s" % (what, ctypes.FormatError(error)))


class DesktopProcess:
    """The calls of subprocess.Popen that the probe makes, for a process that
    CreateProcessW started on another desktop."""

    def __init__(self, handle, pid):
        self.handle = handle
        self.pid = pid
        self.returncode = None

    def poll(self):
        if self.returncode is None:
            code = wintypes.DWORD()
            if not kernel32.GetExitCodeProcess(self.handle, ctypes.byref(code)):
                raise last_error("GetExitCodeProcess")
            if code.value != STILL_ACTIVE:
                self.returncode = code.value
        return self.returncode

    def wait(self, timeout=None):
        millis = 0xFFFFFFFF if timeout is None else int(timeout * 1000)
        if kernel32.WaitForSingleObject(self.handle, millis) != 0:
            raise subprocess.TimeoutExpired("engine", timeout)
        return self.poll()

    def terminate(self):
        if self.poll() is None and not kernel32.TerminateProcess(self.handle, 1):
            raise last_error("TerminateProcess")

    kill = terminate


def window_pid(hwnd):
    pid = wintypes.DWORD()
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    return pid.value


def cloaked(hwnd):
    value = wintypes.DWORD()
    dwmapi.DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, ctypes.byref(value),
                                 ctypes.sizeof(value))
    return value.value


def rect(hwnd):
    box = wintypes.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(box))
    return box.left, box.top, box.right, box.bottom


def class_name(hwnd):
    name = ctypes.create_unicode_buffer(64)
    user32.GetClassNameW(hwnd, name, 64)
    return name.value


def caption(hwnd):
    text = ctypes.create_unicode_buffer(128)
    user32.GetWindowTextW(hwnd, text, 128)
    return text.value


def session_connected():
    buffer, size = ctypes.c_void_p(), wintypes.DWORD()
    if not wtsapi32.WTSQuerySessionInformationW(None, wintypes.DWORD(-1 & 0xFFFFFFFF),
                                                WTS_CONNECT_STATE, ctypes.byref(buffer),
                                                ctypes.byref(size)):
        raise last_error("WTSQuerySessionInformationW")
    try:
        return ctypes.cast(buffer, ctypes.POINTER(ctypes.c_int)).contents.value == WTS_ACTIVE
    finally:
        wtsapi32.WTSFreeMemory(buffer)


def listed_by_shell(hwnd):
    """The taskbar and Alt+Tab rule of the shell for a top-level window."""
    ex_style = user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
    if ex_style & WS_EX_APPWINDOW:
        return True
    return (not user32.GetWindow(hwnd, GW_OWNER)
            and not ex_style & (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE))


def monitor_rate():
    """The refresh rate of the primary monitor in whole Hz."""
    screen = wintypes.HDC(user32.GetDC(None))
    try:
        return ctypes.WinDLL("gdi32").GetDeviceCaps(screen, VREFRESH)
    finally:
        user32.ReleaseDC(None, screen)


class Desk:
    # presence_probe.py reads these two where a desk has them.
    large_device = LARGE_DEVICE

    def __init__(self, chrome, options):
        self.chrome = chrome
        self.monitor_rate = monitor_rate()
        self.size = (user32.GetSystemMetrics(0), user32.GetSystemMetrics(1))
        self.name = "antidetect-presence-" + uuid.uuid4().hex[:8]
        self.desktop = None
        self.flags = []

    def start(self):
        session = wintypes.DWORD()
        kernel32.ProcessIdToSessionId(kernel32.GetCurrentProcessId(),
                                      ctypes.byref(session))
        if session.value == 0:
            raise RuntimeError("session 0 has no DWM; run the probe from a "
                               "scheduled task of the logged-in user")
        if not session_connected():
            print("NOTE the session is disconnected: the engines run with "
                  + NO_NATIVE_OCCLUSION)
            self.flags = [NO_NATIVE_OCCLUSION]
        self.desktop = user32.CreateDesktopW(self.name, None, None, 0,
                                             GENERIC_ALL, None)
        if not self.desktop:
            raise last_error("CreateDesktopW")

    def spawn(self, args, log):
        """Starts the engine on the private desktop. Its child processes
        start there too."""
        with open(log, "wb") as handle, open(os.devnull, "rb") as null:
            err, nul = msvcrt.get_osfhandle(handle.fileno()), msvcrt.get_osfhandle(null.fileno())
            os.set_handle_inheritable(err, True)
            os.set_handle_inheritable(nul, True)
            info = STARTUPINFO(cb=ctypes.sizeof(STARTUPINFO),
                               lpDesktop="WinSta0\\" + self.name,
                               dwFlags=STARTF_USESTDHANDLES, hStdInput=nul,
                               hStdOutput=nul, hStdError=err)
            process = PROCESS_INFORMATION()
            line = subprocess.list2cmdline([self.chrome, *self.flags, *args])
            if not kernel32.CreateProcessW(
                    None, ctypes.create_unicode_buffer(line), None, None, True,
                    CREATE_NO_WINDOW, None, None, ctypes.byref(info),
                    ctypes.byref(process)):
                raise last_error("CreateProcessW")
        kernel32.CloseHandle(process.hThread)
        return DesktopProcess(process.hProcess, process.dwProcessId)

    def top_windows(self):
        found = []
        callback = ENUM_PROC(lambda hwnd, _: found.append(hwnd) or True)
        ctypes.set_last_error(0)
        # A desktop with no window yet answers FALSE, with one of these errors.
        if (not user32.EnumDesktopWindows(self.desktop, callback, 0) and not found
                and ctypes.get_last_error() not in (0, ERROR_NO_TOKEN)):
            raise last_error("EnumDesktopWindows")
        return found

    def on_desktop(self, work):
        """Runs work on a thread of the private desktop, for the calls that
        read the desktop of the calling thread."""
        result = {}

        def run():
            if not user32.SetThreadDesktop(self.desktop):
                result["error"] = last_error("SetThreadDesktop")
                return
            result["value"] = work()

        thread = threading.Thread(target=run)
        thread.start()
        thread.join()
        if "error" in result:
            raise result["error"]
        return result["value"]

    def hit_by_point(self, hwnd):
        left, top, right, bottom = rect(hwnd)
        point = wintypes.POINT((left + right) // 2, (top + bottom) // 2)
        hit = self.on_desktop(lambda: user32.WindowFromPoint(point))
        return bool(hit) and user32.GetAncestor(hit, GA_ROOT) == hwnd

    def engine_windows(self):
        """The shown engine windows of a nonzero size, the file dialog too."""
        shown = []
        for hwnd in self.top_windows():
            left, top, right, bottom = rect(hwnd)
            if (user32.IsWindowVisible(hwnd) and right > left and bottom > top
                    and class_name(hwnd) not in INPUT_INDICATORS):
                shown.append(hwnd)
        return shown

    def visible_windows(self):
        """Each engine window that a person could reach: one that is not
        cloaked, that the taskbar or Alt+Tab lists, or that a point hits."""
        reachable = []
        for hwnd in self.engine_windows():
            left, top, right, bottom = rect(hwnd)
            reasons = [reason for reason, holds in (
                ("not cloaked", not cloaked(hwnd)),
                ("listed by the shell", listed_by_shell(hwnd)),
                ("hit by a point", self.hit_by_point(hwnd))) if holds]
            if reasons:
                reachable.append("%s %s %dx%d pid %d: %s" % (
                    caption(hwnd), class_name(hwnd), right - left, bottom - top,
                    window_pid(hwnd), ", ".join(reasons)))
        return reachable

    def dialog_waits(self):
        """True when a native dialog of the engine exists and Windows has not
        shown it. A desktop with no input shows one only after a foreground
        request, and a dialog of the File System Access API gets none."""
        found = dialogs(self)
        return bool(found) and not any(user32.IsWindowVisible(h) for h in found)

    def resize_window(self, width, height):
        """Resizes the largest engine window, as a person does."""
        windows = [hwnd for hwnd in self.engine_windows()
                   if class_name(hwnd).startswith("Chrome_WidgetWin")]
        if not windows:
            raise RuntimeError("no engine window to resize")
        hwnd = max(windows, key=lambda w: (rect(w)[2] - rect(w)[0]) * (rect(w)[3] - rect(w)[1]))
        if not user32.SetWindowPos(hwnd, None, 0, 0, width, height,
                                   SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE):
            raise last_error("SetWindowPos")

    def stop(self):
        if self.desktop:
            user32.CloseDesktop(self.desktop)
            self.desktop = None


class FakeTaskbar:
    """Stands in for the taskbar of a desktop with no shell. ITaskbarList finds
    it by its class name and posts each AddTab and DeleteTab to it."""

    ADDED, REMOVED = 1, 2  # HSHELL_WINDOWCREATED, HSHELL_WINDOWDESTROYED

    def __init__(self, desk):
        self.calls = []
        self.stopping = False
        self.ready = threading.Event()
        self.thread = threading.Thread(
            target=lambda: desk.on_desktop(self.run), daemon=True)
        self.thread.start()
        if not self.ready.wait(10):
            raise RuntimeError("the stand-in taskbar did not start")

    def run(self):
        hook = user32.RegisterWindowMessageW("SHELLHOOK")

        def on_message(hwnd, message, w_param, l_param):
            if message == hook:
                self.calls.append((w_param, l_param))
            return user32.DefWindowProcW(hwnd, message, w_param, l_param)

        procedure = WNDPROC(on_message)
        module = kernel32.GetModuleHandleW(None)
        tray = WNDCLASS(lpfnWndProc=procedure, hInstance=module,
                        lpszClassName="Shell_TrayWnd")
        if not user32.RegisterClassW(ctypes.byref(tray)):
            raise last_error("RegisterClassW")
        hwnd = user32.CreateWindowExW(
            WS_EX_TOOLWINDOW, "Shell_TrayWnd", "", 0x80000000, 0, 0, 1, 1,
            None, None, module, None)
        if not hwnd:
            raise last_error("CreateWindowExW")
        user32.SetPropW(hwnd, "TaskbandHWND", hwnd)
        self.ready.set()
        message = wintypes.MSG()
        while not self.stopping:
            while user32.PeekMessageW(ctypes.byref(message), None, 0, 0, 1):
                user32.DispatchMessageW(ctypes.byref(message))
            time.sleep(0.01)
        user32.DestroyWindow(wintypes.HWND(hwnd))
        user32.UnregisterClassW("Shell_TrayWnd", wintypes.HINSTANCE(module))

    def take(self):
        calls, self.calls = self.calls, []
        return calls

    def stop(self):
        self.stopping = True
        self.thread.join()


def browser_windows(desk):
    return [hwnd for hwnd in desk.engine_windows()
            if class_name(hwnd).startswith("Chrome_WidgetWin")]


def check_taskbar(probe, pp):
    """DeleteTab for a window that leaves, AddTab when it returns."""
    taskbar = FakeTaskbar(probe.desk)
    engine = None
    try:
        engine = pp.Engine(probe, "taskbar")
        windows = browser_windows(probe.desk)
        pp.expect(len(windows) == 1, "want one window, got %r" % windows)
        taskbar.take()
        for on_desktop, code in ((False, taskbar.REMOVED), (True, taskbar.ADDED)):
            engine.presence(on_desktop)
            time.sleep(1)
            calls = taskbar.take()
            pp.expect(calls == [(code, windows[0])],
                      "onDesktop %s gave the taskbar %r, want %r" % (
                          on_desktop, calls, [(code, windows[0])]))
    finally:
        if engine:
            engine.stop()
        taskbar.stop()


MOUSE_LOG = ("window.mouse = []; for (const e of ['mousemove', 'mouseover', "
             "'mouseout', 'mouseenter', 'mouseleave']) document.addEventListener("
             "e, () => mouse.push(e), true); 0")


def check_pointer_crossings(probe, pp):
    """A mouse message off the desktop does not reach the page. The row posts
    it: a cursor needs the input desktop. For the same reason it cannot judge
    WM_MOUSELEAVE, which the engine compares with the cursor."""
    engine = pp.Engine(probe, "crossings")
    try:
        hwnd = browser_windows(probe.desk)[0]
        left, top, right, bottom = rect(hwnd)
        x, y = (right - left) // 2, (bottom - top) * 2 // 3

        def move_mouse(offset):
            if not user32.PostMessageW(hwnd, WM_MOUSEMOVE, 0, y << 16 | (x + offset)):
                raise last_error("PostMessageW")
            time.sleep(0.5)
            return engine.js("mouse.splice(0)")

        engine.js(MOUSE_LOG)
        pp.expect(move_mouse(0), "a mouse move on the desktop did not reach "
                  "the page, so the row proves nothing")
        engine.presence(False)
        seen = move_mouse(9)
        pp.expect(not seen, "off the desktop the page saw %r" % seen)
        engine.presence(True)
        pp.expect(move_mouse(30), "a mouse move after the return did not "
                  "reach the page")
    finally:
        engine.stop()


def dialogs(desk):
    """The native dialogs that a browser window owns, a hidden one too. A
    desktop with no input shows one only after a foreground request, such as
    the one of a move back. The dialog of a stopped engine can stay open."""
    browsers = browser_windows(desk)
    return [hwnd for hwnd in desk.top_windows() if class_name(hwnd) == "#32770"
            and user32.GetWindow(hwnd, GW_OWNER) in browsers]


def check_file_dialog(probe, pp):
    """A native dialog of a page waits for the return, and an open one leaves
    the desktop and returns with its owner."""
    engine = pp.Engine(probe, "dialog")
    try:
        engine.presence(False)
        engine.click("Probe file")
        time.sleep(3)
        active = engine.js("document.activeElement.id")
        pp.expect(active == "file", "the click reached %r and not the file "
                  "input" % active)
        pp.expect(not dialogs(probe.desk), "the dialog opened off the desktop")
        engine.presence(True)
        pp.wait(lambda: dialogs(probe.desk), "the click reached the file "
                "input, and the held dialog did not open after the return")
        dialog = dialogs(probe.desk)[0]
        time.sleep(2)
        engine.presence(False)
        time.sleep(1)
        shown = probe.desk.visible_windows()
        pp.expect(cloaked(dialog) and not shown,
                  "an open dialog stays on the desktop: %r" % shown)
        engine.presence(True)
        pp.wait(lambda: user32.IsWindowVisible(dialog) and not cloaked(dialog),
                "the dialog did not come back with its owner")
    finally:
        engine.stop()


def check_native_occlusion(probe, pp):
    """With the tracker on, a cloaked window reads visible and draws. In a
    disconnected session stock code hides the page of a window on the desktop,
    so only a connected one judges the return."""
    flags, probe.desk.flags = probe.desk.flags, []
    engine = None
    try:
        engine = pp.Engine(probe, "occlusion", extra=["--antidetect-off-desktop"])
        time.sleep(3)
        state = engine.js("document.visibilityState")
        pace = engine.js("pace(2000)")
        pp.expect(state == "visible" and
                  abs(pace["fps"] - probe.rate) <= pp.RATE_SLACK,
                  "off the desktop the page reads %s at %r" % (state, pace))
        engine.presence(True)
        time.sleep(3)
        state = engine.js("document.visibilityState")
        connected = session_connected()
        print("NOTE on the desktop the page reads %s, session connected: %s" % (
            state, connected))
        pp.expect(state == "visible" or not connected,
                  "on the desktop the page reads %s" % state)
    finally:
        probe.desk.flags = flags
        if engine:
            engine.stop()


def gpu_process(browser_pid):
    query = ("(Get-CimInstance Win32_Process -Filter 'ParentProcessId=%d' | "
             "Where-Object { $_.CommandLine -match 'type=gpu-process' })"
             ".ProcessId" % browser_pid)
    out = subprocess.run(["powershell.exe", "-NoProfile", "-Command", query],
                         capture_output=True, text=True, check=True,
                         creationflags=CREATE_NO_WINDOW).stdout
    return int(out)


def ignore_timer_requests(pid):
    """Makes the waits of a process end in steps of 15.6 ms. A battery gives
    steps of 8 ms, but only while no other program asks for 1 ms."""
    handle = kernel32.OpenProcess(PROCESS_SET_INFORMATION, False, pid)
    if not handle:
        raise last_error("OpenProcess")
    # PROCESS_POWER_THROTTLING_STATE: version, control mask, state mask.
    state = (wintypes.ULONG * 3)(1, IGNORE_TIMER_RESOLUTION, IGNORE_TIMER_RESOLUTION)
    done = kernel32.SetProcessInformation(wintypes.HANDLE(handle),
                                          PROCESS_POWER_THROTTLING, state,
                                          ctypes.sizeof(state))
    kernel32.CloseHandle(wintypes.HANDLE(handle))
    if not done:
        raise last_error("SetProcessInformation")


def check_frame_timer(probe, pp):
    """A claimed 144 Hz with coarse timers. The GPU process takes the rate from
    --gpu-launcher, so the rate of this monitor does not cap it."""
    engine = pp.Engine(probe, "timer", extra=[
        "--antidetect-frame-rate=",
        "--gpu-launcher=%s --antidetect-frame-rate=144" % probe.desk.chrome])
    try:
        ignore_timer_requests(gpu_process(engine.process.pid))
        time.sleep(3)
        pace = engine.js("pace(2500)")
        pp.expect(abs(pace["fps"] - 144) <= 0.05 * 144,
                  "with coarse timers a claimed 144 Hz drew %r" % pace)
    finally:
        engine.stop()


WINDOWS_CHECKS = {"taskbar": check_taskbar,
                  "pointer_crossings": check_pointer_crossings,
                  "file_dialog": check_file_dialog,
                  "native_occlusion": check_native_occlusion,
                  "frame_timer": check_frame_timer}


def main(argv):
    if len(argv) != 1 and (len(argv) != 3 or argv[1] != "--only"):
        print(__doc__, file=sys.stderr)
        return 2
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import presence_probe as pp
    names = argv[2].split(",") if len(argv) == 3 else list(WINDOWS_CHECKS)
    probe = pp.Probe(argv[0], pp.parse_options([]))
    failed = 0
    try:
        probe.desk.start()
        for name in names:
            try:
                WINDOWS_CHECKS[name](probe, pp)
            except (pp.CheckFailed, pp.EngineError, OSError, RuntimeError) as error:
                print("FAIL %s: %s" % (name, error))
                failed += 1
                continue
            print("PASS " + name)
    finally:
        probe.desk.stop()
        probe.close()
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
