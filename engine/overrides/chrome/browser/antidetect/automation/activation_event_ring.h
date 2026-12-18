#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_ACTIVATION_EVENT_RING_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_ACTIVATION_EVENT_RING_H_

#include <cstddef>
#include <list>
#include <map>
#include <memory>
#include <string>

#include "base/time/time.h"
#include "base/values.h"
#include "chrome/browser/antidetect/automation/automation_responder.h"
#include "chrome/browser/antidetect/automation/cursor_ring.h"

namespace antidetect {

// The events of one kind of person input that the core reads with a long
// poll: the profile bar keys (one-window spec 2.9) and the tab menu item of
// the tab proxy (tab-and-domain-proxy spec 2.10). It lives for the process.
class ActivationEventRing {
 public:
  static constexpr size_t kRingEntries = 64;

  ActivationEventRing();
  ActivationEventRing(const ActivationEventRing&) = delete;
  ActivationEventRing& operator=(const ActivationEventRing&) = delete;
  ~ActivationEventRing();

  // Puts `event` in the ring, with "at" when it has none. Call it inside the
  // input event. On Linux it first asks for an xdg_activation_v1 token with
  // the serial of that input. The event goes in with the token, or after the
  // token wait with none. X11 gives no token, so the event goes in at once.
  void Report(base::DictValue event);

  // Puts `event` in the ring at once, with no token. For an event that is no
  // person input, or that must reach the ring before the process ends.
  void ReportNow(base::DictValue event);

  // Answers {events, cursor}: at once when an event above `since` exists or
  // `wait` is zero, else at the first such event or at the deadline. Other
  // calls answer meanwhile.
  void Read(double since, base::TimeDelta wait, AutomationResponder responder);

 private:
  struct Waiter;
  struct Pending;

  // Moves the pending event `id` to the ring. A no-op when the token or the
  // token wait already moved it.
  void Settle(int id, std::string token);
  void Push(base::DictValue event);
  void Answer(Waiter* waiter);
  void WakeWaiters();
  base::DictValue Result(double since) const;
  bool HasAbove(double since) const;

  CursorRing ring_{kRingEntries};
  std::list<std::unique_ptr<Waiter>> waiters_;
  std::map<int, std::unique_ptr<Pending>> pending_;
  // Used only on Linux, where events wait for an activation token.
  [[maybe_unused]] int next_pending_ = 0;
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_ACTIVATION_EVENT_RING_H_
