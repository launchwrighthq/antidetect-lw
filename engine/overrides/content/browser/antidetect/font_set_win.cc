// The DirectWrite collection of the launch font set (hardware-leaks spec 2.4).

#include "content/browser/antidetect/font_set_win.h"

#include <wrl/client.h>

#include "base/logging.h"
#include "base/no_destructor.h"
#include "base/strings/string_util.h"
#include "content/browser/antidetect/font_set.h"
#include "content/common/antidetect/dwrite_font_set_win.h"

namespace content::antidetect {

namespace {

namespace mswr = Microsoft::WRL;

struct BuiltCollection {
  HRESULT hr = E_FAIL;
  mswr::ComPtr<IDWriteFontCollection> collection;
};

BuiltCollection Build(IDWriteFactory3* factory, const FontSet& set) {
  BuiltCollection built;
  FontSetFaces faces(factory, base::StartsWith(set.os_key, "macos-")
                                  ? FontNaming::kCoreText
                                  : FontNaming::kDirectWrite);
  for (const base::FilePath& path : set.files) {
    mswr::ComPtr<IDWriteFontFile> file;
    built.hr =
        factory->CreateFontFileReference(path.value().c_str(), nullptr, &file);
    if (SUCCEEDED(built.hr)) {
      built.hr = faces.AddFile(file.Get());
    }
    if (FAILED(built.hr)) {
      LOG(ERROR) << "antidetect: DirectWrite cannot read font set file "
                 << path << " (HRESULT " << std::hex << built.hr
                 << "); run tools/collect-os-fonts.sh again";
      return built;
    }
  }
  built.hr = faces.CreateCollection(&built.collection);
  return built;
}

}  // namespace

HRESULT CreateFontSetCollection(IDWriteFactory3* factory,
                                const FontSet& set,
                                IDWriteFontCollection** collection) {
  // Each renderer gets its own font proxy, and the build reads every face of
  // the set (0.7 s for macos-15), so the browser builds it once. The factory
  // is the shared DirectWrite factory of the process.
  static const base::NoDestructor<BuiltCollection> built(Build(factory, set));
  if (FAILED(built->hr)) {
    return built->hr;
  }
  return built->collection.CopyTo(collection);
}

}  // namespace content::antidetect
