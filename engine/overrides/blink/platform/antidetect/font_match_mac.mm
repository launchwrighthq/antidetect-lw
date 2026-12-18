// Face matching of a macOS renderer for a claim of another OS (hardware-leaks
// spec 2.4).

#include "third_party/blink/renderer/platform/antidetect/font_match_mac.h"

#include <algorithm>
#include <cmath>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <vector>

#include "base/apple/foundation_util.h"
#include "base/command_line.h"
#include "base/files/file_path.h"
#include "base/json/json_reader.h"
#include "base/logging.h"
#include "base/no_destructor.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "base/strings/sys_string_conversions.h"
#include "third_party/blink/renderer/platform/allow_discouraged_type.h"
#include "third_party/blink/renderer/platform/antidetect/font_policy.h"
#include "third_party/blink/renderer/platform/antidetect/font_set_mac.h"
#include "third_party/blink/renderer/platform/fonts/mac/font_matcher_mac.h"
#include "third_party/blink/renderer/platform/fonts/web_font_typeface_factory.h"
#include "third_party/skia/include/core/SkData.h"
#include "third_party/skia/include/core/SkString.h"
#include "third_party/skia/include/core/SkTypeface.h"

namespace blink {
namespace antidetect {

namespace {

using base::apple::ScopedCFTypeRef;

constexpr char kFontFilesSwitch[] = "antidetect-font-files";
constexpr int kOpszTag = ('o' << 24) | ('p' << 16) | ('s' << 8) | 'z';

// The style words that name a weight. A wanted weight word rules out the
// default face of a variable font ("Roboto Thin" is not Roboto Regular).
constexpr std::string_view kWeightWords[] = {
    "thin",     "hairline", "extralight", "ultralight", "light",
    "semilight", "medium",  "semibold",   "demibold",   "demi",
    "bold",     "extrabold", "ultrabold", "heavy",      "black"};
// Style words that say nothing about width.
constexpr std::string_view kNeutralWords[] = {"regular", "italic", "oblique",
                                              "normal"};

struct SetFace {
  ScopedCFTypeRef<CTFontDescriptorRef> descriptor;
  std::string family;
  std::set<std::string> words ALLOW_DISCOURAGED_TYPE("built once, read by threads");
  // "<OS folder>/<file name>": CoreText reports a set file by its resolved
  // path, and the folder and file names stay the same.
  std::string file;
  float weight = 400;
  float width = 0;
  bool italic = false;
  bool named_instance = false;
  // The instance value of 'opsz', else the axis default.
  std::optional<double> opsz;
};

struct SkiaFace {
  std::string family;
  sk_sp<SkTypeface> typeface;
};

struct FontSetIndex {
  std::vector<SetFace> faces ALLOW_DISCOURAGED_TYPE("built once, read by threads");
  std::vector<SkiaFace> skia_faces ALLOW_DISCOURAGED_TYPE("built once, read by threads");
  std::set<std::string> files ALLOW_DISCOURAGED_TYPE("built once, read by threads");
};

struct Want {
  float weight;
  float width;
  bool italic;
};

std::string FileKey(const base::FilePath& path) {
  return path.DirName().BaseName().value() + "/" + path.BaseName().value();
}

std::set<std::string> SplitWords(std::string_view text) {
  std::set<std::string> words;
  for (std::string_view word : base::SplitStringPiece(
           text, " ", base::TRIM_WHITESPACE, base::SPLIT_WANT_NONEMPTY)) {
    words.insert(base::ToLowerASCII(word));
  }
  return words;
}

template <typename T>
ScopedCFTypeRef<T> CopyAttribute(CTFontDescriptorRef descriptor,
                                 CFStringRef key) {
  ScopedCFTypeRef<CFTypeRef> value(
      CTFontDescriptorCopyAttribute(descriptor, key));
  return ScopedCFTypeRef<T>(base::apple::CFCast<T>(value.get()),
                            base::scoped_policy::RETAIN);
}

float NumberIn(CFDictionaryRef dict, CFStringRef key, float fallback) {
  CFNumberRef number = base::apple::GetValueFromDictionary<CFNumberRef>(dict, key);
  float value = fallback;
  return number && CFNumberGetValue(number, kCFNumberFloatType, &value)
             ? value
             : fallback;
}

SetFace ReadFace(CTFontDescriptorRef descriptor, const std::string& file) {
  SetFace face;
  face.descriptor.reset(descriptor, base::scoped_policy::RETAIN);
  face.file = file;
  if (ScopedCFTypeRef<CFStringRef> family =
          CopyAttribute<CFStringRef>(descriptor, kCTFontFamilyNameAttribute)) {
    face.family = base::ToLowerASCII(base::SysCFStringRefToUTF8(family.get()));
  }
  if (ScopedCFTypeRef<CFStringRef> style =
          CopyAttribute<CFStringRef>(descriptor, kCTFontStyleNameAttribute)) {
    face.words = SplitWords(base::SysCFStringRefToUTF8(style.get()));
  }
  ScopedCFTypeRef<CFDictionaryRef> variation =
      CopyAttribute<CFDictionaryRef>(descriptor, kCTFontVariationAttribute);
  face.named_instance = variation && CFDictionaryGetCount(variation.get()) > 0;
  ScopedCFTypeRef<CFNumberRef> opsz_tag(
      CFNumberCreate(kCFAllocatorDefault, kCFNumberIntType, &kOpszTag));
  CFNumberRef opsz =
      variation ? base::apple::CFCast<CFNumberRef>(
                      CFDictionaryGetValue(variation.get(), opsz_tag.get()))
                : nullptr;
  double opsz_value = 0;
  if (opsz && CFNumberGetValue(opsz, kCFNumberDoubleType, &opsz_value)) {
    face.opsz = opsz_value;
  } else {
    ScopedCFTypeRef<CTFontRef> font(
        CTFontCreateWithFontDescriptor(descriptor, 0, nullptr));
    face.opsz = OpszAxisDefault(font.get());
  }
  if (ScopedCFTypeRef<CFDictionaryRef> traits =
          CopyAttribute<CFDictionaryRef>(descriptor, kCTFontTraitsAttribute)) {
    face.weight = ToCssFontWeight(NumberIn(traits.get(), kCTFontWeightTrait, 0));
    face.width = NumberIn(traits.get(), kCTFontWidthTrait, 0);
    CFNumberRef symbolic = base::apple::GetValueFromDictionary<CFNumberRef>(
        traits.get(), kCTFontSymbolicTrait);
    int64_t symbolic_traits = 0;
    if (symbolic &&
        CFNumberGetValue(symbolic, kCFNumberSInt64Type, &symbolic_traits)) {
      face.italic = symbolic_traits & kCTFontTraitItalic;
    }
  }
  return face;
}

void AddSkiaFace(const base::FilePath& path, FontSetIndex& index) {
  sk_sp<SkData> data = SkData::MakeFromFileName(path.value().c_str());
  sk_sp<SkTypeface> typeface;
  if (!data || !WebFontTypefaceFactory::CreateTypeface(data, typeface) ||
      !typeface) {
    LOG(ERROR) << "antidetect: neither CoreText nor Skia reads font set file "
               << path;
    return;
  }
  SkString family;
  typeface->getFamilyName(&family);
  index.skia_faces.push_back(
      {base::ToLowerASCII(std::string_view(family.c_str(), family.size())),
       std::move(typeface)});
}

// CoreText measures a COLRv1 face but draws its glyphs blank (macOS 26:
// Noto Color Emoji of Android 13 and later). Blink draws a COLRv1 web font
// with Fontations, so the set face goes there too.
bool IsColrV1(CTFontDescriptorRef descriptor) {
  constexpr CTFontTableTag kColrTag = ('C' << 24) | ('O' << 16) | ('L' << 8) | 'R';
  ScopedCFTypeRef<CTFontRef> font(
      CTFontCreateWithFontDescriptor(descriptor, 0, nullptr));
  ScopedCFTypeRef<CFDataRef> colr(
      CTFontCopyTable(font.get(), kColrTag, kCTFontTableOptionNoOptions));
  if (!colr || CFDataGetLength(colr.get()) < 2) {
    return false;
  }
  base::span<const uint8_t> bytes = base::apple::CFDataToSpan(colr.get());
  return ((bytes[0] << 8) | bytes[1]) >= 1;
}

FontSetIndex BuildIndex() {
  FontSetIndex index;
  std::optional<base::Value> files = base::JSONReader::Read(
      base::CommandLine::ForCurrentProcess()->GetSwitchValueUTF8(
          kFontFilesSwitch),
      base::JSON_PARSE_CHROMIUM_EXTENSIONS);
  if (!files || !files->is_list()) {
    return index;
  }
  for (const base::Value& item : files->GetList()) {
    const std::string* text = item.GetIfString();
    if (!text) {
      continue;
    }
    const base::FilePath path(*text);
    const std::string key = FileKey(path);
    ScopedCFTypeRef<CFURLRef> url = base::apple::FilePathToCFURL(path);
    ScopedCFTypeRef<CFArrayRef> descriptors(
        url ? CTFontManagerCreateFontDescriptorsFromURL(url.get()) : nullptr);
    if (!descriptors || CFArrayGetCount(descriptors.get()) == 0 ||
        IsColrV1(static_cast<CTFontDescriptorRef>(
            CFArrayGetValueAtIndex(descriptors.get(), 0)))) {
      AddSkiaFace(path, index);
      continue;
    }
    index.files.insert(key);
    for (CFIndex i = 0; i < CFArrayGetCount(descriptors.get()); ++i) {
      index.faces.push_back(
          ReadFace(static_cast<CTFontDescriptorRef>(
                       CFArrayGetValueAtIndex(descriptors.get(), i)),
                   key));
    }
  }
  return index;
}

const FontSetIndex& Index() {
  static const base::NoDestructor<FontSetIndex> index(BuildIndex());
  return *index;
}

bool ClaimsOtherOs() {
  return FontPolicyActive() &&
         GetClaimedFontBackend() != ClaimedFontBackend::kCoreText;
}

template <typename Words>
bool Contains(const Words& words, std::string_view word) {
  for (std::string_view entry : words) {
    if (entry == word) {
      return true;
    }
  }
  return false;
}

// Extra style words count against a face, so "Roboto Thin" takes Thin and
// not Condensed Thin.
float Score(const SetFace& face, const Want& want,
            const std::set<std::string>& wanted) {
  float extra = 0;
  for (const std::string& word : face.words) {
    if (!wanted.contains(word) && !Contains(kWeightWords, word) &&
        !Contains(kNeutralWords, word)) {
      extra += 100;
    }
  }
  return (face.italic != want.italic ? 10000 : 0) +
         std::fabs(face.weight - want.weight) +
         1000 * std::fabs(face.width - want.width) + extra;
}

const SetFace* Best(const std::vector<const SetFace*>& faces, const Want& want,
                    const std::set<std::string>& wanted) {
  const SetFace* best = nullptr;
  for (const SetFace* face : faces) {
    if (!best || Score(*face, want, wanted) < Score(*best, want, wanted)) {
      best = face;
    }
  }
  return best;
}

const SetFace* MatchStyleName(const std::vector<std::string>& words,
                              const Want& want) {
  for (size_t split = words.size() - 1; split > 0; --split) {
    const std::string base = base::JoinString(
        std::vector<std::string>(words.begin(), words.begin() + split), " ");
    const std::set<std::string> wanted(words.begin() + split, words.end());
    std::vector<const SetFace*> candidates;
    for (const SetFace& face : Index().faces) {
      if (face.family == base &&
          std::includes(face.words.begin(), face.words.end(), wanted.begin(),
                        wanted.end())) {
        candidates.push_back(&face);
      }
    }
    if (candidates.empty()) {
      continue;
    }
    // A variable font lists no named instance for its default face
    // ("Segoe UI Variable Text" has no "Regular Text"), so the default face
    // stands in for the regular weight, unless a weight word is wanted.
    bool regular = false;
    bool all_named = true;
    std::set<std::string> files;
    for (const SetFace* face : candidates) {
      regular |= std::fabs(face->weight - 400) < 1;
      all_named &= face->named_instance;
      files.insert(face->file);
    }
    bool weight_word = false;
    for (const std::string& word : wanted) {
      weight_word |= Contains(kWeightWords, word);
    }
    if (all_named && !regular && !weight_word) {
      for (const SetFace& face : Index().faces) {
        if (face.family == base && !face.named_instance &&
            files.contains(face.file)) {
          candidates.push_back(&face);
        }
      }
    }
    return Best(candidates, want, wanted);
  }
  return nullptr;
}

// CoreText sets 'opsz' of a default face to the font size (Roboto Flex). A
// claim of another OS keeps the face's own value.
ScopedCFTypeRef<CTFontRef> CreateSetFont(const SetFace& face, float size) {
  ScopedCFTypeRef<CTFontRef> font(
      CTFontCreateWithFontDescriptor(face.descriptor.get(), size, nullptr));
  return face.opsz ? WithOpticalSize(font.get(), *face.opsz) : font;
}

bool InFontSet(CTFontRef font) {
  ScopedCFTypeRef<CFURLRef> url(
      static_cast<CFURLRef>(CTFontCopyAttribute(font, kCTFontURLAttribute)));
  return url && Index().files.contains(
                    FileKey(base::apple::CFURLToFilePath(url.get())));
}

}  // namespace

bool FontSetOnly() {
  return ClaimsOtherOs() &&
         (!Index().faces.empty() || !Index().skia_faces.empty());
}

ScopedCFTypeRef<CTFontRef> MatchFontSetFamily(const AtomicString& family,
                                              FontSelectionValue weight,
                                              FontSelectionValue slant,
                                              FontSelectionValue stretch,
                                              float size) {
  if (!ClaimsOtherOs() || family.empty()) {
    return ScopedCFTypeRef<CTFontRef>();
  }
  const Want want{static_cast<float>(weight),
                  (static_cast<float>(stretch) - 100) / 100,
                  slant > kNormalSlopeValue};
  const std::string name = base::ToLowerASCII(family.Utf8());
  std::vector<const SetFace*> exact;
  for (const SetFace& face : Index().faces) {
    if (face.family == name) {
      exact.push_back(&face);
    }
  }
  const SetFace* face = Best(exact, want, {});
  if (!face) {
    const std::vector<std::string> words = base::SplitString(
        name, " ", base::TRIM_WHITESPACE, base::SPLIT_WANT_NONEMPTY);
    face = words.size() > 1 ? MatchStyleName(words, want) : nullptr;
  }
  if (face) {
    return CreateSetFont(*face, size);
  }
  ScopedCFTypeRef<CTFontRef> named =
      MatchFontFamily(family, weight, slant, stretch, size);
  return named && InFontSet(named.get()) ? named : ScopedCFTypeRef<CTFontRef>();
}

ScopedCFTypeRef<CTFontRef> MatchFontSetFamilyOrAlias(
    const AtomicString& family,
    FontSelectionValue weight,
    FontSelectionValue slant,
    FontSelectionValue stretch,
    float size) {
  ScopedCFTypeRef<CTFontRef> font =
      MatchFontSetFamily(family, weight, slant, stretch, size);
  if (font) {
    return font;
  }
  for (const AtomicString& alias : FontFamilyAliases(family)) {
    font = MatchFontSetFamily(alias, weight, slant, stretch, size);
    if (font) {
      return font;
    }
  }
  return font;
}

sk_sp<SkTypeface> FontSetSkiaTypeface(const AtomicString& family) {
  if (!FontPolicyActive() || family.empty()) {
    return nullptr;
  }
  const std::string name = base::ToLowerASCII(family.Utf8());
  for (const SkiaFace& face : Index().skia_faces) {
    if (face.family == name) {
      return face.typeface;
    }
  }
  return nullptr;
}

}  // namespace antidetect
}  // namespace blink
