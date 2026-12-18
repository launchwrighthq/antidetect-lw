#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_INPUT_EVENTS_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_INPUT_EVENTS_H_

#include <optional>
#include <string>
#include <string_view>

#include "base/time/time.h"
#include "ui/events/event_constants.h"
#include "ui/events/keycodes/dom/dom_code.h"
#include "ui/events/keycodes/dom/dom_key.h"
#include "ui/events/keycodes/keyboard_codes.h"
#include "ui/events/types/event_type.h"
#include "ui/gfx/geometry/point_f.h"
#include "ui/gfx/geometry/vector2d.h"

namespace content {
class WebContents;
}

namespace antidetect {

// One input event into the view of a tab (agent-control spec 2.5). A point is
// in viewport CSS pixels; the sender converts it to window DIP with the page
// zoom, the page scale and the mobile emulation fit scale. A sender returns
// false when the tab has no view to take the event.

// The ui::EventFlags bit of a contract button name, or 0 for an unknown name.
int ButtonFlag(std::string_view button);

// `time` stamps the event. `buttons` holds the flags of the buttons that
// stay down during the move. `held` holds the ui::EventFlags of the modifier
// keys that are down, so the page reads them on the mouse event.
bool SendMouseMove(content::WebContents* tab,
                   gfx::PointF point,
                   int buttons,
                   int held,
                   base::TimeTicks time);
bool SendMouseButton(content::WebContents* tab,
                     bool press,
                     gfx::PointF point,
                     int button,
                     int click_count,
                     int held,
                     base::TimeTicks time);
// One finger of a touch: kTouchPressed, kTouchMoved or kTouchReleased.
// `finger` is the pointer id, 0 or 1. The aura gesture recognizer sees the
// touch before the view, as the window event dispatcher hands it a device
// touch, so the touch gives gestures too. False off aura. `dip_per_css` is
// the viewport scale when the gesture began: a pinch changes the page scale,
// and a finger must stay on its screen path while the page zooms under it.
bool SendTouch(content::WebContents* tab,
               ui::EventType type,
               gfx::PointF point,
               float dip_per_css,
               int finger,
               base::TimeTicks time);
// `offset` is in DIP; a positive y scrolls up, as with ui::MouseWheelEvent.
// `held` holds the flags of the held buttons and modifier keys.
bool SendWheel(content::WebContents* tab,
               gfx::PointF point,
               gfx::Vector2d offset,
               int held,
               base::TimeTicks time);

// A key of the US layout. `shift` is true for a character that needs Shift.
struct KeySpec {
  ui::KeyboardCode key_code = ui::VKEY_UNKNOWN;
  ui::DomCode code = ui::DomCode::NONE;
  ui::DomKey key = ui::DomKey::NONE;
  bool shift = false;
};

// The key that types `key`, a key name or one character, or nullopt for a
// character with no key on the layout.
std::optional<KeySpec> KeyFor(std::string_view key);

// True when the keyboard of the platform has `key`. A Mac keyboard has no
// Pause, NumLock, F21 to F24 or ContextMenu key.
bool PlatformHasKey(const KeySpec& key);

// A modifier key of KeyStroke.modifiers (window-synchronizer spec 2.6): the
// left key of a US keyboard. `flag` is its ui::EventFlags bit.
struct ModifierKey {
  ui::KeyboardCode key_code = ui::VKEY_UNKNOWN;
  ui::DomCode code = ui::DomCode::NONE;
  ui::DomKey key = ui::DomKey::NONE;
  int flag = 0;
};

// The modifier of a contract name: Control, Alt, Meta or Shift.
std::optional<ModifierKey> ModifierFor(std::string_view name);
ModifierKey ShiftModifier();

// `held` holds the ui::EventFlags of the modifiers that are down during the
// key, so the page reads each modifier only while its key is down.
bool SendKey(content::WebContents* tab,
             bool press,
             const KeySpec& key,
             int held,
             base::TimeTicks time);
// The press or release of a modifier key. `held` holds the flags after the
// event: with the key's own flag on a press, without it on a release.
bool SendModifier(content::WebContents* tab,
                  bool press,
                  const ModifierKey& modifier,
                  int held,
                  base::TimeTicks time);
bool SendText(content::WebContents* tab, const std::u16string& text);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_INPUT_EVENTS_H_
