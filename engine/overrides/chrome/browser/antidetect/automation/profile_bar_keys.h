#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_PROFILE_BAR_KEYS_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_PROFILE_BAR_KEYS_H_

#include <set>

#include "base/no_destructor.h"
#include "base/time/time.h"
#include "base/values.h"
#include "chrome/browser/antidetect/automation/activation_event_ring.h"
#include "chrome/browser/antidetect/automation/automation_responder.h"
#include "ui/events/event_handler.h"
#include "ui/events/keycodes/dom/dom_code.h"

namespace antidetect {

// The reserved keys of the profile bar (one-window spec 2.9, D9). While on, a
// pre-target handler of aura::Env takes Ctrl+Alt+1 to 9, PageDown and PageUp
// before views and the page, and puts each first press in the ring. The agent
// input replay hands its keys to the page view past the aura dispatcher, so
// an agent key never reaches the handler. macOS has no aura, so an NSEvent
// monitor takes Control+Option and the same keys (profile_bar_keys_mac.mm).
class ProfileBarKeys : public ui::EventHandler {
 public:
  static ProfileBarKeys& Get();

  ProfileBarKeys(const ProfileBarKeys&) = delete;
  ProfileBarKeys& operator=(const ProfileBarKeys&) = delete;

  void SetEnabled(bool enabled);
  bool enabled() const { return enabled_; }

  // The long poll of ActivationEventRing::Read.
  void Read(double since, base::TimeDelta wait, AutomationResponder responder);

  // Puts the event of a taken press in the ring, on Linux with the
  // xdg_activation_v1 token of the press (spec A7).
  void Report(base::DictValue action);
  // As Report, with no activation token and no wait.
  void ReportNow(base::DictValue action);

  // ui::EventHandler:
  void OnKeyEvent(ui::KeyEvent* event) override;

 private:
  friend class base::NoDestructor<ProfileBarKeys>;
  ProfileBarKeys();
  ~ProfileBarKeys() override;

  bool enabled_ = false;
  ActivationEventRing events_;
  // The keys whose press the handler took, so it takes their release too.
  std::set<ui::DomCode> taken_;
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_PROFILE_BAR_KEYS_H_
