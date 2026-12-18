// Registers the launch font set in a macOS renderer (hardware-leaks spec 2.4
// item 4). The browser passes the file list in --antidetect-font-files, and
// the renderer sandbox lets the renderer read the store folder of the set.
// Process scope keeps the files out of every other process of the user.
// It also holds the optical size rule of a claim of another OS.

#include "third_party/blink/renderer/platform/antidetect/font_set_mac.h"

#include <CoreText/CoreText.h>
#include <dispatch/dispatch.h>

#include <optional>
#include <string>

#include "base/apple/foundation_util.h"
#include "base/apple/scoped_cftyperef.h"
#include "base/command_line.h"
#include "base/files/file_path.h"
#include "base/json/json_reader.h"
#include "base/logging.h"
#include "third_party/blink/renderer/platform/antidetect/font_policy.h"

namespace blink {
namespace antidetect {

namespace {

// The private CoreText attribute that SkCTFontCreateExactCopy reads and sets.
CFStringRef OpticalSizeAttribute() {
  return CFSTR("NSCTFontOpticalSizeAttribute");
}
constexpr int kOpszTag = ('o' << 24) | ('p' << 16) | ('s' << 8) | 'z';

bool ClaimsOtherOs() {
  return FontPolicyActive() &&
         GetClaimedFontBackend() != ClaimedFontBackend::kCoreText;
}

// The 'opsz' value of the font: its variation value, else the axis default.
std::optional<double> OpszOf(CTFontRef font) {
  base::apple::ScopedCFTypeRef<CFDictionaryRef> variation(
      CTFontCopyVariation(font));
  base::apple::ScopedCFTypeRef<CFNumberRef> tag(
      CFNumberCreate(kCFAllocatorDefault, kCFNumberIntType, &kOpszTag));
  CFNumberRef current =
      variation ? base::apple::CFCast<CFNumberRef>(
                      CFDictionaryGetValue(variation.get(), tag.get()))
                : nullptr;
  double value = 0;
  if (current && CFNumberGetValue(current, kCFNumberDoubleType, &value)) {
    return value;
  }
  return OpszAxisDefault(font);
}

constexpr char kFontFilesSwitch[] = "antidetect-font-files";

base::apple::ScopedCFTypeRef<CFMutableArrayRef> FontUrls() {
  base::apple::ScopedCFTypeRef<CFMutableArrayRef> urls(
      CFArrayCreateMutable(kCFAllocatorDefault, 0, &kCFTypeArrayCallBacks));
  const std::string json =
      base::CommandLine::ForCurrentProcess()->GetSwitchValueUTF8(
          kFontFilesSwitch);
  std::optional<base::Value> parsed =
      base::JSONReader::Read(json, base::JSON_PARSE_CHROMIUM_EXTENSIONS);
  if (!parsed || !parsed->is_list()) {
    LOG(ERROR) << "antidetect: --" << kFontFilesSwitch
               << " is not a JSON list; the renderer draws with host fonts";
    return urls;
  }
  for (const base::Value& item : parsed->GetList()) {
    const std::string* path = item.GetIfString();
    if (!path) {
      continue;
    }
    base::apple::ScopedCFTypeRef<CFURLRef> url =
        base::apple::FilePathToCFURL(base::FilePath(*path));
    if (url) {
      CFArrayAppendValue(urls.get(), url.get());
    }
  }
  return urls;
}

}  // namespace

void RegisterFontSetFiles() {
  if (!base::CommandLine::ForCurrentProcess()->HasSwitch(kFontFilesSwitch)) {
    return;
  }
  base::apple::ScopedCFTypeRef<CFMutableArrayRef> urls = FontUrls();
  if (CFArrayGetCount(urls.get()) == 0) {
    return;
  }
  // The block API is asynchronous; the first font lookup must see the set.
  dispatch_semaphore_t done = dispatch_semaphore_create(0);
  CTFontManagerRegisterFontURLs(
      urls.get(), kCTFontManagerScopeProcess, /*enabled=*/true,
      ^bool(CFArrayRef errors, bool finished) {
        if (errors && CFArrayGetCount(errors) > 0) {
          LOG(ERROR) << "antidetect: CoreText refused "
                     << CFArrayGetCount(errors) << " font set files";
        }
        if (finished) {
          dispatch_semaphore_signal(done);
        }
        return true;
      });
  dispatch_semaphore_wait(done, DISPATCH_TIME_FOREVER);
}

std::optional<double> OpszAxisDefault(CTFontRef font) {
  base::apple::ScopedCFTypeRef<CFArrayRef> axes(CTFontCopyVariationAxes(font));
  if (!axes) {
    return std::nullopt;
  }
  base::apple::ScopedCFTypeRef<CFNumberRef> tag(
      CFNumberCreate(kCFAllocatorDefault, kCFNumberIntType, &kOpszTag));
  for (CFIndex i = 0; i < CFArrayGetCount(axes.get()); ++i) {
    CFDictionaryRef axis = base::apple::CFCast<CFDictionaryRef>(
        CFArrayGetValueAtIndex(axes.get(), i));
    CFNumberRef axis_tag =
        axis ? base::apple::GetValueFromDictionary<CFNumberRef>(
                   axis, kCTFontVariationAxisIdentifierKey)
             : nullptr;
    if (!axis_tag || !CFEqual(axis_tag, tag.get())) {
      continue;
    }
    CFNumberRef fallback = base::apple::GetValueFromDictionary<CFNumberRef>(
        axis, kCTFontVariationAxisDefaultValueKey);
    double value = 0;
    if (fallback && CFNumberGetValue(fallback, kCFNumberDoubleType, &value)) {
      return value;
    }
    return std::nullopt;
  }
  return std::nullopt;
}

OpticalSizing ClaimedOpticalSizing(OpticalSizing host) {
  return ClaimsOtherOs() ? OpticalSizing::kNone : host;
}

base::apple::ScopedCFTypeRef<CTFontRef> WithOpticalSize(CTFontRef font,
                                                        double opsz) {
  base::apple::ScopedCFTypeRef<CFNumberRef> value(
      CFNumberCreate(kCFAllocatorDefault, kCFNumberDoubleType, &opsz));
  const void* keys[] = {OpticalSizeAttribute()};
  const void* values[] = {value.get()};
  base::apple::ScopedCFTypeRef<CFDictionaryRef> attributes(CFDictionaryCreate(
      kCFAllocatorDefault, keys, values, 1, &kCFTypeDictionaryKeyCallBacks,
      &kCFTypeDictionaryValueCallBacks));
  base::apple::ScopedCFTypeRef<CTFontDescriptorRef> descriptor(
      CTFontDescriptorCreateWithAttributes(attributes.get()));
  return base::apple::ScopedCFTypeRef<CTFontRef>(
      CTFontCreateCopyWithAttributes(font, 0.0, nullptr, descriptor.get()));
}

base::apple::ScopedCFTypeRef<CTFontRef> PinClaimedOpticalSize(
    base::apple::ScopedCFTypeRef<CTFontRef> font) {
  if (!font || !ClaimsOtherOs()) {
    return font;
  }
  // A font that WithOpticalSize made reports its value as the variation.
  std::optional<double> opsz = OpszOf(font.get());
  return opsz ? WithOpticalSize(font.get(), *opsz) : font;
}

}  // namespace antidetect
}  // namespace blink
