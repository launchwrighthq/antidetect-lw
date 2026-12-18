#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/files/file_path.h"
#include "base/functional/bind.h"
#include "base/time/time.h"
#include "chrome/browser/antidetect/automation/automation_endpoint.h"
#include "chrome/browser/antidetect/automation/automation_methods.h"
#include "chrome/browser/antidetect/automation/tab_driver.h"
#include "chrome/browser/antidetect/automation/tab_target.h"

// armFileChooser and fileChooserOutcome (agent-control spec 2.6). The hooks
// that answer a page's chooser from the slot are in file_chooser_hook.cc.

namespace antidetect {

namespace {

// The file slot of the call's tab, or null after the responder failed.
FileChooserSlot* TabSlot(const base::DictValue& params,
                         AutomationResponder& responder) {
  content::WebContents* tab = ResolveTab(params, responder);
  return tab ? &AutomationEndpoint::Get()->session()->DriverFor(tab).file_slot
             : nullptr;
}

}  // namespace

void ArmFileChooser(const base::DictValue& params,
                    AutomationResponder responder) {
  const base::ListValue* listed = params.FindList("paths");
  if (!listed || listed->empty()) {
    responder.Fail(kInvalidPaths, "paths is a non-empty list of strings");
    return;
  }
  std::vector<base::FilePath> paths;
  for (const base::Value& entry : *listed) {
    const std::string* text = entry.GetIfString();
    base::FilePath path =
        text ? base::FilePath::FromUTF8Unsafe(*text) : base::FilePath();
    if (!path.IsAbsolute() || path.ReferencesParent()) {
      responder.Fail(kInvalidPaths,
                     "every path is absolute with no ..: " +
                         (text ? *text : std::string("(not a string)")));
      return;
    }
    paths.push_back(std::move(path));
  }
  FileChooserSlot* slot = TabSlot(params, responder);
  if (!slot) {
    return;
  }
  slot->Arm(
      std::move(paths),
      base::BindOnce(
          [](AutomationResponder responder, std::string code,
             std::string message) {
            if (code.empty()) {
              responder.ReplyOk();
            } else {
              responder.Fail(code, message);
            }
          },
          std::move(responder)));
}

void FileChooserOutcome(const base::DictValue& params,
                        AutomationResponder responder) {
  const std::optional<double> wait_ms = params.FindDouble("waitMs");
  if (!wait_ms || *wait_ms < 0) {
    responder.Fail(kInvalidParams, "waitMs is a number of 0 or more");
    return;
  }
  FileChooserSlot* slot = TabSlot(params, responder);
  if (!slot) {
    return;
  }
  if (slot->waiting()) {
    responder.Fail(kInvalidParams,
                   "a fileChooserOutcome call already waits on the tab");
    return;
  }
  slot->WaitOutcome(base::Milliseconds(*wait_ms),
                   base::BindOnce(
                       [](AutomationResponder responder,
                          base::DictValue outcome) {
                         responder.Reply(base::Value(std::move(outcome)));
                       },
                       std::move(responder)));
}

}  // namespace antidetect
