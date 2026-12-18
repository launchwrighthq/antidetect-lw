#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/base64.h"
#include "base/command_line.h"
#include "base/functional/bind.h"
#include "base/memory/weak_ptr.h"
#include "base/strings/string_number_conversions.h"
#include "base/task/bind_post_task.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "chrome/browser/antidetect/automation/automation_methods.h"
#include "chrome/browser/antidetect/automation/automation_target.h"
#include "chrome/browser/antidetect/automation/ax_snapshot.h"
#include "chrome/browser/antidetect/automation/frame_layout.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "chrome/browser/antidetect/automation/window_draw_lock.h"
#include "components/viz/common/frame_sinks/copy_output_result.h"
#include "content/public/browser/antidetect_automation.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/web_contents.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "ui/gfx/codec/png_codec.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/geometry/rect_conversions.h"
#include "ui/gfx/geometry/skia_conversions.h"

namespace antidetect {

namespace {

// Encodes `bitmap`, cut to `crop` when it has one. `pixels_per_css` maps
// viewport CSS pixels to bitmap pixels.
void ReplyWithPng(AutomationResponder responder,
                  std::optional<gfx::RectF> crop,
                  float pixels_per_css,
                  const SkBitmap& bitmap) {
  if (bitmap.drawsNothing()) {
    responder.Fail(kInternal, "the viewport copy failed; is the window shown?");
    return;
  }
  SkBitmap image = bitmap;
  if (crop) {
    gfx::Rect pixels =
        gfx::ToEnclosingRect(gfx::ScaleRect(*crop, pixels_per_css));
    pixels.Intersect(gfx::Rect(bitmap.width(), bitmap.height()));
    if (pixels.IsEmpty() ||
        !bitmap.extractSubset(&image, gfx::RectToSkIRect(pixels))) {
      responder.Fail(kNoSuchRef, "the element has no visible box");
      return;
    }
  }
  std::optional<std::vector<uint8_t>> png =
      gfx::PNGCodec::EncodeBGRASkBitmap(image, /*discard_transparency=*/true);
  if (!png) {
    responder.Fail(kInternal, "the PNG encoder failed");
    return;
  }
  responder.Reply(base::Value(base::DictValue()
                                  .Set("format", "png")
                                  .Set("width", image.width())
                                  .Set("height", image.height())
                                  .Set("dataBase64", base::Base64Encode(*png))));
}

// One viewport copy of frameless-windows spec 2.3 (D2, D3). It keeps the
// window drawing until it answers, and it answers with the image or, after
// kCopyLimit, with no_frame. It owns itself and goes with its answer, so a
// copy that arrives after the limit finds no object and is dropped.
class ViewportCopy {
 public:
  static void Start(content::WebContents* tab,
                    content::RenderWidgetHostView* view,
                    AutomationResponder responder,
                    std::optional<gfx::RectF> crop) {
    // The copy holds the whole view in device pixels.
    const float pixels_per_css =
        content::AntidetectViewportScales(tab).dip_per_css *
        view->GetDeviceScaleFactor();
    (new ViewportCopy(tab, std::move(responder), crop, pixels_per_css))
        ->Run(view);
  }

 private:
  ViewportCopy(content::WebContents* tab,
               AutomationResponder responder,
               std::optional<gfx::RectF> crop,
               float pixels_per_css)
      : draw_lock_(tab),
        responder_(std::move(responder)),
        crop_(crop),
        pixels_per_css_(pixels_per_css) {}

  void Run(content::RenderWidgetHostView* view) {
    limit_.Start(FROM_HERE, kCopyLimit,
                 base::BindOnce(&ViewportCopy::OnNoFrame,
                                base::Unretained(this)));
    if (TakeTestCopyDrop()) {
      return;
    }
    // The copy can answer on another sequence; the responder lives on this
    // one.
    view->CopyFromSurface(
        gfx::Rect(), gfx::Size(), base::TimeDelta(),
        base::BindPostTaskToCurrentDefault(base::BindOnce(
            &ViewportCopy::OnCopied, weak_factory_.GetWeakPtr())));
  }

  void OnCopied(const content::CopyFromSurfaceResult& result) {
    ReplyWithPng(std::move(responder_), crop_, pixels_per_css_,
                 result.value_or(viz::CopyOutputBitmapWithMetadata()).bitmap);
    delete this;
  }

  void OnNoFrame() {
    responder_.Fail(kNoFrame,
                    "the window drew no frame in 5 s; is it minimized or on "
                    "a sleeping display?");
    delete this;
  }

  // True for the first copies of the process, as many as the test-only
  // switch --antidetect-test-drop-screenshot-copies names. Such a copy never
  // starts, so its call ends with no_frame.
  static bool TakeTestCopyDrop() {
    static int left = [] {
      int count = 0;
      return base::StringToInt(
                 base::CommandLine::ForCurrentProcess()->GetSwitchValueASCII(
                     kTestDropSwitch),
                 &count)
                 ? count
                 : 0;
    }();
    if (left <= 0) {
      return false;
    }
    --left;
    return true;
  }

  static constexpr base::TimeDelta kCopyLimit = base::Seconds(5);
  static constexpr char kTestDropSwitch[] =
      "antidetect-test-drop-screenshot-copies";

  WindowDrawLock draw_lock_;
  AutomationResponder responder_;
  const std::optional<gfx::RectF> crop_;
  const float pixels_per_css_;
  base::OneShotTimer limit_;
  base::WeakPtrFactory<ViewportCopy> weak_factory_{this};
};

void Capture(content::WebContents* tab,
             AutomationResponder responder,
             std::optional<gfx::RectF> crop) {
  content::RenderWidgetHostView* view = tab->GetRenderWidgetHostView();
  if (!view || !view->IsSurfaceAvailableForCopy()) {
    responder.Fail(kInternal, "the tab has no surface to copy");
    return;
  }
  ViewportCopy::Start(tab, view, std::move(responder), crop);
}

std::optional<gfx::RectF> ReadClip(const base::DictValue& params,
                                   AutomationResponder& responder,
                                   bool* bad) {
  const base::DictValue* clip = params.FindDict("clip");
  if (!clip) {
    return std::nullopt;
  }
  const std::optional<double> x = clip->FindDouble("x");
  const std::optional<double> y = clip->FindDouble("y");
  const std::optional<double> width = clip->FindDouble("width");
  const std::optional<double> height = clip->FindDouble("height");
  if (!x || !y || !width || !height || *width < 0 || *height < 0) {
    responder.Fail(kInvalidParams,
                   "clip is a box with x, y and a width and height of 0 or "
                   "more");
    *bad = true;
    return std::nullopt;
  }
  return gfx::RectF(*x, *y, *width, *height);
}

// Captures the overlap of `clip` and the viewport, or fails with
// out_of_viewport when they do not meet.
void CaptureClip(content::WebContents* tab,
                 AutomationResponder responder,
                 gfx::RectF clip) {
  const gfx::RectF viewport(ViewportCss(tab));
  clip.Intersect(viewport);
  if (clip.IsEmpty()) {
    responder.Fail(kOutOfViewport, "the clip lies outside the viewport");
    return;
  }
  Capture(tab, std::move(responder), clip);
}

// browser-client spec 2.5: the shot of a frame box, cut to the clip too when
// the call has one.
void CaptureFrame(base::WeakPtr<content::WebContents> tab,
                  std::string frame_id,
                  std::optional<gfx::RectF> clip,
                  AutomationResponder responder,
                  std::vector<FrameLayout> layouts) {
  if (!tab) {
    responder.Fail(kNoTab, "the tab closed during the screenshot");
    return;
  }
  for (const FrameLayout& layout : layouts) {
    if (FrameIdOf(layout.id) != frame_id) {
      continue;
    }
    if (!layout.box) {
      responder.Fail(kOutOfViewport, "frame " + frame_id + " has no box");
      return;
    }
    gfx::RectF box = *layout.box;
    if (clip) {
      box.Intersect(*clip);
    }
    CaptureClip(tab.get(), std::move(responder), box);
    return;
  }
  responder.Fail(kNoSuchFrame, "no frame " + frame_id + " in the tab");
}

}  // namespace

void Screenshot(const base::DictValue& params,
                AutomationResponder responder) {
  content::WebContents* tab = ResolveTab(params, responder);
  if (!tab) {
    return;
  }
  // A read does not activate a tab, and a hidden tab paints no frame.
  if (!IsActiveInWindow(tab)) {
    responder.Fail(kTabHidden,
                   "the tab is not the active tab of its window; a "
                   "screenshot needs it shown");
    return;
  }
  const std::string* ref = params.FindString("ref");
  const std::string* frame_id = params.FindString("frameId");
  bool bad_clip = false;
  const std::optional<gfx::RectF> clip = ReadClip(params, responder, &bad_clip);
  if (bad_clip) {
    return;
  }
  if (ref && (clip || frame_id)) {
    responder.Fail(kInvalidParams, "a ref screenshot takes no clip or frameId");
    return;
  }
  if (frame_id) {
    if (!FindFrame(tab, *frame_id)) {
      responder.Fail(kNoSuchFrame, "no frame " + *frame_id + " in the tab");
      return;
    }
    ReadFrameLayouts(tab, base::BindOnce(&CaptureFrame, tab->GetWeakPtr(),
                                         *frame_id, clip,
                                         std::move(responder)));
    return;
  }
  if (clip) {
    CaptureClip(tab, std::move(responder), *clip);
    return;
  }
  if (!ref) {
    Capture(tab, std::move(responder), std::nullopt);
    return;
  }
  TakePageSnapshot(
      tab, base::BindOnce(
               [](base::WeakPtr<content::WebContents> tab, std::string ref,
                  AutomationResponder responder,
                  std::optional<PageSnapshot> snapshot) {
                 if (!tab || !snapshot) {
                   responder.Fail(kInternal,
                                  "the page gave no accessibility snapshot");
                   return;
                 }
                 auto box = snapshot->boxes.find(ref);
                 if (box == snapshot->boxes.end()) {
                   responder.Fail(kNoSuchRef, "no element " + ref);
                   return;
                 }
                 Capture(tab.get(), std::move(responder), box->second);
               },
               tab->GetWeakPtr(), *ref, std::move(responder)));
}

}  // namespace antidetect
