#include "content/browser/antidetect/platform_api_stubs.h"

#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "base/command_line.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "mojo/public/cpp/bindings/self_owned_receiver.h"
#include "third_party/blink/public/common/antidetect/device_config.h"
#include "url/gurl.h"

namespace content::antidetect {

namespace {

class CanceledShareService : public blink::mojom::ShareService {
 public:
  void Share(const std::string& title,
             const std::string& text,
             const GURL& url,
             std::vector<blink::mojom::SharedFilePtr> files,
             ShareCallback callback) override {
    std::move(callback).Run(blink::mojom::ShareError::CANCELED);
  }
};

class UnsupportedDigitalGoodsFactory
    : public payments::mojom::DigitalGoodsFactory {
 public:
  void CreateDigitalGoods(const std::string& payment_method,
                          CreateDigitalGoodsCallback callback) override {
    std::move(callback).Run(
        payments::mojom::CreateDigitalGoodsResponseCode::kUnsupportedContext,
        mojo::NullRemote());
  }
};

}  // namespace

bool HasDeviceConfig() {
  static const bool has_config =
      blink::antidetect::ReadDeviceConfig(
          *base::CommandLine::ForCurrentProcess())
          .has_value();
  return has_config;
}

void BindCanceledShareService(
    RenderFrameHost* render_frame_host,
    mojo::PendingReceiver<blink::mojom::ShareService> receiver) {
  mojo::MakeSelfOwnedReceiver(std::make_unique<CanceledShareService>(),
                              std::move(receiver));
}

void BindUnsupportedDigitalGoodsFactory(
    RenderFrameHost* render_frame_host,
    mojo::PendingReceiver<payments::mojom::DigitalGoodsFactory> receiver) {
  mojo::MakeSelfOwnedReceiver(std::make_unique<UnsupportedDigitalGoodsFactory>(),
                              std::move(receiver));
}

}  // namespace content::antidetect
