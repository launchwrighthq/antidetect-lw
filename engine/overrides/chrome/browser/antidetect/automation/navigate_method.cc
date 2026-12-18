#include <map>
#include <optional>
#include <string>
#include <utility>

#include "base/command_line.h"
#include "base/functional/bind.h"
#include "base/strings/string_number_conversions.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "chrome/browser/antidetect/automation/automation_methods.h"
#include "chrome/browser/antidetect/automation/navigation_outcome.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "net/base/net_errors.h"
#include "ui/base/page_transition_types.h"
#include "url/gurl.h"
#include "url/url_constants.h"

namespace antidetect {

namespace {

constexpr base::TimeDelta kNavigationDeadline = base::Seconds(60);
constexpr char kTestDeadlineSwitch[] = "antidetect-test-navigate-deadline-ms";

// 60 s, or the value of the test-only switch.
base::TimeDelta NavigationDeadline() {
  const std::string value =
      base::CommandLine::ForCurrentProcess()->GetSwitchValueASCII(
          kTestDeadlineSwitch);
  int ms = 0;
  return base::StringToInt(value, &ms) && ms > 0 ? base::Milliseconds(ms)
                                                 : kNavigationDeadline;
}

struct Outcome {
  bool committed = false;
  std::string url;
  std::string error;
  std::optional<int> status;
};

// Waits for one navigation of the tab to finish and answers once
// (agent-control spec 2.3). It deletes itself after the answer. A navigation
// that has not finished by the deadline, such as one to a server that never
// responds, is stopped and fails with ERR_TIMED_OUT.
class NavigationWaiter : public content::WebContentsObserver {
 public:
  NavigationWaiter(content::WebContents* web_contents,
                   AutomationResponder responder)
      : content::WebContentsObserver(web_contents),
        responder_(std::move(responder)) {}

  void Start(const GURL& url) {
    content::NavigationController::LoadURLParams load(url);
    load.transition_type = ui::PageTransitionFromInt(
        ui::PAGE_TRANSITION_TYPED | ui::PAGE_TRANSITION_FROM_ADDRESS_BAR);
    base::WeakPtr<content::NavigationHandle> handle =
        web_contents()->GetController().LoadURLWithParams(load);
    if (!handle) {
      // A navigation that finished inside the call left its outcome behind.
      Finish(finished_.empty() ? Outcome{false, "", "ERR_ABORTED"}
                               : finished_.rbegin()->second);
      return;
    }
    expected_ = handle->GetNavigationId();
    auto done = finished_.find(*expected_);
    if (done != finished_.end()) {
      Finish(done->second);
      return;
    }
    deadline_.Start(FROM_HERE, NavigationDeadline(),
                    base::BindOnce(&NavigationWaiter::OnDeadline,
                                   base::Unretained(this)));
  }

  void DidFinishNavigation(content::NavigationHandle* handle) override {
    if (!handle->IsInPrimaryMainFrame()) {
      return;
    }
    Outcome outcome;
    outcome.url = handle->GetURL().spec();
    outcome.committed = CommittedDocument(handle);
    if (outcome.committed) {
      outcome.status = ResponseStatus(handle);
    } else {
      outcome.error = NetErrorName(handle);
    }
    if (expected_ && handle->GetNavigationId() == *expected_) {
      Finish(std::move(outcome));
      return;
    }
    if (!expected_) {
      finished_[handle->GetNavigationId()] = std::move(outcome);
    }
  }

  void WebContentsDestroyed() override {
    Finish(Outcome{false, "", "the tab closed during the navigation"});
  }

 private:
  void OnDeadline() {
    // Stop() finishes the navigation synchronously. The waiter stops
    // observing first, so DidFinishNavigation cannot answer a second time.
    content::WebContents* tab = web_contents();
    Observe(nullptr);
    tab->Stop();
    Finish(Outcome{false, "", net::ErrorToShortString(net::ERR_TIMED_OUT)});
  }

  void Finish(Outcome outcome) {
    if (outcome.committed) {
      base::DictValue result;
      result.Set("url", std::move(outcome.url));
      if (outcome.status) {
        result.Set("status", *outcome.status);
      }
      responder_.Reply(base::Value(std::move(result)));
    } else {
      responder_.Fail(kNavigationFailed, outcome.error);
    }
    delete this;
  }

  AutomationResponder responder_;
  std::optional<int64_t> expected_;
  std::map<int64_t, Outcome> finished_;
  // A member, so the waiter that answers first deletes the timer with it.
  base::OneShotTimer deadline_;
};

}  // namespace

void Navigate(const base::DictValue& params, AutomationResponder responder) {
  const std::string* url_text = params.FindString("url");
  const GURL url = url_text ? GURL(*url_text) : GURL();
  if (!url.is_valid() || url.SchemeIs(url::kJavaScriptScheme)) {
    responder.Fail(kInvalidParams, "navigate needs a valid url that is not "
                                   "javascript:");
    return;
  }
  content::WebContents* tab = ResolveTab(params, responder);
  if (!tab) {
    return;
  }
  (new NavigationWaiter(tab, std::move(responder)))->Start(url);
}

}  // namespace antidetect
