#ifndef CONTENT_BROWSER_ANTIDETECT_AUTOMATION_FILE_PICKER_H_
#define CONTENT_BROWSER_ANTIDETECT_AUTOMATION_FILE_PICKER_H_

#include "content/browser/file_system_access/file_system_chooser.h"
#include "ui/shell_dialogs/select_file_dialog.h"

namespace content {

class WebContents;

// Called at the start of FileSystemChooser::CreateAndShow (agent-control spec
// 2.6, D13). True when the armed file slot took `callback`, so no dialog
// shows: a refusal aborts the pick, as a person's cancel does.
bool AntidetectAnswerFilePicker(WebContents* web_contents,
                                ui::SelectFileDialog::Type type,
                                FileSystemChooser::ResultCallback& callback);

}  // namespace content

#endif  // CONTENT_BROWSER_ANTIDETECT_AUTOMATION_FILE_PICKER_H_
