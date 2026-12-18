// Face matching of a macOS renderer for a claim of another OS (hardware-leaks
// spec 2.4, D4 and D6). A Linux host draws only the launch font set, because
// its fonts.conf names only the set's folder. These functions give a macOS host
// the same rule: a Windows, Android or Linux claim never draws a host face by
// name, such as the macOS Arial or Times that Android maps to Roboto and Noto
// Serif.

#ifndef THIRD_PARTY_BLINK_RENDERER_PLATFORM_ANTIDETECT_FONT_MATCH_MAC_H_
#define THIRD_PARTY_BLINK_RENDERER_PLATFORM_ANTIDETECT_FONT_MATCH_MAC_H_

#include <CoreText/CoreText.h>

#include "base/apple/scoped_cftyperef.h"
#include "third_party/blink/renderer/platform/fonts/font_selection_types.h"
#include "third_party/blink/renderer/platform/wtf/text/atomic_string.h"
#include "third_party/skia/include/core/SkRefCnt.h"
#include "third_party/skia/include/core/SkTypeface.h"

namespace blink {
namespace antidetect {

// True for a claim of another OS with a launch font set: the font cache then
// takes no host face for a family name.
bool FontSetOnly();

// The face of the font set for `family`, for a claim of another OS. Null on a
// macOS claim, or when the set has no such face. The order:
// 1. A set face whose CoreText family is `family`.
// 2. A style name: "Roboto Thin", "Roboto Condensed Light" and "Sitka Display"
//    name the faces of the family "Roboto" or "Sitka" whose style holds the
//    rest of the words. DirectWrite and fontconfig list them as families.
// 3. The CoreText match by full or PostScript name, when it is a set face.
// The nearest weight, slant and width decide among the faces.
base::apple::ScopedCFTypeRef<CTFontRef> MatchFontSetFamily(
    const AtomicString& family,
    FontSelectionValue weight,
    FontSelectionValue slant,
    FontSelectionValue stretch,
    float size);

// MatchFontSetFamily of `family`, then of each name of FontFamilyAliases. The
// system-ui family of an Android claim, "arial", resolves to Roboto this way.
base::apple::ScopedCFTypeRef<CTFontRef> MatchFontSetFamilyOrAlias(
    const AtomicString& family,
    FontSelectionValue weight,
    FontSelectionValue slant,
    FontSelectionValue stretch,
    float size);

// A set file that CoreText cannot draw, as a Skia typeface of the Fontations
// backend: the CBDT and COLRv1 emoji of Android. Blink draws such a web font
// the same way. Null when no such face has `family`.
sk_sp<SkTypeface> FontSetSkiaTypeface(const AtomicString& family);

}  // namespace antidetect
}  // namespace blink

#endif  // THIRD_PARTY_BLINK_RENDERER_PLATFORM_ANTIDETECT_FONT_MATCH_MAC_H_
