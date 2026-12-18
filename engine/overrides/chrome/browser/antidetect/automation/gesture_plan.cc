#include "chrome/browser/antidetect/automation/gesture_plan.h"

#include <algorithm>
#include <cmath>
#include <utility>

#include "base/functional/bind.h"
#include "base/rand_util.h"
#include "base/strings/utf_string_conversion_utils.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/browser/antidetect/automation/tab_driver.h"
#include "chrome/browser/antidetect/automation/automation_responder.h"
#include "chrome/browser/antidetect/automation/automation_target.h"
#include "chrome/browser/antidetect/automation/held_input.h"
#include "chrome/browser/antidetect/automation/input_events.h"
#include "chrome/browser/antidetect/automation/input_replay.h"
#include "content/public/browser/antidetect_automation.h"
#include "content/public/browser/web_contents.h"
#include "ui/events/event_constants.h"
#include "ui/gfx/geometry/rect_f.h"
#include "ui/gfx/geometry/size_f.h"

namespace antidetect {

namespace {

// A touch drag keeps the finger inside this share of the viewport and lifts
// it to start again from the anchor when a step would leave it.
constexpr float kDragMargin = 0.1f;

bool Move(TabDriver* driver,
          gfx::PointF point,
          int buttons,
          int held,
          content::WebContents* tab,
          base::TimeTicks time) {
  driver->pointer = point;
  return SendMouseMove(tab, point, buttons, held, time);
}

bool Button(TabDriver* driver,
            bool press,
            gfx::PointF point,
            int button,
            int click_count,
            int held,
            content::WebContents* tab,
            base::TimeTicks time) {
  driver->pointer = point;
  return SendMouseButton(tab, press, point, button, click_count, held, time);
}

bool Wheel(TabDriver* driver,
           gfx::Vector2d offset,
           int held,
           content::WebContents* tab,
           base::TimeTicks time) {
  return SendWheel(tab, driver->pointer, offset, held, time);
}

bool Key(bool press,
         KeySpec key,
         int held,
         content::WebContents* tab,
         base::TimeTicks time) {
  return SendKey(tab, press, key, held, time);
}

bool Modifier(bool press,
              ModifierKey modifier,
              int held,
              content::WebContents* tab,
              base::TimeTicks time) {
  return SendModifier(tab, press, modifier, held, time);
}

// The event of a held button, then the change of the window's held input.
bool HeldButton(base::WeakPtr<HeldInput> held_input,
                TabDriver* driver,
                bool press,
                gfx::PointF point,
                int button,
                int held,
                content::WebContents* tab,
                base::TimeTicks time) {
  if (!Button(driver, press, point, button, 1, held, tab, time)) {
    return false;
  }
  if (held_input && press) {
    held_input->PressButton(tab, button);
  } else if (held_input) {
    held_input->ReleaseButton(button);
  }
  return true;
}

bool HeldKey(base::WeakPtr<HeldInput> held_input,
             bool press,
             HeldInput::Key key,
             int held,
             content::WebContents* tab,
             base::TimeTicks time) {
  if (!SendKey(tab, press, key.key, held, time)) {
    return false;
  }
  if (held_input && press) {
    held_input->PressKey(tab, key);
  } else if (held_input) {
    held_input->ReleaseKey(key.key.code);
  }
  return true;
}

bool Finger(ui::EventType type,
            gfx::PointF point,
            float dip_per_css,
            int finger,
            content::WebContents* tab,
            base::TimeTicks time) {
  return SendTouch(tab, type, point, dip_per_css, finger, time);
}

// The modifier keys of parsed names, in list order, less the ones that the
// window holds already.
std::vector<ModifierKey> ModifierKeys(const std::vector<std::string>& names,
                                      int held) {
  std::vector<ModifierKey> keys;
  for (const std::string& name : names) {
    std::optional<ModifierKey> modifier = ModifierFor(name);
    if (modifier && !(held & modifier->flag)) {
      keys.push_back(*modifier);
    }
  }
  return keys;
}

// The modifiers of `stroke` in press order, with Shift last for a character
// that needs it, less the ones that the window holds.
std::vector<ModifierKey> HeldModifiers(const KeyStroke& stroke,
                                       const KeySpec& key,
                                       int held_flags) {
  std::vector<ModifierKey> held = ModifierKeys(stroke.modifiers, held_flags);
  const bool has_shift = (held_flags & ui::EF_SHIFT_DOWN) ||
                         std::any_of(held.begin(), held.end(),
                                     [](const ModifierKey& m) {
                                       return m.flag == ui::EF_SHIFT_DOWN;
                                     });
  if (key.shift && !has_shift) {
    held.push_back(ShiftModifier());
  }
  return held;
}

// InputReplay::AddText runs it once an editable element has focus.
bool Text(std::u16string text, content::WebContents* tab, base::TimeTicks) {
  return SendText(tab, text);
}

std::optional<double> NumberOf(const base::DictValue& dict,
                               std::string_view key) {
  std::optional<double> value = dict.FindDouble(key);
  if (!value || !std::isfinite(*value)) {
    return std::nullopt;
  }
  return value;
}

base::TimeDelta Ms(double ms) {
  return base::Milliseconds(std::max(ms, 0.0));
}

}  // namespace

bool ParseModifiers(const base::Value* value, std::vector<std::string>& out) {
  if (!value) {
    return true;
  }
  if (!value->is_list()) {
    return false;
  }
  for (const base::Value& item : value->GetList()) {
    if (!item.is_string() || !ModifierFor(item.GetString()) ||
        std::ranges::contains(out, item.GetString())) {
      return false;
    }
    out.push_back(item.GetString());
  }
  return true;
}

KeyStroke::KeyStroke() = default;
KeyStroke::KeyStroke(const KeyStroke&) = default;
KeyStroke::KeyStroke(KeyStroke&&) = default;
KeyStroke& KeyStroke::operator=(const KeyStroke&) = default;
KeyStroke& KeyStroke::operator=(KeyStroke&&) = default;
KeyStroke::~KeyStroke() = default;

GesturePlan::GesturePlan(content::WebContents* tab,
                         TabDriver* driver,
                         bool human)
    : tab_(tab),
      driver_(driver),
      human_(human),
      replay_(std::make_unique<InputReplay>(tab)) {
  if (HeldInput* held = driver->held) {
    held_input_ = held->GetWeakPtr();
    buttons_ = held->buttons();
    modifiers_ = held->modifiers();
    for (const HeldInput::Key& key : held->keys()) {
      keys_.push_back(key.key.code);
    }
  }
}

GesturePlan::~GesturePlan() = default;

base::TimeDelta GesturePlan::Pause(int min_ms, int max_ms) const {
  return human_ ? base::Milliseconds(base::RandIntInclusive(min_ms, max_ms))
                : base::TimeDelta();
}

bool GesturePlan::Fail(const char* code, std::string message) {
  failure_code_ = code;
  failure_message_ = std::move(message);
  return false;
}

int GesturePlan::AddModifiersDown(const std::vector<ModifierKey>& modifiers,
                                  base::TimeDelta at) {
  int held = modifiers_;
  for (const ModifierKey& modifier : modifiers) {
    held |= modifier.flag;
    replay_->AddKey(at, base::BindOnce(&Modifier, true, modifier, held));
  }
  return held;
}

void GesturePlan::AddModifiersUp(const std::vector<ModifierKey>& modifiers,
                                 int held,
                                 base::TimeDelta at) {
  for (auto modifier = modifiers.rbegin(); modifier != modifiers.rend();
       ++modifier) {
    held &= ~modifier->flag;
    replay_->AddKey(at, base::BindOnce(&Modifier, false, *modifier, held));
  }
}

bool GesturePlan::AddPointer(const std::string& kind,
                             int button,
                             const std::vector<PointerSample>& path,
                             bool touch,
                             const std::vector<std::string>& modifiers) {
  // The touch emulator turns the left button into the finger.
  const int pressed = touch ? ui::EF_LEFT_MOUSE_BUTTON : button;
  const bool pressed_held = buttons_ & pressed;
  if (kind == "up" && !pressed_held) {
    return Fail(kButtonNotHeld, touch ? "no finger is down"
                                      : "the button is not held");
  }
  if (pressed_held && kind != "up" && kind != "move" && kind != "hover") {
    return Fail(kButtonHeld, touch ? "a finger is down already"
                                   : "the button is held already");
  }
  if (kind == "down" || kind == "up") {
    AddHeldButton(kind == "down", pressed, path, touch);
    return true;
  }
  const std::vector<ModifierKey> keys =
      touch ? std::vector<ModifierKey>() : ModifierKeys(modifiers, modifiers_);
  if (kind == "drag") {
    AddDrag(pressed, path, touch, keys);
    return true;
  }
  TabDriver* driver = driver_.get();
  base::TimeDelta at = end_;
  // A finger in the air sends nothing; a finger down moves.
  if (!touch || buttons_) {
    for (const PointerSample& sample : path) {
      at = end_ + sample.at;
      replay_->Add(at, base::BindOnce(&Move, base::Unretained(driver),
                                      sample.point, buttons_, modifiers_));
    }
  } else {
    at = end_ + path.back().at;
  }
  const gfx::PointF last = path.back().point;
  end_ = at;
  if (kind != "click" && kind != "doubleClick") {
    if (touch && !buttons_) {
      // A finger in the air sends nothing; the next tap starts here.
      replay_->Add(at, base::BindOnce(
                           [](TabDriver* driver, gfx::PointF point,
                              content::WebContents*, base::TimeTicks) {
                             driver->pointer = point;
                             return true;
                           },
                           base::Unretained(driver), last));
    }
    return true;
  }
  const int clicks = kind == "doubleClick" ? 2 : 1;
  const int held = AddModifiersDown(keys, end_) | buttons_;
  for (int count = 1; count <= clicks; ++count) {
    if (touch) {
      AddTap(last, end_ + (count == 1 ? base::TimeDelta() : Pause(70, 130)),
             count);
      continue;
    }
    const base::TimeDelta press = end_ + Pause(count == 1 ? 40 : 70,
                                               count == 1 ? 90 : 130);
    const base::TimeDelta release = press + Pause(60, 120);
    replay_->Add(press, base::BindOnce(&Button, base::Unretained(driver), true,
                                       last, button, count, held));
    replay_->Add(release, base::BindOnce(&Button, base::Unretained(driver),
                                         false, last, button, count, held));
    end_ = release;
  }
  if (!keys.empty()) {
    end_ += Pause(30, 80);
    AddModifiersUp(keys, held & ~buttons_, end_);
  }
  return true;
}

// A press moves along the path first, as a hover; a release moves with the
// button held, as a drag. On a touch profile a press is a touch start at the
// last sample and a release a touch end.
void GesturePlan::AddHeldButton(bool press,
                                int button,
                                const std::vector<PointerSample>& path,
                                bool touch) {
  TabDriver* driver = driver_.get();
  base::TimeDelta at = end_;
  if (!touch || !press) {
    for (const PointerSample& sample : path) {
      at = end_ + sample.at;
      replay_->Add(at, base::BindOnce(&Move, base::Unretained(driver),
                                      sample.point, buttons_, modifiers_));
    }
  } else {
    at = end_ + path.back().at;
  }
  end_ = at + Pause(40, 90);
  const int others = buttons_ & ~button;
  replay_->Add(end_, base::BindOnce(&HeldButton, held_input_,
                                    base::Unretained(driver), press,
                                    path.back().point, button,
                                    others | modifiers_));
  buttons_ = press ? buttons_ | button : others;
}

// Press at the first sample, move with the button held, release at the last
// sample. On a touch profile the touch emulator turns the left button into a
// finger, so the same steps with no hover move make a touch drag.
void GesturePlan::AddDrag(int button,
                          const std::vector<PointerSample>& path,
                          bool touch,
                          const std::vector<ModifierKey>& modifiers) {
  TabDriver* driver = driver_.get();
  const base::TimeDelta start = end_;
  const gfx::PointF first = path.front().point;
  if (!touch) {
    replay_->Add(start, base::BindOnce(&Move, base::Unretained(driver), first,
                                       buttons_, modifiers_));
  }
  const int held = AddModifiersDown(modifiers, start) | buttons_;
  const base::TimeDelta press = start + Pause(40, 90);
  replay_->Add(press, base::BindOnce(&Button, base::Unretained(driver), true,
                                     first, button, 1, held));
  // The samples keep their spacing and start after the press and a hold.
  const base::TimeDelta moves = press + Pause(60, 120) - path.front().at;
  base::TimeDelta at = press;
  for (const PointerSample& sample : path) {
    at = std::max(at, moves + sample.at);
    replay_->Add(at, base::BindOnce(&Move, base::Unretained(driver),
                                    sample.point, button | buttons_,
                                    held & ~buttons_));
  }
  end_ = at + Pause(40, 90);
  replay_->Add(end_, base::BindOnce(&Button, base::Unretained(driver), false,
                                    path.back().point, button, 1, held));
  if (!modifiers.empty()) {
    end_ += Pause(30, 80);
    AddModifiersUp(modifiers, held & ~buttons_, end_);
  }
}

// The touch emulator of the mobile emulation turns a left button into a
// finger, so a tap is a left press and release (spec D8).
void GesturePlan::AddTap(gfx::PointF point,
                         base::TimeDelta at,
                         int click_count) {
  TabDriver* driver = driver_.get();
  const base::TimeDelta release = at + Pause(50, 110);
  replay_->Add(at, base::BindOnce(&Button, base::Unretained(driver), true,
                                  point, ui::EF_LEFT_MOUSE_BUTTON, click_count,
                                  0));
  replay_->Add(release,
               base::BindOnce(&Button, base::Unretained(driver), false, point,
                              ui::EF_LEFT_MOUSE_BUTTON, click_count, 0));
  end_ = release;
}

bool GesturePlan::AddKeys(const std::vector<KeyStroke>& strokes) {
  base::TimeDelta at = end_;
  for (const KeyStroke& stroke : strokes) {
    const base::TimeDelta down = at + stroke.flight;
    const base::TimeDelta up = down + stroke.dwell;
    if (!stroke.text.empty()) {
      std::u16string text;
      if (!base::UTF8ToUTF16(stroke.text.data(), stroke.text.size(), &text)) {
        return false;
      }
      replay_->AddText(down, base::BindOnce(&Text, std::move(text)));
      at = down;
      continue;
    }
    std::optional<KeySpec> key = KeyFor(stroke.key);
    if (key && !PlatformHasKey(*key)) {
      missing_key_ = stroke.key;
      return false;
    }
    if (stroke.type != KeyStroke::Type::kPress) {
      if (!key) {
        return Fail(kInvalidParams, "a held key is a key name or a "
                                    "character of the layout");
      }
      if (!AddHeldKey(stroke.type == KeyStroke::Type::kDown, *key, stroke.key,
                      down)) {
        return false;
      }
      at = down;
      continue;
    }
    if (!key) {
      std::u16string text;
      if (stroke.key.empty() || !stroke.modifiers.empty() ||
          !base::UTF8ToUTF16(stroke.key.data(), stroke.key.size(), &text)) {
        return false;
      }
      // A character with no key on the layout goes in as IME text.
      replay_->AddText(down, base::BindOnce(&Text, std::move(text)));
      at = down;
      continue;
    }
    const std::vector<ModifierKey> modifiers =
        HeldModifiers(stroke, *key, modifiers_);
    const int held = AddModifiersDown(modifiers, down);
    replay_->AddKey(down, base::BindOnce(&Key, true, *key, held));
    replay_->AddKey(up, base::BindOnce(&Key, false, *key, held));
    AddModifiersUp(modifiers, held, up);
    at = up;
  }
  end_ = at;
  return true;
}

bool GesturePlan::AddHeldKey(bool press,
                             const KeySpec& key,
                             const std::string& name,
                             base::TimeDelta at) {
  const bool held = std::ranges::contains(keys_, key.code);
  if (press && held) {
    return Fail(kKeyHeld, "the key " + name + " is held already");
  }
  if (!press && !held) {
    return Fail(kKeyNotHeld, "the key " + name + " is not held");
  }
  if (press && key.shift && !(modifiers_ & ui::EF_SHIFT_DOWN)) {
    return Fail(kInvalidParams,
                "the character " + name + " needs Shift: hold Shift first");
  }
  const std::optional<ModifierKey> modifier = ModifierFor(name);
  const int flag = modifier ? modifier->flag : 0;
  if (press) {
    modifiers_ |= flag;
    keys_.push_back(key.code);
  } else {
    modifiers_ &= ~flag;
    std::erase(keys_, key.code);
  }
  // A modifier's own event carries the flags after it.
  replay_->AddKey(at, base::BindOnce(&HeldKey, held_input_, press,
                                     HeldInput::Key{key, flag}, modifiers_));
  return true;
}

void GesturePlan::AddFingers(
    const std::vector<std::vector<PointerSample>>& fingers) {
  base::TimeDelta last;
  // One scale for the whole gesture: the page scale grows during a pinch, and
  // a per-event scale would spread the fingers again and zoom the page more.
  const float scale = content::AntidetectViewportScales(tab_).dip_per_css;
  for (size_t finger = 0; finger < fingers.size(); ++finger) {
    const std::vector<PointerSample>& path = fingers[finger];
    const int id = static_cast<int>(finger);
    replay_->Add(end_ + path.front().at,
                 base::BindOnce(&Finger, ui::EventType::kTouchPressed,
                                path.front().point, scale, id));
    for (size_t i = 1; i < path.size(); ++i) {
      // A resting finger sends no move: MotionEventAura::OnTouch refuses a
      // move to the same point, and the step would fail the replay.
      if (path[i].point == path[i - 1].point) {
        continue;
      }
      replay_->Add(end_ + path[i].at,
                   base::BindOnce(&Finger, ui::EventType::kTouchMoved,
                                  path[i].point, scale, id));
    }
    replay_->Add(end_ + path.back().at,
                 base::BindOnce(&Finger, ui::EventType::kTouchReleased,
                                path.back().point, scale, id));
    last = std::max(last, path.back().at);
  }
  end_ += last;
}

void GesturePlan::AddScroll(const std::vector<ScrollStep>& steps, bool touch) {
  if (steps.empty()) {
    return;
  }
  if (touch) {
    AddTouchDrag(steps);
    return;
  }
  TabDriver* driver = driver_.get();
  const float scale = content::AntidetectViewportScales(tab_).dip_per_css;
  const base::TimeDelta start = end_;
  gfx::Vector2dF total;
  gfx::Vector2d sent;
  for (const ScrollStep& step : steps) {
    // Round the running total, so the steps add up to the planned delta. A
    // wheel offset is positive for a scroll up and left.
    total += step.delta;
    const gfx::Vector2d target(static_cast<int>(std::lround(-total.x() * scale)),
                               static_cast<int>(std::lround(-total.y() * scale)));
    const gfx::Vector2d offset = target - sent;
    sent = target;
    end_ = std::max(end_, start + step.at);
    replay_->Add(end_, base::BindOnce(&Wheel, base::Unretained(driver), offset,
                                      buttons_ | modifiers_));
  }
}

// A finger drags the page by the opposite of each step's delta.
void GesturePlan::AddTouchDrag(const std::vector<ScrollStep>& steps) {
  TabDriver* driver = driver_.get();
  const gfx::SizeF viewport = ViewportCss(tab_);
  const gfx::RectF inside(viewport.width() * kDragMargin,
                          viewport.height() * kDragMargin,
                          viewport.width() * (1 - 2 * kDragMargin),
                          viewport.height() * (1 - 2 * kDragMargin));
  gfx::Vector2dF total;
  for (const ScrollStep& step : steps) {
    total += step.delta;
  }
  // Start on the side the finger moves away from.
  const gfx::PointF anchor(
      total.x() > 0 ? inside.right() : (total.x() < 0 ? inside.x()
                                                      : inside.CenterPoint().x()),
      total.y() > 0 ? inside.bottom()
                    : (total.y() < 0 ? inside.y() : inside.CenterPoint().y()));
  const base::TimeDelta start = end_;
  gfx::PointF finger = anchor;
  replay_->Add(start, base::BindOnce(&Button, base::Unretained(driver), true,
                                     finger, ui::EF_LEFT_MOUSE_BUTTON, 1, 0));
  base::TimeDelta at = start;
  for (const ScrollStep& step : steps) {
    at = start + step.at;
    gfx::PointF next = finger - step.delta;
    if (!inside.InclusiveContains(next)) {
      replay_->Add(at, base::BindOnce(&Button, base::Unretained(driver), false,
                                      finger, ui::EF_LEFT_MOUSE_BUTTON, 1, 0));
      finger = anchor;
      next = finger - step.delta;
      replay_->Add(at, base::BindOnce(&Button, base::Unretained(driver), true,
                                      finger, ui::EF_LEFT_MOUSE_BUTTON, 1, 0));
    }
    replay_->Add(at, base::BindOnce(&Move, base::Unretained(driver), next,
                                    ui::EF_LEFT_MOUSE_BUTTON, 0));
    finger = next;
  }
  end_ = at + Pause(16, 40);
  replay_->Add(end_, base::BindOnce(&Button, base::Unretained(driver), false,
                                    finger, ui::EF_LEFT_MOUSE_BUTTON, 1, 0));
}

std::unique_ptr<InputReplay> GesturePlan::Take() {
  return std::move(replay_);
}

bool ParsePath(const base::ListValue* list, std::vector<PointerSample>& out) {
  if (!list || list->empty()) {
    return false;
  }
  for (const base::Value& item : *list) {
    const base::DictValue* sample = item.GetIfDict();
    if (!sample) {
      return false;
    }
    std::optional<double> x = NumberOf(*sample, "x");
    std::optional<double> y = NumberOf(*sample, "y");
    std::optional<double> offset = NumberOf(*sample, "offsetMs");
    if (!x || !y || !offset) {
      return false;
    }
    out.push_back({gfx::PointF(*x, *y), Ms(*offset)});
  }
  return true;
}

bool ParseStrokes(const base::ListValue* list, std::vector<KeyStroke>& out) {
  if (!list) {
    return false;
  }
  for (const base::Value& item : *list) {
    const base::DictValue* stroke = item.GetIfDict();
    const std::string* key = stroke ? stroke->FindString("key") : nullptr;
    if (!key) {
      return false;
    }
    std::optional<double> dwell = NumberOf(*stroke, "dwellMs");
    std::optional<double> flight = NumberOf(*stroke, "flightMs");
    std::vector<std::string> modifiers;
    if (!dwell || !flight || !ParseModifiers(stroke->Find("modifiers"),
                                             modifiers)) {
      return false;
    }
    KeyStroke parsed;
    const std::string* type = stroke->FindString("type");
    if (type && *type == "down") {
      parsed.type = KeyStroke::Type::kDown;
    } else if (type && *type == "up") {
      parsed.type = KeyStroke::Type::kUp;
    } else if (stroke->Find("type") && !(type && *type == "press")) {
      return false;
    }
    const base::Value* text = stroke->Find("text");
    if (text && !text->is_string()) {
      return false;
    }
    if (text) {
      parsed.text = text->GetString();
    }
    if ((!parsed.text.empty() &&
         (!key->empty() || parsed.type != KeyStroke::Type::kPress)) ||
        (parsed.type != KeyStroke::Type::kPress && !modifiers.empty())) {
      return false;
    }
    parsed.key = *key;
    parsed.dwell = Ms(*dwell);
    parsed.flight = Ms(*flight);
    parsed.modifiers = std::move(modifiers);
    out.push_back(std::move(parsed));
  }
  return true;
}

bool ParseFingers(const base::ListValue* list,
                  std::vector<std::vector<PointerSample>>& out) {
  if (!list || list->empty() || list->size() > 2) {
    return false;
  }
  for (const base::Value& finger : *list) {
    std::vector<PointerSample> path;
    if (!ParsePath(finger.GetIfList(), path) || path.size() < 2) {
      return false;
    }
    out.push_back(std::move(path));
  }
  return true;
}

bool ParseScrollSteps(const base::ListValue* list,
                      std::vector<ScrollStep>& out) {
  if (!list) {
    return false;
  }
  for (const base::Value& item : *list) {
    const base::DictValue* step = item.GetIfDict();
    if (!step) {
      return false;
    }
    std::optional<double> dx = NumberOf(*step, "deltaX");
    std::optional<double> dy = NumberOf(*step, "deltaY");
    std::optional<double> offset = NumberOf(*step, "offsetMs");
    if (!dx || !dy || !offset) {
      return false;
    }
    out.push_back({gfx::Vector2dF(*dx, *dy), Ms(*offset)});
  }
  return true;
}

std::vector<KeyStroke> DirectStrokes(const std::string& text) {
  std::vector<KeyStroke> strokes;
  for (size_t i = 0; i < text.size();) {
    const size_t start = i;
    base_icu::UChar32 code_point;
    if (!base::ReadUnicodeCharacter(text, &i, &code_point)) {
      ++i;
      continue;
    }
    ++i;
    KeyStroke stroke;
    stroke.key = text.substr(start, i - start);
    strokes.push_back(std::move(stroke));
  }
  return strokes;
}

}  // namespace antidetect
