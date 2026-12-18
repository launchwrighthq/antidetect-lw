#include <utility>

#include "base/time/time.h"
#include "chrome/browser/antidetect/automation/automation_endpoint.h"
#include "chrome/browser/antidetect/automation/automation_methods.h"
#include "chrome/browser/antidetect/automation/input_capture.h"
#include "chrome/browser/antidetect/automation/method_params.h"

// startInputCapture, readInputEvents and stopInputCapture of
// window-synchronizer spec 2.3 (D1, D2). The three are profile-wide and take
// no tab.

namespace antidetect {

namespace {

AutomationSession* CurrentSession() {
  AutomationEndpoint* endpoint = AutomationEndpoint::Get();
  return endpoint ? endpoint->session() : nullptr;
}

}  // namespace

void StartInputCapture(const base::DictValue& params,
                       AutomationResponder responder) {
  AutomationSession* session = CurrentSession();
  if (!session) {
    responder.Fail(kInternal, "no agent session is attached");
    return;
  }
  const double started_at =
      InputCapture::GetOrCreate().Start(session->client_id);
  responder.Reply(
      base::Value(base::DictValue().Set("startedAt", started_at)));
}

void ReadInputEvents(const base::DictValue& params,
                     AutomationResponder responder) {
  CursorQuery query;
  if (!ReadCursor(params, &query, responder)) {
    return;
  }
  base::TimeDelta wait;
  if (!ReadWaitMs(params, &wait, responder)) {
    return;
  }
  AutomationSession* session = CurrentSession();
  InputCapture* capture = InputCapture::Get();
  if (!session || !capture || !capture->StartedBy(session->client_id)) {
    responder.Fail(kCaptureNotStarted, "call startInputCapture first");
    return;
  }
  // The read waits from a timer and answers from its callback, so the
  // endpoint answers other calls meanwhile (D2).
  capture->Read(query.since, query.limit, wait, std::move(responder));
}

void StopInputCapture(const base::DictValue& params,
                      AutomationResponder responder) {
  if (InputCapture* capture = InputCapture::Get()) {
    capture->Stop();
  }
  responder.ReplyOk();
}

}  // namespace antidetect
