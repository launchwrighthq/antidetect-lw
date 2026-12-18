// The macOS desktop half of mac_desktop.py: the window stack, the active app
// and a window that takes the OS focus. mac_desktop.py builds it into an app
// bundle and starts the focus commands through LaunchServices (open), the
// only start that macOS lets take the activation.
//
//   mac_desktop stack            on-screen windows, front first: "pid number"
//   mac_desktop front            the active app: "pid"
//   mac_desktop activate PID     yields the activation to the app of PID
//   mac_desktop window W H       a W x H window at the top left that takes the
//                                OS focus; prints "shown NUMBER", then
//                                "key NUMBER" once key, and runs until killed
//   mac_desktop cursor           the cursor position: "x y"
import AppKit

func say(_ line: String) {
  print(line)
  fflush(stdout)
}

func onScreenWindows() -> [(pid: Int32, number: Int)] {
  let info = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID)
    as? [[String: Any]] ?? []
  return info.compactMap { window in
    guard (window[kCGWindowLayer as String] as? Int) == 0,
      let pid = window[kCGWindowOwnerPID as String] as? Int32,
      let number = window[kCGWindowNumber as String] as? Int
    else { return nil }
    return (pid, number)
  }
}

// Runs the app until `step` returns true or `seconds` pass.
func runUntil(seconds: Double, _ step: @escaping () -> Bool) -> Bool {
  let deadline = Date().addingTimeInterval(seconds)
  while Date() < deadline {
    if step() { return true }
    RunLoop.current.run(until: Date().addingTimeInterval(0.05))
  }
  return step()
}

// macOS 14 activation is cooperative: the active app yields to another. This
// app takes the activation at its LaunchServices start, then yields it.
func activate(_ pid: Int32) -> Never {
  let app = NSApplication.shared
  app.setActivationPolicy(.regular)
  app.finishLaunching()
  guard let target = NSRunningApplication(processIdentifier: pid) else {
    say("no app \(pid)")
    exit(1)
  }
  _ = runUntil(seconds: 3) { app.isActive }
  app.yieldActivation(to: target)
  _ = target.activate(from: NSRunningApplication.current, options: [.activateAllWindows])
  say(runUntil(seconds: 3) { target.isActive } ? "active \(pid)" : "refused \(pid)")
  exit(0)
}

func showWindow(width: CGFloat, height: CGFloat) -> Never {
  let app = NSApplication.shared
  app.setActivationPolicy(.regular)
  let screen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 800, height: 600)
  let window = NSWindow(
    contentRect: NSRect(x: screen.minX, y: screen.maxY - height, width: width, height: height),
    styleMask: [.titled], backing: .buffered, defer: false)
  window.title = "antidetect focus test"
  window.makeKeyAndOrderFront(nil)
  say("shown \(window.windowNumber)")
  app.activate()
  signal(SIGTERM) { _ in exit(0) }
  var reported = false
  Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { _ in
    if !reported && app.isActive && window.isKeyWindow {
      reported = true
      say("key \(window.windowNumber)")
    }
  }
  app.run()
  exit(0)
}

let args = CommandLine.arguments
switch args.count > 1 ? args[1] : "" {
case "stack":
  for window in onScreenWindows() { say("\(window.pid) \(window.number)") }
case "front":
  say("\(NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0)")
case "activate" where args.count == 3:
  activate(Int32(args[2]) ?? 0)
case "window" where args.count == 4:
  showWindow(width: CGFloat(Double(args[2]) ?? 320), height: CGFloat(Double(args[3]) ?? 200))
case "cursor":
  let point = CGEvent(source: nil)?.location ?? .zero
  say("\(point.x) \(point.y)")
default:
  FileHandle.standardError.write(
    "usage: mac_desktop stack|front|activate PID|window W H|cursor\n".data(using: .utf8)!)
  exit(2)
}
