// Seeded canvas readback noise (fingerprint-consistency spec 2.3, D2, D3, D6).
// A canvas gets the noise only after a draw that gives host-dependent pixels:
// text, a path, a gradient, a filter, a shadow, a pattern or a drawImage of a
// marked copy, or any WebGL or WebGPU canvas. putImageData, drawImage of an
// image and flat fills keep a canvas exact. The trigger lives on the canvas
// (CanvasRenderingContextHost), and a copy of a canvas (StaticBitmapImage,
// CanvasPattern) carries it.

#ifndef THIRD_PARTY_BLINK_RENDERER_CORE_CANVAS_INTERVENTIONS_ANTIDETECT_CANVAS_NOISE_H_
#define THIRD_PARTY_BLINK_RENDERER_CORE_CANVAS_INTERVENTIONS_ANTIDETECT_CANVAS_NOISE_H_

#include "base/memory/scoped_refptr.h"
#include "third_party/blink/renderer/core/core_export.h"

namespace blink {

class CanvasRenderingContextHost;
class Image;
class StaticBitmapImage;

namespace antidetect {

// Sets the trigger of |host| when |trigger| is true. A null host (a CSS paint
// worklet) is a no-op.
CORE_EXPORT void MarkCanvasNoiseTrigger(CanvasRenderingContextHost* host,
                                        bool trigger);

// Clears the trigger of |host|, for a reset canvas that holds no drawing.
CORE_EXPORT void ClearCanvasNoiseTrigger(CanvasRenderingContextHost* host);

// True for an image that carries the trigger of the canvas it copies.
CORE_EXPORT bool IsCanvasNoiseImage(const Image* image);

// Marks |image|, a snapshot that |host| hands to drawImage, createPattern or
// createImageBitmap, when |host| has the trigger.
CORE_EXPORT void StampCanvasNoiseImage(const CanvasRenderingContextHost& host,
                                       Image* image);

// With noiseSeeds.canvas set and |host| triggered, replaces |snapshot| with an
// unaccelerated RGBA copy whose distinct pixels carry the seed noise. A GPU
// (RGBA) and a CPU (BGRA) snapshot of one drawing read as RGBA, so both get the
// same noise. Otherwise |snapshot| stays as it is.
CORE_EXPORT void MaybeNoiseCanvasSnapshot(
    scoped_refptr<StaticBitmapImage>& snapshot,
    const CanvasRenderingContextHost* host);

}  // namespace antidetect
}  // namespace blink

#endif  // THIRD_PARTY_BLINK_RENDERER_CORE_CANVAS_INTERVENTIONS_ANTIDETECT_CANVAS_NOISE_H_
