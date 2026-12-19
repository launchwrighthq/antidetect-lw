#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_AUTOMATION_RESPONDER_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_AUTOMATION_RESPONDER_H_

#include <cstdint>
#include <string_view>

#include "base/memory/weak_ptr.h"
#include "base/values.h"

namespace antidetect {

class AutomationEndpoint;

// The stable error codes of agent-control spec 2.8 that the engine sends, and
// the endpoint's own codes for a malformed call.
inline constexpr char kNotLaunched[] = "not_launched";
inline constexpr char kBusy[] = "busy";
inline constexpr char kConfigMismatch[] = "config_mismatch";
inline constexpr char kNoSuchRef[] = "no_such_ref";
inline constexpr char kNavigationFailed[] = "navigation_failed";
inline constexpr char kGestureInProgress[] = "gesture_in_progress";
inline constexpr char kTextInputUnavailable[] = "text_input_unavailable";
inline constexpr char kHoverNotSupportedOnTouch[] =
    "hover_not_supported_on_touch";
inline constexpr char kDropRejected[] = "drop_rejected";
// The held input codes of input-gaps spec 2.8 and 2.9.
inline constexpr char kButtonHeld[] = "button_held";
inline constexpr char kButtonNotHeld[] = "button_not_held";
inline constexpr char kKeyHeld[] = "key_held";
inline constexpr char kKeyNotHeld[] = "key_not_held";
// The tab codes of spec 2.13.
inline constexpr char kNoSuchTab[] = "no_such_tab";
inline constexpr char kLastTab[] = "last_tab";
inline constexpr char kTabHidden[] = "tab_hidden";
inline constexpr char kMultipleNotAllowed[] = "multiple_not_allowed";
inline constexpr char kInvalidPaths[] = "invalid_paths";
inline constexpr char kNotAFile[] = "not_a_file";
// The window codes of the tab pin and move spec 2.5.
inline constexpr char kNotNormalWindow[] = "not_normal_window";
inline constexpr char kNoSuchWindow[] = "no_such_window";
// The network capture codes of browser-client spec 2.2, 2.3 and D11.
inline constexpr char kCaptureNotStarted[] = "capture_not_started";
inline constexpr char kNoSuchRequest[] = "no_such_request";
inline constexpr char kNoSuchWait[] = "no_such_wait";
inline constexpr char kBodyEvicted[] = "body_evicted";
inline constexpr char kTimeout[] = "timeout";
inline constexpr char kInvalidArgument[] = "invalid_argument";
// The download access error codes.
inline constexpr char kDownloadTooLarge[] = "download_too_large";
inline constexpr char kPathRefused[] = "path_refused";
inline constexpr char kSaveFailed[] = "save_failed";
inline constexpr char kDownloadDangerous[] = "download_dangerous";
inline constexpr char kNoSuchDownload[] = "no_such_download";
// The frame and screenshot codes of browser-client spec 2.5.
inline constexpr char kNoSuchFrame[] = "no_such_frame";
inline constexpr char kOutOfViewport[] = "out_of_viewport";
// The window drew no frame for a screenshot (frameless-windows spec 2.3).
inline constexpr char kNoFrame[] = "no_frame";
// goHistory has no entry to go to (window-synchronizer spec 2.6).
inline constexpr char kNoHistory[] = "no_history";
inline constexpr char kNotImplemented[] = "not_implemented";
inline constexpr char kInvalidParams[] = "invalid_params";
inline constexpr char kUnknownMethod[] = "unknown_method";
inline constexpr char kNoTab[] = "no_tab";
inline constexpr char kInternal[] = "internal";

// Answers one request exactly once. It is move-only, so a handler binds it
// into its async callback. A responder destroyed unanswered sends kInternal,
// so a dropped callback never leaves the client waiting. An answer for a
// client that has left is dropped.
class AutomationResponder {
 public:
  AutomationResponder(base::WeakPtr<AutomationEndpoint> endpoint,
                      uint64_t client_id,
                      base::Value request_id);
  AutomationResponder(AutomationResponder&& other);
  AutomationResponder& operator=(AutomationResponder&& other);
  ~AutomationResponder();

  void Reply(base::Value result);
  void ReplyOk();
  void Fail(std::string_view code, std::string_view message);

 private:
  void Send(base::DictValue frame);

  base::WeakPtr<AutomationEndpoint> endpoint_;
  uint64_t client_id_ = 0;
  base::Value request_id_;
  bool pending_ = false;
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_AUTOMATION_RESPONDER_H_
