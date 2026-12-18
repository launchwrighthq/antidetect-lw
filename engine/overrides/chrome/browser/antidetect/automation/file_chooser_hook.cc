#include "chrome/browser/antidetect/automation/file_chooser_hook.h"

#include <utility>
#include <vector>

#include "base/callback_list.h"
#include "base/functional/bind.h"
#include "base/no_destructor.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/antidetect/automation/automation_endpoint.h"
#include "chrome/browser/antidetect/automation/file_chooser_slot.h"
#include "chrome/browser/antidetect/automation/input_capture.h"
#include "chrome/browser/antidetect/automation/tab_driver.h"
#include "chrome/browser/file_select_helper.h"
#include "content/public/browser/antidetect_automation.h"
#include "content/public/browser/file_select_listener.h"
#include "content/public/browser/global_routing_id.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "third_party/blink/public/mojom/choosers/file_chooser.mojom.h"
#include "ui/base/antidetect/desktop_presence.h"

namespace antidetect {

namespace {

using Mode = blink::mojom::FileChooserParams::Mode;

// The slot that the attached session armed for the chooser's own tab (spec
// 2.13), or null.
FileChooserSlot* SlotFor(content::WebContents* web_contents) {
  AutomationEndpoint* endpoint = AutomationEndpoint::Get();
  AutomationSession* session = endpoint ? endpoint->session() : nullptr;
  TabDriver* driver =
      session && web_contents ? session->FindDriver(web_contents) : nullptr;
  return driver ? &driver->file_slot : nullptr;
}

content::AntidetectFileAnswer AnswerFilePicker(
    content::WebContents* web_contents,
    bool multiple) {
  FileChooserSlot* slot = SlotFor(web_contents);
  content::AntidetectFileAnswer answer =
      slot ? slot->Take(multiple) : content::AntidetectFileAnswer();
  if (answer.kind == content::AntidetectFileAnswer::Kind::kShowDialog) {
    NotifyPersonFileChooser(web_contents);
  }
  return answer;
}

// A chooser that waits for the move of the browser back to the desktop.
struct HeldChooser {
  content::GlobalRenderFrameHostId frame;
  scoped_refptr<content::FileSelectListener> listener;
  blink::mojom::FileChooserParamsPtr params;
};

std::vector<HeldChooser>& HeldChoosers() {
  static base::NoDestructor<std::vector<HeldChooser>> held;
  return *held;
}

void RunHeldChoosers(bool off_desktop) {
  if (off_desktop) {
    return;
  }
  std::vector<HeldChooser> held = std::move(HeldChoosers());
  HeldChoosers().clear();
  for (HeldChooser& chooser : held) {
    content::RenderFrameHost* frame =
        content::RenderFrameHost::FromID(chooser.frame);
    if (!frame) {
      chooser.listener->FileSelectionCanceled();
      continue;
    }
    FileSelectHelper::RunFileChooser(frame, std::move(chooser.listener),
                                     *chooser.params);
  }
}

// A dialog opens no window while the browser is off the desktop (agent-display
// spec 3.5). The chooser runs again when the browser comes back.
bool HoldOffDesktop(content::RenderFrameHost* frame,
                    scoped_refptr<content::FileSelectListener>& listener,
                    const blink::mojom::FileChooserParams& params) {
  if (!ui::antidetect::IsOffDesktop()) {
    return false;
  }
  static base::NoDestructor<base::CallbackListSubscription> subscription(
      ui::antidetect::AddOffDesktopCallback(
          base::BindRepeating(&RunHeldChoosers)));
  HeldChoosers().push_back(
      {frame->GetGlobalId(), std::move(listener), params.Clone()});
  return true;
}

// A chooser that shows its dialog is the person's (window-synchronizer spec
// 2.3): the leader capture reports it.
bool ShowsDialog(content::RenderFrameHost* frame,
                 scoped_refptr<content::FileSelectListener>& listener,
                 const blink::mojom::FileChooserParams& params) {
  if (HoldOffDesktop(frame, listener, params)) {
    return true;
  }
  NotifyPersonFileChooser(content::WebContents::FromRenderFrameHost(frame));
  return false;
}

}  // namespace

bool AnswerFileChooser(content::RenderFrameHost* frame,
                       scoped_refptr<content::FileSelectListener> listener,
                       const blink::mojom::FileChooserParams& params) {
  if (params.mode != Mode::kOpen && params.mode != Mode::kOpenMultiple) {
    return ShowsDialog(frame, listener, params);
  }
  FileChooserSlot* slot =
      SlotFor(content::WebContents::FromRenderFrameHost(frame));
  if (!slot) {
    return ShowsDialog(frame, listener, params);
  }
  content::AntidetectFileAnswer answer =
      slot->Take(params.mode == Mode::kOpenMultiple);
  base::OnceClosure reply;
  switch (answer.kind) {
    case content::AntidetectFileAnswer::Kind::kShowDialog:
      return ShowsDialog(frame, listener, params);
    case content::AntidetectFileAnswer::Kind::kRefuse:
      reply = base::BindOnce(&content::FileSelectListener::FileSelectionCanceled,
                             listener);
      break;
    case content::AntidetectFileAnswer::Kind::kFiles: {
      std::vector<blink::mojom::FileChooserFileInfoPtr> files;
      for (base::FilePath& path : answer.paths) {
        files.push_back(blink::mojom::FileChooserFileInfo::NewNativeFile(
            blink::mojom::NativeFileInfo::New(std::move(path),
                                              std::u16string(),
                                              std::vector<std::u16string>())));
      }
      reply = base::BindOnce(&content::FileSelectListener::FileSelected,
                             listener, std::move(files), base::FilePath(),
                             params.mode);
      break;
    }
  }
  // A dialog answers after RunFileChooser returns; the slot does the same.
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(FROM_HERE,
                                                           std::move(reply));
  return true;
}

void InstallFilePickerHook() {
  content::SetAntidetectFilePickerHook(base::BindRepeating(&AnswerFilePicker));
}

}  // namespace antidetect
