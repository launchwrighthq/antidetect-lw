#include <map>
#include <optional>
#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/memory/weak_ptr.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "chrome/browser/antidetect/automation/automation_methods.h"
#include "chrome/browser/antidetect/automation/navigation_outcome.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_entry.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/reload_type.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "net/base/net_errors.h"

// goHistory of window-synchronizer spec 2.6: back, forward and reload of one
// tab, browser-initiated as the toolbar buttons start them.

namespace antidetect {

namespace {

// The same deadline as navigate. A reload of a POST page waits for the
// repost prompt, so with no answer it fails at the deadline.
constexpr base::TimeDelta kHistoryDeadline = base::Seconds(60);

enum class HistoryAction { kBack, kForward, kReload };

std::optional<HistoryAction> ActionOf(const std::string* name) {
  if (!name) {
    return std::nullopt;
  }
  if (*name == "back") {
    return HistoryAction::kBack;
  }
  if (*name == "forward") {
    return HistoryAction::kForward;
  }
  if (*name == "reload") {
    return HistoryAction::kReload;
  }
  return std::nullopt;
}

// False when the tab has no entry for `action` to go to. A fresh tab's
// initial entry has no document to reload.
bool HasEntry(content::NavigationController& controller,
              HistoryAction action) {
  switch (action) {
    case HistoryAction::kBack:
      return controller.CanGoBack();
    case HistoryAction::kForward:
      return controller.CanGoForward();
    case HistoryAction::kReload: {
      content::NavigationEntry* entry = controller.GetLastCommittedEntry();
      return entry && !entry->IsInitialEntry();
    }
  }
}

struct Outcome {
  bool committed = false;
  std::string error;
};

// Starts one history navigation and answers when it finishes. It deletes
// itself after the answer. A traversal answers for the handle that GoBack or
// GoForward returns: the main frame's, else the first frame's, as a back in
// a frame's own history. A reload answers for the first reload of the main
// frame, which can start after a beforeunload prompt.
class HistoryWaiter : public content::WebContentsObserver {
 public:
  HistoryWaiter(content::WebContents* tab, AutomationResponder responder)
      : content::WebContentsObserver(tab), responder_(std::move(responder)) {}

  void Start(HistoryAction action) {
    content::NavigationController& controller = web_contents()->GetController();
    // A navigation that finishes inside the call leaves its outcome in
    // finished_, so the waiter answers after the call returns.
    starting_ = true;
    if (action == HistoryAction::kReload) {
      awaiting_reload_ = true;
      controller.Reload(content::ReloadType::NORMAL,
                        /*check_for_repost=*/true);
      starting_ = false;
    } else {
      PickExpected(action == HistoryAction::kBack ? controller.GoBack()
                                                  : controller.GoForward());
      starting_ = false;
      if (!expected_) {
        Finish(Outcome{false, net::ErrorToShortString(net::ERR_ABORTED)});
        return;
      }
    }
    if (expected_) {
      auto done = finished_.find(*expected_);
      if (done != finished_.end()) {
        Finish(done->second);
        return;
      }
    }
    deadline_.Start(FROM_HERE, kHistoryDeadline,
                    base::BindOnce(&HistoryWaiter::OnDeadline,
                                   base::Unretained(this)));
  }

  void DidStartNavigation(content::NavigationHandle* handle) override {
    if (awaiting_reload_ && !expected_ && handle->IsInPrimaryMainFrame() &&
        handle->GetReloadType() != content::ReloadType::NONE) {
      expected_ = handle->GetNavigationId();
    }
  }

  void DidFinishNavigation(content::NavigationHandle* handle) override {
    Outcome outcome;
    outcome.committed = CommittedDocument(handle);
    if (!outcome.committed) {
      outcome.error = NetErrorName(handle);
    }
    if (starting_ || !expected_) {
      finished_[handle->GetNavigationId()] = std::move(outcome);
      return;
    }
    if (handle->GetNavigationId() == *expected_) {
      Finish(std::move(outcome));
    }
  }

  void WebContentsDestroyed() override {
    Finish(Outcome{false, "the tab closed during the navigation"});
  }

 private:
  void PickExpected(
      const content::NavigationController::WeakNavigationHandleVector&
          handles) {
    for (const base::WeakPtr<content::NavigationHandle>& handle : handles) {
      if (!handle) {
        continue;
      }
      if (handle->IsInPrimaryMainFrame()) {
        expected_ = handle->GetNavigationId();
        return;
      }
      if (!expected_) {
        expected_ = handle->GetNavigationId();
      }
    }
  }

  void OnDeadline() {
    // Stop() finishes the navigation synchronously, so the waiter stops
    // observing first and cannot answer twice.
    content::WebContents* tab = web_contents();
    Observe(nullptr);
    tab->Stop();
    Finish(Outcome{false, net::ErrorToShortString(net::ERR_TIMED_OUT)});
  }

  void Finish(Outcome outcome) {
    if (outcome.committed) {
      base::DictValue result;
      result.Set("url", web_contents()->GetLastCommittedURL().spec());
      responder_.Reply(base::Value(std::move(result)));
    } else {
      responder_.Fail(kNavigationFailed, outcome.error);
    }
    delete this;
  }

  AutomationResponder responder_;
  bool starting_ = false;
  bool awaiting_reload_ = false;
  std::optional<int64_t> expected_;
  std::map<int64_t, Outcome> finished_;
  base::OneShotTimer deadline_;
};

}  // namespace

void GoHistory(const base::DictValue& params, AutomationResponder responder) {
  const std::optional<HistoryAction> action =
      ActionOf(params.FindString("action"));
  if (!action) {
    responder.Fail(kInvalidParams,
                   "goHistory needs an action: back, forward or reload");
    return;
  }
  content::WebContents* tab = ResolveTab(params, responder);
  if (!tab) {
    return;
  }
  if (!HasEntry(tab->GetController(), *action)) {
    responder.Fail(kNoHistory, "the tab has no history entry to go to");
    return;
  }
  (new HistoryWaiter(tab, std::move(responder)))->Start(*action);
}

}  // namespace antidetect
