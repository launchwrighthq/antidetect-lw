#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_PAGE_RECORDER_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_PAGE_RECORDER_H_

#include <map>
#include <string>

#include "base/containers/circular_deque.h"
#include "base/values.h"
#include "content/public/browser/web_contents_observer.h"
#include "content/public/browser/web_contents_user_data.h"

namespace antidetect {

// Records the console messages and the requests of one tab from browser-side
// observers (agent-control spec 2.3, D4). The page sees no change: stock
// Chrome sends the same notifications. It runs only with an automation
// socket, and keeps the newest 1,000 messages and 2,000 requests.
class PageRecorder : public content::WebContentsObserver,
                     public content::WebContentsUserData<PageRecorder> {
 public:
  static constexpr size_t kMaxMessages = 1000;
  static constexpr size_t kMaxRequests = 2000;

  ~PageRecorder() override;

  // ConsoleMessage and NetworkRequest of contracts/src/engineIpc.ts, oldest
  // first.
  base::ListValue Messages() const;
  base::ListValue Requests() const;

  // content::WebContentsObserver:
  void OnDidAddMessageToConsole(
      content::RenderFrameHost* source_frame,
      blink::mojom::ConsoleMessageLevel log_level,
      const std::u16string& message,
      int32_t line_no,
      const std::u16string& source_id,
      const std::optional<std::u16string>& untrusted_stack_trace) override;
  void DidStartNavigation(content::NavigationHandle* handle) override;
  void DidFinishNavigation(content::NavigationHandle* handle) override;
  void ResourceLoadComplete(
      content::RenderFrameHost* render_frame_host,
      const content::GlobalRequestID& request_id,
      const GURL& original_url,
      const blink::mojom::ResourceLoadInfo& resource_load_info) override;

 private:
  friend class content::WebContentsUserData<PageRecorder>;
  explicit PageRecorder(content::WebContents* web_contents);

  void AddRequest(std::string request_id, base::DictValue request);

  base::circular_deque<base::DictValue> messages_;
  base::circular_deque<base::DictValue> requests_;
  // requestId to the position in requests_ plus dropped_, for an update.
  std::map<std::string, size_t> open_navigations_;
  size_t dropped_ = 0;
  uint64_t resources_ = 0;

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

// Attaches the page recorder, the frame recorder (frame_recorder.h) and the
// tab lifetime watch (tab_lifetime.h) when the browser runs with
// --antidetect-ipc-socket.
void AttachAutomationRecorder(content::WebContents* web_contents);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_PAGE_RECORDER_H_
