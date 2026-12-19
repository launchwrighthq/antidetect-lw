#include "chrome/browser/antidetect/automation/download_hub.h"

#include "base/no_destructor.h"
#include "chrome/browser/antidetect/automation/download_store.h"

namespace antidetect {

DownloadStore& DownloadStoreInstance() {
  static base::NoDestructor<DownloadStore> store;
  return *store;
}

void ResetDownloads() {
  DownloadStoreInstance().Reset();
}

void ForgetDownloads(int32_t tab) {
  DownloadStoreInstance().ForgetTab(tab);
}

}  // namespace antidetect
