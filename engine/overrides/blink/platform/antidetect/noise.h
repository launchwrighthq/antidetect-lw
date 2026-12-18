// Deterministic per-profile fingerprint noise for the renderer (spec 2.2). Each
// surface that leaks a readback hash, such as canvas, audio, rects and WebGL,
// perturbs its output by a tiny amount derived from a per-profile seed. The
// seed is fixed at profile creation (noiseSeeds in the device config), so the
// readback hash stays stable across launches but differs from an unspoofed
// build and from another profile. With no seed the functions change nothing.

#ifndef THIRD_PARTY_BLINK_RENDERER_PLATFORM_ANTIDETECT_NOISE_H_
#define THIRD_PARTY_BLINK_RENDERER_PLATFORM_ANTIDETECT_NOISE_H_

#include <cstdint>
#include <string>
#include <string_view>

#include "base/containers/span.h"
#include "third_party/blink/renderer/platform/platform_export.h"
#include "ui/gfx/geometry/rect_f.h"

namespace blink {
namespace antidetect {

// A small deterministic pseudo-random stream. Seed it from a profile seed
// string, then draw values; the same seed gives the same sequence every run.
class PLATFORM_EXPORT NoiseStream {
 public:
  explicit NoiseStream(std::string_view seed);

  // Mix one more integer into the state, so a caller can bind a draw to a
  // pixel index or a rect coordinate and get a position-stable result.
  void Mix(uint64_t value);

  // The next 64 random bits.
  uint64_t NextU64();

  // The next value in [0, 1).
  double NextUnit();

  // The next value in [-magnitude, +magnitude).
  double NextSigned(double magnitude);

 private:
  uint64_t state_;
};

// True when the config holds a seed at noiseSeeds.<surface>. The surface hooks
// read this before doing any work.
PLATFORM_EXPORT bool HasNoiseSeed(std::string_view surface);

// The seed string at noiseSeeds.<surface>, or empty when absent.
PLATFORM_EXPORT std::string NoiseSeed(std::string_view surface);

// Add a sub-pixel, seed-stable offset to a layout rect so getBoundingClientRect
// leaks a per-profile value. A no-op when noiseSeeds.rects is absent.
PLATFORM_EXPORT void MaybeAddRectNoise(gfx::RectF& rect);

// Scale each finite non-zero sample of a rendered audio buffer or of an
// AnalyserNode float copy (samples or decibels) by a factor within 1e-4 of one,
// drawn from noiseSeeds.audio and the sample value. A zero and an -Infinity
// stay exact and equal samples stay equal: CreepJS reads a silent render and the
// compressor lead-in, and calls any non-zero sample there noise. The offline
// caller noises a buffer once, so every later read returns the stored samples.
// A no-op when noiseSeeds.audio is absent.
PLATFORM_EXPORT void MaybeNoiseRenderedAudio(base::span<float> samples);

// Perturb an 8-bit pixel buffer in place from noiseSeeds.<surface>. A pixel
// changes only when each of its 4-neighbours holds other bytes, so a flat fill
// and its hard edge read back exact (Pixelscan's red quad and solid blocks),
// while text, gradients and antialiased edges carry a per-profile change. A
// changed pixel moves one of the first color_channels bytes by one and stays at
// or below its alpha. Alpha and a transparent pixel never change. With an alpha
// channel it is the last byte of a pixel. Returns the count of changed pixels.
// The change depends on the byte order of a pixel, so a caller passes one
// order for every buffer of a surface.
PLATFORM_EXPORT size_t MaybeNoiseDistinctPixels(std::string_view surface,
                                                base::span<uint8_t> pixels,
                                                int width,
                                                int height,
                                                size_t row_bytes,
                                                int bytes_per_pixel,
                                                int color_channels);

}  // namespace antidetect
}  // namespace blink

#endif  // THIRD_PARTY_BLINK_RENDERER_PLATFORM_ANTIDETECT_NOISE_H_
