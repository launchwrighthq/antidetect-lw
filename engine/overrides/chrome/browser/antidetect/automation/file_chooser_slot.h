#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_FILE_CHOOSER_SLOT_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_FILE_CHOOSER_SLOT_H_

#include <cstdint>
#include <optional>
#include <string>
#include <vector>

#include "base/files/file_path.h"
#include "base/functional/callback.h"
#include "base/memory/scoped_refptr.h"
#include "base/memory/weak_ptr.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "base/types/expected.h"
#include "base/values.h"
#include "content/public/browser/antidetect_automation.h"

namespace antidetect {

// One armed file, as the disk held it when armFileChooser ran.
struct ArmedFile {
  base::FilePath path;
  std::string name;
  int64_t size = 0;
};

// The one-shot file selection of agent-control spec 2.6 (D9, D13). The next
// open-file chooser of its tab takes it. The tab's driver in the session owns
// the slot, so a disconnect clears it.
class FileChooserSlot {
 public:
  using OutcomeCallback = base::OnceCallback<void(base::DictValue)>;

  FileChooserSlot();
  FileChooserSlot(const FileChooserSlot&) = delete;
  FileChooserSlot& operator=(const FileChooserSlot&) = delete;
  ~FileChooserSlot();

  // Reads each file off the UI thread, in call order, then arms the slot
  // with them, replacing an earlier slot. `done` gets an error code and
  // message, both empty on success. The slot stays as it was on an error.
  void Arm(std::vector<base::FilePath> paths,
           base::OnceCallback<void(std::string code, std::string message)>
               done);
  void Clear();

  // The answer to a chooser that opens one file or, with `multiple`,
  // several. Files and a refusal both empty the slot and settle the outcome.
  content::AntidetectFileAnswer Take(bool multiple);

  bool waiting() const { return !waiter_.is_null(); }
  // Answers `done` when the slot is consumed or refused, or with expired
  // after `wait`, which clears the slot. An unarmed slot answers at once.
  void WaitOutcome(base::TimeDelta wait, OutcomeCallback done);

 private:
  void OnFilesRead(
      base::OnceCallback<void(std::string, std::string)> done,
      base::expected<std::vector<ArmedFile>, std::string> read);
  void Settle(base::DictValue outcome);
  void Expire();

  std::optional<std::vector<ArmedFile>> armed_;
  // An outcome that came before fileChooserOutcome asked for it.
  std::optional<base::DictValue> outcome_;
  OutcomeCallback waiter_;
  base::OneShotTimer deadline_;
  scoped_refptr<base::SequencedTaskRunner> file_reader_;
  base::WeakPtrFactory<FileChooserSlot> weak_factory_{this};
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_FILE_CHOOSER_SLOT_H_
