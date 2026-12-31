#include "content/public/browser/antidetect_automation.h"

#include <algorithm>
#include <utility>

#include "base/functional/bind.h"
#include "base/task/bind_post_task.h"
#include "base/time/time.h"
#include "build/build_config.h"
#include "cc/trees/render_frame_metadata.h"
#include "content/browser/antidetect/mobile_emulation.h"
#include "content/browser/renderer_host/render_frame_host_impl.h"
#include "content/browser/renderer_host/render_frame_metadata_provider_impl.h"
#include "content/browser/renderer_host/render_widget_host_impl.h"
#include "content/common/frame.mojom.h"
#include "content/public/browser/host_zoom_map.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/web_contents.h"
#include "mojo/public/cpp/bindings/callback_helpers.h"
#include "third_party/blink/public/common/page/page_zoom.h"
#include "third_party/blink/public/mojom/frame/frame.mojom.h"
#include "ui/accessibility/ax_mode.h"

namespace content {

namespace {

// A page with more nodes than this gets a partial tree, as with the stock
// snapshot callers.
constexpr size_t kMaxSnapshotNodes = 50000;
constexpr base::TimeDelta kSnapshotTimeout = base::Seconds(5);

}  // namespace

void AntidetectSnapshotFrame(
    RenderFrameHost* frame,
    base::OnceCallback<void(std::optional<ui::AXTreeUpdate>)> callback) {
  // RenderFrameHostImpl drops the callback when the frame is not live or the
  // renderer goes away. The wrapper then answers nullopt, on a fresh task.
  auto answer = mojo::WrapCallbackWithDefaultInvokeIfNotRun(
      base::BindPostTaskToCurrentDefault(std::move(callback)),
      std::optional<ui::AXTreeUpdate>());
  auto* frame_impl = static_cast<RenderFrameHostImpl*>(frame);
  if (!frame_impl || !frame_impl->IsRenderFrameLive()) {
    return;
  }
  ui::AXMode mode = ui::kAXModeComplete;
  mode.set_mode(ui::AXMode::kInlineTextBoxes, false);
  auto params = mojom::SnapshotAccessibilityTreeParams::New();
  params->ax_mode = mode.flags();
  params->max_nodes = kMaxSnapshotNodes;
  params->timeout = kSnapshotTimeout;
  frame_impl->RequestAXTreeSnapshot(
      base::BindOnce(
          [](base::OnceCallback<void(std::optional<ui::AXTreeUpdate>)> done,
             ui::AXTreeUpdate& update) { std::move(done).Run(std::move(update)); },
          std::move(answer)),
      std::move(params));
}

void AntidetectRunScript(
    RenderFrameHost* frame,
    const std::u16string& script,
    int32_t world_id,
    base::OnceCallback<void(AntidetectScriptResult)> callback) {
  AntidetectScriptResult gone;
  gone.error = "the frame went away before the script answered";
  auto answer = mojo::WrapCallbackWithDefaultInvokeIfNotRun(
      base::BindPostTaskToCurrentDefault(std::move(callback)), std::move(gone));
  auto* frame_impl = static_cast<RenderFrameHostImpl*>(frame);
  if (!frame_impl || !frame_impl->IsRenderFrameLive()) {
    return;
  }
  frame_impl->ExecuteJavaScriptForTests(  // IN-TEST
      script, /*has_user_gesture=*/false, /*resolve_promises=*/true,
      /*honor_js_content_settings=*/false, world_id,
      base::BindOnce(
          [](base::OnceCallback<void(AntidetectScriptResult)> done,
             blink::mojom::JavaScriptExecutionResultType type,
             base::Value value) {
            AntidetectScriptResult result;
            result.ok =
                type == blink::mojom::JavaScriptExecutionResultType::kSuccess;
            if (result.ok) {
              result.value = std::move(value);
            } else if (value.is_string()) {
              result.error = value.GetString();
            } else {
              result.error = "the script threw";
            }
            std::move(done).Run(std::move(result));
          },
          std::move(answer)));
}

AntidetectViewportScale AntidetectViewportScales(WebContents* web_contents) {
  RenderWidgetHostView* view = web_contents->GetRenderWidgetHostView();
  const float page_zoom = static_cast<float>(
      blink::ZoomLevelToZoomFactor(HostZoomMap::GetZoomLevel(web_contents)));
  float page_scale = 1;
  auto* widget = static_cast<RenderWidgetHostImpl*>(
      web_contents->GetPrimaryMainFrame()->GetRenderWidgetHost());
  if (widget && widget->render_frame_metadata_provider()) {
    page_scale = widget->render_frame_metadata_provider()
                     ->LastRenderFrameMetadata()
                     .page_scale_factor;
  }
  const float device_scale = view ? view->GetDeviceScaleFactor() : 1;
  AntidetectViewportScale scale;
  scale.ax_per_css = device_scale * page_zoom * page_scale;
  scale.dip_per_css = page_zoom * page_scale;
  if (const antidetect::MobileProfile* mobile = antidetect::GetMobileProfile()) {
    // The same fit as MobileEmulationController::FitScale.
    float fit = 1;
    const gfx::Size real = view ? view->GetViewBounds().size() : gfx::Size();
    if (!real.IsEmpty()) {
      fit = std::clamp(
          std::min(static_cast<float>(real.width()) /
                       mobile->viewport_size.width(),
                   static_cast<float>(real.height()) /
                       mobile->viewport_size.height()),
          0.1f, 10.0f);
    }
    scale.dip_per_css *= fit;
  }
  scale.child_view_dip_per_css = scale.dip_per_css;
  scale.dip_per_css *= antidetect::DesktopPageScale(web_contents);
#if BUILDFLAG(IS_ANDROID) || BUILDFLAG(IS_MAC)
  // Blink puts the page scale into the root bounds only on the other
  // platforms (AXShouldIncludePageScaleFactorInRoot).
  scale.ax_per_css /= page_scale;
#endif
  return scale;
}

}  // namespace content
