#include "content/browser/antidetect/automation_file_picker.h"

#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/no_destructor.h"
#include "base/task/sequenced_task_runner.h"
#include "content/browser/file_system_access/file_system_access_error.h"
#include "content/public/browser/antidetect_automation.h"
#include "content/public/browser/file_system_access_permission_context.h"

namespace content {

namespace {

AntidetectFilePickerHook& PickerHook() {
  static base::NoDestructor<AntidetectFilePickerHook> hook;
  return *hook;
}

}  // namespace

AntidetectFileAnswer::AntidetectFileAnswer() = default;
AntidetectFileAnswer::AntidetectFileAnswer(AntidetectFileAnswer&&) = default;
AntidetectFileAnswer& AntidetectFileAnswer::operator=(AntidetectFileAnswer&&) =
    default;
AntidetectFileAnswer::~AntidetectFileAnswer() = default;

void SetAntidetectFilePickerHook(AntidetectFilePickerHook hook) {
  PickerHook() = std::move(hook);
}

bool AntidetectAnswerFilePicker(WebContents* web_contents,
                                ui::SelectFileDialog::Type type,
                                FileSystemChooser::ResultCallback& callback) {
  const bool multiple = type == ui::SelectFileDialog::SELECT_OPEN_MULTI_FILE;
  if (!PickerHook() || !web_contents ||
      (type != ui::SelectFileDialog::SELECT_OPEN_FILE && !multiple)) {
    return false;
  }
  AntidetectFileAnswer answer = PickerHook().Run(web_contents, multiple);
  blink::mojom::FileSystemAccessErrorPtr result;
  std::vector<PathInfo> entries;
  switch (answer.kind) {
    case AntidetectFileAnswer::Kind::kShowDialog:
      return false;
    case AntidetectFileAnswer::Kind::kRefuse:
      result = file_system_access_error::FromStatus(
          blink::mojom::FileSystemAccessStatus::kOperationAborted);
      break;
    case AntidetectFileAnswer::Kind::kFiles:
      result = file_system_access_error::Ok();
      for (base::FilePath& path : answer.paths) {
        entries.emplace_back(PathType::kLocal, std::move(path));
      }
      break;
  }
  // A dialog answers after CreateAndShow returns; the slot does the same.
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(std::move(callback), std::move(result),
                                std::move(entries)));
  return true;
}

}  // namespace content
