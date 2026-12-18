#include "content/browser/antidetect/automation_input_mac.h"
#include "content/browser/antidetect/automation_page_drag.h"

#import <Cocoa/Cocoa.h>
#include <Carbon/Carbon.h>
#include <CoreGraphics/CoreGraphics.h>
#include <IOKit/hidsystem/IOLLEvent.h>

#include <cstdint>
#include <optional>
#include <string>
#include <vector>

#include "base/apple/owned_objc.h"
#include "base/files/file_path.h"
#include "components/input/native_web_keyboard_event.h"
#import "components/remote_cocoa/app_shim/window_occlusion_checker_mac.h"
#include "content/browser/renderer_host/render_widget_host_view_mac.h"
#include "content/browser/web_contents/web_contents_impl.h"
#import "content/browser/web_contents/web_contents_view_mac.h"
#include "content/common/web_contents_ns_view_bridge.mojom.h"
#include "content/public/browser/antidetect_automation.h"
#include "content/public/common/drop_data.h"
#include "third_party/blink/public/common/input/web_mouse_wheel_event.h"
#include "ui/base/clipboard/file_info.h"
#include "ui/base/dragdrop/drag_drop_types.h"
#include "ui/base/ime/text_input_type.h"
#include "ui/events/blink/web_input_event.h"
#include "ui/events/cocoa/cocoa_event_utils.h"
#include "ui/events/event.h"
#include "ui/events/keycodes/dom/dom_code.h"
#include "ui/events/keycodes/keyboard_code_conversion_mac.h"
#include "ui/gfx/range/range.h"
#include "ui/latency/latency_info.h"

// The macOS input replay of agent-control spec 2.5 and 2.11. Each event goes
// to the RenderWidgetHostViewMac entry that RenderWidgetHostViewCocoa calls
// once it has turned an NSEvent into a web event, and a file drag goes to the
// WebContentsNSViewHost calls of WebContentsViewCocoa. No NSEvent reaches the
// window server, so no cursor moves and no window activates.

namespace content {

namespace {

RenderWidgetHostViewMac* ViewOf(WebContents* web_contents) {
  RenderWidgetHostView* view = web_contents->GetRenderWidgetHostView();
  return view ? static_cast<RenderWidgetHostViewMac*>(view) : nullptr;
}

WebContentsViewMac* ContentsViewOf(WebContents* web_contents) {
  WebContentsView* view = static_cast<WebContentsImpl*>(web_contents)->GetView();
  return view ? static_cast<WebContentsViewMac*>(view) : nullptr;
}

NSWindow* WindowOf(RenderWidgetHostViewMac* view) {
  return view->GetNativeView().GetNativeNSView().window;
}

// `point` in DIP of the view, in screen DIP with the origin at the top left,
// as RenderWidgetHostViewMac::GetViewBounds gives the view.
gfx::PointF ToScreen(RenderWidgetHostViewMac* view, const gfx::PointF& point) {
  const gfx::Point origin = view->GetViewBounds().origin();
  return gfx::PointF(point.x() + origin.x(), point.y() + origin.y());
}

// -[NSWindow sendEvent:] makes the view the first responder of a key window
// before the view gets a press. In a window that is not key that step would
// need OS activation, so the replay skips it and the page focus hold keeps
// the page focused (spec D7).
void FocusForPress(RenderWidgetHostViewMac* view) {
  if (WindowOf(view).isKeyWindow) {
    view->Focus();
  }
}

// A modifier key of a Mac keyboard. Its press and its release are each a
// flags-changed event, which holds the modifier flags while the key is down.
struct MacModifier {
  unsigned short key_code;
  NSEventModifierFlags flags;
};

std::optional<MacModifier> ModifierOf(ui::DomCode code) {
  switch (code) {
    case ui::DomCode::SHIFT_LEFT:
      return MacModifier{kVK_Shift,
                         NSEventModifierFlagShift | NX_DEVICELSHIFTKEYMASK};
    case ui::DomCode::SHIFT_RIGHT:
      return MacModifier{kVK_RightShift,
                         NSEventModifierFlagShift | NX_DEVICERSHIFTKEYMASK};
    case ui::DomCode::CONTROL_LEFT:
      return MacModifier{kVK_Control,
                         NSEventModifierFlagControl | NX_DEVICELCTLKEYMASK};
    case ui::DomCode::CONTROL_RIGHT:
      return MacModifier{kVK_RightControl,
                         NSEventModifierFlagControl | NX_DEVICERCTLKEYMASK};
    case ui::DomCode::ALT_LEFT:
      return MacModifier{kVK_Option,
                         NSEventModifierFlagOption | NX_DEVICELALTKEYMASK};
    case ui::DomCode::ALT_RIGHT:
      return MacModifier{kVK_RightOption,
                         NSEventModifierFlagOption | NX_DEVICERALTKEYMASK};
    case ui::DomCode::META_LEFT:
      return MacModifier{kVK_Command,
                         NSEventModifierFlagCommand | NX_DEVICELCMDKEYMASK};
    case ui::DomCode::META_RIGHT:
      return MacModifier{kVK_RightCommand,
                         NSEventModifierFlagCommand | NX_DEVICERCMDKEYMASK};
    case ui::DomCode::CAPS_LOCK:
      return MacModifier{kVK_CapsLock, NSEventModifierFlagCapsLock};
    default:
      return std::nullopt;
  }
}

// The Mac key code of a key that is no modifier, or -1. A Mac keyboard has
// no ContextMenu key, though the conversion table gives it the right Command
// key.
int MacKeyCode(ui::KeyboardCode key_code,
               NSEventModifierFlags flags,
               unichar* shifted,
               unichar* character) {
  return key_code == ui::VKEY_APPS
             ? -1
             : ui::MacKeyCodeForWindowsKeyCode(key_code, flags, shifted,
                                               character);
}

NSEvent* MakeKeyEvent(NSWindow* window,
                      const ui::KeyEvent& event,
                      NSEventType type,
                      NSEventModifierFlags flags,
                      NSString* characters,
                      NSString* ignoring_modifiers,
                      unsigned short key_code) {
  return [NSEvent keyEventWithType:type
                          location:NSZeroPoint
                     modifierFlags:flags
                         timestamp:(event.time_stamp() - base::TimeTicks())
                                       .InSecondsF()
                      windowNumber:window.windowNumber
                           context:nil
                        characters:characters
       charactersIgnoringModifiers:ignoring_modifiers
                         isARepeat:NO
                           keyCode:key_code];
}

// The NSEvent flags of the held modifiers in ui::EventFlags `held`, each
// with the device bit of its left key.
NSEventModifierFlags MacFlagsOf(int held) {
  NSEventModifierFlags flags = 0;
  if (held & ui::EF_SHIFT_DOWN) {
    flags |= NSEventModifierFlagShift | NX_DEVICELSHIFTKEYMASK;
  }
  if (held & ui::EF_CONTROL_DOWN) {
    flags |= NSEventModifierFlagControl | NX_DEVICELCTLKEYMASK;
  }
  if (held & ui::EF_ALT_DOWN) {
    flags |= NSEventModifierFlagOption | NX_DEVICELALTKEYMASK;
  }
  if (held & ui::EF_COMMAND_DOWN) {
    flags |= NSEventModifierFlagCommand | NX_DEVICELCMDKEYMASK;
  }
  return flags;
}

// The NSEvent of a US Mac keyboard for `event`, as
// cocoa_test_event_utils::SynthesizeKeyEvent builds it, or nil for a key that
// no Mac keyboard has. The flags hold every modifier that the replay holds
// (window-synchronizer spec 2.6). The event only feeds NativeWebKeyboardEvent.
NSEvent* NativeKeyEvent(NSWindow* window, const ui::KeyEvent& event) {
  const bool press = event.type() == ui::EventType::kKeyPressed;
  const NSEventModifierFlags flags = MacFlagsOf(event.flags());
  if (std::optional<MacModifier> modifier = ModifierOf(event.code())) {
    return MakeKeyEvent(window, event, NSEventTypeFlagsChanged,
                        press ? flags | modifier->flags : flags, @"", @"",
                        modifier->key_code);
  }
  unichar shifted = 0;
  unichar character = 0;
  const int key_code =
      MacKeyCode(event.key_code(), flags, &shifted, &character);
  if (key_code < 0) {
    return nil;
  }
  NSString* ignoring = [NSString stringWithCharacters:&shifted length:1];
  // Cocoa leaves the characters empty under Control and lowercase under
  // Command.
  NSString* characters =
      (flags & NSEventModifierFlagControl) ? @""
      : (flags & NSEventModifierFlagCommand)
          ? [NSString stringWithCharacters:&character length:1]
          : ignoring;
  return MakeKeyEvent(window, event,
                      press ? NSEventTypeKeyDown : NSEventTypeKeyUp, flags,
                      characters, ignoring,
                      static_cast<unsigned short>(key_code));
}

// True when the Cocoa key path follows the key down with a keypress: a
// character that -insertText: takes, and Return and Tab, whose insert
// commands it turns into a keypress. A Control or Command chord is a key
// equivalent or a command, which inserts nothing.
bool SendsKeyPress(const ui::KeyEvent& event) {
  if (event.flags() & (ui::EF_CONTROL_DOWN | ui::EF_COMMAND_DOWN)) {
    return false;
  }
  const char16_t character = event.GetCharacter();
  return event.key_code() == ui::VKEY_RETURN ||
         event.key_code() == ui::VKEY_TAB ||
         (character >= 0x20 && character != 0x7f);
}

// A file manager offers every operation.
constexpr uint32_t kFileOperations = ui::DragDropTypes::DRAG_COPY |
                                     ui::DragDropTypes::DRAG_MOVE |
                                     ui::DragDropTypes::DRAG_LINK;

// The drag info that WebContentsViewCocoa fills for an OS drag at `point` in
// DIP of the view.
remote_cocoa::mojom::DraggingInfoPtr DragInfoAt(RenderWidgetHostViewMac* view,
                                                const gfx::PointF& point,
                                                uint32_t operations) {
  auto info = remote_cocoa::mojom::DraggingInfo::New();
  info->location_in_view = point;
  info->location_in_screen = ToScreen(view, point);
  info->operation_mask = operations;
  return info;
}

}  // namespace

bool AntidetectMacWindowIsKey(WebContents* web_contents) {
  RenderWidgetHostViewMac* view = ViewOf(web_contents);
  return view && WindowOf(view).isKeyWindow;
}

void AntidetectMacUpdateHeldVisibility(WebContents* web_contents) {
  WebContentsViewMac* view = ContentsViewOf(web_contents);
  if (!view) {
    return;
  }
  // The test of -[WebContentsViewCocoa updateWebContentsVisibility], which
  // reports an occluded window only after 1 s.
  NSView* contents = web_contents->GetNativeView().GetNativeNSView();
  view->AntidetectUpdateVisibility(contents.window &&
                                   !contents.isHiddenOrHasHiddenAncestor &&
                                   contents.window.isOccluded);
}

bool AntidetectMacHoldKeepsVisible(WebContents* web_contents) {
  if (!AntidetectPageVisibilityHeld(web_contents)) {
    return false;
  }
  // The occlusion checker also reports a minimized window and, while the
  // displays sleep, every window as occluded; the hold leaves those so.
  NSWindow* window = web_contents->GetNativeView().GetNativeNSView().window;
  return !window.miniaturized && !CGDisplayIsAsleep(CGMainDisplayID());
}

bool AntidetectMacHasKey(ui::KeyboardCode key_code, ui::DomCode code) {
  unichar shifted = 0;
  unichar character = 0;
  return ModifierOf(code) ||
         MacKeyCode(key_code, 0, &shifted, &character) >= 0;
}

bool AntidetectDispatchViewEvent(WebContents* web_contents, ui::Event& event) {
  RenderWidgetHostViewMac* view = ViewOf(web_contents);
  if (!view) {
    return false;
  }
  if (event.IsMouseWheelEvent()) {
    blink::WebMouseWheelEvent wheel =
        ui::MakeWebMouseWheelEvent(*event.AsMouseWheelEvent());
    // A mouse wheel notch on macOS is 40 px (WebMouseWheelEventBuilder).
    wheel.wheel_ticks_x = wheel.delta_x / ui::kScrollbarPixelsPerCocoaTick;
    wheel.wheel_ticks_y = wheel.delta_y / ui::kScrollbarPixelsPerCocoaTick;
    wheel.SetPositionInScreen(ToScreen(view, wheel.PositionInWidget()));
    view->RouteOrProcessWheelEvent(wheel);
    return true;
  }
  if (!event.IsMouseEvent()) {
    return false;
  }
  if (AntidetectPageDragTakes(web_contents, *event.AsMouseEvent())) {
    return true;
  }
  if (event.type() == ui::EventType::kMousePressed) {
    FocusForPress(view);
  }
  blink::WebMouseEvent mouse = ui::MakeWebMouseEvent(*event.AsMouseEvent());
  mouse.SetPositionInScreen(ToScreen(view, mouse.PositionInWidget()));
  view->RouteOrProcessMouseEvent(mouse);
  return true;
}

bool AntidetectDispatchKey(WebContents* web_contents, ui::KeyEvent& event) {
  RenderWidgetHostViewMac* view = ViewOf(web_contents);
  if (!view) {
    return false;
  }
  NSEvent* native = NativeKeyEvent(WindowOf(view), event);
  if (!native) {
    return false;
  }
  input::NativeWebKeyboardEvent key((base::apple::OwnedNSEvent(native)));
  // An unhandled key goes back to AppKit, which gives it to the key window.
  // A key replayed into a window that is not key stops at its page.
  key.skip_if_unhandled = !WindowOf(view).isKeyWindow;
  ui::LatencyInfo latency;
  latency.AddLatencyNumber(ui::INPUT_EVENT_LATENCY_UI_COMPONENT);
  // The steps of -[RenderWidgetHostViewCocoa keyEvent:wasKeyEquivalent:].
  view->BeginKeyboardEvent();
  if (native.type != NSEventTypeKeyDown) {
    view->ForwardKeyboardEvent(key, latency);
  } else {
    view->ForwardKeyboardEventWithCommands(key, latency, {});
    if (SendsKeyPress(event)) {
      key.SetType(blink::WebInputEvent::Type::kChar);
      key.skip_if_unhandled = true;
      view->ForwardKeyboardEvent(key, latency);
    }
  }
  view->EndKeyboardEvent();
  return true;
}

bool AntidetectTextInputReady(WebContents* web_contents) {
  RenderWidgetHostViewMac* view = ViewOf(web_contents);
  return view && view->GetTextInputType() != ui::TEXT_INPUT_TYPE_NONE;
}

bool AntidetectInsertText(WebContents* web_contents,
                          const std::u16string& text) {
  if (!AntidetectTextInputReady(web_contents)) {
    return false;
  }
  // The call of -insertText:replacementRange: outside a key event.
  ViewOf(web_contents)->ImeCommitText(text, gfx::Range::InvalidRange());
  return true;
}

bool AntidetectPageHandlesDrag(WebContents* web_contents) {
  WebContentsViewMac* view = ContentsViewOf(web_contents);
  DropData* drop = view ? view->GetDropData() : nullptr;
  return drop && drop->document_is_handling_drag;
}

std::optional<uint32_t> AntidetectMacDragUpdate(WebContents* web_contents,
                                                const DropData* enter,
                                                const gfx::PointF& point,
                                                uint32_t operations) {
  WebContentsViewMac* contents_view = ContentsViewOf(web_contents);
  RenderWidgetHostViewMac* view = ViewOf(web_contents);
  if (!contents_view || !view) {
    return std::nullopt;
  }
  remote_cocoa::mojom::WebContentsNSViewHost* host = contents_view;
  uint32_t operation = 0;
  if (enter) {
    host->SetDropData(*enter);
    host->DraggingEntered(DragInfoAt(view, point, operations), &operation);
  }
  host->DraggingUpdated(DragInfoAt(view, point, operations), &operation);
  return operation;
}

bool AntidetectMacDropAt(WebContents* web_contents,
                         const gfx::PointF& point,
                         uint32_t operations) {
  WebContentsViewMac* contents_view = ContentsViewOf(web_contents);
  RenderWidgetHostViewMac* view = ViewOf(web_contents);
  if (!contents_view || !view) {
    return false;
  }
  remote_cocoa::mojom::WebContentsNSViewHost* host = contents_view;
  bool accepted = false;
  host->PerformDragOperation(DragInfoAt(view, point, operations), &accepted);
  return accepted;
}

gfx::PointF AntidetectMacScreenPoint(WebContents* web_contents,
                                     const gfx::PointF& point) {
  RenderWidgetHostViewMac* view = ViewOf(web_contents);
  return view ? ToScreen(view, point) : point;
}

std::optional<uint32_t> AntidetectMacDragEnter(
    WebContents* web_contents,
    const std::vector<base::FilePath>& paths,
    const gfx::PointF& point) {
  DropData drop_data;
  for (const base::FilePath& path : paths) {
    drop_data.filenames.emplace_back(path, path.BaseName());
  }
  return AntidetectMacDragUpdate(web_contents, &drop_data, point,
                                 kFileOperations);
}

std::optional<uint32_t> AntidetectMacDragOver(WebContents* web_contents,
                                              const gfx::PointF& point) {
  return AntidetectMacDragUpdate(web_contents, nullptr, point,
                                 kFileOperations);
}

bool AntidetectMacDrop(WebContents* web_contents, const gfx::PointF& point) {
  return AntidetectMacDropAt(web_contents, point, kFileOperations);
}

void AntidetectMacDragExit(WebContents* web_contents) {
  if (WebContentsViewMac* contents_view = ContentsViewOf(web_contents)) {
    static_cast<remote_cocoa::mojom::WebContentsNSViewHost*>(contents_view)
        ->DraggingExited();
  }
}

}  // namespace content
