#include <optional>
#include <utility>

#include "base/functional/bind.h"
#include "chrome/browser/antidetect/automation/automation_methods.h"
#include "chrome/browser/antidetect/automation/ax_snapshot.h"
#include "chrome/browser/antidetect/automation/tab_target.h"

namespace antidetect {

void Snapshot(const base::DictValue& params, AutomationResponder responder) {
  content::WebContents* tab = ResolveTab(params, responder);
  if (!tab) {
    return;
  }
  TakePageSnapshot(
      tab, base::BindOnce(
               [](AutomationResponder responder,
                  std::optional<PageSnapshot> snapshot) {
                 if (!snapshot) {
                   responder.Fail(kInternal,
                                  "the page gave no accessibility snapshot");
                   return;
                 }
                 responder.Reply(base::Value(std::move(snapshot->json)));
               },
               std::move(responder)));
}

}  // namespace antidetect
