#include "chrome/browser/antidetect/automation/frame_recorder.h"

#include <algorithm>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/strcat.h"
#include "chrome/browser/antidetect/automation/automation_target.h"
#include "chrome/browser/antidetect/automation/navigation_outcome.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "net/base/net_errors.h"

namespace antidetect {

namespace {

// idle needs this long with no readNetwork request in flight or ending.
constexpr base::TimeDelta kIdleQuiet = base::Milliseconds(500);

double NowMs() {
  return base::Time::Now().InMillisecondsFSinceUnixEpoch();
}

// A navigation of the primary page: its main frame or one of its subframes.
bool InPrimaryTree(content::NavigationHandle* handle) {
  if (handle->IsInPrimaryMainFrame()) {
    return true;
  }
  content::RenderFrameHost* parent = handle->GetParentFrame();
  return parent && InPrimaryPage(parent);
}

// The phase of a document at its commit. A page from the back-forward cache
// or an activated prerender loaded before it became primary, and its
// DOMContentLoaded and load do not come again.
FrameRecorder::Phase RestoredPhase(content::NavigationHandle* handle) {
  if (!handle->IsServedFromBackForwardCache() &&
      !handle->IsPrerenderedPageActivation()) {
    return FrameRecorder::Phase::kCommit;
  }
  content::RenderFrameHost* frame = handle->GetRenderFrameHost();
  if (frame->IsDocumentOnLoadCompletedInMainFrame()) {
    return FrameRecorder::Phase::kLoad;
  }
  return frame->IsDOMContentLoaded() ? FrameRecorder::Phase::kDomContentLoaded
                                     : FrameRecorder::Phase::kCommit;
}

}  // namespace

struct FrameRecorder::Waiter {
  Waiter(LoadWait wait, AutomationResponder responder)
      : wait(std::move(wait)), responder(std::move(responder)) {}

  LoadWait wait;
  AutomationResponder responder;
  base::OneShotTimer deadline;
};

FrameRecorder::FrameRecorder(content::WebContents* web_contents)
    : content::WebContentsObserver(web_contents),
      content::WebContentsUserData<FrameRecorder>(*web_contents) {}

FrameRecorder::~FrameRecorder() = default;

// static
const char* FrameRecorder::PhaseName(Phase phase) {
  switch (phase) {
    case Phase::kCommit:
      return "commit";
    case Phase::kDomContentLoaded:
      return "domcontentloaded";
    case Phase::kLoad:
      return "load";
  }
  return "load";
}

base::DictValue FrameRecorder::ReadEvents(const CursorQuery& query) const {
  return events_.Read("events", query.since, query.limit);
}

FrameRecorder::Phase FrameRecorder::PhaseOf(
    content::FrameTreeNodeId id) const {
  auto found = phases_.find(id.value());
  // A frame with no navigation holds its initial empty document.
  return found == phases_.end() ? Phase::kLoad : found->second;
}

base::DictValue FrameRecorder::LoadState() const {
  content::RenderFrameHost* main = web_contents()->GetPrimaryMainFrame();
  base::DictValue state;
  state.Set("navigationCount", navigation_count_);
  state.Set("url", main->GetLastCommittedURL().spec());
  state.Set("phase", PhaseName(PhaseOf(main->GetFrameTreeNodeId())));
  state.Set("idle", Idle());
  if (!last_net_error_.empty()) {
    state.Set("lastNetError", last_net_error_);
  }
  if (status_) {
    state.Set("status", *status_);
  }
  return state;
}

void FrameRecorder::Wait(LoadWait wait, AutomationResponder responder) {
  if (Reached(wait)) {
    responder.Reply(base::Value(LoadState()));
    return;
  }
  const int id = ++next_waiter_;
  const base::TimeDelta timeout = wait.timeout;
  auto waiter =
      std::make_unique<Waiter>(std::move(wait), std::move(responder));
  waiter->deadline.Start(FROM_HERE, timeout,
                         base::BindOnce(&FrameRecorder::OnDeadline,
                                        weak_factory_.GetWeakPtr(), id));
  waiters_[id] = std::move(waiter);
  Notify();
}

void FrameRecorder::RenderFrameHostChanged(content::RenderFrameHost* old_host,
                                           content::RenderFrameHost* new_host) {
  content::RenderFrameHost* parent = new_host->GetParent();
  if (old_host || !parent || !InPrimaryPage(new_host)) {
    return;
  }
  const content::FrameTreeNodeId id = new_host->GetFrameTreeNodeId();
  parents_[id.value()] = parent->GetFrameTreeNodeId().value();
  Record("attached", id, parent->GetFrameTreeNodeId(),
         base::DictValue().Set("name", new_host->GetFrameName()));
}

void FrameRecorder::FrameDeleted(content::FrameTreeNodeId frame_tree_node_id) {
  auto parent = parents_.find(frame_tree_node_id.value());
  if (parent == parents_.end()) {
    return;
  }
  const content::FrameTreeNodeId parent_id(parent->second);
  parents_.erase(parent);
  phases_.erase(frame_tree_node_id.value());
  Record("detached", frame_tree_node_id, parent_id, base::DictValue());
}

void FrameRecorder::DidStartNavigation(content::NavigationHandle* handle) {
  if (handle->IsSameDocument() || !InPrimaryTree(handle)) {
    return;
  }
  navigations_.insert(handle->GetNavigationId());
  last_activity_ = base::TimeTicks::Now();
  RecordNavigation("navigationStarted", handle, base::DictValue());
  Notify();
}

void FrameRecorder::DidRedirectNavigation(content::NavigationHandle* handle) {
  if (!InPrimaryTree(handle)) {
    return;
  }
  RecordNavigation("redirected", handle, base::DictValue());
}

void FrameRecorder::DidFinishNavigation(content::NavigationHandle* handle) {
  // A subframe that started in the primary tree can finish after a main-frame
  // navigation replaced its page. Its id must still leave the pending set, or
  // readLoadState never reports idle again.
  navigations_.erase(handle->GetNavigationId());
  if (!InPrimaryTree(handle)) {
    return;
  }
  last_activity_ = base::TimeTicks::Now();
  const bool main = handle->IsInPrimaryMainFrame();
  const bool cross_document = !handle->IsSameDocument();
  if (handle->HasCommitted() && cross_document) {
    // An error page is a new document too.
    phases_[handle->GetFrameTreeNodeId().value()] = RestoredPhase(handle);
  }
  if (CommittedDocument(handle)) {
    base::DictValue event;
    const std::optional<int> status = ResponseStatus(handle);
    if (status) {
      event.Set("httpStatus", *status);
    }
    if (main && cross_document) {
      ++navigation_count_;
      status_ = status;
    }
    RecordNavigation("committed", handle, std::move(event));
    Notify();
    return;
  }
  const std::string error = NetErrorName(handle);
  RecordNavigation("failed", handle,
                   base::DictValue().Set("netError", error));
  if (main) {
    last_net_error_ = error;
    // A navigation that another one replaced ends with ERR_ABORTED; the wait
    // goes on for the one that replaced it.
    if (handle->GetNetErrorCode() != net::ERR_ABORTED) {
      FailWaiters(kNavigationFailed, "the main frame navigation to " +
                                         handle->GetURL().spec() +
                                         " failed: " + error);
    }
  }
  Notify();
}

void FrameRecorder::DOMContentLoaded(content::RenderFrameHost* frame) {
  LoadEvent(frame, Phase::kDomContentLoaded, "domContentLoaded");
}

void FrameRecorder::DidFinishLoad(content::RenderFrameHost* frame,
                                  const GURL& validated_url) {
  LoadEvent(frame, Phase::kLoad, "load");
}

void FrameRecorder::ResourceLoadComplete(
    content::RenderFrameHost* render_frame_host,
    const content::GlobalRequestID& request_id,
    const GURL& original_url,
    const blink::mojom::ResourceLoadInfo& resource_load_info) {
  last_activity_ = base::TimeTicks::Now();
  Notify();
}

void FrameRecorder::WebContentsDestroyed() {
  FailWaiters(kNoTab, "the tab closed during waitForLoadState");
}

void FrameRecorder::Record(const char* kind,
                           content::FrameTreeNodeId id,
                           std::optional<content::FrameTreeNodeId> parent,
                           base::DictValue event) {
  event.Set("kind", kind);
  event.Set("frameId", FrameIdOf(id));
  if (parent) {
    event.Set("parentFrameId", FrameIdOf(*parent));
  }
  event.Set("isMainFrame", !parent);
  event.Set("timestamp", NowMs());
  events_.Push(std::move(event));
}

void FrameRecorder::RecordNavigation(const char* kind,
                                     content::NavigationHandle* handle,
                                     base::DictValue event) {
  std::optional<content::FrameTreeNodeId> parent;
  if (content::RenderFrameHost* parent_frame = handle->GetParentFrame()) {
    parent = parent_frame->GetFrameTreeNodeId();
  }
  event.Set("url", handle->GetURL().spec());
  event.Set("navigationId", base::NumberToString(handle->GetNavigationId()));
  Record(kind, handle->GetFrameTreeNodeId(), parent, std::move(event));
}

void FrameRecorder::LoadEvent(content::RenderFrameHost* frame,
                              Phase phase,
                              const char* kind) {
  if (!InPrimaryPage(frame)) {
    return;
  }
  const content::FrameTreeNodeId id = frame->GetFrameTreeNodeId();
  Phase& current = phases_[id.value()];
  current = std::max(current, phase);
  std::optional<content::FrameTreeNodeId> parent;
  if (content::RenderFrameHost* parent_frame = frame->GetParent()) {
    parent = parent_frame->GetFrameTreeNodeId();
  }
  Record(kind, id, parent,
         base::DictValue().Set("url", frame->GetLastCommittedURL().spec()));
  Notify();
}

bool FrameRecorder::Reached(const LoadWait& wait) const {
  if (wait.min_navigation_count &&
      navigation_count_ < *wait.min_navigation_count) {
    return false;
  }
  const content::FrameTreeNodeId main =
      web_contents()->GetPrimaryMainFrame()->GetFrameTreeNodeId();
  return PhaseOf(main) >= wait.phase && (!wait.network_idle || Idle());
}

bool FrameRecorder::Idle() const {
  return navigations_.empty() &&
         (last_activity_.is_null() ||
          base::TimeTicks::Now() - last_activity_ >= kIdleQuiet);
}

void FrameRecorder::Notify() {
  std::vector<int> reached;
  bool wants_quiet = false;
  for (const auto& [id, waiter] : waiters_) {
    if (Reached(waiter->wait)) {
      reached.push_back(id);
      continue;
    }
    LoadWait without_idle = waiter->wait;
    without_idle.network_idle = false;
    wants_quiet |= waiter->wait.network_idle && navigations_.empty() &&
                   Reached(without_idle);
  }
  for (int id : reached) {
    std::unique_ptr<Waiter> waiter = std::move(waiters_[id]);
    waiters_.erase(id);
    waiter->responder.Reply(base::Value(LoadState()));
  }
  if (wants_quiet && !last_activity_.is_null()) {
    const base::TimeDelta left =
        kIdleQuiet - (base::TimeTicks::Now() - last_activity_);
    idle_timer_.Start(FROM_HERE, std::max(left, base::TimeDelta()),
                      base::BindOnce(&FrameRecorder::Notify,
                                     weak_factory_.GetWeakPtr()));
  }
}

void FrameRecorder::OnDeadline(int waiter_id) {
  auto found = waiters_.find(waiter_id);
  if (found == waiters_.end()) {
    return;
  }
  std::unique_ptr<Waiter> waiter = std::move(found->second);
  waiters_.erase(found);
  waiter->responder.Fail(
      kTimeout, base::StrCat({"waitForLoadState ", waiter->wait.wanted,
                              " timed out after ",
                              base::NumberToString(
                                  waiter->wait.timeout.InMilliseconds()),
                              " ms"}));
}

void FrameRecorder::FailWaiters(std::string_view code,
                                const std::string& message) {
  std::map<int, std::unique_ptr<Waiter>> waiters = std::move(waiters_);
  waiters_.clear();
  for (auto& [id, waiter] : waiters) {
    waiter->responder.Fail(code, message);
  }
}

WEB_CONTENTS_USER_DATA_KEY_IMPL(FrameRecorder);

}  // namespace antidetect
