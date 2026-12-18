#include "chrome/browser/antidetect/automation/capture_factory.h"

#include <utility>

#include "base/functional/bind.h"
#include "chrome/browser/antidetect/automation/network_capture.h"
#include "services/network/public/cpp/resource_request.h"

namespace antidetect {

CaptureFactory::CaptureFactory(
    NetworkCapture* capture,
    CaptureOrigin origin,
    mojo::PendingReceiver<network::mojom::URLLoaderFactory> receiver,
    mojo::PendingRemote<network::mojom::URLLoaderFactory> target)
    : capture_(capture),
      origin_(std::move(origin)),
      target_(std::move(target)) {
  receivers_.Add(this, std::move(receiver));
  // Unretained: the receiver set and the remote belong to this factory.
  receivers_.set_disconnect_handler(base::BindRepeating(
      &CaptureFactory::OnReceiverGone, base::Unretained(this)));
  target_.set_disconnect_handler(
      base::BindOnce(&CaptureFactory::OnTargetGone, base::Unretained(this)));
}

CaptureFactory::~CaptureFactory() = default;

void CaptureFactory::CreateLoaderAndStart(
    mojo::PendingReceiver<network::mojom::URLLoader> loader,
    int32_t request_id,
    uint32_t options,
    const network::ResourceRequest& request,
    mojo::PendingRemote<network::mojom::URLLoaderClient> client,
    const net::MutableNetworkTrafficAnnotationTag& traffic_annotation) {
  if (!capture_->ShouldInterpose(origin_, request)) {
    target_->CreateLoaderAndStart(std::move(loader), request_id, options,
                                  request, std::move(client),
                                  traffic_annotation);
    return;
  }
  capture_->StartLoader(origin_, target_.get(), std::move(loader), request_id,
                        options, request, std::move(client),
                        traffic_annotation);
}

void CaptureFactory::Clone(
    mojo::PendingReceiver<network::mojom::URLLoaderFactory> receiver) {
  receivers_.Add(this, std::move(receiver));
}

void CaptureFactory::OnReceiverGone() {
  if (receivers_.empty()) {
    capture_->RemoveFactory(this);
  }
}

void CaptureFactory::OnTargetGone() {
  capture_->RemoveFactory(this);
}

}  // namespace antidetect
