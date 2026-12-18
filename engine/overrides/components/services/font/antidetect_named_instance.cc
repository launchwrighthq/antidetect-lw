// Face choices of a Linux host that follow the claimed OS (hardware-leaks spec
// D4).

#include "components/services/font/antidetect_named_instance.h"

#include <fontconfig/fontconfig.h>

#include <cmath>
#include <optional>
#include <set>
#include <string_view>
#include <utility>
#include <vector>

#include "base/command_line.h"
#include "base/compiler_specific.h"
#include "base/containers/span.h"
#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/json/json_reader.h"
#include "base/strings/string_split.h"
#include "base/strings/string_util.h"
#include "base/values.h"
#include "ui/gfx/linux/fontconfig_util.h"

namespace font_service::antidetect {

namespace {

constexpr char kFontSetSwitch[] = "antidetect-font-set";

struct Face {
  std::string file;
  int index = 0;
  double weight = 400;
  int width = FC_WIDTH_NORMAL;
  bool italic = false;
  bool named_instance = false;
  std::set<std::string> words;
};

// The weight words of a style name, as CoreText reads them when the OS/2
// weight class is regular. "demi" covers "Demi" and "DemiBold" split forms.
constexpr std::pair<std::string_view, int> kWeightWords[] = {
    {"thin", 100},     {"hairline", 100},  {"extralight", 200},
    {"ultralight", 200}, {"light", 300},   {"medium", 500},
    {"semibold", 600}, {"demibold", 600},  {"demi", 600},
    {"bold", 700},     {"extrabold", 800}, {"ultrabold", 800},
    {"heavy", 900},    {"black", 900},
};

std::optional<Face> ReadFace(FcPattern* pattern) {
  FcChar8* file = nullptr;
  if (FcPatternGetString(pattern, FC_FILE, 0, &file) != FcResultMatch) {
    return std::nullopt;
  }
  Face face;
  face.file = reinterpret_cast<const char*>(file);
  FcPatternGetInteger(pattern, FC_INDEX, 0, &face.index);
  double fc_weight = FC_WEIGHT_REGULAR;
  int fc_weight_int = FC_WEIGHT_REGULAR;
  if (FcPatternGetDouble(pattern, FC_WEIGHT, 0, &fc_weight) != FcResultMatch &&
      FcPatternGetInteger(pattern, FC_WEIGHT, 0, &fc_weight_int) ==
          FcResultMatch) {
    fc_weight = fc_weight_int;
  }
  face.weight = FcWeightToOpenTypeDouble(fc_weight);
  FcPatternGetInteger(pattern, FC_WIDTH, 0, &face.width);
  int slant = FC_SLANT_ROMAN;
  FcPatternGetInteger(pattern, FC_SLANT, 0, &slant);
  face.italic = slant != FC_SLANT_ROMAN;
  return face;
}

bool BoolOf(FcPattern* pattern, const char* object) {
  FcBool value = FcFalse;
  return FcPatternGetBool(pattern, object, 0, &value) == FcResultMatch &&
         value;
}

std::set<std::string> StyleWords(FcPattern* pattern) {
  std::set<std::string> words;
  FcChar8* style = nullptr;
  for (int i = 0;
       FcPatternGetString(pattern, FC_STYLE, i, &style) == FcResultMatch; ++i) {
    for (std::string_view word : base::SplitStringPiece(
             reinterpret_cast<const char*>(style), " ", base::TRIM_WHITESPACE,
             base::SPLIT_WANT_NONEMPTY)) {
      words.insert(base::ToLowerASCII(word));
    }
  }
  return words;
}

// Every face of the family except the variable font itself.
std::vector<Face> FamilyFaces(const std::string& family) {
  std::vector<Face> faces;
  FcPattern* query = FcPatternCreate();
  FcPatternAddString(query, FC_FAMILY,
                     reinterpret_cast<const FcChar8*>(family.c_str()));
  FcObjectSet* objects =
      FcObjectSetBuild(FC_FILE, FC_INDEX, FC_STYLE, FC_WEIGHT, FC_WIDTH,
                       FC_SLANT, FC_NAMED_INSTANCE, FC_VARIABLE, nullptr);
  FcFontSet* set = FcFontList(gfx::GetGlobalFontConfig(), query, objects);
  FcObjectSetDestroy(objects);
  FcPatternDestroy(query);
  if (!set) {
    return faces;
  }
  // SAFETY: fontconfig gives nfont patterns at fonts.
  const base::span<FcPattern*> patterns = UNSAFE_BUFFERS(
      base::span(set->fonts, static_cast<size_t>(set->nfont)));
  for (FcPattern* pattern : patterns) {
    if (BoolOf(pattern, FC_VARIABLE)) {
      continue;
    }
    std::optional<Face> face = ReadFace(pattern);
    if (!face) {
      continue;
    }
    face->named_instance = BoolOf(pattern, FC_NAMED_INSTANCE);
    face->words = StyleWords(pattern);
    faces.push_back(std::move(*face));
  }
  FcFontSetDestroy(set);
  return faces;
}

double Score(const Face& face, const SkFontStyle& requested) {
  const bool want_italic = requested.slant() != SkFontStyle::kUpright_Slant;
  return (face.italic != want_italic ? 10000 : 0) +
         std::fabs(face.weight - requested.weight());
}

const Face* Nearest(const std::vector<Face>& faces,
                    const SkFontStyle& requested) {
  const Face* best = nullptr;
  for (const Face& face : faces) {
    if (!best || Score(face, requested) < Score(*best, requested)) {
      best = &face;
    }
  }
  return best;
}

double CoreTextWeight(const Face& face) {
  if (std::fabs(face.weight - 400) >= 1) {
    return face.weight;
  }
  for (const auto& [word, weight] : kWeightWords) {
    if (face.words.contains(std::string(word))) {
      return weight;
    }
  }
  return face.weight;
}

bool ReadMacFontSet() {
  const base::CommandLine& command_line =
      *base::CommandLine::ForCurrentProcess();
  std::string text;
  if (!command_line.HasSwitch(kFontSetSwitch) ||
      !base::ReadFileToString(command_line.GetSwitchValuePath(kFontSetSwitch),
                              &text)) {
    return false;
  }
  std::optional<base::Value> json =
      base::JSONReader::Read(text, base::JSON_PARSE_CHROMIUM_EXTENSIONS);
  const std::string* os_key =
      json && json->is_dict() ? json->GetDict().FindString("osKey") : nullptr;
  return os_key && base::StartsWith(*os_key, "macos-");
}

bool MacFontSet() {
  static const bool mac = ReadMacFontSet();
  return mac;
}

}  // namespace

bool MatchNamedInstance(const std::string& family,
                        const SkFontStyle& requested,
                        SkFontConfigInterface::FontIdentity* identity,
                        SkString* out_family,
                        SkFontStyle* out_style) {
  const size_t space = family.rfind(' ');
  if (space == std::string::npos || space == 0 || space + 1 == family.size()) {
    return false;
  }
  const std::string base_family = family.substr(0, space);
  const std::string word = base::ToLowerASCII(family.substr(space + 1));
  std::vector<Face> instances;
  std::vector<Face> defaults;
  for (Face& face : FamilyFaces(base_family)) {
    if (!face.named_instance) {
      defaults.push_back(face);
    } else if (face.words.contains(word)) {
      instances.push_back(face);
    }
  }
  if (instances.empty()) {
    return false;
  }
  bool has_regular = false;
  for (const Face& face : instances) {
    has_regular |=
        std::fabs(face.weight - static_cast<int>(SkFontStyle::kNormal_Weight)) <
        1;
  }
  if (!has_regular) {
    instances.insert(instances.end(), defaults.begin(), defaults.end());
  }
  const Face* face = Nearest(instances, requested);
  identity->fString.set(face->file.c_str());
  identity->fTTCIndex = face->index;
  out_family->set(family.c_str());
  *out_style = SkFontStyle(static_cast<int>(std::lround(face->weight)),
                           requested.width(),
                           face->italic ? SkFontStyle::kItalic_Slant
                                        : SkFontStyle::kUpright_Slant);
  return true;
}

void PreferStyleNamedWeight(const std::string& family,
                            const SkFontStyle& requested,
                            SkFontConfigInterface::FontIdentity* identity,
                            SkFontStyle* out_style) {
  if (!MacFontSet()) {
    return;
  }
  std::vector<Face> faces = FamilyFaces(family);
  const Face* current = nullptr;
  for (const Face& face : faces) {
    if (face.file == identity->fString.c_str() &&
        face.index == identity->fTTCIndex) {
      current = &face;
    }
  }
  if (!current || current->named_instance) {
    return;
  }
  std::vector<Face> candidates;
  for (const Face& face : faces) {
    if (!face.named_instance && face.width == current->width) {
      candidates.push_back(face);
      candidates.back().weight = CoreTextWeight(face);
    }
  }
  Face current_weighed = *current;
  current_weighed.weight = CoreTextWeight(*current);
  const Face* best = Nearest(candidates, requested);
  if (!best || Score(*best, requested) >= Score(current_weighed, requested)) {
    return;
  }
  identity->fString.set(best->file.c_str());
  identity->fTTCIndex = best->index;
  *out_style = SkFontStyle(static_cast<int>(std::lround(best->weight)),
                           requested.width(),
                           best->italic ? SkFontStyle::kItalic_Slant
                                        : SkFontStyle::kUpright_Slant);
}

}  // namespace font_service::antidetect
