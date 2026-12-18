#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "chrome/browser/antidetect/automation/automation_methods.h"
#include "chrome/browser/antidetect/automation/automation_session.h"
#include "chrome/browser/antidetect/automation/gesture_plan.h"
#include "chrome/browser/antidetect/automation/input_events.h"
#include "chrome/browser/antidetect/automation/input_replay.h"
#include "chrome/browser/antidetect/automation/input_start.h"
#include "chrome/browser/antidetect/automation/tab_driver.h"
#include "content/public/browser/antidetect_automation.h"
#include "content/public/browser/web_contents.h"
#include "ui/events/event_constants.h"

// The input methods of agent-control spec 2.5. With humanInput true the engine
// host has already played the gesture through dispatchGesture, so the call
// records it. With humanInput false the engine sends the same events at the
// element centre with no path and no delay.

namespace antidetect {

namespace {

// A focusing click leaves this long for the new focus to reach the browser
// before a no-key character goes in through the text input client.
constexpr base::TimeDelta kFocusSettle = base::Milliseconds(50);

constexpr char kHoverOnTouch[] = "a touch profile has no hover";

bool Touch() {
  return content::AntidetectIsMobileProfile();
}

// The calls with humanInput true. False when the call is direct.
bool RecordHuman(const base::DictValue& params,
                 AutomationResponder& responder) {
  if (!params.FindBool("humanInput").value_or(false)) {
    return false;
  }
  AutomationSession* session = nullptr;
  TabDriver* driver = nullptr;
  content::WebContents* tab = nullptr;
  if (InputTarget(params, responder, &session, &driver, &tab)) {
    ++session->human_actions;
    responder.ReplyOk();
  }
  return true;
}

// Runs `then` at the ref of a direct call, or answers its error.
void AtRef(const base::DictValue& params,
           AutomationResponder responder,
           RefCallback then) {
  const std::string* ref = params.FindString("ref");
  if (!ref) {
    responder.Fail(kInvalidParams, "the call needs a ref");
    return;
  }
  AutomationSession* session = nullptr;
  TabDriver* driver = nullptr;
  content::WebContents* tab = nullptr;
  if (InputTarget(params, responder, &session, &driver, &tab)) {
    WithRef(tab, *ref, std::move(responder), std::move(then));
  }
}

// Answers a part that the plan refused: with the plan's own code, else
// naming a key that the platform keyboard lacks, else with `message`.
void FailPlan(const GesturePlan& plan,
              const std::string& message,
              AutomationResponder& responder) {
  if (plan.failure_code()) {
    responder.Fail(plan.failure_code(), plan.failure_message());
    return;
  }
  if (plan.missing_key().empty()) {
    responder.Fail(kInvalidParams, message);
    return;
  }
  responder.Fail(kInvalidParams, "the key " + plan.missing_key() +
                                     " is not on this platform's keyboard");
}

void DirectPointer(std::string kind,
                   TabDriver* driver,
                   content::WebContents* tab,
                   const gfx::RectF& box,
                   bool focused,
                   AutomationResponder responder) {
  GesturePlan plan(tab, driver, /*human=*/false);
  if (!plan.AddPointer(kind, ui::EF_LEFT_MOUSE_BUTTON,
                       {{box.CenterPoint(), {}}}, Touch())) {
    FailPlan(plan, "the pointer call was refused", responder);
    return;
  }
  StartReplay(plan.Take(), driver, tab, std::move(responder));
}

void DirectKeys(std::vector<KeyStroke> strokes,
                TabDriver* driver,
                content::WebContents* tab,
                const gfx::RectF& box,
                bool focused,
                AutomationResponder responder) {
  GesturePlan plan(tab, driver, /*human=*/false);
  if (!focused) {
    if (!plan.AddPointer("click", ui::EF_LEFT_MOUSE_BUTTON,
                         {{box.CenterPoint(), {}}}, Touch())) {
      FailPlan(plan, "the focusing click was refused", responder);
      return;
    }
    strokes.front().flight = kFocusSettle;
  }
  if (!plan.AddKeys(strokes)) {
    FailPlan(plan, "a key names neither a key nor text", responder);
    return;
  }
  StartReplay(plan.Take(), driver, tab, std::move(responder));
}

void DirectScroll(gfx::Vector2dF delta,
                  TabDriver* driver,
                  content::WebContents* tab,
                  const gfx::RectF& box,
                  bool focused,
                  AutomationResponder responder) {
  GesturePlan plan(tab, driver, /*human=*/false);
  plan.AddPointer("move", 0, {{box.CenterPoint(), {}}}, Touch());
  plan.AddScroll({{delta, {}}}, Touch());
  StartReplay(plan.Take(), driver, tab, std::move(responder));
}

// Builds the plan of one dispatchGesture call, or answers its error.
std::unique_ptr<InputReplay> PlanGesture(const base::DictValue& gesture,
                                         TabDriver* driver,
                                         content::WebContents* tab,
                                         AutomationResponder& responder) {
  const std::string* type = gesture.FindString("type");
  const bool touch = gesture.FindBool("touch").value_or(false);
  GesturePlan plan(tab, driver, /*human=*/true);
  if (type && *type == "pointer") {
    const base::DictValue* pointer = gesture.FindDict("pointer");
    const std::string* kind = pointer ? pointer->FindString("kind") : nullptr;
    const std::string* button =
        pointer ? pointer->FindString("button") : nullptr;
    std::vector<PointerSample> path;
    std::vector<std::string> modifiers;
    if (!kind || !button || !ButtonFlag(*button) ||
        (*kind != "move" && *kind != "hover" && *kind != "click" &&
         *kind != "doubleClick" && *kind != "drag" && *kind != "down" &&
         *kind != "up") ||
        !ParsePath(pointer->FindList("path"), path) ||
        !ParseModifiers(pointer->Find("modifiers"), modifiers)) {
      responder.Fail(kInvalidParams,
                     "a pointer gesture needs kind, button, a path and "
                     "optional modifiers (Control, Alt, Meta, Shift, each "
                     "once)");
      return nullptr;
    }
    if (!modifiers.empty() &&
        (touch || (*kind != "click" && *kind != "doubleClick" &&
                   *kind != "drag"))) {
      responder.Fail(kInvalidParams,
                     "modifiers ride only on a mouse click, doubleClick or "
                     "drag");
      return nullptr;
    }
    if (touch && *kind == "hover") {
      responder.Fail(kHoverNotSupportedOnTouch, kHoverOnTouch);
      return nullptr;
    }
    if (!plan.AddPointer(*kind, ButtonFlag(*button), path, touch,
                         modifiers)) {
      FailPlan(plan, "the pointer gesture was refused", responder);
      return nullptr;
    }
    return plan.Take();
  }
  if (type && *type == "keys") {
    const base::DictValue* keys = gesture.FindDict("keys");
    std::vector<KeyStroke> strokes;
    if (!keys || !ParseStrokes(keys->FindList("strokes"), strokes) ||
        !plan.AddKeys(strokes)) {
      FailPlan(plan,
               "a keys gesture needs strokes of key, dwellMs, flightMs, an "
               "optional type (press, down, up), an optional text with an "
               "empty key, and optional modifiers (Control, Alt, Meta, "
               "Shift, each once, only on a pressed key of the layout)",
               responder);
      return nullptr;
    }
    return plan.Take();
  }
  if (type && *type == "touch") {
    const base::DictValue* fingers = gesture.FindDict("touch");
    std::vector<std::vector<PointerSample>> paths;
    if (!fingers || !ParseFingers(fingers->FindList("fingers"), paths)) {
      responder.Fail(kInvalidArgument,
                     "a touch gesture needs fingers: one or two paths, each "
                     "with two samples or more");
      return nullptr;
    }
    plan.AddFingers(paths);
    return plan.Take();
  }
  if (type && *type == "scroll") {
    const base::DictValue* scroll = gesture.FindDict("scroll");
    std::vector<ScrollStep> steps;
    if (!scroll || !ParseScrollSteps(scroll->FindList("steps"), steps)) {
      responder.Fail(kInvalidParams,
                     "a scroll gesture needs steps of deltaX, deltaY, offsetMs");
      return nullptr;
    }
    plan.AddScroll(steps, touch);
    return plan.Take();
  }
  responder.Fail(kInvalidParams,
                 "gesture.type is pointer, keys, scroll or touch");
  return nullptr;
}

}  // namespace

void Click(const base::DictValue& params, AutomationResponder responder) {
  if (RecordHuman(params, responder)) {
    return;
  }
  AtRef(params, std::move(responder), base::BindOnce(&DirectPointer, std::string("click")));
}

void Hover(const base::DictValue& params, AutomationResponder responder) {
  if (Touch()) {
    responder.Fail(kHoverNotSupportedOnTouch, kHoverOnTouch);
    return;
  }
  if (RecordHuman(params, responder)) {
    return;
  }
  AtRef(params, std::move(responder), base::BindOnce(&DirectPointer, std::string("hover")));
}

void Type(const base::DictValue& params, AutomationResponder responder) {
  const std::string* text = params.FindString("text");
  if (!text) {
    responder.Fail(kInvalidParams, "type needs a text");
    return;
  }
  if (RecordHuman(params, responder)) {
    return;
  }
  std::vector<KeyStroke> strokes = DirectStrokes(*text);
  if (strokes.empty()) {
    responder.ReplyOk();
    return;
  }
  AtRef(params, std::move(responder),
        base::BindOnce(&DirectKeys, std::move(strokes)));
}

void Press(const base::DictValue& params, AutomationResponder responder) {
  const std::string* key = params.FindString("key");
  if (!key || key->empty()) {
    responder.Fail(kInvalidParams, "press needs a key");
    return;
  }
  if (RecordHuman(params, responder)) {
    return;
  }
  std::vector<KeyStroke> strokes(1);
  strokes[0].key = *key;
  AtRef(params, std::move(responder),
        base::BindOnce(&DirectKeys, std::move(strokes)));
}

void Scroll(const base::DictValue& params, AutomationResponder responder) {
  const gfx::Vector2dF delta(params.FindDouble("deltaX").value_or(0),
                             params.FindDouble("deltaY").value_or(0));
  if (RecordHuman(params, responder)) {
    return;
  }
  if (params.FindString("ref")) {
    AtRef(params, std::move(responder),
          base::BindOnce(&DirectScroll, delta));
    return;
  }
  AutomationSession* session = nullptr;
  TabDriver* driver = nullptr;
  content::WebContents* tab = nullptr;
  if (!InputTarget(params, responder, &session, &driver, &tab)) {
    return;
  }
  // With no ref the wheel turns where the pointer is.
  GesturePlan plan(tab, driver, /*human=*/false);
  plan.AddScroll({{delta, {}}}, Touch());
  StartReplay(plan.Take(), driver, tab, std::move(responder));
}

void DispatchGesture(const base::DictValue& params,
                     AutomationResponder responder) {
  const base::DictValue* gesture = params.FindDict("gesture");
  if (!gesture) {
    responder.Fail(kInvalidParams, "dispatchGesture needs a gesture");
    return;
  }
  AutomationSession* session = nullptr;
  TabDriver* driver = nullptr;
  content::WebContents* tab = nullptr;
  if (!InputTarget(params, responder, &session, &driver, &tab)) {
    return;
  }
  std::unique_ptr<InputReplay> replay =
      PlanGesture(*gesture, driver, tab, responder);
  if (replay) {
    StartReplay(std::move(replay), driver, tab, std::move(responder));
  }
}

}  // namespace antidetect
