#include <set>
#include <string>
#include <utility>
#include <vector>

#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/location.h"
#include "base/memory/ref_counted.h"
#include "base/memory/weak_ptr.h"
#include "base/strings/strcat.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/sequenced_task_runner.h"
#include "build/branding_buildflags.h"
#include "build/build_config.h"
#include "chrome/browser/antidetect/automation/automation_methods.h"
#include "chrome/browser/antidetect/automation/extension_automation.h"
#include "chrome/browser/profiles/profile.h"
#include "extensions/browser/extension_file_task_runner.h"
#include "extensions/browser/extension_registry.h"
#include "extensions/browser/unpacked_installer.h"
#include "extensions/common/extension.h"
#include "extensions/common/extension_set.h"
#include "extensions/common/mojom/manifest.mojom-shared.h"

// loadExtensions of extensions-marketplace spec 2.7 (D6, R10): a running
// browser loads extension folders the way --load-extension loads them at
// startup, so the id and the data of an extension are the same in both.

namespace antidetect {

namespace {

// Runs on the extension file sequence. The answer has one path per folder,
// in the form of Extension::path(), and an empty path for a missing folder.
std::vector<base::FilePath> ResolveFolders(
    const std::vector<std::string>& folders) {
  std::vector<base::FilePath> resolved;
  for (const std::string& folder : folders) {
    resolved.push_back(
        base::MakeAbsoluteFilePath(base::FilePath::FromUTF8Unsafe(folder)));
  }
  return resolved;
}

// The enabled command-line extension that `path` holds, or null.
const extensions::Extension* LoadedFrom(Profile* profile,
                                        const base::FilePath& path) {
  for (const scoped_refptr<const extensions::Extension>& extension :
       extensions::ExtensionRegistry::Get(profile)->enabled_extensions()) {
    if (extension->location() ==
            extensions::mojom::ManifestLocation::kCommandLine &&
        extension->path() == path) {
      return extension.get();
    }
  }
  return nullptr;
}

// One loadExtensions call. Every installer callback holds a reference, and
// the destructor answers, so the call ends when the last load finished or
// its callback was dropped. UI thread only.
class LoadBatch : public base::RefCounted<LoadBatch> {
 public:
  LoadBatch(AutomationResponder responder, std::vector<std::string> folders)
      : responder_(std::move(responder)), folders_(std::move(folders)) {}

  void Start(std::vector<base::FilePath> resolved) {
    Profile* profile = ExtensionProfile();
    for (size_t index = 0; index < folders_.size(); ++index) {
      const std::string& folder = folders_[index];
      if (!pending_.insert(folder).second) {
        continue;
      }
      if (!profile) {
        Failed(folder, "no browser window is open");
      } else {
        LoadOne(profile, folder, resolved[index]);
      }
    }
  }

 private:
  friend class base::RefCounted<LoadBatch>;

  ~LoadBatch() {
    for (const std::string& folder : std::set<std::string>(pending_)) {
      Failed(folder, "the load did not finish; the browser is closing");
    }
    responder_.Reply(base::Value(base::DictValue()
                                     .Set("loaded", std::move(loaded_))
                                     .Set("failed", std::move(failed_))));
  }

  void LoadOne(Profile* profile,
               const std::string& folder,
               const base::FilePath& path) {
    if (path.empty()) {
      Failed(folder, "the folder does not exist");
      return;
    }
    // The gate of ExtensionService::LoadExtensionsFromCommandLineFlag.
#if BUILDFLAG(GOOGLE_CHROME_BRANDING) && !BUILDFLAG(IS_CHROMEOS)
    Failed(folder, "this build does not allow --load-extension");
    return;
#else
    if (const extensions::Extension* extension = LoadedFrom(profile, path)) {
      Loaded(folder, extension->id());
      return;
    }
    scoped_refptr<extensions::UnpackedInstaller> installer =
        extensions::UnpackedInstaller::Create(profile);
    // A failure goes into the answer. It opens no dialog on the window.
    installer->set_be_noisy_on_failure(false);
    installer->set_completion_callback(base::BindOnce(
        &LoadBatch::OnInstalled, this, profile->GetWeakPtr(), folder));
    // LoadFromCommandLine is the only entry that gives the kCommandLine
    // location. It reads the manifest on this thread, as startup does. A
    // failure with a message has run the callback before it returns.
    std::string id;
    if (!installer->LoadFromCommandLine(path, &id, /*only_allow_apps=*/false) &&
        pending_.contains(folder)) {
      Failed(folder, "the browser is closing");
    }
#endif
  }

  void OnInstalled(base::WeakPtr<Profile> profile,
                   const std::string& folder,
                   const extensions::Extension* extension,
                   const base::FilePath& path,
                   const std::u16string& error) {
    if (!extension) {
      Failed(folder, base::UTF16ToUTF8(error));
    } else if (!profile ||
               !extensions::ExtensionRegistry::Get(profile.get())
                    ->enabled_extensions()
                    .Contains(extension->id())) {
      Failed(folder, base::StrCat({"the browser installed ", extension->id(),
                                   " and did not enable it"}));
    } else {
      Loaded(folder, extension->id());
    }
  }

  void Loaded(const std::string& folder, const std::string& id) {
    pending_.erase(folder);
    loaded_.Append(base::DictValue().Set("id", id).Set("folder", folder));
  }

  void Failed(const std::string& folder, const std::string& message) {
    pending_.erase(folder);
    failed_.Append(
        base::DictValue().Set("folder", folder).Set("message", message));
  }

  AutomationResponder responder_;
  const std::vector<std::string> folders_;
  // The folders with no row in loaded_ or failed_ yet.
  std::set<std::string> pending_;
  base::ListValue loaded_;
  base::ListValue failed_;
};

// False after it failed the responder with kInvalidParams.
bool ReadFolders(const base::DictValue& params,
                 std::vector<std::string>* folders,
                 AutomationResponder& responder) {
  const base::ListValue* list = params.FindList("folders");
  bool valid = list != nullptr;
  for (size_t index = 0; valid && index < list->size(); ++index) {
    const base::Value& folder = (*list)[index];
    valid = folder.is_string() &&
            base::FilePath::FromUTF8Unsafe(folder.GetString()).IsAbsolute();
    if (valid) {
      folders->push_back(folder.GetString());
    }
  }
  if (!valid) {
    responder.Fail(kInvalidParams,
                   "loadExtensions needs folders: a list of absolute paths");
  }
  return valid;
}

}  // namespace

void LoadExtensions(const base::DictValue& params,
                    AutomationResponder responder) {
  std::vector<std::string> folders;
  if (!ReadFolders(params, &folders, responder)) {
    return;
  }
  scoped_refptr<LoadBatch> batch =
      base::MakeRefCounted<LoadBatch>(std::move(responder), folders);
  extensions::GetExtensionFileTaskRunner()->PostTaskAndReplyWithResult(
      FROM_HERE, base::BindOnce(&ResolveFolders, std::move(folders)),
      base::BindOnce(&LoadBatch::Start, std::move(batch)));
}

}  // namespace antidetect
