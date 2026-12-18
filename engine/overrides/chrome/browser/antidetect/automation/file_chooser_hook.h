#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_FILE_CHOOSER_HOOK_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_FILE_CHOOSER_HOOK_H_

#include "base/memory/scoped_refptr.h"
#include "third_party/blink/public/mojom/choosers/file_chooser.mojom-forward.h"

namespace content {
class FileSelectListener;
class RenderFrameHost;
}  // namespace content

namespace antidetect {

// Called at the start of FileSelectHelper::RunFileChooser (agent-control spec
// 2.6, D9). True when the armed slot answered `listener`, so no dialog shows.
// A chooser of another tab, a folder upload and a save leave the slot armed:
// each tab has its own slot (spec 2.13). A chooser that shows its dialog goes
// to the leader capture as a fileChooser event (window-synchronizer 2.3). A
// chooser that would show its dialog off the desktop waits for the move back.
bool AnswerFileChooser(content::RenderFrameHost* frame,
                       scoped_refptr<content::FileSelectListener> listener,
                       const blink::mojom::FileChooserParams& params);

// Lets the slot answer the File System Access open picker too (D13).
void InstallFilePickerHook();

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_FILE_CHOOSER_HOOK_H_
