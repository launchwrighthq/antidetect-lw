#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_DOWNLOAD_HUB_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_DOWNLOAD_HUB_H_

#include <cstdint>

namespace antidetect {

class DownloadStore;

// The DownloadStore of the engine process, on the UI thread. The download
// methods and the lifetime hooks reach the store through here, the way the
// network capture methods reach NetworkCapture through capture_hub.h. The
// store attaches to the profile's download manager the first time a policy or
// a startDownload needs it.
DownloadStore& DownloadStoreInstance();

// Ends every record, body, wait and policy: close, or the client left.
void ResetDownloads();

// Drops the policy and the waits of a closed tab (tab_target.h key).
void ForgetDownloads(int32_t tab);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_DOWNLOAD_HUB_H_
