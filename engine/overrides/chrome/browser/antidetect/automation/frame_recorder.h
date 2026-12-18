#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_FRAME_RECORDER_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_FRAME_RECORDER_H_

#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>

#include "base/memory/weak_ptr.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "base/values.h"
#include "chrome/browser/antidetect/automation/automation_responder.h"
#include "chrome/browser/antidetect/automation/cursor_ring.h"
#include "chrome/browser/antidetect/automation/method_params.h"
#include "content/public/browser/web_contents_observer.h"
#include "content/public/browser/web_contents_user_data.h"

namespace antidetect {

// The frame events and the load state of one tab (browser-client spec 2.6,
// D6), from browser-side observers, so they cover cross-origin frames and the
// page sees nothing. It runs only with an automation socket.
class FrameRecorder : public content::WebContentsObserver,
                      public content::WebContentsUserData<FrameRecorder> {
 public:
  static constexpr size_t kMaxEvents = 1000;

  enum class Phase { kCommit, kDomContentLoaded, kLoad };

  // A waitForLoadState call. `network_idle` adds idle to the load phase.
  struct LoadWait {
    Phase phase = Phase::kLoad;
    bool network_idle = false;
    std::optional<int> min_navigation_count;
    base::TimeDelta timeout;
    std::string wanted;
  };

  ~FrameRecorder() override;

  base::DictValue ReadEvents(const CursorQuery& query) const;
  // The LoadState of contracts/src/engineFrames.ts.
  base::DictValue LoadState() const;
  // The phase of the current document of the frame.
  Phase PhaseOf(content::FrameTreeNodeId id) const;
  static const char* PhaseName(Phase phase);
  // Answers the LoadState once `wait` holds, kNavigationFailed when a
  // main-frame navigation fails first, kTimeout at the deadline.
  void Wait(LoadWait wait, AutomationResponder responder);

  // content::WebContentsObserver:
  void RenderFrameHostChanged(content::RenderFrameHost* old_host,
                              content::RenderFrameHost* new_host) override;
  void FrameDeleted(content::FrameTreeNodeId frame_tree_node_id) override;
  void DidStartNavigation(content::NavigationHandle* handle) override;
  void DidRedirectNavigation(content::NavigationHandle* handle) override;
  void DidFinishNavigation(content::NavigationHandle* handle) override;
  void DOMContentLoaded(content::RenderFrameHost* frame) override;
  void DidFinishLoad(content::RenderFrameHost* frame,
                     const GURL& validated_url) override;
  void ResourceLoadComplete(
      content::RenderFrameHost* render_frame_host,
      const content::GlobalRequestID& request_id,
      const GURL& original_url,
      const blink::mojom::ResourceLoadInfo& resource_load_info) override;
  void WebContentsDestroyed() override;

 private:
  friend class content::WebContentsUserData<FrameRecorder>;
  struct Waiter;

  explicit FrameRecorder(content::WebContents* web_contents);

  void Record(const char* kind,
              content::FrameTreeNodeId id,
              std::optional<content::FrameTreeNodeId> parent,
              base::DictValue event);
  void RecordNavigation(const char* kind,
                        content::NavigationHandle* handle,
                        base::DictValue event);
  void LoadEvent(content::RenderFrameHost* frame, Phase phase, const char* kind);
  bool Reached(const LoadWait& wait) const;
  bool Idle() const;
  // Answers each waiter that its state reached, and arms the idle timer for
  // a waiter that waits only for the quiet time.
  void Notify();
  void OnDeadline(int waiter_id);
  void FailWaiters(std::string_view code, const std::string& message);

  CursorRing events_{kMaxEvents};
  std::map<int, Phase> phases_;
  // The parent of each attached subframe.
  std::map<int, int> parents_;
  // Cross-document navigations in flight, for idle.
  std::set<int64_t> navigations_;
  base::TimeTicks last_activity_;
  int navigation_count_ = 0;
  std::optional<int> status_;
  std::string last_net_error_;
  std::map<int, std::unique_ptr<Waiter>> waiters_;
  int next_waiter_ = 0;
  base::OneShotTimer idle_timer_;
  base::WeakPtrFactory<FrameRecorder> weak_factory_{this};

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_FRAME_RECORDER_H_
