#include "chrome/browser/antidetect/extension_data_purge.h"

#include <set>
#include <utility>

#include "base/barrier_closure.h"
#include "base/command_line.h"
#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/location.h"
#include "base/logging.h"
#include "base/no_destructor.h"
#include "base/strings/string_split.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/extensions/chrome_extension_cookies.h"
#include "chrome/browser/profiles/profile.h"
#include "components/crx_file/id_util.h"
#include "content/public/browser/browser_thread.h"
#include "content/public/browser/storage_partition.h"
#include "extensions/browser/api/storage/backend_task_runner.h"
#include "extensions/browser/api/storage/storage_frontend.h"
#include "extensions/browser/antidetect/command_line_install_record.h"
#include "extensions/browser/extension_prefs.h"
#include "extensions/common/constants.h"
#include "extensions/common/extension.h"
#include "url/gurl.h"

namespace antidetect {

namespace {

// UI thread only. The engine runs one profile per process.
struct PurgeState {
  bool started = false;
  bool finished = false;
  std::vector<std::string> cleared;
  std::vector<base::OnceCallback<void(PurgedIds)>> waiters;
};

PurgeState& State() {
  static base::NoDestructor<PurgeState> state;
  return *state;
}

bool HasPurgeSwitch() {
  return base::CommandLine::ForCurrentProcess()->HasSwitch(
      kRemoveExtensionDataSwitch);
}

// The valid ids of the switch, sorted and without repeats.
std::vector<std::string> SwitchIds() {
  std::set<std::string> ids;
  for (std::string& id : base::SplitString(
           base::CommandLine::ForCurrentProcess()->GetSwitchValueASCII(
               kRemoveExtensionDataSwitch),
           ",", base::TRIM_WHITESPACE, base::SPLIT_WANT_NONEMPTY)) {
    if (crx_file::id_util::IdIsValid(id)) {
      ids.insert(std::move(id));
    } else {
      LOG(ERROR) << "--" << kRemoveExtensionDataSwitch
                 << ": skipping an invalid extension id: " << id;
    }
  }
  return std::vector<std::string>(ids.begin(), ids.end());
}

// Runs on the extension file sequence, after the value stores let go.
void DeleteSettingsFolders(const base::FilePath& profile_path,
                           const std::string& id) {
  for (const base::FilePath::CharType* name :
       {extensions::kLocalExtensionSettingsDirectoryName,
        extensions::kSyncExtensionSettingsDirectoryName,
        extensions::kManagedSettingsDirectoryName}) {
    const base::FilePath folder = profile_path.Append(name).AppendASCII(id);
    if (!base::DeletePathRecursively(folder)) {
      LOG(ERROR) << "--" << kRemoveExtensionDataSwitch
                 << ": cannot delete " << folder;
    }
  }
}

void DeleteSettingsFoldersThen(const base::FilePath& profile_path,
                               const std::string& id,
                               base::OnceClosure done) {
  extensions::GetBackendTaskRunner()->PostTaskAndReply(
      FROM_HERE, base::BindOnce(&DeleteSettingsFolders, profile_path, id),
      std::move(done));
}

// The stores of extensions::DataDeleter, keyed by id instead of by a loaded
// extension: the origin storage of the default partition, the extension
// cookies and the chrome.storage value stores, then their folders. The load
// record goes too, so the next load fires runtime.onInstalled "install".
void PurgeOne(Profile* profile, const std::string& id, base::OnceClosure done) {
  extensions::ForgetCommandLineLoad(*extensions::ExtensionPrefs::Get(profile),
                                    id);
  const GURL origin = extensions::Extension::GetBaseURLFromExtensionId(id);
  extensions::StorageFrontend* frontend =
      extensions::StorageFrontend::Get(profile);
  base::RepeatingClosure step = base::BarrierClosure(
      frontend ? 3 : 2, base::BindOnce(&DeleteSettingsFoldersThen,
                                       profile->GetPath(), id,
                                       std::move(done)));
  profile->GetDefaultStoragePartition()->ClearDataForOrigin(
      ~content::StoragePartition::REMOVE_DATA_MASK_SHADER_CACHE, origin, step);
  extensions::ChromeExtensionCookies::Get(profile)->ClearCookies(origin, step);
  if (frontend) {
    frontend->DeleteStorageSoon(id, step);
  }
}

void Finish(std::vector<std::string> ids, base::OnceClosure then) {
  PurgeState& state = State();
  state.finished = true;
  state.cleared = std::move(ids);
  std::move(then).Run();
  std::vector<base::OnceCallback<void(PurgedIds)>> waiters;
  waiters.swap(state.waiters);
  for (auto& waiter : waiters) {
    std::move(waiter).Run(state.cleared);
  }
}

}  // namespace

void PurgeExtensionDataThen(Profile* profile, base::OnceClosure then) {
  DCHECK_CURRENTLY_ON(content::BrowserThread::UI);
  PurgeState& state = State();
  if (!HasPurgeSwitch() || state.started || !profile->IsRegularProfile()) {
    std::move(then).Run();
    return;
  }
  state.started = true;
  std::vector<std::string> ids = SwitchIds();
  base::RepeatingClosure all_done = base::BarrierClosure(
      ids.size(), base::BindOnce(&Finish, ids, std::move(then)));
  for (const std::string& id : ids) {
    PurgeOne(profile, id, all_done);
  }
}

void WhenExtensionDataPurged(base::OnceCallback<void(PurgedIds)> done) {
  DCHECK_CURRENTLY_ON(content::BrowserThread::UI);
  PurgeState& state = State();
  if (!HasPurgeSwitch()) {
    std::move(done).Run(std::nullopt);
  } else if (state.finished) {
    std::move(done).Run(state.cleared);
  } else {
    state.waiters.push_back(std::move(done));
  }
}

}  // namespace antidetect
