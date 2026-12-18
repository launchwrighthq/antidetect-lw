#include "chrome/browser/antidetect/automation/cookie_startup_import.h"

#include <string>
#include <utility>

#include "base/command_line.h"
#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/json/json_reader.h"
#include "base/logging.h"
#include "base/no_destructor.h"
#include "base/run_loop.h"
#include "base/task/single_thread_task_runner.h"
#include "base/task/thread_pool.h"
#include "base/time/time.h"
#include "base/types/expected.h"
#include "chrome/browser/profiles/profile.h"
#include "content/public/browser/storage_partition.h"
#include "services/network/public/mojom/cookie_manager.mojom.h"

namespace antidetect {

namespace {

// 3,300 cookies (spec 2.6) at the Chromium caps of 4,096 bytes for name and
// value and 1,024 each for domain and path, with the JSON keys.
constexpr size_t kMaxHandoffBytes = 32 * 1024 * 1024;

// A cookie store that has not answered by then lets the browser start. A
// launch before the writes finish has no cookieImport, which the core reads
// as a failed import.
constexpr base::TimeDelta kImportDeadline = base::Seconds(30);

struct Handoff {
  bool replace = false;
  base::ListValue cookies;
};

std::optional<base::ListValue>& StartupResults() {
  static base::NoDestructor<std::optional<base::ListValue>> results;
  return *results;
}

// Runs on a pool thread. The file is gone when it returns, read or not.
base::expected<Handoff, std::string> ReadHandoff(const base::FilePath& path) {
  std::string text;
  const bool read =
      base::ReadFileToStringWithMaxSize(path, &text, kMaxHandoffBytes);
  if (!base::DeleteFile(path)) {
    LOG(ERROR) << "antidetect: cookie import: could not delete " << path;
  }
  if (!read) {
    return base::unexpected("the file is missing, unreadable or over 32 MiB");
  }
  std::optional<base::DictValue> dict =
      base::JSONReader::ReadDict(text, base::JSON_PARSE_RFC);
  const std::string* mode = dict ? dict->FindString("mode") : nullptr;
  base::ListValue* cookies = dict ? dict->FindList("cookies") : nullptr;
  if (!mode || (*mode != "merge" && *mode != "replace") || !cookies) {
    return base::unexpected(
        "the file is not a JSON object with mode merge or replace and a "
        "cookies list");
  }
  return Handoff{*mode == "replace", std::move(*cookies)};
}

void KeepResults(base::OnceClosure quit, base::ListValue results) {
  StartupResults() = std::move(results);
  std::move(quit).Run();
}

// A null `manager`: the browser started with no profile (the profile
// picker), so there is no jar to write.
void WriteHandoff(network::mojom::CookieManager* manager,
                  base::OnceClosure quit,
                  base::expected<Handoff, std::string> handoff) {
  if (!handoff.has_value() || !manager) {
    LOG(ERROR) << "antidetect: cookie import: "
               << (manager ? handoff.error()
                           : std::string("the browser started with no "
                                         "profile"));
    KeepResults(std::move(quit), base::ListValue());
    return;
  }
  auto write = base::BindOnce(
      [](network::mojom::CookieManager* manager, base::ListValue cookies,
         base::OnceClosure quit) {
        WriteCookieInputs(manager, cookies,
                          base::BindOnce(&KeepResults, std::move(quit)));
      },
      base::Unretained(manager), std::move(handoff->cookies), std::move(quit));
  if (!handoff->replace) {
    std::move(write).Run();
    return;
  }
  // An empty filter deletes every cookie of every partition.
  manager->DeleteCookies(
      network::mojom::CookieDeletionFilter::New(),
      base::BindOnce([](base::OnceClosure write,
                        uint32_t /*deleted*/) { std::move(write).Run(); },
                     std::move(write)));
}

}  // namespace

void RunStartupCookieImport(Profile* profile) {
  const base::CommandLine& command_line =
      *base::CommandLine::ForCurrentProcess();
  if (!command_line.HasSwitch(kCookieImportSwitch)) {
    return;
  }
  const base::FilePath path =
      command_line.GetSwitchValuePath(kCookieImportSwitch);
  // The manager belongs to the profile, which outlives the browser start.
  network::mojom::CookieManager* manager =
      profile ? profile->GetDefaultStoragePartition()
                    ->GetCookieManagerForBrowserProcess()
              : nullptr;
  base::RunLoop run_loop;
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_BLOCKING},
      base::BindOnce(&ReadHandoff, path),
      base::BindOnce(&WriteHandoff, base::Unretained(manager),
                     run_loop.QuitClosure()));
  base::SingleThreadTaskRunner::GetCurrentDefault()->PostDelayedTask(
      FROM_HERE, run_loop.QuitClosure(), kImportDeadline);
  run_loop.Run();
  if (!StartupResults()) {
    LOG(ERROR) << "antidetect: cookie import: the cookie store did not "
                  "answer within "
               << kImportDeadline;
  }
}

std::optional<base::ListValue> TakeStartupCookieImport() {
  std::optional<base::ListValue> results = std::move(StartupResults());
  StartupResults().reset();
  return results;
}

}  // namespace antidetect
