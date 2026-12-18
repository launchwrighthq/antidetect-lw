#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_GESTURE_PLAN_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_GESTURE_PLAN_H_

#include <memory>
#include <string>
#include <vector>

#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/time/time.h"
#include "base/values.h"
#include "chrome/browser/antidetect/automation/input_events.h"
#include "ui/gfx/geometry/point_f.h"
#include "ui/gfx/geometry/vector2d_f.h"

namespace content {
class WebContents;
}

namespace antidetect {

class HeldInput;
class InputReplay;
struct TabDriver;

// The gesture shapes of contracts/src/engineIpc.ts (agent-control spec 2.5).
struct PointerSample {
  gfx::PointF point;
  base::TimeDelta at;
};

struct KeyStroke {
  KeyStroke();
  KeyStroke(const KeyStroke&);
  KeyStroke(KeyStroke&&);
  KeyStroke& operator=(const KeyStroke&);
  KeyStroke& operator=(KeyStroke&&);
  ~KeyStroke();

  // press goes down and up. down and up hold the key across gestures
  // (input-gaps spec 2.9).
  enum class Type { kPress, kDown, kUp };

  std::string key;
  // Text to commit as one IME text with no key event; key is then empty.
  std::string text;
  Type type = Type::kPress;
  base::TimeDelta dwell;
  base::TimeDelta flight;
  // Control, Alt, Meta or Shift, each once, in press order.
  std::vector<std::string> modifiers;
};

struct ScrollStep {
  gfx::Vector2dF delta;
  base::TimeDelta at;
};

// Turns gesture parts into timed input steps of one InputReplay. A human
// plan adds a pause before a press and a hold time to each button; a direct
// plan (humanInput false) runs every step at once.
class GesturePlan {
 public:
  GesturePlan(content::WebContents* tab, TabDriver* driver, bool human);
  GesturePlan(const GesturePlan&) = delete;
  GesturePlan& operator=(const GesturePlan&) = delete;
  ~GesturePlan();

  // `kind` is move, hover, click, doubleClick, drag, down or up. A touch
  // plan turns a click into a tap at the last sample and sends nothing for a
  // move with no finger down. Each modifier of a mouse click or drag goes
  // down after the path and before the press, and up after the release in
  // reverse order; the mouse events between carry its flag. Every event
  // carries the held buttons and modifier keys of the window. False with
  // failure_code button_held or button_not_held.
  bool AddPointer(const std::string& kind,
                  int button,
                  const std::vector<PointerSample>& path,
                  bool touch,
                  const std::vector<std::string>& modifiers = {});
  // Each modifier of a stroke goes down before its key and up after it, in
  // reverse order. False when a stroke names neither a key nor any text,
  // holds modifiers around a character with no key on the layout, or names a
  // key that the platform keyboard lacks (missing_key). A held key fails
  // with failure_code key_held or key_not_held.
  bool AddKeys(const std::vector<KeyStroke>& strokes);
  // Each finger touches down at its first sample, moves through the others
  // and lifts at its last one (input-gaps spec 2.15).
  void AddFingers(const std::vector<std::vector<PointerSample>>& fingers);
  // The key of the last AddKeys that the platform keyboard lacks, or empty.
  const std::string& missing_key() const { return missing_key_; }
  // The error code of the last refused part, or null.
  const char* failure_code() const { return failure_code_; }
  const std::string& failure_message() const { return failure_message_; }
  // Wheel steps at the pointer, or a touch drag that moves the page by the
  // same deltas.
  void AddScroll(const std::vector<ScrollStep>& steps, bool touch);

  // The time after the last step, where the next part starts.
  base::TimeDelta end() const { return end_; }
  std::unique_ptr<InputReplay> Take();

 private:
  bool Fail(const char* code, std::string message);
  // A press that keeps `button` held, or the release of a held `button`,
  // at the last sample after the path.
  void AddHeldButton(bool press,
                     int button,
                     const std::vector<PointerSample>& path,
                     bool touch);
  bool AddHeldKey(bool press,
                  const KeySpec& key,
                  const std::string& name,
                  base::TimeDelta at);
  void AddTap(gfx::PointF point, base::TimeDelta at, int click_count);
  void AddDrag(int button,
               const std::vector<PointerSample>& path,
               bool touch,
               const std::vector<ModifierKey>& modifiers);
  // Each modifier goes down at `at` in list order. Returns the held flags.
  int AddModifiersDown(const std::vector<ModifierKey>& modifiers,
                       base::TimeDelta at);
  // Each modifier goes up at `at` in reverse order.
  void AddModifiersUp(const std::vector<ModifierKey>& modifiers,
                      int held,
                      base::TimeDelta at);
  void AddTouchDrag(const std::vector<ScrollStep>& steps);
  base::TimeDelta Pause(int min_ms, int max_ms) const;

  raw_ptr<content::WebContents> tab_;
  raw_ptr<TabDriver> driver_;
  const bool human_;
  base::TimeDelta end_;
  std::unique_ptr<InputReplay> replay_;
  std::string missing_key_;
  const char* failure_code_ = nullptr;
  std::string failure_message_;
  // The held input of the window. The plan tracks what its own down and up
  // parts hold, from the state when it starts.
  base::WeakPtr<HeldInput> held_input_;
  int buttons_ = 0;
  int modifiers_ = 0;
  std::vector<ui::DomCode> keys_;
};

// Parse the gesture parts of a dispatchGesture or dropFiles call. Each returns
// false on a malformed list. A modifiers list of a stroke or a pointer
// gesture may name each of Control, Alt, Meta and Shift once; an absent list
// is empty.
bool ParseModifiers(const base::Value* value, std::vector<std::string>& out);
bool ParsePath(const base::ListValue* list, std::vector<PointerSample>& out);
// A stroke takes an optional type (press, down, up) and an optional text. A
// text needs an empty key, and a down or up stroke takes no modifiers.
bool ParseStrokes(const base::ListValue* list, std::vector<KeyStroke>& out);
// One or two fingers, each with two samples or more.
bool ParseFingers(const base::ListValue* list,
                  std::vector<std::vector<PointerSample>>& out);
bool ParseScrollSteps(const base::ListValue* list,
                      std::vector<ScrollStep>& out);

// The strokes of `text` with no dwell and no flight, one per code point.
std::vector<KeyStroke> DirectStrokes(const std::string& text);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_GESTURE_PLAN_H_
