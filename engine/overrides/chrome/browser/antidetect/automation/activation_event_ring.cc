#include "chrome/browser/antidetect/automation/activation_event_ring.h"

#include <optional>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/timer/timer.h"
#include "build/build_config.h"

#if BUILDFLAG(IS_LINUX)
#include "base/nix/xdg_util.h"
#endif

namespace antidetect {

namespace {

#if BUILDFLAG(IS_LINUX)
// The longest wait for the activation token of an input. The core waits as
// long when it raises a window.
constexpr base::TimeDelta kTokenWait = base::Milliseconds(200);
#endif

}  // namespace

struct ActivationEventRing::Waiter {
  double since = 0;
  std::optional<AutomationResponder> responder;
  base::OneShotTimer deadline;
};

struct ActivationEventRing::Pending {
  base::DictValue event;
  base::OneShotTimer deadline;
};

ActivationEventRing::ActivationEventRing() = default;
ActivationEventRing::~ActivationEventRing() = default;

void ActivationEventRing::Report(base::DictValue event) {
  if (!event.Find("at")) {
    event.Set("at", base::Time::Now().InMillisecondsFSinceUnixEpoch());
  }
#if BUILDFLAG(IS_LINUX)
  const int id = next_pending_++;
  auto pending = std::make_unique<Pending>();
  pending->event = std::move(event);
  // Unretained: the ring lives for the process.
  pending->deadline.Start(FROM_HERE, kTokenWait,
                          base::BindOnce(&ActivationEventRing::Settle,
                                         base::Unretained(this), id,
                                         std::string()));
  pending_.emplace(id, std::move(pending));
  // The Wayland request takes the newest input serial, which is this input,
  // and the surface with the keyboard focus. With no token creator the
  // callback runs at once with an empty token.
  base::nix::CreateXdgActivationToken(base::BindOnce(
      &ActivationEventRing::Settle, base::Unretained(this), id));
#else
  Push(std::move(event));
#endif
}

void ActivationEventRing::ReportNow(base::DictValue event) {
  if (!event.Find("at")) {
    event.Set("at", base::Time::Now().InMillisecondsFSinceUnixEpoch());
  }
  Push(std::move(event));
}

void ActivationEventRing::Settle(int id, std::string token) {
  auto it = pending_.find(id);
  if (it == pending_.end()) {
    return;
  }
  base::DictValue event = std::move(it->second->event);
  pending_.erase(it);
  if (!token.empty()) {
    event.Set("activationToken", std::move(token));
  }
  Push(std::move(event));
}

void ActivationEventRing::Push(base::DictValue event) {
  ring_.Push(std::move(event));
  WakeWaiters();
}

void ActivationEventRing::Read(double since,
                               base::TimeDelta wait,
                               AutomationResponder responder) {
  if (wait.is_zero() || HasAbove(since)) {
    responder.Reply(base::Value(Result(since)));
    return;
  }
  auto waiter = std::make_unique<Waiter>();
  waiter->since = since;
  waiter->responder.emplace(std::move(responder));
  Waiter* raw = waiter.get();
  waiters_.push_back(std::move(waiter));
  // Unretained: the ring lives for the process.
  raw->deadline.Start(FROM_HERE, wait,
                      base::BindOnce(&ActivationEventRing::Answer,
                                     base::Unretained(this), raw));
}

void ActivationEventRing::Answer(Waiter* waiter) {
  for (auto it = waiters_.begin(); it != waiters_.end(); ++it) {
    if (it->get() != waiter) {
      continue;
    }
    std::unique_ptr<Waiter> own = std::move(*it);
    waiters_.erase(it);
    own->deadline.Stop();
    own->responder->Reply(base::Value(Result(own->since)));
    return;
  }
}

void ActivationEventRing::WakeWaiters() {
  std::vector<Waiter*> ready;
  for (const std::unique_ptr<Waiter>& waiter : waiters_) {
    if (HasAbove(waiter->since)) {
      ready.push_back(waiter.get());
    }
  }
  for (Waiter* waiter : ready) {
    Answer(waiter);
  }
}

base::DictValue ActivationEventRing::Result(double since) const {
  base::DictValue out = ring_.Read("events", since, kRingEntries);
  out.Remove("truncated");
  return out;
}

bool ActivationEventRing::HasAbove(double since) const {
  // `found` owns the list, so it must outlive `events`.
  const base::DictValue found = ring_.Read("events", since, 1);
  const base::ListValue* events = found.FindList("events");
  return events && !events->empty();
}

}  // namespace antidetect
