#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_CAPTURE_LOADER_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_CAPTURE_LOADER_H_

#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "base/containers/span.h"
#include "base/memory/raw_ptr.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "services/network/public/cpp/http_request_headers_update_params.h"
#include "services/network/public/mojom/url_loader.mojom.h"
#include "services/network/public/mojom/url_loader_factory.mojom.h"

namespace antidetect {

class BodyTee;
class NetworkCapture;

// One interposed request (browser-client spec 2.2). It sits between the
// page's loader pipes and the network's, passes every call on unchanged, and
// reports the request, the response and a teed body to the capture. The
// capture owns it, on the capture sequence.
class CaptureLoader : public network::mojom::URLLoader,
                      public network::mojom::URLLoaderClient {
 public:
  CaptureLoader(NetworkCapture* capture,
                uint64_t serial,
                mojo::PendingReceiver<network::mojom::URLLoader> page_loader,
                mojo::PendingRemote<network::mojom::URLLoaderClient> page_client);
  CaptureLoader(const CaptureLoader&) = delete;
  CaptureLoader& operator=(const CaptureLoader&) = delete;
  ~CaptureLoader() override;

  void Start(network::mojom::URLLoaderFactory* target,
             int32_t request_id,
             uint32_t options,
             const network::ResourceRequest& request,
             const net::MutableNetworkTrafficAnnotationTag& traffic_annotation);

  // network::mojom::URLLoader:
  void FollowRedirect(
      network::HttpRequestHeadersUpdateParams headers_update_params,
      const std::optional<GURL>& new_url) override;
  void SetPriority(net::RequestPriority priority,
                   int32_t intra_priority_value) override;

  // network::mojom::URLLoaderClient:
  void OnReceiveEarlyHints(network::mojom::EarlyHintsPtr early_hints) override;
  void OnReceiveResponse(
      network::mojom::URLResponseHeadPtr head,
      mojo::ScopedDataPipeConsumerHandle body,
      std::optional<mojo_base::BigBuffer> cached_metadata) override;
  void OnReceiveRedirect(const net::RedirectInfo& redirect_info,
                         network::mojom::URLResponseHeadPtr head) override;
  void OnUploadProgress(int64_t current_position,
                        int64_t total_size,
                        OnUploadProgressCallback callback) override;
  void OnTransferSizeUpdated(int32_t transfer_size_diff) override;
  void OnComplete(const network::URLLoaderCompletionStatus& status) override;

 private:
  bool OnBodyChunk(base::span<const uint8_t> chunk);
  void OnBodyDone(bool drained);
  void OnPageGone();
  void OnNetworkGone();
  // Ends the loader once the network completed and the tee ran out.
  void MaybeEnd();
  void End();

  const raw_ptr<NetworkCapture> capture_;
  const uint64_t serial_;
  mojo::Receiver<network::mojom::URLLoader> page_loader_;
  mojo::Remote<network::mojom::URLLoaderClient> page_client_;
  mojo::Remote<network::mojom::URLLoader> network_loader_;
  mojo::Receiver<network::mojom::URLLoaderClient> network_client_{this};
  std::unique_ptr<BodyTee> tee_;
  bool completed_ = false;
  bool ended_ = false;
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_CAPTURE_LOADER_H_
