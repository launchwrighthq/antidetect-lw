#include "chrome/browser/antidetect/automation/profile_bar_keys.h"

#include <optional>
#include <utility>

#include "base/no_destructor.h"
#include "build/build_config.h"
#include "ui/events/event.h"
#include "ui/events/event_constants.h"

#if defined(USE_AURA)
#include "ui/aura/env.h"
#endif

#if BUILDFLAG(IS_MAC)
#include "chrome/browser/antidetect/automation/profile_bar_keys_mac.h"
#endif

namespace antidetect {

namespace {

// The modifiers that decide a match. Shift, Command or AltGr with
// Ctrl+Alt makes another key.
constexpr int kModifiers = ui::EF_CONTROL_DOWN | ui::EF_ALT_DOWN |
                           ui::EF_SHIFT_DOWN | ui::EF_COMMAND_DOWN |
                           ui::EF_ALTGR_DOWN;

// The event fields of a reserved key, or nullopt for any other key. The
// physical key decides, so the digit row matches on every layout.
std::optional<base::DictValue> ActionOf(const ui::KeyEvent& event) {
  if ((event.flags() & kModifiers) != (ui::EF_CONTROL_DOWN | ui::EF_ALT_DOWN)) {
    return std::nullopt;
  }
  const ui::DomCode code = event.code();
  if (code >= ui::DomCode::DIGIT1 && code <= ui::DomCode::DIGIT9) {
    const int index = static_cast<int>(code) -
                      static_cast<int>(ui::DomCode::DIGIT1) + 1;
    return base::DictValue().Set("action", "index").Set("index", index);
  }
  if (code == ui::DomCode::PAGE_DOWN) {
    return base::DictValue().Set("action", "next");
  }
  if (code == ui::DomCode::PAGE_UP) {
    return base::DictValue().Set("action", "previous");
  }
  return std::nullopt;
}

}  // namespace

// static
ProfileBarKeys& ProfileBarKeys::Get() {
  static base::NoDestructor<ProfileBarKeys> keys;
  return *keys;
}

ProfileBarKeys::ProfileBarKeys() = default;
ProfileBarKeys::~ProfileBarKeys() = default;

void ProfileBarKeys::SetEnabled(bool enabled) {
  if (enabled == enabled_) {
    return;
  }
  enabled_ = enabled;
  taken_.clear();
#if defined(USE_AURA)
  if (enabled_) {
    aura::Env::GetInstance()->AddPreTargetHandler(this);
  } else {
    aura::Env::GetInstance()->RemovePreTargetHandler(this);
  }
#elif BUILDFLAG(IS_MAC)
  SetProfileBarKeyMonitor(enabled_);
#endif
}

void ProfileBarKeys::OnKeyEvent(ui::KeyEvent* event) {
  if (event->type() == ui::EventType::kKeyReleased) {
    if (taken_.erase(event->code())) {
      event->StopPropagation();
    }
    return;
  }
  if (event->type() != ui::EventType::kKeyPressed) {
    return;
  }
  std::optional<base::DictValue> action = ActionOf(*event);
  if (!action) {
    return;
  }
  event->StopPropagation();
  taken_.insert(event->code());
  if (event->is_repeat()) {
    return;
  }
  action->Set("at", base::Time::Now().InMillisecondsFSinceUnixEpoch());
  Report(std::move(*action));
}

void ProfileBarKeys::ReportNow(base::DictValue action) {
  events_.ReportNow(std::move(action));
}

void ProfileBarKeys::Report(base::DictValue action) {
  events_.Report(std::move(action));
}

void ProfileBarKeys::Read(double since,
                          base::TimeDelta wait,
                          AutomationResponder responder) {
  events_.Read(since, wait, std::move(responder));
}

}  // namespace antidetect
