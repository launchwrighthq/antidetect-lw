#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/browser/antidetect/automation/automation_methods.h"
#include "chrome/browser/antidetect/automation/automation_target.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "chrome/common/chrome_isolated_world_ids.h"
#include "content/public/browser/antidetect_automation.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "content/public/common/isolated_world_ids.h"

namespace antidetect {

// agent-control spec 2.4 (D5): the reserved isolated world by default, the
// page world on request. The world shares the DOM and none of the page
// globals, so a patched page prototype cannot see the call. frameId picks a
// frame of the tab, a cross-origin one too (browser-client spec 2.5).
void Evaluate(const base::DictValue& params, AutomationResponder responder) {
  const std::string* script = params.FindString("script");
  const std::string* world_param = params.FindString("world");
  const std::string world = world_param ? *world_param : "isolated";
  if (!script || (world != "isolated" && world != "main")) {
    responder.Fail(kInvalidParams,
                   "evaluate needs a script and a world of isolated or main");
    return;
  }
  content::WebContents* tab = ResolveTab(params, responder);
  if (!tab) {
    return;
  }
  content::RenderFrameHost* frame = tab->GetPrimaryMainFrame();
  if (const std::string* frame_id = params.FindString("frameId")) {
    frame = FindFrame(tab, *frame_id);
    if (!frame) {
      responder.Fail(kNoSuchFrame, "no frame " + *frame_id + " in the tab");
      return;
    }
  }
  const int32_t world_id =
      world == "main"
          ? static_cast<int32_t>(content::ISOLATED_WORLD_ID_GLOBAL)
          : static_cast<int32_t>(ISOLATED_WORLD_ID_ANTIDETECT_AUTOMATION);
  content::AntidetectRunScript(
      frame, base::UTF8ToUTF16(*script), world_id,
      base::BindOnce(
          [](AutomationResponder responder, std::string world,
             content::AntidetectScriptResult result) {
            base::DictValue out;
            out.Set("kind", "script");
            out.Set("world", world);
            out.Set("ok", result.ok);
            if (result.ok) {
              out.Set("json", std::move(result.value));
            } else {
              out.Set("error", result.error);
            }
            responder.Reply(base::Value(std::move(out)));
          },
          std::move(responder), world));
}

}  // namespace antidetect
