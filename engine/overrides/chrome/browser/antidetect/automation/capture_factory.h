#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_CAPTURE_FACTORY_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_CAPTURE_FACTORY_H_

#include <cstdint>

#include "base/memory/raw_ptr.h"
#include "chrome/browser/antidetect/automation/capture_record.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "mojo/public/cpp/bindings/receiver_set.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "services/network/public/mojom/url_loader_factory.mojom.h"

namespace antidetect {

class NetworkCapture;

// The URLLoaderFactory proxy of browser-client spec D1. The browser puts one
// into each factory chain when the factory is made. With nothing armed it
// hands the page's loader and client pipes to the next factory as they are,
// so the request runs from the page to the network with no hop. While a
// capture or a response wait is armed it gives the request to a
// CaptureLoader.
class CaptureFactory : public network::mojom::URLLoaderFactory {
 public:
  CaptureFactory(
      NetworkCapture* capture,
      CaptureOrigin origin,
      mojo::PendingReceiver<network::mojom::URLLoaderFactory> receiver,
      mojo::PendingRemote<network::mojom::URLLoaderFactory> target);
  CaptureFactory(const CaptureFactory&) = delete;
  CaptureFactory& operator=(const CaptureFactory&) = delete;
  ~CaptureFactory() override;

  // network::mojom::URLLoaderFactory:
  void CreateLoaderAndStart(
      mojo::PendingReceiver<network::mojom::URLLoader> loader,
      int32_t request_id,
      uint32_t options,
      const network::ResourceRequest& request,
      mojo::PendingRemote<network::mojom::URLLoaderClient> client,
      const net::MutableNetworkTrafficAnnotationTag& traffic_annotation)
      override;
  void Clone(mojo::PendingReceiver<network::mojom::URLLoaderFactory> receiver)
      override;

 private:
  void OnReceiverGone();
  void OnTargetGone();

  const raw_ptr<NetworkCapture> capture_;
  const CaptureOrigin origin_;
  mojo::ReceiverSet<network::mojom::URLLoaderFactory> receivers_;
  mojo::Remote<network::mojom::URLLoaderFactory> target_;
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_CAPTURE_FACTORY_H_
