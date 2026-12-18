// Font rules of the device config for the renderer (hardware-leaks spec D4,
// D6). A page finds a system family only when the config lists it, the CSS
// generic families resolve to the OS profile defaults, and emoji draw with the
// OS emoji face. A launch without a font list keeps the stock behavior.

#ifndef THIRD_PARTY_BLINK_RENDERER_PLATFORM_ANTIDETECT_FONT_POLICY_H_
#define THIRD_PARTY_BLINK_RENDERER_PLATFORM_ANTIDETECT_FONT_POLICY_H_

#include <string_view>

#include "third_party/blink/renderer/platform/fonts/font_description.h"
#include "third_party/blink/renderer/platform/fonts/font_fallback_priority.h"
#include "third_party/blink/renderer/platform/platform_export.h"
#include "third_party/blink/renderer/platform/wtf/text/atomic_string.h"
#include "third_party/blink/renderer/platform/wtf/vector.h"
#include "third_party/skia/include/core/SkFontTypes.h"

class SkFont;
class SkTypeface;
struct SkFontMetrics;
struct SkRect;

namespace blink {

class FontCache;
class SimpleFontData;

namespace antidetect {

// True when the config lists fonts, so the rules below apply.
PLATFORM_EXPORT bool FontPolicyActive();

// A system family the page may use: a listed family, the emoji face, a
// generic default, or a Blink alternate name of one of them (Arial and
// Helvetica, Times and Times New Roman, Courier and Courier New), or
// system-ui. The match ignores ASCII case. True for every family when the
// policy is not active.
PLATFORM_EXPORT bool FontFamilyAllowed(const AtomicString& family);
PLATFORM_EXPORT bool FontFamilyAllowedUtf8(std::string_view family);

// False for a typeface whose family the page may not use, the check of a
// local() unique-name match.
PLATFORM_EXPORT bool TypefaceFamilyAllowed(const SkTypeface* typeface);

// The config family for a CSS generic family, or an empty atom. The standard
// font is the serif default on a desktop and the sans-serif default on a phone.
PLATFORM_EXPORT AtomicString GenericFontFamily(
    const FontDescription& description,
    const AtomicString& generic_family_name);

// genericFonts.systemUi of the config, or an empty atom.
PLATFORM_EXPORT AtomicString SystemUiFontFamily();

// The emoji face of the config for an emoji presentation character, or null
// when the config names none or the face lacks the character.
PLATFORM_EXPORT const SimpleFontData* EmojiFallbackFontData(
    FontCache& font_cache,
    const FontDescription& description,
    UChar32 character,
    FontFallbackPriority fallback_priority);

// macOS host: the first face of the core fallback order (--antidetect-font-
// fallback) that has `character`, or null. A Linux host binds that order in
// fonts.conf, and the list is empty there.
PLATFORM_EXPORT const SimpleFontData* ClaimedFallbackFontData(
    FontCache& font_cache,
    const FontDescription& description,
    UChar32 character);

// The names the font store manifest gives the file of a listed family, for a
// family that the host font backend knows under another name (an Android
// fonts.xml name such as sans-serif-thin for Roboto). The browser passes them
// in --antidetect-font-aliases.
PLATFORM_EXPORT Vector<AtomicString> FontFamilyAliases(
    const AtomicString& family);

// The font backend whose metrics the page must see. kHost when the policy is
// not active or the config claims Linux or Android, which draw with the same
// FreeType and Fontations path as this engine.
enum class ClaimedFontBackend { kHost, kDirectWrite, kCoreText };
PLATFORM_EXPORT ClaimedFontBackend GetClaimedFontBackend();

// DirectWrite only: the ascent, descent and leading that DirectWrite reports,
// read from the OS/2 and hhea tables of the typeface at `size` px.
PLATFORM_EXPORT void ApplyClaimedFontMetrics(const SkTypeface& typeface,
                                             float size,
                                             SkFontMetrics& metrics);

// CoreText only: the rounded ascent plus the 15 % that Chrome on macOS adds to
// Times, Helvetica and Courier (simple_font_data_mac, crbug.com/445830).
PLATFORM_EXPORT float ClaimedAscent(const String& family,
                                    float ascent,
                                    float descent);

// The ink bounds of a glyph as the claimed backend reports them (canvas
// actualBoundingBox, overflow). CoreText: the unhinted outline bounds, or for
// a bitmap glyph its image rect rounded out with the 1 px antialiasing outset
// of Skia on macOS and the 0.0001 px CoreText excess on the right and top.
// DirectWrite: the bounds of the outline that its symmetric smoothing hints
// vertically.
PLATFORM_EXPORT SkRect ClaimedGlyphBounds(const SkFont& font, uint16_t glyph);

// The hinting of a page font. A CoreText claim on a Windows host draws
// unhinted, as CoreText does, and turns on the glyf box metric bounds of the
// DirectWrite scaler (integrate.py, integrate_dwrite_glyph_bounds). Any other
// launch keeps `host`.
PLATFORM_EXPORT SkFontHinting ClaimedFontHinting(SkFontHinting host);

// Windows host: true when a family lookup that strips a weight suffix also
// strips the stretch suffix before it ("Roboto Condensed Light" to Roboto at
// weight 300, condensed). True for an active policy of a Linux or Android
// claim, whose style names come from fonts.xml.
PLATFORM_EXPORT bool StripStretchAfterWeightSuffix();

// Windows host: true when HarfBuzz, not DirectWrite, gives the glyph advances
// of `typeface`: a variable face of a Linux or Android claim, whose FreeType
// advances HarfBuzz reproduces (integrate.py,
// integrate_windows_variable_advances).
PLATFORM_EXPORT bool HarfBuzzVariableAdvances(const SkTypeface* typeface);

// The family that a page lookup of `family` resolves to. On a CoreText claim
// the systemUi family resolves to Times New Roman, as CoreText substitutes it
// for the hidden system UI faces (macOS 26, Chrome 157).
PLATFORM_EXPORT AtomicString PageFontFamily(const AtomicString& family);

}  // namespace antidetect
}  // namespace blink

#endif  // THIRD_PARTY_BLINK_RENDERER_PLATFORM_ANTIDETECT_FONT_POLICY_H_
