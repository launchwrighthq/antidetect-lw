// Face choices of a Linux host that follow the claimed OS (hardware-leaks spec
// D4). DirectWrite lists each optical-size instance of a Windows variable font
// as its own family, such as "Segoe UI Variable Display" or "Sitka Banner".
// fontconfig lists only the base family and puts the instance in the style.

#ifndef COMPONENTS_SERVICES_FONT_ANTIDETECT_NAMED_INSTANCE_H_
#define COMPONENTS_SERVICES_FONT_ANTIDETECT_NAMED_INSTANCE_H_

#include <string>

#include "third_party/skia/include/core/SkFontStyle.h"
#include "third_party/skia/include/core/SkString.h"
#include "third_party/skia/include/ports/SkFontConfigInterface.h"

namespace font_service::antidetect {

// Splits the family into a base family and its last word, and picks the
// named instance of the base family whose style holds that word and whose
// weight and slant are nearest the request. The default face stands in for
// the regular weight when no named instance has it (fontconfig drops the
// instance that equals the default). False when no instance holds the word.
bool MatchNamedInstance(const std::string& family,
                        const SkFontStyle& requested,
                        SkFontConfigInterface::FontIdentity* identity,
                        SkString* out_family,
                        SkFontStyle* out_style);

// On a macOS font set, re-picks the face of the matched family the way
// CoreText weighs it: a face whose OS/2 weight is regular but whose style name
// holds a weight word (SignPainter "HouseScript Semibold") counts at that
// weight. fontconfig sees two regular faces there and takes the newer one.
void PreferStyleNamedWeight(const std::string& family,
                            const SkFontStyle& requested,
                            SkFontConfigInterface::FontIdentity* identity,
                            SkFontStyle* out_style);

}  // namespace font_service::antidetect

#endif  // COMPONENTS_SERVICES_FONT_ANTIDETECT_NAMED_INSTANCE_H_
