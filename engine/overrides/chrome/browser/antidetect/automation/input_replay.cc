#include "chrome/browser/antidetect/automation/input_replay.h"

#include <algorithm>
#include <utility>

#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/antidetect/automation/held_input.h"
#include "chrome/browser/antidetect/automation/tab_driver.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/global_browser_collection.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "content/public/browser/antidetect_automation.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/visibility.h"
#include "content/public/browser/web_contents.h"

namespace antidetect {

namespace {

// Spec 2.5: the focused element accepts text within this time, or the call
// fails with text_input_unavailable.
constexpr base::TimeDelta kTextInputWait = base::Milliseconds(500);
// Longer than kAsyncHitTestTimeout of render_widget_targeter.cc, 5 s, after
// which the browser picks the target of a pending pointer event itself.
constexpr base::TimeDelta kPointerWait = base::Seconds(6);
constexpr base::TimeDelta kWaitPoll = base::Milliseconds(20);
// Spec 2.13: an activated tab shows within this time, or the call fails with
// timeout.
constexpr base::TimeDelta kShowWait = base::Seconds(2);
constexpr base::TimeDelta kShowPoll = base::Milliseconds(10);
constexpr char kHiddenMessage[] =
    "the tab stopped being the active tab of its window during the gesture";

}  // namespace

InputReplay::Timed::Timed(base::TimeDelta at, Step step, Gate gate)
    : at(at), step(std::move(step)), gate(gate) {}
InputReplay::Timed::Timed(Timed&&) = default;
InputReplay::Timed& InputReplay::Timed::operator=(Timed&&) = default;
InputReplay::Timed::~Timed() = default;

InputReplay::InputReplay(content::WebContents* tab)
    : tab_(tab->GetWeakPtr()),
      finish_(base::BindOnce(
          [](content::WebContents*, AutomationResponder responder) {
            responder.ReplyOk();
          })) {}

// A replay that goes with its driver before it completes leaves no page drag
// behind (input-gaps spec 2.11).
InputReplay::~InputReplay() {
  if (driver_ && tab_) {
    content::AntidetectCancelPageDrag(tab_.get());
  }
}

void InputReplay::Add(base::TimeDelta at, Step step) {
  steps_.emplace_back(std::max(at, base::TimeDelta()), std::move(step),
                      Gate::kNone);
}

void InputReplay::AddKey(base::TimeDelta at, Step step) {
  steps_.emplace_back(std::max(at, base::TimeDelta()), std::move(step),
                      Gate::kPointerEvents);
}

void InputReplay::AddText(base::TimeDelta at, Step step) {
  steps_.emplace_back(std::max(at, base::TimeDelta()), std::move(step),
                      Gate::kTextInput);
}

void InputReplay::SetFinish(Finish finish) {
  finish_ = std::move(finish);
}

// static
void InputReplay::Play(std::unique_ptr<InputReplay> replay,
                       TabDriver* driver,
                       AutomationResponder responder) {
  InputReplay* self = replay.get();
  self->driver_ = driver;
  self->responder_.emplace(std::move(responder));
  std::stable_sort(
      self->steps_.begin(), self->steps_.end(),
      [](const Timed& a, const Timed& b) { return a.at < b.at; });
  const bool await_shown = std::exchange(driver->awaiting_shown, false);
  if (driver->held) {
    driver->held->Pause();
  }
  driver->replay = std::move(replay);
  if (BrowserWindowInterface* browser =
          GlobalBrowserCollection::GetInstance()->FindBrowserWithTab(
              self->tab_.get())) {
    browser->GetTabStripModel()->AddObserver(self);
  }
  if (!await_shown) {
    self->Start();
    return;
  }
  // Unretained: both timers belong to this object.
  self->show_deadline_.Start(
      FROM_HERE, kShowWait,
      base::BindOnce(&InputReplay::Complete, base::Unretained(self), kTimeout,
                     "the activated tab did not show within 2 s"));
  self->show_poll_.Start(FROM_HERE, kShowPoll,
                         base::BindRepeating(&InputReplay::PollShown,
                                             base::Unretained(self)));
  self->PollShown();
}

void InputReplay::Stop(const char* code, const char* message) {
  Complete(code, message);
}

void InputReplay::OnTabStripModelChanged(
    TabStripModel* tab_strip_model,
    const TabStripModelChange& change,
    const TabStripSelectionChange& selection) {
  content::WebContents* tab = tab_.get();
  if (tab && !IsActiveInWindow(tab)) {
    Complete(kTabHidden, kHiddenMessage);
  }
}

void InputReplay::Start() {
  start_ = base::TimeTicks::Now();
  RunDue();
}

void InputReplay::PollShown() {
  content::WebContents* tab = tab_.get();
  if (!tab || tab->GetVisibility() != content::Visibility::VISIBLE) {
    return;
  }
  show_poll_.Stop();
  // A frame presented after the page turned visible: the renderer took the
  // show, and the page fired its visibilitychange.
  tab->GetPrimaryMainFrame()->InsertVisualStateCallback(base::BindOnce(
      &InputReplay::OnFramePresented, weak_factory_.GetWeakPtr()));
}

void InputReplay::OnFramePresented(bool presented) {
  if (!driver_ || !show_deadline_.IsRunning()) {
    return;
  }
  show_deadline_.Stop();
  if (!presented) {
    Complete(kInternal, "the activated tab presented no frame");
    return;
  }
  Start();
}

void InputReplay::RunDue() {
  while (next_ < steps_.size()) {
    content::WebContents* tab = tab_.get();
    if (!tab) {
      Complete(kNoTab, "the tab closed during the gesture");
      return;
    }
    if (!IsActiveInWindow(tab)) {
      Complete(kTabHidden, kHiddenMessage);
      return;
    }
    const base::TimeTicks due = start_ + steps_[next_].at;
    const base::TimeTicks now = base::TimeTicks::Now();
    if (due > now) {
      // Precise: the default slack moves a key release by several ms, and
      // the planned dwell is the signal (spec 3.3, key timing).
      timer_.Start(FROM_HERE, due,
                   base::BindOnce(&InputReplay::RunDue, base::Unretained(this)),
                   base::subtle::DelayPolicy::kPrecise);
      return;
    }
    const Gate gate = steps_[next_].gate;
    // A press that the browser hit tests in a renderer reaches the page only
    // after the answer, while a key goes to the focused frame at once.
    if (gate != Gate::kNone && content::AntidetectPointerEventsPending(tab)) {
      if (!Postpone(now, due, pointer_wait_start_, kPointerWait)) {
        Complete(kTimeout,
                 "a pointer event before the key found no target within 6 s");
        return;
      }
      continue;
    }
    pointer_wait_start_ = base::TimeTicks();
    // The text input state of a field that a click just focused reaches the
    // browser after the click.
    if (gate == Gate::kTextInput && !content::AntidetectTextInputReady(tab)) {
      if (!Postpone(now, due, text_wait_start_, kTextInputWait)) {
        Complete(kTextInputUnavailable,
                 "the focused element accepted no text within 500 ms");
        return;
      }
      continue;
    }
    text_wait_start_ = base::TimeTicks();
    // The leader capture skips the step's events (window-synchronizer spec
    // 2.3). Complete ends the mark when the step ends the replay.
    driver_->replay_mark.Begin(due);
    const bool sent = std::move(steps_[next_++].step).Run(tab, due);
    if (driver_) {
      driver_->replay_mark.End();
    }
    if (!sent) {
      Complete(kInternal, "the tab's view took no input event");
      return;
    }
    // A step can end the replay, as when its event closes the tab.
    if (!driver_) {
      return;
    }
  }
  Complete(nullptr, nullptr);
}

// The wait counts real time, since a lagging replay runs late steps at once,
// and it moves the rest of the plan: the step is due again one poll from now.
bool InputReplay::Postpone(base::TimeTicks now,
                           base::TimeTicks due,
                           base::TimeTicks& wait_start,
                           base::TimeDelta limit) {
  if (wait_start.is_null()) {
    wait_start = now;
  }
  if (now - wait_start >= limit) {
    return false;
  }
  start_ += now + kWaitPoll - due;
  return true;
}

void InputReplay::Complete(const char* code, const char* message) {
  if (!driver_) {
    return;
  }
  timer_.Stop();
  show_poll_.Stop();
  show_deadline_.Stop();
  TabStripModelObserver::StopObservingAll(this);
  AutomationResponder responder = std::move(*responder_);
  responder_.reset();
  Finish finish = std::move(finish_);
  content::WebContents* tab = tab_.get();
  // The page focus hold lasts its window from the end of the last gesture.
  driver_->focus_hold.Renew();
  if (driver_->held) {
    driver_->held->Renew();
  }
  driver_->replay_mark.End();
  // A gesture that stops before its release, with no button held for later
  // calls, leaves no page drag behind (input-gaps spec 2.11).
  if (tab && !(driver_->held && driver_->held->buttons())) {
    content::AntidetectCancelPageDrag(tab);
  }
  // The tab's slot frees now, so the next gesture can start; this object
  // goes away after the current task.
  std::unique_ptr<InputReplay> self = std::move(driver_->replay);
  driver_ = nullptr;
  base::SequencedTaskRunner::GetCurrentDefault()->DeleteSoon(FROM_HERE,
                                                             std::move(self));
  if (!code && !tab) {
    code = kNoTab;
    message = "the tab closed during the gesture";
  }
  if (code) {
    responder.Fail(code, message);
    return;
  }
  std::move(finish).Run(tab, std::move(responder));
}

}  // namespace antidetect
