// The launch font set in a macOS renderer (hardware-leaks spec 2.4).

#ifndef THIRD_PARTY_BLINK_RENDERER_PLATFORM_ANTIDETECT_FONT_SET_MAC_H_
#define THIRD_PARTY_BLINK_RENDERER_PLATFORM_ANTIDETECT_FONT_SET_MAC_H_

#include <CoreText/CoreText.h>

#include <optional>

#include "base/apple/scoped_cftyperef.h"
#include "third_party/blink/renderer/platform/fonts/font_optical_sizing.h"

namespace blink {
namespace antidetect {

// Registers the files of --antidetect-font-files with process scope and waits
// until CoreText has them. No switch, no change.
void RegisterFontSetFiles();

// The default value of the 'opsz' axis of the font, or nullopt without one.
std::optional<double> OpszAxisDefault(CTFontRef font);

// A copy of the font whose optical size attribute is `opsz`.
base::apple::ScopedCFTypeRef<CTFontRef> WithOpticalSize(CTFontRef font,
                                                        double opsz);

// Chrome on macOS sets 'opsz' of a variable system font to the font size, in
// Blink and again in the Skia scaler (SkCTFontCreateExactCopy). Chrome on
// Windows, Linux and Android keeps the value of the face. So a claim of
// another OS turns off the Blink step, and pins the optical size attribute of
// the font to its own 'opsz' value, which the Skia scaler then keeps.
OpticalSizing ClaimedOpticalSizing(OpticalSizing host);
base::apple::ScopedCFTypeRef<CTFontRef> PinClaimedOpticalSize(
    base::apple::ScopedCFTypeRef<CTFontRef> font);

}  // namespace antidetect
}  // namespace blink

#endif  // THIRD_PARTY_BLINK_RENDERER_PLATFORM_ANTIDETECT_FONT_SET_MAC_H_
