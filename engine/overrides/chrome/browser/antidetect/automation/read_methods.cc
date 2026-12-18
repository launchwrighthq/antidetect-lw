#include <utility>

#include "chrome/browser/antidetect/automation/automation_methods.h"
#include "chrome/browser/antidetect/automation/page_recorder.h"
#include "chrome/browser/antidetect/automation/tab_target.h"

namespace antidetect {

namespace {

// The recorder of the call's tab, or null after the responder failed.
const PageRecorder* TabRecorder(const base::DictValue& params,
                                AutomationResponder& responder) {
  content::WebContents* tab = ResolveTab(params, responder);
  if (!tab) {
    return nullptr;
  }
  const PageRecorder* recorder = PageRecorder::FromWebContents(tab);
  if (!recorder) {
    responder.Fail(kInternal, "the tab has no recorder");
  }
  return recorder;
}

}  // namespace

void ReadConsole(const base::DictValue& params,
                 AutomationResponder responder) {
  if (const PageRecorder* recorder = TabRecorder(params, responder)) {
    responder.Reply(base::Value(
        base::DictValue().Set("messages", recorder->Messages())));
  }
}

void ReadNetwork(const base::DictValue& params,
                 AutomationResponder responder) {
  if (const PageRecorder* recorder = TabRecorder(params, responder)) {
    responder.Reply(base::Value(
        base::DictValue().Set("requests", recorder->Requests())));
  }
}

}  // namespace antidetect
