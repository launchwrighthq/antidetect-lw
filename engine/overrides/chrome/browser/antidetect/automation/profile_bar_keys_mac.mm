#include "chrome/browser/antidetect/automation/profile_bar_keys_mac.h"

#import <Cocoa/Cocoa.h>
#include <Carbon/Carbon.h>

#include <array>
#include <optional>
#include <set>
#include <utility>

#include "base/no_destructor.h"
#include "base/time/time.h"
#include "base/values.h"
#include "chrome/browser/antidetect/automation/profile_bar_keys.h"
#import "ui/base/cocoa/command_dispatcher.h"

// The profile bar keys on macOS (one-window spec 2.9, A6). A local monitor
// sees each key event of -[NSApplication sendEvent:] before any window, so
// the page and the menu get no taken key. The agent input replay hands its
// keys to RenderWidgetHostViewMac and never to sendEvent:, but a replayed key
// that the page leaves unhandled comes back through
// -[CommandDispatcher redispatchKeyEvent:], which calls sendEvent:. The
// monitor passes a redispatched event, so an agent key never switches a tab.

namespace antidetect {

namespace {

// Shift or Command with Control+Option makes another key.
constexpr NSEventModifierFlags kModifiers =
    NSEventModifierFlagControl | NSEventModifierFlagOption |
    NSEventModifierFlagShift | NSEventModifierFlagCommand;

// The digit row by key code, so every layout matches. The codes of 1 to 9 are
// not in order.
constexpr std::array<unsigned short, 9> kDigits = {
    kVK_ANSI_1, kVK_ANSI_2, kVK_ANSI_3, kVK_ANSI_4, kVK_ANSI_5,
    kVK_ANSI_6, kVK_ANSI_7, kVK_ANSI_8, kVK_ANSI_9};

struct Monitor {
  id handle = nil;
  // The key codes whose press the monitor took, so it takes their release too.
  std::set<unsigned short> taken;
};

Monitor& TheMonitor() {
  static base::NoDestructor<Monitor> monitor;
  return *monitor;
}

std::optional<base::DictValue> ActionOf(NSEvent* event) {
  if ((event.modifierFlags & kModifiers) !=
      (NSEventModifierFlagControl | NSEventModifierFlagOption)) {
    return std::nullopt;
  }
  int index = 1;
  for (unsigned short digit : kDigits) {
    if (event.keyCode == digit) {
      return base::DictValue().Set("action", "index").Set("index", index);
    }
    ++index;
  }
  if (event.keyCode == kVK_PageDown) {
    return base::DictValue().Set("action", "next");
  }
  if (event.keyCode == kVK_PageUp) {
    return base::DictValue().Set("action", "previous");
  }
  return std::nullopt;
}

bool Redispatched(NSEvent* event) {
  if (![event.window conformsToProtocol:@protocol(CommandDispatchingWindow)]) {
    return false;
  }
  NSWindow<CommandDispatchingWindow>* window =
      static_cast<NSWindow<CommandDispatchingWindow>*>(event.window);
  return [[window commandDispatcher] isEventBeingRedispatched:event];
}

// The event to dispatch, or nil for a taken key.
NSEvent* Filter(NSEvent* event) {
  if (Redispatched(event)) {
    return event;
  }
  Monitor& monitor = TheMonitor();
  if (event.type == NSEventTypeKeyUp) {
    return monitor.taken.erase(event.keyCode) ? nil : event;
  }
  std::optional<base::DictValue> action = ActionOf(event);
  if (!action) {
    return event;
  }
  monitor.taken.insert(event.keyCode);
  if (event.ARepeat) {
    return nil;
  }
  action->Set("at", base::Time::Now().InMillisecondsFSinceUnixEpoch());
  ProfileBarKeys::Get().Report(std::move(*action));
  return nil;
}

}  // namespace

void SetProfileBarKeyMonitor(bool enabled) {
  Monitor& monitor = TheMonitor();
  monitor.taken.clear();
  if (enabled && !monitor.handle) {
    monitor.handle = [NSEvent
        addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown |
                                             NSEventMaskKeyUp
                                     handler:^NSEvent*(NSEvent* event) {
                                       return Filter(event);
                                     }];
  } else if (!enabled && monitor.handle) {
    [NSEvent removeMonitor:monitor.handle];
    monitor.handle = nil;
  }
}

}  // namespace antidetect
