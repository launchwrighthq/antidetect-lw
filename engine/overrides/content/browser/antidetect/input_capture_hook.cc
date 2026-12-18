#include "content/public/browser/antidetect_input_capture.h"

#include <utility>

#include "base/no_destructor.h"
#include "content/browser/renderer_host/text_input_manager.h"
#include "content/browser/web_contents/web_contents_impl.h"
#include "ui/base/ime/mojom/text_input_state.mojom.h"
#include "ui/base/ime/text_input_type.h"

namespace content {

namespace {

AntidetectImeCommitHook& ImeCommitHook() {
  static base::NoDestructor<AntidetectImeCommitHook> hook;
  return *hook;
}

AntidetectDropHook& DropHook() {
  static base::NoDestructor<AntidetectDropHook> hook;
  return *hook;
}

}  // namespace

void SetAntidetectImeCommitHook(AntidetectImeCommitHook hook) {
  ImeCommitHook() = std::move(hook);
}

void AntidetectNotifyImeCommit(RenderWidgetHost* widget,
                               const std::u16string& text) {
  if (ImeCommitHook()) {
    ImeCommitHook().Run(widget, text);
  }
}

void SetAntidetectDropHook(AntidetectDropHook hook) {
  DropHook() = std::move(hook);
}

void AntidetectNotifyDrop(WebContents* web_contents) {
  if (DropHook()) {
    DropHook().Run(web_contents);
  }
}

bool AntidetectFocusedFieldIsPassword(WebContents* web_contents) {
  TextInputManager* manager =
      static_cast<WebContentsImpl*>(web_contents)->GetTextInputManager();
  const ui::mojom::TextInputState* state =
      manager ? manager->GetTextInputState() : nullptr;
  return state && state->type == ui::TEXT_INPUT_TYPE_PASSWORD;
}

}  // namespace content
