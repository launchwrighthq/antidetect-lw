#include "chrome/browser/antidetect/automation/file_chooser_slot.h"

#include <utility>

#include "base/files/file.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/numerics/safe_conversions.h"
#include "base/task/thread_pool.h"
#include "chrome/browser/antidetect/automation/automation_responder.h"

namespace antidetect {

namespace {

base::expected<std::vector<ArmedFile>, std::string> ReadFiles(
    std::vector<base::FilePath> paths) {
  std::vector<ArmedFile> files;
  for (base::FilePath& path : paths) {
    base::File::Info info;
    if (!base::GetFileInfo(path, &info) || info.is_directory) {
      return base::unexpected("not an existing file: " + path.AsUTF8Unsafe());
    }
    std::string name = path.BaseName().AsUTF8Unsafe();
    files.push_back({std::move(path), std::move(name), info.size});
  }
  return files;
}

// base::Value holds no int64, so a size past the int range is a double.
base::Value Size(const ArmedFile& file) {
  if (base::IsValueInRangeForNumericType<int>(file.size)) {
    return base::Value(static_cast<int>(file.size));
  }
  return base::Value(static_cast<double>(file.size));
}

base::DictValue StateOnly(const char* state) {
  return base::DictValue().Set("state", state);
}

}  // namespace

FileChooserSlot::FileChooserSlot()
    : file_reader_(base::ThreadPool::CreateSequencedTaskRunner(
          {base::MayBlock(), base::TaskPriority::USER_BLOCKING})) {}

FileChooserSlot::~FileChooserSlot() = default;

void FileChooserSlot::Arm(
    std::vector<base::FilePath> paths,
    base::OnceCallback<void(std::string, std::string)> done) {
  file_reader_->PostTaskAndReplyWithResult(
      FROM_HERE, base::BindOnce(&ReadFiles, std::move(paths)),
      base::BindOnce(&FileChooserSlot::OnFilesRead,
                     weak_factory_.GetWeakPtr(), std::move(done)));
}

void FileChooserSlot::OnFilesRead(
    base::OnceCallback<void(std::string, std::string)> done,
    base::expected<std::vector<ArmedFile>, std::string> read) {
  if (!read.has_value()) {
    std::move(done).Run(kNotAFile, std::move(read.error()));
    return;
  }
  armed_ = std::move(read.value());
  outcome_.reset();
  std::move(done).Run(std::string(), std::string());
}

void FileChooserSlot::Clear() {
  armed_.reset();
  outcome_.reset();
  if (waiter_) {
    deadline_.Stop();
    std::move(waiter_).Run(StateOnly("expired"));
  }
}

content::AntidetectFileAnswer FileChooserSlot::Take(bool multiple) {
  content::AntidetectFileAnswer answer;
  if (!armed_) {
    return answer;
  }
  std::vector<ArmedFile> files = std::move(*armed_);
  armed_.reset();
  if (!multiple && files.size() > 1) {
    answer.kind = content::AntidetectFileAnswer::Kind::kRefuse;
    Settle(StateOnly("refused").Set("code", kMultipleNotAllowed));
    return answer;
  }
  answer.kind = content::AntidetectFileAnswer::Kind::kFiles;
  base::ListValue listed;
  for (ArmedFile& file : files) {
    listed.Append(
        base::DictValue().Set("name", file.name).Set("size", Size(file)));
    answer.paths.push_back(std::move(file.path));
  }
  Settle(StateOnly("consumed").Set("files", std::move(listed)));
  return answer;
}

void FileChooserSlot::WaitOutcome(base::TimeDelta wait, OutcomeCallback done) {
  if (outcome_) {
    base::DictValue outcome = std::move(*outcome_);
    outcome_.reset();
    std::move(done).Run(std::move(outcome));
    return;
  }
  if (!armed_) {
    std::move(done).Run(StateOnly("expired"));
    return;
  }
  waiter_ = std::move(done);
  deadline_.Start(FROM_HERE, wait,
                  base::BindOnce(&FileChooserSlot::Expire,
                                 base::Unretained(this)));
}

void FileChooserSlot::Settle(base::DictValue outcome) {
  if (!waiter_) {
    outcome_ = std::move(outcome);
    return;
  }
  deadline_.Stop();
  std::move(waiter_).Run(std::move(outcome));
}

void FileChooserSlot::Expire() {
  armed_.reset();
  std::move(waiter_).Run(StateOnly("expired"));
}

}  // namespace antidetect
