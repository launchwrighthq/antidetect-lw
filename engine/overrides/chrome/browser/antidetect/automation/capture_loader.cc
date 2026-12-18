#include "chrome/browser/antidetect/automation/capture_loader.h"

#include <utility>

#include "base/functional/bind.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/antidetect/automation/body_tee.h"
#include "chrome/browser/antidetect/automation/network_capture.h"
#include "net/url_request/redirect_info.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/cpp/url_loader_completion_status.h"
#include "services/network/public/mojom/early_hints.mojom.h"
#include "services/network/public/mojom/url_response_head.mojom.h"

namespace antidetect {

CaptureLoader::CaptureLoader(
    NetworkCapture* capture,
    uint64_t serial,
    mojo::PendingReceiver<network::mojom::URLLoader> page_loader,
    mojo::PendingRemote<network::mojom::URLLoaderClient> page_client)
    : capture_(capture),
      serial_(serial),
      page_loader_(this, std::move(page_loader)),
      page_client_(std::move(page_client)) {
  // Unretained: the pipes belong to this loader and close with it.
  page_loader_.set_disconnect_handler(
      base::BindOnce(&CaptureLoader::OnPageGone, base::Unretained(this)));
  page_client_.set_disconnect_handler(
      base::BindOnce(&CaptureLoader::OnPageGone, base::Unretained(this)));
}

CaptureLoader::~CaptureLoader() = default;

void CaptureLoader::Start(
    network::mojom::URLLoaderFactory* target,
    int32_t request_id,
    uint32_t options,
    const network::ResourceRequest& request,
    const net::MutableNetworkTrafficAnnotationTag& traffic_annotation) {
  target->CreateLoaderAndStart(network_loader_.BindNewPipeAndPassReceiver(),
                               request_id, options, request,
                               network_client_.BindNewPipeAndPassRemote(),
                               traffic_annotation);
  network_client_.set_disconnect_handler(
      base::BindOnce(&CaptureLoader::OnNetworkGone, base::Unretained(this)));
}

void CaptureLoader::FollowRedirect(
    network::HttpRequestHeadersUpdateParams headers_update_params,
    const std::optional<GURL>& new_url) {
  capture_->OnFollowRedirect(serial_, headers_update_params.removed_headers,
                             headers_update_params.modified_headers,
                             headers_update_params.modified_cors_exempt_headers,
                             new_url);
  network_loader_->FollowRedirect(std::move(headers_update_params), new_url);
}

void CaptureLoader::SetPriority(net::RequestPriority priority,
                                int32_t intra_priority_value) {
  network_loader_->SetPriority(priority, intra_priority_value);
}

void CaptureLoader::OnReceiveEarlyHints(
    network::mojom::EarlyHintsPtr early_hints) {
  page_client_->OnReceiveEarlyHints(std::move(early_hints));
}

void CaptureLoader::OnReceiveResponse(
    network::mojom::URLResponseHeadPtr head,
    mojo::ScopedDataPipeConsumerHandle body,
    std::optional<mojo_base::BigBuffer> cached_metadata) {
  const size_t cap = capture_->OnResponse(serial_, *head);
  if (cap > 0 && !body) {
    capture_->OnBodyEnd(serial_, BodyEnd::kDrained);
  } else if (cap > 0) {
    mojo::ScopedDataPipeProducerHandle producer;
    mojo::ScopedDataPipeConsumerHandle page_body =
        BodyTee::CreatePagePipe(&producer);
    if (page_body) {
      tee_ = std::make_unique<BodyTee>(
          std::move(body), std::move(producer),
          base::BindRepeating(&CaptureLoader::OnBodyChunk,
                              base::Unretained(this)),
          base::BindOnce(&CaptureLoader::OnBodyDone, base::Unretained(this)));
      body = std::move(page_body);
    } else {
      capture_->OnBodyEnd(serial_, BodyEnd::kSkipped);
    }
  }
  page_client_->OnReceiveResponse(std::move(head), std::move(body),
                                  std::move(cached_metadata));
}

void CaptureLoader::OnReceiveRedirect(const net::RedirectInfo& redirect_info,
                                      network::mojom::URLResponseHeadPtr head) {
  capture_->OnRedirect(serial_, redirect_info, *head);
  page_client_->OnReceiveRedirect(redirect_info, std::move(head));
}

void CaptureLoader::OnUploadProgress(int64_t current_position,
                                     int64_t total_size,
                                     OnUploadProgressCallback callback) {
  page_client_->OnUploadProgress(current_position, total_size,
                                 std::move(callback));
}

void CaptureLoader::OnTransferSizeUpdated(int32_t transfer_size_diff) {
  page_client_->OnTransferSizeUpdated(transfer_size_diff);
}

// The page gets OnComplete at once, as from the network service, while the
// tee may still write the end of the body.
void CaptureLoader::OnComplete(
    const network::URLLoaderCompletionStatus& status) {
  capture_->OnComplete(serial_, status.error_code);
  page_client_->OnComplete(status);
  completed_ = true;
  MaybeEnd();
}

bool CaptureLoader::OnBodyChunk(base::span<const uint8_t> chunk) {
  return capture_->OnBodyChunk(serial_, chunk);
}

void CaptureLoader::OnBodyDone(bool drained) {
  capture_->OnBodyEnd(serial_,
                      drained ? BodyEnd::kDrained : BodyEnd::kPageClosed);
  // The tee runs this from its own watcher, so it goes after the call.
  base::SequencedTaskRunner::GetCurrentDefault()->DeleteSoon(FROM_HERE,
                                                             std::move(tee_));
  MaybeEnd();
}

// After OnComplete the page may drop its loader pipe and still read the
// body, so a running tee goes on.
void CaptureLoader::OnPageGone() {
  if (completed_ && tee_) {
    return;
  }
  End();
}

void CaptureLoader::OnNetworkGone() {
  if (!completed_) {
    End();
  }
}

void CaptureLoader::MaybeEnd() {
  if (completed_ && !tee_) {
    End();
  }
}

void CaptureLoader::End() {
  if (ended_) {
    return;
  }
  ended_ = true;
  capture_->OnLoaderGone(serial_);
}

}  // namespace antidetect
