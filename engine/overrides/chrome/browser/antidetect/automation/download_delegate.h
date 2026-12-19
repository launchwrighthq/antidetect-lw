#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_DOWNLOAD_DELEGATE_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_DOWNLOAD_DELEGATE_H_

#include "base/files/file_path.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "content/public/browser/download_manager_delegate.h"

namespace download {
class DownloadItem;
}

namespace antidetect {

class DownloadStore;

// The download delegate while a "memory" or "save" policy is armed. It takes
// the place of the stock ChromeDownloadManagerDelegate on the profile's
// download manager, so a download runs with no shelf, no prompt and a target
// the policy sets. The store restores the stock delegate on ClearPolicy and on
// Reset.
//
// DetermineDownloadTarget forces the file path: the save folder and name under
// "save", or the managed temp file the store reads under "memory". A dangerous
// download is accepted and the record carries the reason, unless acceptDanger
// is false, when the target reports download_dangerous and nothing is written.
// GetNextId forwards to the stock delegate so the ids stay unique. Every other
// call keeps the base default, which proceeds with no person in the loop.
class AntidetectDownloadDelegate : public content::DownloadManagerDelegate {
 public:
  AntidetectDownloadDelegate(DownloadStore* store,
                             content::DownloadManagerDelegate* stock);
  AntidetectDownloadDelegate(const AntidetectDownloadDelegate&) = delete;
  AntidetectDownloadDelegate& operator=(const AntidetectDownloadDelegate&) =
      delete;
  ~AntidetectDownloadDelegate() override;

  content::DownloadManagerDelegate* stock() { return stock_; }

  // content::DownloadManagerDelegate.
  void GetNextId(content::DownloadIdCallback callback) override;
  bool DetermineDownloadTarget(
      download::DownloadItem* item,
      download::DownloadTargetCallback* callback) override;
  bool ShouldCompleteDownload(download::DownloadItem* item,
                              base::OnceClosure complete_callback) override;
  bool ShouldOpenDownload(
      download::DownloadItem* item,
      content::DownloadOpenDelayedCallback callback) override;

 private:
  raw_ptr<DownloadStore> store_;
  // The delegate the manager held before the policy armed. GetNextId forwards
  // to it, and the store puts it back when the policy clears.
  raw_ptr<content::DownloadManagerDelegate> stock_;
  base::WeakPtrFactory<AntidetectDownloadDelegate> weak_factory_{this};
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_DOWNLOAD_DELEGATE_H_
