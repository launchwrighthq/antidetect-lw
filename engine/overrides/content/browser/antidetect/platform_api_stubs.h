// Browser services for the platform APIs that a device config exposes on a
// host OS whose Chrome has no backend for them, or whose backend would show
// the host OS (blink/common/antidetect/platform_apis.h). A renderer that asks for an interface with no binder is
// killed, and a dropped pipe leaves the promise pending, so each stub answers
// with the common outcome on the claimed OS.

#ifndef CONTENT_BROWSER_ANTIDETECT_PLATFORM_API_STUBS_H_
#define CONTENT_BROWSER_ANTIDETECT_PLATFORM_API_STUBS_H_

#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "third_party/blink/public/mojom/digital_goods/digital_goods.mojom.h"
#include "third_party/blink/public/mojom/webshare/webshare.mojom.h"

namespace content {
class RenderFrameHost;
}  // namespace content

namespace content::antidetect {

// True when the browser runs with a device config that decodes, the same test
// the renderer uses to apply the claimed platform APIs.
bool HasDeviceConfig();

// navigator.share() under a device config: every share ends as if the user
// closed the sheet, an AbortError "Share canceled". A host share sheet would
// show the host OS, and Linux has none.
void BindCanceledShareService(
    RenderFrameHost* render_frame_host,
    mojo::PendingReceiver<blink::mojom::ShareService> receiver);

// getDigitalGoodsService() outside an Android Trusted Web Activity: Chrome
// Android rejects it with an OperationError "unsupported context".
void BindUnsupportedDigitalGoodsFactory(
    RenderFrameHost* render_frame_host,
    mojo::PendingReceiver<payments::mojom::DigitalGoodsFactory> receiver);

}  // namespace content::antidetect

#endif  // CONTENT_BROWSER_ANTIDETECT_PLATFORM_API_STUBS_H_
