// Deterministic per-profile fingerprint noise (spec 2.2). See noise.h.

#include "third_party/blink/renderer/platform/antidetect/noise.h"

#include <cmath>
#include <string>
#include <utility>
#include <vector>

#include "base/bit_cast.h"
#include "third_party/blink/renderer/platform/antidetect/device_profile.h"

namespace blink {
namespace antidetect {

namespace {

// FNV-1a over the seed bytes gives the stream its starting state.
uint64_t SeedState(std::string_view seed) {
  uint64_t hash = 1469598103934665603ULL;
  for (char byte : seed) {
    hash ^= static_cast<unsigned char>(byte);
    hash *= 1099511628211ULL;
  }
  return hash;
}

// One splitmix64 step: a fast, well-distributed 64-bit generator.
uint64_t SplitMix64(uint64_t& state) {
  state += 0x9E3779B97F4A7C15ULL;
  uint64_t z = state;
  z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL;
  z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL;
  return z ^ (z >> 31);
}

}  // namespace

NoiseStream::NoiseStream(std::string_view seed) : state_(SeedState(seed)) {}

void NoiseStream::Mix(uint64_t value) {
  state_ ^= value + 0x9E3779B97F4A7C15ULL + (state_ << 6) + (state_ >> 2);
}

uint64_t NoiseStream::NextU64() {
  return SplitMix64(state_);
}

double NoiseStream::NextUnit() {
  // 53 bits give a double in [0, 1) with full mantissa precision.
  return static_cast<double>(NextU64() >> 11) / 9007199254740992.0;
}

double NoiseStream::NextSigned(double magnitude) {
  return (NextUnit() * 2.0 - 1.0) * magnitude;
}

bool HasNoiseSeed(std::string_view surface) {
  return !NoiseSeed(surface).empty();
}

std::string NoiseSeed(std::string_view surface) {
  std::string path = "noiseSeeds.";
  path.append(surface);
  return DeviceProfile::Get().GetString(path, "");
}

void MaybeAddRectNoise(gfx::RectF& rect) {
  const std::string seed = NoiseSeed("rects");
  if (seed.empty()) {
    return;
  }
  // Bind each component's offset to its own value and a salt, so the result is
  // stable for a given layout and differs between the four components.
  auto offset = [&seed](double value, uint64_t salt) {
    NoiseStream stream(seed);
    stream.Mix(salt);
    stream.Mix(static_cast<uint64_t>(std::llround(value * 1024.0)));
    return stream.NextSigned(0.01);
  };
  rect.set_x(rect.x() + offset(rect.x(), 1));
  rect.set_y(rect.y() + offset(rect.y(), 2));
  rect.set_width(rect.width() + offset(rect.width(), 3));
  rect.set_height(rect.height() + offset(rect.height(), 4));
}

void MaybeNoiseRenderedAudio(base::span<float> samples) {
  const std::string seed = NoiseSeed("audio");
  if (seed.empty()) {
    return;
  }
  const NoiseStream base_stream(seed);
  for (float& sample : samples) {
    if (sample == 0.0f || !std::isfinite(sample)) {
      continue;
    }
    NoiseStream stream = base_stream;
    stream.Mix(base::bit_cast<uint32_t>(sample));
    sample += static_cast<float>(sample * stream.NextSigned(1e-4));
  }
}

namespace {

// One pixel of a row, as its bytes, for a byte-wise compare.
base::span<const uint8_t> PixelAt(base::span<const uint8_t> row,
                                  int x,
                                  int bytes_per_pixel) {
  return row.subspan(static_cast<size_t>(x * bytes_per_pixel),
                     static_cast<size_t>(bytes_per_pixel));
}

// True when the pixel at x has a 4-neighbour with the same bytes. Each row is
// unchanged, and a row is empty at the buffer edge.
bool HasEqualNeighbour(base::span<const uint8_t> above,
                       base::span<const uint8_t> row,
                       base::span<const uint8_t> below,
                       int x,
                       int width,
                       int bytes_per_pixel) {
  const auto pixel = PixelAt(row, x, bytes_per_pixel);
  if (x > 0 && PixelAt(row, x - 1, bytes_per_pixel) == pixel) {
    return true;
  }
  if (x + 1 < width && PixelAt(row, x + 1, bytes_per_pixel) == pixel) {
    return true;
  }
  if (!above.empty() && PixelAt(above, x, bytes_per_pixel) == pixel) {
    return true;
  }
  return !below.empty() && PixelAt(below, x, bytes_per_pixel) == pixel;
}

// Move one color byte of the pixel by one. The bits pick the byte and the
// direction, which flips where the byte would leave [0, 255] or pass the alpha.
void NudgePixel(base::span<uint8_t> pixel,
                int color_channels,
                bool has_alpha,
                uint64_t bits) {
  uint8_t& byte = pixel[bits % static_cast<uint64_t>(color_channels)];
  const int ceiling = has_alpha ? pixel[pixel.size() - 1] : 255;
  const bool up_allowed = byte < ceiling;
  const bool down_allowed = byte > 0;
  const bool up = ((bits >> 8) & 1) ? up_allowed : !down_allowed;
  if (up && up_allowed) {
    ++byte;
  } else if (down_allowed) {
    --byte;
  }
}

}  // namespace

size_t MaybeNoiseDistinctPixels(std::string_view surface,
                                base::span<uint8_t> pixels,
                                int width,
                                int height,
                                size_t row_bytes,
                                int bytes_per_pixel,
                                int color_channels) {
  const std::string seed = NoiseSeed(surface);
  if (seed.empty() || width <= 0 || height <= 0 || color_channels <= 0 ||
      color_channels > bytes_per_pixel) {
    return 0;
  }
  const size_t pixel_bytes = static_cast<size_t>(width) * bytes_per_pixel;
  if (row_bytes < pixel_bytes ||
      pixels.size() < row_bytes * (height - 1) + pixel_bytes) {
    return 0;
  }
  const bool has_alpha = bytes_per_pixel > color_channels;
  const NoiseStream base_stream(seed);
  // The neighbour test reads unchanged bytes: a copy of the row above, a copy
  // of the current row, and the row below, which no step has changed yet.
  std::vector<uint8_t> above_copy(pixel_bytes);
  std::vector<uint8_t> row_copy(pixel_bytes);
  size_t changed = 0;
  for (int y = 0; y < height; ++y) {
    auto row = pixels.subspan(y * row_bytes, pixel_bytes);
    std::swap(above_copy, row_copy);
    base::span(row_copy).copy_from(row);
    base::span<const uint8_t> above;
    base::span<const uint8_t> below;
    if (y > 0) {
      above = base::span(above_copy);
    }
    if (y + 1 < height) {
      below = pixels.subspan((y + 1) * row_bytes, pixel_bytes);
    }
    for (int x = 0; x < width; ++x) {
      auto pixel = row.subspan(static_cast<size_t>(x * bytes_per_pixel),
                               static_cast<size_t>(bytes_per_pixel));
      if ((has_alpha && pixel[pixel.size() - 1] == 0) ||
          (width == 1 && height == 1) ||
          HasEqualNeighbour(above, row_copy, below, x, width,
                            bytes_per_pixel)) {
        continue;
      }
      NoiseStream stream = base_stream;
      stream.Mix(static_cast<uint64_t>(x));
      stream.Mix(static_cast<uint64_t>(y));
      for (uint8_t byte : pixel) {
        stream.Mix(byte);
      }
      NudgePixel(pixel, color_channels, has_alpha, stream.NextU64());
      ++changed;
    }
  }
  return changed;
}

}  // namespace antidetect
}  // namespace blink
