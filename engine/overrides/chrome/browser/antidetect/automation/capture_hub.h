#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_CAPTURE_HUB_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_CAPTURE_HUB_H_

#include <cstdint>
#include <optional>

#include "base/threading/sequence_bound.h"
#include "content/public/browser/content_browser_client.h"

namespace content {
class RenderFrameHost;
}

namespace network {
class URLLoaderFactoryBuilder;
}

namespace antidetect {

class NetworkCapture;

// The NetworkCapture of the browser process, on its own USER_BLOCKING
// thread-pool sequence. Call it on the UI thread.
base::SequenceBound<NetworkCapture>& NetworkCaptureOnSequence();

// From ChromeContentBrowserClient::WillCreateURLLoaderFactory: with
// --antidetect-ipc-socket, appends a CaptureFactory to the chain of every
// factory a capture source uses (browser-client spec D1). The proxy goes in
// when the factory is made, since a service worker never takes a new one.
void MaybeProxyURLLoaderFactory(
    content::RenderFrameHost* frame,
    content::ContentBrowserClient::URLLoaderFactoryType type,
    std::optional<int64_t> navigation_id,
    network::URLLoaderFactoryBuilder& factory_builder);

// Sends the adx- wire headers of content to the capture (D2).
void InstallWireHeadersHook();

// Ends the capture and every response wait: close, or the client left.
void ResetNetworkCapture();

// Ends the capture and the response waits of a closed tab (tab_target.h).
void ForgetNetworkCapture(int32_t tab);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_CAPTURE_HUB_H_
