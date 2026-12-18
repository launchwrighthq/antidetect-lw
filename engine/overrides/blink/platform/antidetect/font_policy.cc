// Font rules of the device config for the renderer (hardware-leaks spec D4,
// D6). The rules come from the device config (fonts, emojiFamily,
// genericFonts) and from the --antidetect-font-aliases switch of the browser.

#include "third_party/blink/renderer/platform/antidetect/font_policy.h"

#include <algorithm>
#include <array>
#include <cmath>
#include <map>
#include <optional>
#include <set>
#include <span>
#include <string>
#include <utility>
#include <vector>

#include "base/command_line.h"
#include "base/json/json_reader.h"
#include "base/logging.h"
#include "base/no_destructor.h"
#include "base/numerics/byte_conversions.h"
#include "base/strings/string_util.h"
#include "build/build_config.h"
#include "third_party/blink/renderer/platform/allow_discouraged_type.h"
#include "third_party/blink/renderer/platform/antidetect/device_profile.h"
#include "third_party/blink/renderer/platform/font_family_names.h"
#include "third_party/blink/renderer/platform/fonts/alternate_font_family.h"
#include "third_party/blink/renderer/platform/fonts/font_cache.h"
#include "third_party/blink/renderer/platform/fonts/simple_font_data.h"
#include "third_party/skia/include/core/SkFont.h"
#include "third_party/skia/include/core/SkFontMetrics.h"
#include "third_party/skia/include/core/SkPath.h"
#include "third_party/skia/include/core/SkRect.h"
#include "third_party/skia/include/core/SkString.h"
#include "third_party/skia/include/core/SkTypeface.h"

#if BUILDFLAG(IS_WIN)
// Defined in the DirectWrite scaler of Skia by integrate.py.
SK_API void SkDWrite_SetGlyfBoxGlyphBounds(bool enabled);
#endif

namespace blink {
namespace antidetect {

namespace {

constexpr char kFontAliasesSwitch[] = "antidetect-font-aliases";
// macOS and Windows hosts: the character fallback order of the core.
constexpr char kFontFallbackSwitch[] = "antidetect-font-fallback";

// The rules hold std::string, not AtomicString: an AtomicString belongs to the
// thread that made it, and worker threads read the rules too.
struct FontRules {
  bool active = false;
  bool mobile = false;
  ClaimedFontBackend backend = ClaimedFontBackend::kHost;
  std::set<std::string> listed ALLOW_DISCOURAGED_TYPE("shared by threads");
  std::set<std::string> allowed ALLOW_DISCOURAGED_TYPE("shared by threads");
  std::map<std::string, std::string> generics
      ALLOW_DISCOURAGED_TYPE("shared by threads");
  std::string emoji;
  std::map<std::string, std::vector<std::string>> aliases
      ALLOW_DISCOURAGED_TYPE("shared by threads");
  std::vector<std::string> fallback ALLOW_DISCOURAGED_TYPE("shared by threads");
};

std::string Lower(std::string_view name) {
  return base::ToLowerASCII(name);
}

void LoadAliases(FontRules& rules) {
  const base::CommandLine& command_line =
      *base::CommandLine::ForCurrentProcess();
  if (!command_line.HasSwitch(kFontAliasesSwitch)) {
    return;
  }
  const std::string json = command_line.GetSwitchValueUTF8(kFontAliasesSwitch);
  std::optional<base::Value> parsed =
      base::JSONReader::Read(json, base::JSON_PARSE_CHROMIUM_EXTENSIONS);
  if (!parsed || !parsed->is_dict()) {
    LOG(ERROR) << "antidetect: --" << kFontAliasesSwitch
               << " is not a JSON object; listed families resolve by their"
                  " own names only";
    return;
  }
  for (const auto [family, names] : parsed->GetDict()) {
    const base::ListValue* list = names.GetIfList();
    if (!list) {
      continue;
    }
    std::vector<std::string>& out = rules.aliases[Lower(family)];
    for (const base::Value& name : *list) {
      if (const std::string* text = name.GetIfString()) {
        out.push_back(*text);
      }
    }
  }
}

void LoadFallback(FontRules& rules) {
  const base::CommandLine& command_line =
      *base::CommandLine::ForCurrentProcess();
  if (!command_line.HasSwitch(kFontFallbackSwitch)) {
    return;
  }
  std::optional<base::Value> parsed = base::JSONReader::Read(
      command_line.GetSwitchValueUTF8(kFontFallbackSwitch),
      base::JSON_PARSE_CHROMIUM_EXTENSIONS);
  if (!parsed || !parsed->is_list()) {
    LOG(ERROR) << "antidetect: --" << kFontFallbackSwitch
               << " is not a JSON list; fallback uses the host order";
    return;
  }
  for (const base::Value& family : parsed->GetList()) {
    if (const std::string* text = family.GetIfString()) {
      rules.fallback.push_back(*text);
    }
  }
}

FontRules LoadRules() {
  FontRules rules;
  const DeviceProfile& profile = DeviceProfile::Get();
  for (const std::string& family : profile.GetStringList("fonts")) {
    rules.listed.insert(Lower(family));
  }
  rules.allowed = rules.listed;
  rules.active = !rules.allowed.empty();
  if (!rules.active) {
    return rules;
  }
  rules.mobile = profile.GetBool("navigator.userAgentData.mobile", false);
  const std::string platform =
      profile.GetString("navigator.userAgentData.platform", std::string());
  if (platform == "Windows") {
    rules.backend = ClaimedFontBackend::kDirectWrite;
  } else if (platform == "macOS") {
    rules.backend = ClaimedFontBackend::kCoreText;
  }
  // The emoji face draws emoji characters through EmojiFallbackFontData, which
  // asks the font cache directly. A page finds it by name only when the device
  // lists it: Chrome on Android matches no emoji font by name (BrowserStack,
  // 2026-11-20), while Windows and macOS list theirs.
  rules.emoji = profile.GetString("emojiFamily", std::string());
  if (const auto* generics = profile.GetDict("genericFonts")) {
    for (const auto [key, value] : *generics) {
      if (const std::string* family = value.GetIfString()) {
        rules.generics[key] = *family;
        rules.allowed.insert(Lower(*family));
      }
    }
  }
  LoadAliases(rules);
  LoadFallback(rules);
  return rules;
}

const FontRules& Rules() {
  static const base::NoDestructor<FontRules> rules(LoadRules());
  return *rules;
}

// fsSelection bit 7 of the OS/2 table.
constexpr uint16_t kUseTypoMetrics = 1 << 7;

template <size_t N>
bool ReadTable(const SkTypeface& typeface,
               SkFontTableTag tag,
               std::array<uint8_t, N>& out) {
  return typeface.getTableData(tag, 0, N, out.data()) == N;
}

template <size_t Offset, size_t N>
uint16_t U16At(const std::array<uint8_t, N>& table) {
  return base::U16FromBigEndian(
      std::span<const uint8_t, N>(table).template subspan<Offset, 2>());
}

template <size_t Offset, size_t N>
int16_t I16At(const std::array<uint8_t, N>& table) {
  return base::I16FromBigEndian(
      std::span<const uint8_t, N>(table).template subspan<Offset, 2>());
}

AtomicString GenericFor(const char* key) {
  const auto& generics = Rules().generics;
  auto it = generics.find(key);
  return it == generics.end() ? g_empty_atom
                              : AtomicString::FromUtf8(it->second);
}

}  // namespace

bool FontPolicyActive() {
  return Rules().active;
}

bool FontFamilyAllowedUtf8(std::string_view family) {
  const FontRules& rules = Rules();
  return !rules.active || rules.allowed.contains(Lower(family));
}

bool FontFamilyAllowed(const AtomicString& family) {
  // system-ui reaches the font cache by name and resolves through
  // SystemUiFontFamily().
  if (!FontPolicyActive() || family == font_family_names::kSystemUi) {
    return true;
  }
  if (FontFamilyAllowedUtf8(family.Utf8())) {
    return true;
  }
  const AtomicString& alternate = AlternateFamilyName(family);
  return !alternate.empty() && FontFamilyAllowedUtf8(alternate.Utf8());
}

bool TypefaceFamilyAllowed(const SkTypeface* typeface) {
  if (!FontPolicyActive() || !typeface) {
    return true;
  }
  SkString family;
  typeface->getFamilyName(&family);
  return FontFamilyAllowedUtf8(std::string_view(family.c_str(), family.size()));
}

AtomicString GenericFontFamily(const FontDescription& description,
                               const AtomicString& generic_family_name) {
  if (!FontPolicyActive()) {
    return g_empty_atom;
  }
  if (description.GenericFamily() == FontDescription::kStandardFamily ||
      description.GenericFamily() == FontDescription::kWebkitBodyFamily ||
      generic_family_name == font_family_names::kWebkitStandard) {
    return GenericFor(Rules().mobile ? "sansSerif" : "serif");
  }
  if (generic_family_name == font_family_names::kSerif) {
    return GenericFor("serif");
  }
  if (generic_family_name == font_family_names::kSansSerif) {
    return GenericFor("sansSerif");
  }
  if (generic_family_name == font_family_names::kMonospace) {
    return GenericFor("monospace");
  }
  if (generic_family_name == font_family_names::kCursive) {
    return GenericFor("cursive");
  }
  if (generic_family_name == font_family_names::kFantasy) {
    return GenericFor("fantasy");
  }
  return g_empty_atom;
}

AtomicString SystemUiFontFamily() {
  return FontPolicyActive() ? GenericFor("systemUi") : g_empty_atom;
}

const SimpleFontData* EmojiFallbackFontData(
    FontCache& font_cache,
    const FontDescription& description,
    UChar32 character,
    FontFallbackPriority fallback_priority) {
  const FontRules& rules = Rules();
  if (!rules.active || rules.emoji.empty() ||
      !IsEmojiPresentationEmoji(fallback_priority)) {
    return nullptr;
  }
  const SimpleFontData* emoji = font_cache.GetFontData(
      description, AtomicString::FromUtf8(rules.emoji));
  // FontPlatformData::FontContainsCharacter does not exist on macOS.
  if (!emoji ||
      !emoji->PlatformData().CreateSkFont().unicharToGlyph(character)) {
    return nullptr;
  }
  return emoji;
}

const SimpleFontData* ClaimedFallbackFontData(FontCache& font_cache,
                                              const FontDescription& description,
                                              UChar32 character) {
  for (const std::string& family : Rules().fallback) {
    const SimpleFontData* data =
        font_cache.GetFontData(description, AtomicString::FromUtf8(family));
    if (data && data->PlatformData().CreateSkFont().unicharToGlyph(character)) {
      return data;
    }
  }
  return nullptr;
}

Vector<AtomicString> FontFamilyAliases(const AtomicString& family) {
  Vector<AtomicString> out;
  const FontRules& rules = Rules();
  if (!rules.active) {
    return out;
  }
  auto it = rules.aliases.find(Lower(family.Utf8()));
  if (it == rules.aliases.end()) {
    return out;
  }
  for (const std::string& name : it->second) {
    out.push_back(AtomicString::FromUtf8(name));
  }
  return out;
}

ClaimedFontBackend GetClaimedFontBackend() {
  return Rules().backend;
}

void ApplyClaimedFontMetrics(const SkTypeface& typeface,
                             float size,
                             SkFontMetrics& metrics) {
  if (Rules().backend != ClaimedFontBackend::kDirectWrite) {
    return;
  }
  std::array<uint8_t, 20> head;
  std::array<uint8_t, 10> hhea;
  std::array<uint8_t, 78> os2;
  if (!ReadTable(typeface, SkSetFourByteTag('h', 'e', 'a', 'd'), head) ||
      !ReadTable(typeface, SkSetFourByteTag('h', 'h', 'e', 'a'), hhea) ||
      !ReadTable(typeface, SkSetFourByteTag('O', 'S', '/', '2'), os2)) {
    return;
  }
  const uint16_t units_per_em = U16At<18>(head);
  if (!units_per_em) {
    return;
  }
  float ascent;
  float descent;
  float line_gap;
  if (U16At<62>(os2) & kUseTypoMetrics) {
    ascent = I16At<68>(os2);
    descent = -I16At<70>(os2);
    line_gap = I16At<72>(os2);
  } else {
    ascent = U16At<74>(os2);
    descent = U16At<76>(os2);
    // The GDI external leading: the part of the hhea line that the Windows
    // ascent and descent do not cover.
    const float hhea_line =
        I16At<4>(hhea) - I16At<6>(hhea) + I16At<8>(hhea);
    line_gap = std::max(0.f, hhea_line - (ascent + descent));
  }
  const float scale = size / units_per_em;
  metrics.fAscent = -ascent * scale;
  metrics.fDescent = descent * scale;
  metrics.fLeading = line_gap * scale;
}

float ClaimedAscent(const String& family, float ascent, float descent) {
  if (Rules().backend != ClaimedFontBackend::kCoreText ||
      (family != "Times" && family != "Helvetica" && family != "Courier")) {
    return ascent;
  }
  return ascent + floorf(((ascent + descent) * 0.15f) + 0.5f);
}

SkRect ClaimedGlyphBounds(const SkFont& font, uint16_t glyph) {
  const ClaimedFontBackend backend = Rules().backend;
  if (backend == ClaimedFontBackend::kCoreText) {
    SkFont unhinted = font;
    unhinted.setHinting(SkFontHinting::kNone);
    if (const std::optional<SkPath> path = unhinted.getPath(glyph)) {
      return path->getBounds();
    }
    SkRect image = SkRect::Make(font.getBounds(glyph, nullptr).roundOut());
    return SkRect::MakeLTRB(image.left() - 1, image.top() - 2,
                            image.right() + 2, image.bottom() + 1);
  }
  if (backend == ClaimedFontBackend::kDirectWrite) {
    SkFont hinted = font;
    hinted.setHinting(SkFontHinting::kNormal);
    return hinted.getBounds(glyph, nullptr);
  }
  return font.getBounds(glyph, nullptr);
}

SkFontHinting ClaimedFontHinting(SkFontHinting host) {
#if BUILDFLAG(IS_WIN)
  if (Rules().backend == ClaimedFontBackend::kCoreText) {
    static const bool glyf_box_bounds = [] {
      SkDWrite_SetGlyfBoxGlyphBounds(true);
      return true;
    }();
    return glyf_box_bounds ? SkFontHinting::kNone : host;
  }
#endif
  return host;
}

bool StripStretchAfterWeightSuffix() {
  const FontRules& rules = Rules();
  return rules.active && rules.backend == ClaimedFontBackend::kHost;
}

bool HarfBuzzVariableAdvances(const SkTypeface* typeface) {
#if BUILDFLAG(IS_WIN)
  const FontRules& rules = Rules();
  return typeface && rules.active &&
         rules.backend == ClaimedFontBackend::kHost &&
         typeface->getVariationDesignPosition({}) > 0;
#else
  return false;
#endif
}

AtomicString PageFontFamily(const AtomicString& family) {
  const FontRules& rules = Rules();
  if (rules.backend != ClaimedFontBackend::kCoreText) {
    return family;
  }
  const std::string name = Lower(family.Utf8());
  auto system_ui = rules.generics.find("systemUi");
  if (system_ui == rules.generics.end() ||
      Lower(system_ui->second) != name || rules.listed.contains(name)) {
    return family;
  }
  return AtomicString::FromUtf8("Times New Roman");
}

}  // namespace antidetect
}  // namespace blink
