#include "chrome/browser/antidetect/automation/input_events.h"

#include "build/build_config.h"
#include "content/public/browser/antidetect_automation.h"
#include "content/public/browser/web_contents.h"
#include "ui/events/event.h"
#include "ui/events/event_constants.h"
#include "ui/events/keycodes/dom/keycode_converter.h"
#include "ui/events/keycodes/keyboard_code_conversion.h"
#include "ui/gfx/geometry/point_conversions.h"

#if defined(USE_AURA)
#include "content/public/browser/render_widget_host_view.h"
#include "ui/aura/env.h"
#include "ui/aura/window.h"
#include "ui/events/gestures/gesture_recognizer.h"
#include "ui/events/pointer_details.h"
#endif

namespace antidetect {

namespace {

#if defined(USE_AURA)
// The contact radius of a finger in DIP. The force of a lifted finger is 0,
// as the touch emulator reports it.
constexpr float kFingerRadius = 12.f;
#endif

gfx::PointF ToViewDip(content::WebContents* tab, gfx::PointF point) {
  const float scale = content::AntidetectViewportScales(tab).dip_per_css;
  return gfx::PointF(point.x() * scale, point.y() * scale);
}

}  // namespace

int ButtonFlag(std::string_view button) {
  if (button == "left") {
    return ui::EF_LEFT_MOUSE_BUTTON;
  }
  if (button == "right") {
    return ui::EF_RIGHT_MOUSE_BUTTON;
  }
  if (button == "middle") {
    return ui::EF_MIDDLE_MOUSE_BUTTON;
  }
  return 0;
}

bool SendMouseMove(content::WebContents* tab,
                   gfx::PointF point,
                   int buttons,
                   int held,
                   base::TimeTicks time) {
  const gfx::PointF dip = ToViewDip(tab, point);
  // Aura reports a move with a button down as a drag.
  ui::MouseEvent event(
      buttons ? ui::EventType::kMouseDragged : ui::EventType::kMouseMoved, dip,
      dip, time, buttons | held, 0);
  return content::AntidetectDispatchViewEvent(tab, event);
}

bool SendMouseButton(content::WebContents* tab,
                     bool press,
                     gfx::PointF point,
                     int button,
                     int click_count,
                     int held,
                     base::TimeTicks time) {
  const gfx::PointF dip = ToViewDip(tab, point);
  ui::MouseEvent event(
      press ? ui::EventType::kMousePressed : ui::EventType::kMouseReleased, dip,
      dip, time, button | held, button);
  event.SetClickCount(click_count);
  return content::AntidetectDispatchViewEvent(tab, event);
}

bool SendTouch(content::WebContents* tab,
               ui::EventType type,
               gfx::PointF point,
               float dip_per_css,
               int finger,
               base::TimeTicks time) {
#if defined(USE_AURA)
  content::RenderWidgetHostView* view = tab->GetRenderWidgetHostView();
  aura::Window* window = view ? view->GetNativeView() : nullptr;
  aura::Window* root = window ? window->GetRootWindow() : nullptr;
  if (!root) {
    return false;
  }
  const gfx::PointF dip(point.x() * dip_per_css, point.y() * dip_per_css);
  gfx::PointF root_point = dip;
  aura::Window::ConvertPointToTarget(window, root, &root_point);
  const float force = type == ui::EventType::kTouchReleased ? 0.f : 1.f;
  ui::TouchEvent event(type, dip, root_point, time,
                       ui::PointerDetails(ui::EventPointerType::kTouch, finger,
                                          kFingerRadius, kFingerRadius, force));
  // The step of aura::WindowEventDispatcher::PreDispatchTouchEvent. The copy
  // keeps the event id, so the ack of the view finds the gesture state.
  ui::TouchEvent root_event(event);
  root_event.set_location_f(root_point);
  if (!aura::Env::GetInstance()
           ->gesture_recognizer()
           ->ProcessTouchEventPreDispatch(&root_event, window)) {
    return false;
  }
  event.set_may_cause_scrolling(root_event.may_cause_scrolling());
  return content::AntidetectDispatchViewEvent(tab, event);
#else
  return false;
#endif  // defined(USE_AURA)
}

bool SendWheel(content::WebContents* tab,
               gfx::PointF point,
               gfx::Vector2d offset,
               int held,
               base::TimeTicks time) {
  const gfx::PointF dip = ToViewDip(tab, point);
  ui::MouseWheelEvent event(offset, dip, dip, time, held, 0);
  return content::AntidetectDispatchViewEvent(tab, event);
}

std::optional<KeySpec> KeyFor(std::string_view key) {
  const ui::DomKey dom_key = ui::KeycodeConverter::KeyStringToDomKey(key);
  if (dom_key == ui::DomKey::NONE) {
    return std::nullopt;
  }
  KeySpec spec;
  spec.key = dom_key;
  spec.code = ui::UsLayoutDomKeyToDomCode(dom_key);
  if (spec.code == ui::DomCode::NONE) {
    return std::nullopt;
  }
  if (!dom_key.IsCharacter()) {
    spec.key_code = ui::NonPrintableDomKeyToKeyboardCode(dom_key);
    if (spec.key_code == ui::VKEY_UNKNOWN) {
      return std::nullopt;
    }
    return spec;
  }
  const char16_t plain = ui::DomCodeToUsLayoutCharacter(spec.code, ui::EF_NONE);
  const char16_t shifted =
      ui::DomCodeToUsLayoutCharacter(spec.code, ui::EF_SHIFT_DOWN);
  const int32_t character = dom_key.ToCharacter();
  if (character != plain && character != shifted) {
    return std::nullopt;
  }
  spec.shift = character != plain;
  spec.key_code = ui::DomCodeToUsLayoutNonLocatedKeyboardCode(spec.code);
  return spec;
}

bool PlatformHasKey(const KeySpec& key) {
#if BUILDFLAG(IS_MAC)
  return content::AntidetectMacHasKey(key.key_code, key.code);
#else
  return true;
#endif
}

std::optional<ModifierKey> ModifierFor(std::string_view name) {
  if (name == "Control") {
    return ModifierKey{ui::VKEY_CONTROL, ui::DomCode::CONTROL_LEFT,
                       ui::DomKey::CONTROL, ui::EF_CONTROL_DOWN};
  }
  if (name == "Alt") {
    return ModifierKey{ui::VKEY_MENU, ui::DomCode::ALT_LEFT, ui::DomKey::ALT,
                       ui::EF_ALT_DOWN};
  }
  if (name == "Meta") {
    return ModifierKey{ui::VKEY_LWIN, ui::DomCode::META_LEFT, ui::DomKey::META,
                       ui::EF_COMMAND_DOWN};
  }
  if (name == "Shift") {
    return ShiftModifier();
  }
  return std::nullopt;
}

ModifierKey ShiftModifier() {
  return ModifierKey{ui::VKEY_SHIFT, ui::DomCode::SHIFT_LEFT, ui::DomKey::SHIFT,
                     ui::EF_SHIFT_DOWN};
}

bool SendKey(content::WebContents* tab,
             bool press,
             const KeySpec& key,
             int held,
             base::TimeTicks time) {
  ui::KeyEvent event(
      press ? ui::EventType::kKeyPressed : ui::EventType::kKeyReleased,
      key.key_code, key.code, held, key.key, time);
  return content::AntidetectDispatchKey(tab, event);
}

bool SendModifier(content::WebContents* tab,
                  bool press,
                  const ModifierKey& modifier,
                  int held,
                  base::TimeTicks time) {
  ui::KeyEvent event(
      press ? ui::EventType::kKeyPressed : ui::EventType::kKeyReleased,
      modifier.key_code, modifier.code, held, modifier.key, time);
  return content::AntidetectDispatchKey(tab, event);
}

bool SendText(content::WebContents* tab, const std::u16string& text) {
  return content::AntidetectInsertText(tab, text);
}

}  // namespace antidetect
