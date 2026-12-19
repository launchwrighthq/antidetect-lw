#include "chrome/browser/antidetect/automation/download_delegate.h"

#include <utility>

#include "base/files/file_path.h"
#include "base/functional/callback.h"
#include "chrome/browser/antidetect/automation/download_store.h"
#include "components/download/public/common/download_danger_type.h"
#include "components/download/public/common/download_interrupt_reasons.h"
#include "components/download/public/common/download_item.h"
#include "components/download/public/common/download_target_info.h"

namespace antidetect {

AntidetectDownloadDelegate::AntidetectDownloadDelegate(
    DownloadStore* store,
    content::DownloadManagerDelegate* stock)
    : store_(store), stock_(stock) {}

AntidetectDownloadDelegate::~AntidetectDownloadDelegate() = default;

void AntidetectDownloadDelegate::GetNextId(
    content::DownloadIdCallback callback) {
  // The ids stay unique across the stock delegate and this one.
  if (stock_) {
    stock_->GetNextId(std::move(callback));
    return;
  }
  std::move(callback).Run(download::DownloadItem::kInvalidId + 1);
}

bool AntidetectDownloadDelegate::DetermineDownloadTarget(
    download::DownloadItem* item,
    download::DownloadTargetCallback* callback) {
  bool accept_danger = true;
  bool path_refused = false;
  const base::FilePath target =
      store_->TargetForItem(item, &accept_danger, &path_refused);

  download::DownloadTargetInfo info;
  info.target_path = target;
  info.intermediate_path = target;
  info.target_disposition =
      download::DownloadItem::TARGET_DISPOSITION_OVERWRITE;
  info.danger_type = item->GetDangerType();
  info.mime_type = item->GetMimeType();

  if (path_refused) {
    // A save folder outside the allowed root: interrupt before any write.
    info.interrupt_reason =
        download::DOWNLOAD_INTERRUPT_REASON_FILE_ACCESS_DENIED;
  } else if (item->IsDangerous() && !accept_danger) {
    // No person is at the automation path, so the policy decides. acceptDanger
    // false stops a flagged download with nothing held or written.
    info.interrupt_reason =
        download::DOWNLOAD_INTERRUPT_REASON_FILE_BLOCKED;
  } else {
    // Accept a flagged download: the record carries the reason on `danger`.
    info.danger_type = download::DOWNLOAD_DANGER_TYPE_USER_VALIDATED;
    info.interrupt_reason = download::DOWNLOAD_INTERRUPT_REASON_NONE;
  }
  std::move(*callback).Run(std::move(info));
  return true;
}

bool AntidetectDownloadDelegate::ShouldCompleteDownload(
    download::DownloadItem* item,
    base::OnceClosure complete_callback) {
  // No deferral: an automation download completes as soon as its bytes arrive.
  return true;
}

bool AntidetectDownloadDelegate::ShouldOpenDownload(
    download::DownloadItem* item,
    content::DownloadOpenDelayedCallback callback) {
  // Never open a file for the person; the client reads the bytes instead.
  return false;
}

}  // namespace antidetect
