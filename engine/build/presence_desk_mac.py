"""The macOS desk of presence_probe.py, and the rows that only macOS needs.

  python3 -I presence_desk_mac.py <chrome> [--only a,b]
  python3 -I presence_desk_mac.py --build <folder>

The first form runs every row of presence_probe.py and the rows below, in the
console user's GUI session (mac_gui_job.py), with windows on that desktop.
swiftc does not finish inside such a job, so --build makes the tools over ssh
first, and ANTIDETECT_PRESENCE_DESK names their folder. The desk reads the
window server, so it needs no Accessibility or Screen Recording right.
"""

import json
import os
import subprocess
import sys
import tempfile
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import presence_probe  # noqa: E402
from png_codec import png_bytes  # noqa: E402
from presence_probe import Engine, differences, expect, wait  # noqa: E402

# Prints one JSON value. The SLS calls belong to the SkyLight framework: the
# public calls show neither a Space nor the Dock tile of a minimized window.
TOOL_SOURCE = r"""
import AppKit

typealias Connection = @convention(c) () -> Int32
typealias CopySpaces = @convention(c) (Int32) -> Unmanaged<CFArray>
typealias Query = @convention(c) (Int32, CFArray, Int32) -> Unmanaged<CFTypeRef>
typealias CopyResult = @convention(c) (CFTypeRef) -> Unmanaged<CFTypeRef>
typealias Advance = @convention(c) (CFTypeRef) -> Bool
typealias Tags = @convention(c) (CFTypeRef) -> UInt64

let skyLight = dlopen(
  "/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_NOW)
func sls<T>(_ name: String, _ type: T.Type) -> T {
  guard let symbol = dlsym(skyLight, name) else { fatalError("no \(name)") }
  return unsafeBitCast(symbol, to: type)
}
let connection = sls("SLSMainConnectionID", Connection.self)()

// The window tag of a window that the Dock holds.
let minimizedTag: UInt64 = 1 << 60

func minimized(_ number: Int) -> Bool {
  let query = sls("SLSWindowQueryWindows", Query.self)(
    connection, [number] as CFArray, 1).takeRetainedValue()
  let found = sls("SLSWindowQueryResultCopyWindows", CopyResult.self)(query)
    .takeRetainedValue()
  return sls("SLSWindowIteratorAdvance", Advance.self)(found)
    && sls("SLSWindowIteratorGetTags", Tags.self)(found) & minimizedTag != 0
}

func windows(_ pid: Int32) -> [[String: Any]] {
  let list = CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID)
    as? [[String: Any]] ?? []
  return list.filter { ($0[kCGWindowOwnerPID as String] as? Int32) == pid }.map {
    let bounds = $0[kCGWindowBounds as String] as? [String: Any] ?? [:]
    let number = $0[kCGWindowNumber as String] as? Int ?? 0
    return [
      "number": number,
      "layer": $0[kCGWindowLayer as String] as? Int ?? 0,
      "alpha": $0[kCGWindowAlpha as String] as? Double ?? 0,
      "onScreen": $0[kCGWindowIsOnscreen as String] as? Bool ?? false,
      "minimized": minimized(number),
      "width": bounds["Width"] as? Double ?? 0,
      "height": bounds["Height"] as? Double ?? 0,
    ]
  }
}

func app(_ pid: Int32) -> [String: Any] {
  let front = NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0
  guard let app = NSRunningApplication(processIdentifier: pid) else {
    return ["exists": false, "frontmost": front]
  }
  let policy = ["regular", "accessory", "prohibited"][app.activationPolicy.rawValue]
  return ["exists": true, "active": app.isActive, "hidden": app.isHidden,
          "policy": policy, "frontmost": front]
}

// The number of fullscreen Spaces. A Space of type 4 holds fullscreen windows.
func fullscreenSpaces() -> Int {
  let displays = sls("SLSCopyManagedDisplaySpaces", CopySpaces.self)(connection)
    .takeRetainedValue() as? [[String: Any]] ?? []
  return displays.flatMap { $0["Spaces"] as? [[String: Any]] ?? [] }
    .filter { ($0["type"] as? Int) == 4 }.count
}

func say(_ value: Any) {
  let data = try! JSONSerialization.data(withJSONObject: value)
  print(String(data: data, encoding: .utf8)!)
}

let args = CommandLine.arguments
let number = args.count > 2 ? args[2] : ""
switch args.count > 1 ? args[1] : "" {
case "windows": say(windows(Int32(number) ?? 0))
case "app": say(app(Int32(number) ?? 0))
case "spaces": say([fullscreenSpaces()])
case "screen":
  let area = NSScreen.main?.visibleFrame ?? .zero
  say([area.width, area.height])
case "cursor":
  let point = CGEvent(source: nil)?.location ?? .zero
  say([point.x, point.y])
case "warp" where args.count == 4:
  let point = CGPoint(x: Double(number) ?? 0, y: Double(args[3]) ?? 0)
  say([CGWarpMouseCursorPosition(point).rawValue])
default:
  FileHandle.standardError.write(
    "usage: presence_desk windows|app PID | spaces | screen | cursor | warp X Y\n"
      .data(using: .utf8)!)
  exit(2)
}
"""

# A library in the engine process that does what a person does to the window,
# and writes the window titles or a picture of the windows to the file
# ANTIDETECT_DESK_ANSWER. Another process needs the Accessibility and the Screen
# Recording right for that. The state of the notification holds the act, the
# width and the height, 16 bits each.
PERSON_SOURCE = r"""
#import <AppKit/AppKit.h>
#include <dlfcn.h>
#include <notify.h>

static void Answer(NSData* data) {
  [data writeToFile:@(getenv("ANTIDETECT_DESK_ANSWER")) atomically:YES];
}

static void WriteTitles(void) {
  NSMutableDictionary* titles = [NSMutableDictionary dictionary];
  for (NSWindow* each in NSApp.windows) {
    titles[@(each.windowNumber).stringValue] = each.title ?: @"";
  }
  Answer([NSJSONSerialization dataWithJSONObject:titles options:0 error:nil]);
}

// The screen with only the windows of this process, as a PNG in sRGB. The new
// SDK hides this call, and a process may take its own windows with no right.
static void WritePicture(void) {
  typedef CGImageRef (*Create)(CGRect, CFArrayRef, uint32_t);
  Create create = (Create)dlsym(RTLD_DEFAULT, "CGWindowListCreateImageFromArray");
  CFMutableArrayRef list = CFArrayCreateMutable(NULL, 0, NULL);
  for (NSNumber* number in [NSWindow windowNumbersWithOptions:0]) {
    CFArrayAppendValue(list, (const void*)number.unsignedLongValue);
  }
  const CGRect screen = CGDisplayBounds(CGMainDisplayID());
  CGColorSpaceRef srgb = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
  CGContextRef context = CGBitmapContextCreate(
      NULL, screen.size.width, screen.size.height, 8, 0, srgb,
      (uint32_t)kCGImageAlphaPremultipliedLast);
  CGImageRef windows = create(screen, list, kCGWindowImageNominalResolution);
  if (windows) {
    CGContextDrawImage(context, screen, windows);
    CGImageRelease(windows);
  }
  CGImageRef picture = CGBitmapContextCreateImage(context);
  Answer([[[NSBitmapImageRep alloc] initWithCGImage:picture]
      representationUsingType:NSBitmapImageFileTypePNG
                   properties:@{}]);
  CGImageRelease(picture);
  CGContextRelease(context);
  CGColorSpaceRelease(srgb);
  CFRelease(list);
}

static void Act(uint64_t state) {
  NSWindow* window = nil;
  for (NSWindow* each in NSApp.orderedWindows) {
    if (each.resizable && each.frame.size.width > window.frame.size.width) {
      window = each;
    }
  }
  const uint64_t act = state >> 32 & 0xffff;
  if (act == 1) {
    NSRect frame = window.frame;
    const CGFloat height = state & 0xffff;
    frame.origin.y += frame.size.height - height;
    frame.size = NSMakeSize(state >> 16 & 0xffff, height);
    [window setFrame:frame display:YES];
  } else if (act == 2) {
    [window performMiniaturize:nil];
  } else if (act == 3) {
    [window toggleFullScreen:nil];
  } else if (act == 4) {
    WriteTitles();
  } else if (act == 5) {
    WritePicture();
  }
}

__attribute__((constructor)) static void Listen(void) {
  // The child processes start without this library.
  unsetenv("DYLD_INSERT_LIBRARIES");
  char name[64];
  snprintf(name, sizeof(name), "antidetect.desk.%d", getpid());
  int token;
  notify_register_dispatch(name, &token, dispatch_get_main_queue(), ^(int t) {
    uint64_t state = 0;
    notify_get_state(t, &state);
    Act(state);
  });
}
"""
ACTS = {"resize": 1, "minimize": 2, "fullscreen": 3, "titles": 4,
        "picture": 5}


def build_tools(folder):
    """Builds the window server tool and the person library into folder."""
    for name, source, command in (
            ("presence_desk.swift", TOOL_SOURCE,
             ["swiftc", "-O", "-o", "presence_desk"]),
            ("presence_person.m", PERSON_SOURCE,
             ["clang", "-dynamiclib", "-fobjc-arc", "-framework", "AppKit",
              "-o", "presence_person.dylib"])):
        with open(os.path.join(folder, name), "w", encoding="utf-8") as handle:
            handle.write(source)
        done = subprocess.run([*command, name], cwd=folder,
                              capture_output=True, text=True)
        if done.returncode:
            raise RuntimeError("%s failed for %s:\n%s" % (
                command[0], name, done.stderr))


class MacDesk:
    """The window server view of one engine process tree."""

    def __init__(self, folder=None):
        self.folder = folder or tempfile.mkdtemp(prefix="pdesk-")
        self.tool = os.path.join(self.folder, "presence_desk")
        if not os.path.exists(self.tool):
            build_tools(self.folder)

    def ask(self, *args):
        done = subprocess.run([self.tool, *map(str, args)],
                              capture_output=True, text=True, timeout=15)
        if done.returncode:
            raise RuntimeError("presence_desk %s: %s" % (
                args, done.stderr.strip()))
        return json.loads(done.stdout)

    def windows(self, pid):
        """Every window of the process: number, layer, alpha, onScreen,
        minimized and size."""
        return self.ask("windows", pid)

    def shown(self, pid):
        """The windows of the process that a person sees."""
        return [w for w in self.windows(pid) if w["onScreen"] and w["alpha"] > 0]

    def app(self, pid):
        """active, hidden, policy (regular has a Dock icon) and frontmost."""
        return self.ask("app", pid)


class Desk(MacDesk):
    """The desk of presence_probe.py. It counts what a person can reach: a
    shown window, else a tile or an icon in the Dock, or a fullscreen Space."""

    def __init__(self, chrome, options):
        super().__init__(os.environ.get("ANTIDETECT_PRESENCE_DESK"))
        self.chrome = chrome
        self.size = tuple(int(side) for side in self.ask("screen"))
        self.answer_file = os.path.join(self.folder, "answer")
        self.spaces = 0
        self.process = None

    def start(self):
        session = subprocess.run(["launchctl", "managername"],
                                 capture_output=True, text=True).stdout.strip()
        if session != "Aqua":
            raise RuntimeError("the engines need the GUI session of the console"
                               " user, and this is %s" % session)
        self.spaces = self.ask("spaces")[0]

    def spawn(self, args, log):
        env = dict(os.environ, DYLD_INSERT_LIBRARIES=os.path.join(
            self.folder, "presence_person.dylib"),
            ANTIDETECT_DESK_ANSWER=self.answer_file)
        with open(log, "wb") as handle:
            self.process = subprocess.Popen([self.chrome, *args], env=env,
                                            stdout=subprocess.DEVNULL,
                                            stderr=handle)
        return self.process

    def answer(self, name):
        """The bytes that the person library writes for an act."""
        if os.path.exists(self.answer_file):
            os.remove(self.answer_file)
        self.act(name)
        wait(lambda: os.path.exists(self.answer_file),
             "the engine gave no window " + name)
        with open(self.answer_file, "rb") as handle:
            return handle.read()

    def screenshot(self):
        """The PNG bytes of the screen with only the engine windows on it, so
        a window of another app over them does not show."""
        if self.process is None or self.process.poll() is not None:
            return png_bytes(1, 1, (0, 0, 0))
        return self.answer("picture")

    def visible_windows(self):
        """Each window that a person can see, as "title WxH", else what the
        Dock and the Spaces show of the browser."""
        pid = self.process.pid
        windows = self.windows(pid)
        found = [w for w in windows if w["onScreen"] and w["alpha"] > 0]
        if found:
            titles = json.loads(self.answer("titles"))
            return ["%s %dx%d" % (titles.get(str(w["number"]), "")[:40],
                                  w["width"], w["height"]) for w in found]
        found = ["a Dock tile" for w in windows if w["minimized"]]
        if self.app(pid).get("policy") == "regular":
            found.append("a Dock icon")
        if self.ask("spaces")[0] > self.spaces:
            found.append("a fullscreen Space")
        return found

    def act(self, name, width=0, height=0):
        """Does to the engine window what a person does."""
        key = "antidetect.desk.%d" % self.process.pid
        state = ACTS[name] << 32 | width << 16 | height
        subprocess.run(["notifyutil", "-s", key, str(state), "-p", key],
                       check=True, capture_output=True, timeout=15)

    def resize_window(self, width, height):
        self.act("resize", width, height)

    def stop(self):
        """Every row stops its own engine."""


MOUSE_LOG = """(() => { window.mouse = [];
for (const e of ["mouseenter", "mouseleave", "mouseover", "mouseout", "mousemove"])
  document.documentElement.addEventListener(e, () => mouse.push(e)); return 0; })()"""


# Screen points over the page and beside its window.
OVER, BESIDE = (400, 500), (1900, 500)


def check_pointer(probe):
    """A move gives the page no enter and no leave, with a still pointer and
    with one that a person moves while the window is away."""
    desk = probe.desk
    home = desk.ask("cursor")
    engine = Engine(probe, "pointer")

    def seen():
        events = engine.js("mouse")
        engine.js("mouse.length = 0; 0")
        return events

    def move(*points):
        engine.presence(False)
        time.sleep(0.7)
        for point in points:
            desk.ask("warp", *point)
            time.sleep(0.7)
        engine.presence(True)
        time.sleep(presence_probe.PLACEMENT_S)

    try:
        engine.js(MOUSE_LOG)
        desk.ask("warp", *OVER)
        time.sleep(1)
        expect("mouseenter" in seen(), "a pointer over the page entered "
               "nothing, so this row proves nothing")
        move()
        still = seen()
        move(BESIDE, OVER)
        around = seen()
        move(BESIDE)
        away = seen()
        expect(not still + around + away, "the moves gave the page %s" % {
            "still": still, "around": around, "away": away})
    finally:
        desk.ask("warp", *home)
        engine.stop()


def check_fullscreen(probe):
    """A fullscreen window leaves no empty Space, and comes back into one."""
    desk = probe.desk
    engine = Engine(probe, "fullscreen")
    try:
        normal = engine.js("innerHeight")
        desk.act("fullscreen")
        wait(lambda: desk.ask("spaces")[0] > desk.spaces
             and engine.js("innerHeight") != normal,
             "the window did not go fullscreen")
        time.sleep(3)
        before = engine.values()
        engine.js("events.length = 0; 0")
        for _ in range(3):
            engine.presence(False)
            time.sleep(2)
            left = desk.visible_windows()
            expect(not left, "off the desktop a person finds %s" % left)
            changed = differences(before, engine.values())
            expect(not changed, "values off the desktop: %s" % changed)
            engine.presence(True)
            time.sleep(4)
            expect(desk.visible_windows() and
                   desk.ask("spaces")[0] > desk.spaces,
                   "the window came back with no Space of its own")
            changed = differences(before, engine.values())
            expect(not changed, "values after the return: %s" % changed)
        # Moves in the middle of the fullscreen transition of a return.
        for gap in (0.1, 0.4, 0.8, 1.2, 0.2):
            engine.presence(False)
            time.sleep(gap)
            engine.presence(True)
            time.sleep(gap)
        time.sleep(5)
        back = desk.visible_windows()
        expect(desk.ask("spaces")[0] > desk.spaces and "Dock" not in back[0],
               "after quick moves a person finds %s" % back)
        changed = differences(before, engine.values())
        expect(not changed, "values after quick moves: %s" % changed)
        events = engine.js("events")
        expect(not events, "the page saw events: %s" % events[:20])
        desk.act("fullscreen")
        wait(lambda: desk.ask("spaces")[0] == desk.spaces
             and engine.js("innerHeight") == normal,
             "the window did not leave fullscreen after the moves")
    finally:
        engine.stop()


class Watch:
    """Polls the desktop for anything of the engine that a person can reach."""

    def __init__(self, desk):
        self.desk, self.seen, self.done = desk, [], threading.Event()
        self.thread = threading.Thread(target=self.poll)
        self.thread.start()

    def poll(self):
        while not self.done.is_set():
            self.seen += self.desk.visible_windows()

    def stop(self):
        self.done.set()
        self.thread.join()
        return sorted(set(self.seen))


def ask_fullscreen(engine, on):
    """The page enters fullscreen after a click, or leaves it."""
    if on:
        engine.js("btn.onclick = () => document.body.requestFullscreen(); 0")
        engine.click("Click target")
    else:
        engine.js("document.exitFullscreen(); 0")
    wait(lambda: engine.js("!!document.fullscreenElement") is on,
         "the page did not %s fullscreen" % ("enter" if on else "leave"))


def check_fullscreen_space(probe):
    """A page that goes fullscreen off the desktop opens no Space there."""
    desk = probe.desk
    engine = Engine(probe, "fullscreen-space", extra=["--antidetect-off-desktop"])
    watch = Watch(desk)
    try:
        windowed = engine.js("innerHeight")
        ask_fullscreen(engine, True)
        time.sleep(2)
        ask_fullscreen(engine, False)
        wait(lambda: engine.js("innerHeight") == windowed,
             "the page kept its fullscreen size")
        ask_fullscreen(engine, True)
        time.sleep(2)
        seen = watch.stop()
        expect(not seen, "off the desktop a person finds %s" % seen)
        before = engine.values()
        engine.js("events.length = 0; 0")
        engine.presence(True)
        wait(lambda: desk.ask("spaces")[0] > desk.spaces,
             "the fullscreen page came back with no Space")
        time.sleep(presence_probe.PLACEMENT_S)
        changed = differences(before, engine.values())
        expect(not changed, "values after the return: %s" % changed)
        events = engine.js("events")
        expect(not events, "the page saw events: %s" % events[:20])
        engine.presence(False)
        time.sleep(1.5)
        ask_fullscreen(engine, False)
        time.sleep(2)
        left = desk.visible_windows()
        expect(not left, "off the desktop a person finds %s" % left)
        engine.presence(True)
        time.sleep(presence_probe.PLACEMENT_S)
        expect(desk.ask("spaces")[0] == desk.spaces
               and len(desk.visible_windows()) == 1
               and engine.js("innerHeight") == windowed,
               "the page left fullscreen off the desktop, and the return gave "
               "%s" % desk.visible_windows())
    finally:
        watch.stop()
        engine.stop()


def check_minimized(probe):
    """A minimized window leaves the Dock, and comes back as a window."""
    desk = probe.desk
    engine = Engine(probe, "minimized")
    try:
        desk.act("minimize")
        wait(lambda: "a Dock tile" in desk.visible_windows(),
             "the window did not go to the Dock")
        time.sleep(1)
        before = engine.values()
        engine.js("events.length = 0; 0")
        engine.presence(False)
        time.sleep(1.5)
        left = desk.visible_windows()
        expect(not left, "off the desktop a person finds %s" % left)
        changed = differences(before, engine.values())
        expect(not changed, "values off the desktop: %s" % changed)
        events = engine.js("events")
        expect(not events, "the page saw events off the desktop: %s" % events)
        engine.client.call("screenshot", timeout=20)
        engine.presence(True)
        time.sleep(presence_probe.PLACEMENT_S)
        back = desk.visible_windows()
        expect(len(back) == 1 and "Dock" not in back[0],
               "the return gave %s" % back)
        expect(engine.js("document.visibilityState") == "visible",
               "the returned page is hidden")
        desk.act("minimize")
        wait(lambda: "a Dock tile" in desk.visible_windows(),
             "the returned window does not minimize")
    finally:
        engine.stop()


def main(argv):
    if argv[:1] == ["--build"]:
        build_tools(argv[1])
        return 0
    presence_probe.CHECKS += [check_pointer, check_fullscreen,
                              check_fullscreen_space, check_minimized]
    failed = presence_probe.main(argv)
    print("%s desktop_presence" % ("FAIL" if failed else "PASS"))
    return failed


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
