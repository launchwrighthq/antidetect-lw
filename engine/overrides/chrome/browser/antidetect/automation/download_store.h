#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_DOWNLOAD_STORE_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_DOWNLOAD_STORE_H_

#include <cstdint>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "base/containers/circular_deque.h"
#include "base/files/file_path.h"
#include "base/files/scoped_temp_dir.h"
#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/scoped_observation.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "base/values.h"
#include "components/download/public/common/download_item.h"
#include "content/public/browser/download_manager.h"

namespace content {
class DownloadManagerDelegate;
}

class Profile;

namespace antidetect {

class AntidetectDownloadDelegate;

// DOWNLOAD_LIMITS of contracts/src/engineDownloads.ts.
inline constexpr size_t kDownloadKiB = 1024;
inline constexpr size_t kDownloadMiB = 1024 * kDownloadKiB;
inline constexpr size_t kDownloadBytesDefault = 64 * kDownloadMiB;
inline constexpr size_t kDownloadBytesMax = 256 * kDownloadMiB;
inline constexpr size_t kDownloadChunkMax = 4 * kDownloadMiB;
inline constexpr size_t kDownloadRing = 200;
inline constexpr size_t kDownloadReadLimit = 500;

// The answer of one engine method from the store: a result, or an error code
// with its message. It mirrors CaptureReply of capture_params.h.
struct DownloadReply {
  DownloadReply();
  DownloadReply(DownloadReply&&);
  DownloadReply& operator=(DownloadReply&&);
  ~DownloadReply();

  static DownloadReply Result(base::Value value);
  static DownloadReply Error(std::string code, std::string message);

  std::string code;
  std::string message;
  base::Value value;
};

// SetDownloadPolicyParams, with the defaults filled in and the maximum applied.
// "memory" holds the bytes, "save" writes a file, "default" keeps the stock
// behavior with no record.
struct DownloadPolicySpec {
  DownloadPolicySpec();
  DownloadPolicySpec(const DownloadPolicySpec&);
  DownloadPolicySpec& operator=(const DownloadPolicySpec&);
  ~DownloadPolicySpec();

  std::string policy = "default";
  base::FilePath folder;
  std::string filename;
  bool overwrite = false;
  size_t max_download_bytes = kDownloadBytesDefault;
  bool accept_danger = true;
};

// One download the store tracks. It becomes a DownloadRecord of
// contracts/src/engineDownloads.ts through ToJson.
struct DownloadRecord {
  DownloadRecord();
  DownloadRecord(const DownloadRecord&) = delete;
  DownloadRecord& operator=(const DownloadRecord&) = delete;
  ~DownloadRecord();

  std::string download_id;
  uint64_t seq = 0;
  std::string url;
  std::string suggested_filename;
  std::string mime_type;
  std::optional<int64_t> total_bytes;
  int64_t received_bytes = 0;
  std::string state = "started";
  std::optional<std::string> proxy_rule;
  std::optional<std::string> saved_path;
  std::optional<std::string> danger;
  double started_at = 0;
  std::optional<double> ended_at;

  // The policy that applies to this download, resolved when it started.
  DownloadPolicySpec policy;
  // The bytes held under "memory", read from the item file as it grows.
  std::string body;
  // The path the bytes are read from, under "memory" and "save" alike.
  base::FilePath read_path;
  bool finished() const {
    return state == "complete" || state == "interrupted" || state == "canceled";
  }
  base::DictValue ToJson() const;
};

// The arm of a waitForDownload: the first download that starts after it and
// whose final URL matches `url` binds, and the reply comes at complete or at
// wait_ms. It mirrors the ResponseWait of network_capture.h.
struct DownloadWait {
  DownloadWait();
  ~DownloadWait();

  std::optional<int32_t> tab;
  std::string url;
  uint64_t since = 0;
  // The record that matched, empty while none did.
  std::string download_id;
  base::OnceCallback<void(DownloadReply)> reply;
  base::OneShotTimer timer;
};

// The download records, bodies and policies of one engine process, on the UI
// thread. The browser routes a download to its download manager, not to a
// renderer, so the network capture skips it and this store keeps its own
// records. The engine methods reach it through download_hub.h.
//
// A policy arms the subsystem for the session or for one tab. Under "memory"
// and "save" the store installs an AntidetectDownloadDelegate on the profile's
// download manager, which forces the target path and auto-accepts a dangerous
// download unless acceptDanger is false. Under "default" the download keeps the
// stock behavior and no record. The ring holds the last 200 downloads.
class DownloadStore : public content::DownloadManager::Observer,
                      public download::DownloadItem::Observer {
 public:
  DownloadStore();
  DownloadStore(const DownloadStore&) = delete;
  DownloadStore& operator=(const DownloadStore&) = delete;
  ~DownloadStore() override;

  // Engine methods. `tab` is the tab key of tab_target.h, or nullopt for the
  // session scope.
  DownloadReply SetPolicy(std::optional<int32_t> tab,
                          DownloadPolicySpec spec,
                          Profile* profile);
  DownloadReply ClearPolicy(std::optional<int32_t> tab);
  DownloadReply Start(int32_t tab, const std::string& url, Profile* profile);
  DownloadReply Read(int32_t tab, double since, size_t limit);
  DownloadReply ReadBody(int32_t tab,
                         const std::string& download_id,
                         size_t offset,
                         size_t length);
  void ArmWait(int32_t tab,
               std::string url,
               uint64_t since,
               base::TimeDelta wait_for,
               base::OnceCallback<void(DownloadReply)> reply);
  DownloadReply Cancel(int32_t tab, const std::string& download_id);

  // The agent session ended: every record, body, wait and policy goes, and the
  // delegate steps back from the download manager.
  void Reset();
  // A tab closed: its policy and its waits go. Its records stay in the ring.
  void ForgetTab(int32_t tab);

  // content::DownloadManager::Observer.
  void OnDownloadCreated(content::DownloadManager* manager,
                         download::DownloadItem* item) override;
  void ManagerGoingDown(content::DownloadManager* manager) override;

  // download::DownloadItem::Observer.
  void OnDownloadUpdated(download::DownloadItem* item) override;
  void OnDownloadDestroyed(download::DownloadItem* item) override;

  // The effective policy of a download that `tab` started: the tab policy, else
  // the session policy. The delegate reads it to set the target and the danger.
  const DownloadPolicySpec* PolicyForTab(std::optional<int32_t> tab) const;

  // For AntidetectDownloadDelegate: the forced target of `item` under the armed
  // policy. It gives the save path and name under "save", or the managed temp
  // file the store reads under "memory". `accept_danger` comes from the policy.
  // `path_refused` is true when a "save" folder fails the path guard, so the
  // delegate interrupts the download before any byte is written.
  base::FilePath TargetForItem(download::DownloadItem* item,
                               bool* accept_danger,
                               bool* path_refused);

 private:
  // Attaches the manager observer to the profile once.
  void EnsureInstalled(Profile* profile);
  // Puts the automation delegate on the manager, and the stock one back, while
  // a "memory" or "save" policy is armed.
  void InstallDelegate();
  void RestoreDelegate();
  bool AnyHoldingPolicy() const;
  DownloadRecord* Find(const std::string& download_id);
  // A new seq for a record, and a check of the waits that it may settle.
  void Changed(DownloadRecord* record);
  void SettleWaits(const DownloadRecord& record);
  void OnWaitTimeout(const std::string& wait_id);
  void DropWait(const std::string& wait_id);
  void PushRing(const std::string& download_id);

  // A startDownload the manager has not turned into an item yet. The next
  // created download with this URL takes the id the method returned.
  struct PendingStart {
    std::string download_id;
    std::string url;
    int32_t tab = 0;
  };

  uint64_t seq_ = 0;
  uint64_t next_id_ = 0;
  uint64_t next_wait_ = 0;
  // The highest seq of a record that left the ring.
  uint64_t dropped_seq_ = 0;
  std::vector<PendingStart> pending_starts_;
  // The temp folder a "memory" download writes into while the store reads it.
  base::ScopedTempDir temp_dir_;
  std::optional<DownloadPolicySpec> session_policy_;
  std::map<int32_t, DownloadPolicySpec> tab_policies_;
  std::map<std::string, std::unique_ptr<DownloadRecord>> records_;
  base::circular_deque<std::string> ring_;
  // The record of a live item, by the item pointer.
  std::map<download::DownloadItem*, std::string> item_ids_;
  std::map<std::string, std::unique_ptr<DownloadWait>> waits_;
  raw_ptr<content::DownloadManager> manager_ = nullptr;
  // The automation delegate while a holding policy is armed, and the stock
  // delegate it replaced.
  std::unique_ptr<AntidetectDownloadDelegate> delegate_;
  raw_ptr<content::DownloadManagerDelegate> stock_delegate_ = nullptr;
  base::ScopedObservation<content::DownloadManager,
                          content::DownloadManager::Observer>
      manager_observation_{this};
  base::WeakPtrFactory<DownloadStore> weak_factory_{this};
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_DOWNLOAD_STORE_H_
