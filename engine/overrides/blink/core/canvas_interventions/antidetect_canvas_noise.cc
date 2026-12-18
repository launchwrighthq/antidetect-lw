#include "third_party/blink/renderer/core/canvas_interventions/antidetect_canvas_noise.h"

#include "third_party/blink/renderer/core/html/canvas/canvas_rendering_context_host.h"
#include "third_party/blink/renderer/platform/antidetect/noise.h"
#include "third_party/blink/renderer/platform/graphics/static_bitmap_image.h"
#include "third_party/blink/renderer/platform/graphics/unaccelerated_static_bitmap_image.h"
#include "third_party/blink/renderer/platform/wtf/casting.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "third_party/skia/include/core/SkImageInfo.h"
#include "ui/gfx/skia_span_util.h"

namespace blink::antidetect {

namespace {

bool IsTriggered(const CanvasRenderingContextHost& host) {
  return host.antidetect_noise_trigger || host.IsWebGL() || host.IsWebGPU();
}

}  // namespace

void MarkCanvasNoiseTrigger(CanvasRenderingContextHost* host, bool trigger) {
  if (host && trigger) {
    host->antidetect_noise_trigger = true;
  }
}

void ClearCanvasNoiseTrigger(CanvasRenderingContextHost* host) {
  if (host) {
    host->antidetect_noise_trigger = false;
  }
}

bool IsCanvasNoiseImage(const Image* image) {
  const auto* bitmap = DynamicTo<StaticBitmapImage>(image);
  return bitmap && bitmap->antidetect_noise_trigger;
}

void StampCanvasNoiseImage(const CanvasRenderingContextHost& host,
                           Image* image) {
  auto* bitmap = DynamicTo<StaticBitmapImage>(image);
  if (bitmap && IsTriggered(host)) {
    bitmap->antidetect_noise_trigger = true;
  }
}

void MaybeNoiseCanvasSnapshot(scoped_refptr<StaticBitmapImage>& snapshot,
                              const CanvasRenderingContextHost* host) {
  if (!snapshot || !host || !IsTriggered(*host) || !HasNoiseSeed("canvas")) {
    return;
  }
  // Unpremultiplied, as the noise changes color bytes up to the alpha.
  SkImageInfo info = SkImageInfo::Make(
      snapshot->GetSize().width(), snapshot->GetSize().height(),
      viz::ToClosestSkColorType(snapshot->GetSharedImageFormat()),
      kUnpremul_SkAlphaType, snapshot->GetColorSpace().ToSkColorSpace());
  // A wide-gamut or HDR snapshot (RGBA F16) has 8 bytes per pixel.
  if (info.colorType() != kRGBA_8888_SkColorType &&
      info.colorType() != kBGRA_8888_SkColorType) {
    return;
  }
  info = info.makeColorType(kRGBA_8888_SkColorType);
  SkBitmap bitmap;
  if (!bitmap.tryAllocPixels(info)) {
    return;
  }
  SkPixmap pixmap = bitmap.pixmap();
  if (!snapshot->PaintImageForCurrentFrame().readPixels(
          bitmap.info(), pixmap.writable_addr(), bitmap.rowBytes(), 0, 0)) {
    return;
  }
  if (MaybeNoiseDistinctPixels("canvas", gfx::SkPixmapToWritableSpan(pixmap),
                               pixmap.width(), pixmap.height(),
                               pixmap.rowBytes(), 4, 3) == 0) {
    return;
  }
  snapshot = UnacceleratedStaticBitmapImage::Create(bitmap.asImage(),
                                                    snapshot->Orientation());
}

}  // namespace blink::antidetect
