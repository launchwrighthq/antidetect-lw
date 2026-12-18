// The faces of a launch font set on a Windows host (hardware-leaks spec 2.4).

#include "content/common/antidetect/dwrite_font_set_win.h"

#include <algorithm>
#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/command_line.h"
#include "base/numerics/safe_conversions.h"
#include "base/values.h"
#include "third_party/blink/public/common/antidetect/device_config.h"

namespace content::antidetect {

namespace mswr = Microsoft::WRL;

// A localized string: locale, then value.
using Names = std::vector<std::pair<std::wstring, std::wstring>>;

struct FontSetFace {
  mswr::ComPtr<IDWriteFontFaceReference> reference;
  Names family;
  // With kCoreText naming: the properties of the face, family names included.
  std::vector<std::pair<DWRITE_FONT_PROPERTY_ID, Names>> properties;
};

namespace {

constexpr UINT32 kOutlineTables[] = {
    DWRITE_MAKE_OPENTYPE_TAG('g', 'l', 'y', 'f'),
    DWRITE_MAKE_OPENTYPE_TAG('C', 'F', 'F', ' '),
    DWRITE_MAKE_OPENTYPE_TAG('C', 'F', 'F', '2'),
    DWRITE_MAKE_OPENTYPE_TAG('s', 'b', 'i', 'x'),
    DWRITE_MAKE_OPENTYPE_TAG('C', 'B', 'D', 'T'),
    DWRITE_MAKE_OPENTYPE_TAG('C', 'O', 'L', 'R'),
    DWRITE_MAKE_OPENTYPE_TAG('S', 'V', 'G', ' '),
};

bool HasOutlines(IDWriteFontFace3* face) {
  for (UINT32 tag : kOutlineTables) {
    const void* data = nullptr;
    UINT32 size = 0;
    void* context = nullptr;
    BOOL exists = FALSE;
    if (SUCCEEDED(face->TryGetFontTable(tag, &data, &size, &context,
                                        &exists)) &&
        exists) {
      face->ReleaseFontTable(context);
      return true;
    }
  }
  return false;
}

HRESULT ReadNames(IDWriteLocalizedStrings* strings, Names& out) {
  for (UINT32 i = 0; i < strings->GetCount(); ++i) {
    UINT32 locale_length = 0;
    UINT32 value_length = 0;
    HRESULT hr = strings->GetLocaleNameLength(i, &locale_length);
    if (SUCCEEDED(hr)) {
      hr = strings->GetStringLength(i, &value_length);
    }
    if (FAILED(hr)) {
      return hr;
    }
    std::wstring locale(locale_length + 1, L'\0');
    std::wstring value(value_length + 1, L'\0');
    hr = strings->GetLocaleName(i, locale.data(), locale_length + 1);
    if (SUCCEEDED(hr)) {
      hr = strings->GetString(i, value.data(), value_length + 1);
    }
    if (FAILED(hr)) {
      return hr;
    }
    locale.resize(locale_length);
    value.resize(value_length);
    out.emplace_back(std::move(locale), std::move(value));
  }
  return S_OK;
}

HRESULT CoreTextFamilyNames(IDWriteFontFace3* face, Names& out) {
  for (DWRITE_INFORMATIONAL_STRING_ID id :
       {DWRITE_INFORMATIONAL_STRING_TYPOGRAPHIC_FAMILY_NAMES,
        DWRITE_INFORMATIONAL_STRING_WIN32_FAMILY_NAMES}) {
    mswr::ComPtr<IDWriteLocalizedStrings> strings;
    BOOL exists = FALSE;
    HRESULT hr = face->GetInformationalStrings(id, &strings, &exists);
    if (FAILED(hr)) {
      return hr;
    }
    if (exists) {
      return ReadNames(strings.Get(), out);
    }
  }
  return S_OK;
}

bool Hidden(const Names& family) {
  return std::ranges::any_of(family, [](const auto& name) {
    return name.second.starts_with(L'.');
  });
}

bool SharesName(const Names& a, const Names& b) {
  return std::ranges::any_of(a, [&](const auto& name) {
    return std::ranges::any_of(
        b, [&](const auto& other) { return other.second == name.second; });
  });
}

// The faces of `file` that a page may draw with. `all` is false when a face
// stays out.
HRESULT KeptFaces(IDWriteFactory3* factory,
                  IDWriteFontFile* file,
                  std::vector<FontSetFace>& kept,
                  bool& all) {
  BOOL supported = FALSE;
  DWRITE_FONT_FILE_TYPE file_type;
  UINT32 face_count = 0;
  HRESULT hr = file->Analyze(&supported, &file_type, nullptr, &face_count);
  if (FAILED(hr)) {
    return hr;
  }
  if (!supported) {
    return DWRITE_E_FILEFORMAT;
  }
  all = true;
  for (UINT32 index = 0; index < face_count; ++index) {
    FontSetFace face;
    mswr::ComPtr<IDWriteFontFace3> font_face;
    hr = factory->CreateFontFaceReference(
        file, index, DWRITE_FONT_SIMULATIONS_NONE, &face.reference);
    if (SUCCEEDED(hr)) {
      hr = face.reference->CreateFontFace(&font_face);
    }
    if (SUCCEEDED(hr)) {
      hr = CoreTextFamilyNames(font_face.Get(), face.family);
    }
    if (FAILED(hr)) {
      return hr;
    }
    if (!HasOutlines(font_face.Get()) || Hidden(face.family)) {
      all = false;
      continue;
    }
    kept.push_back(std::move(face));
  }
  return S_OK;
}

// Fills the properties of each face of one file from those DirectWrite
// derives, with the CoreText family as both family names. `primary` is true
// for a face that DirectWrite also puts in that family.
HRESULT DeriveCoreTextProperties(IDWriteFactory3* factory,
                                 std::vector<FontSetFace>& kept,
                                 std::vector<bool>& primary) {
  mswr::ComPtr<IDWriteFontSetBuilder> probe;
  HRESULT hr = factory->CreateFontSetBuilder(&probe);
  for (size_t i = 0; SUCCEEDED(hr) && i < kept.size(); ++i) {
    hr = probe->AddFontFaceReference(kept[i].reference.Get());
  }
  mswr::ComPtr<IDWriteFontSet> derived;
  if (SUCCEEDED(hr)) {
    hr = probe->CreateFontSet(&derived);
  }
  if (FAILED(hr)) {
    return hr;
  }
  primary.assign(kept.size(), false);
  for (UINT32 i = 0; i < derived->GetFontCount(); ++i) {
    mswr::ComPtr<IDWriteFontFaceReference> reference;
    hr = derived->GetFontFaceReference(i, &reference);
    if (FAILED(hr)) {
      return hr;
    }
    // Every face of `kept` is in one file, so its index names it.
    auto match = std::ranges::find_if(kept, [&](const FontSetFace& face) {
      return face.reference->GetFontFaceIndex() ==
             reference->GetFontFaceIndex();
    });
    if (match == kept.end()) {
      return E_UNEXPECTED;
    }
    for (int id = DWRITE_FONT_PROPERTY_ID_WEIGHT_STRETCH_STYLE_FAMILY_NAME;
         id <= DWRITE_FONT_PROPERTY_ID_TYPOGRAPHIC_FACE_NAME; ++id) {
      const auto property = static_cast<DWRITE_FONT_PROPERTY_ID>(id);
      mswr::ComPtr<IDWriteLocalizedStrings> strings;
      BOOL exists = FALSE;
      hr = derived->GetPropertyValues(i, property, &exists, &strings);
      Names names;
      if (SUCCEEDED(hr) && exists) {
        hr = ReadNames(strings.Get(), names);
      }
      if (FAILED(hr)) {
        return hr;
      }
      if (property ==
          DWRITE_FONT_PROPERTY_ID_WEIGHT_STRETCH_STYLE_FAMILY_NAME) {
        primary[match - kept.begin()] = SharesName(names, match->family);
      }
      if (property ==
              DWRITE_FONT_PROPERTY_ID_WEIGHT_STRETCH_STYLE_FAMILY_NAME ||
          property == DWRITE_FONT_PROPERTY_ID_TYPOGRAPHIC_FAMILY_NAME) {
        names = match->family;
      }
      match->properties.emplace_back(property, std::move(names));
    }
  }
  return S_OK;
}

HRESULT AddWithProperties(const FontSetFace& face,
                          IDWriteFontSetBuilder* builder) {
  std::vector<DWRITE_FONT_PROPERTY> properties;
  for (const auto& [property, names] : face.properties) {
    for (const auto& [locale, value] : names) {
      properties.push_back({property, value.c_str(), locale.c_str()});
    }
  }
  return builder->AddFontFaceReference(
      face.reference.Get(), properties.data(),
      base::checked_cast<UINT32>(properties.size()));
}

bool ReadCoreTextClaim() {
  const std::optional<base::DictValue> config =
      blink::antidetect::ReadDeviceConfig(
          *base::CommandLine::ForCurrentProcess());
  if (!config) {
    return false;
  }
  const base::ListValue* fonts = config->FindList("fonts");
  const std::string* platform =
      config->FindStringByDottedPath("navigator.userAgentData.platform");
  return fonts && !fonts->empty() && platform && *platform == "macOS";
}

}  // namespace

FontSetFaces::FontSetFaces(IDWriteFactory3* factory, FontNaming naming)
    : factory_(factory), naming_(naming) {}

FontSetFaces::~FontSetFaces() = default;

HRESULT FontSetFaces::AddFile(IDWriteFontFile* file) {
  HRESULT hr = S_OK;
  if (!builder_) {
    hr = factory_->CreateFontSetBuilder(&builder_);
  }
  std::vector<FontSetFace> kept;
  bool all = false;
  if (SUCCEEDED(hr)) {
    hr = KeptFaces(factory_.Get(), file, kept, all);
  }
  if (FAILED(hr)) {
    return hr;
  }
  if (naming_ == FontNaming::kDirectWrite) {
    mswr::ComPtr<IDWriteFontSetBuilder1> builder1;
    if (all && SUCCEEDED(builder_.As(&builder1))) {
      return builder1->AddFontFile(file);
    }
    for (const FontSetFace& face : kept) {
      hr = builder_->AddFontFaceReference(face.reference.Get());
      if (FAILED(hr)) {
        return hr;
      }
    }
    return S_OK;
  }
  std::vector<bool> primary;
  hr = DeriveCoreTextProperties(factory_.Get(), kept, primary);
  for (size_t i = 0; SUCCEEDED(hr) && i < kept.size(); ++i) {
    if (primary[i]) {
      hr = AddWithProperties(kept[i], builder_.Get());
    } else {
      deferred_.push_back(std::move(kept[i]));
    }
  }
  return hr;
}

HRESULT FontSetFaces::CreateCollection(IDWriteFontCollection** collection) {
  HRESULT hr = S_OK;
  if (!builder_) {
    hr = factory_->CreateFontSetBuilder(&builder_);
  }
  for (size_t i = 0; SUCCEEDED(hr) && i < deferred_.size(); ++i) {
    hr = AddWithProperties(deferred_[i], builder_.Get());
  }
  deferred_.clear();
  mswr::ComPtr<IDWriteFontSet> font_set;
  if (SUCCEEDED(hr)) {
    hr = builder_->CreateFontSet(&font_set);
  }
  mswr::ComPtr<IDWriteFontCollection1> collection1;
  if (SUCCEEDED(hr)) {
    hr = factory_->CreateFontCollectionFromFontSet(font_set.Get(),
                                                   &collection1);
  }
  if (FAILED(hr)) {
    return hr;
  }
  return collection1->QueryInterface(IID_PPV_ARGS(collection));
}

bool ChildClaimsCoreTextNaming() {
  static const bool claimed = ReadCoreTextClaim();
  return claimed;
}

HRESULT CreateCoreTextCollection(IDWriteFactory* factory,
                                 IDWriteFontCollectionLoader* loader,
                                 const void* key,
                                 UINT32 key_size,
                                 IDWriteFontCollection** collection) {
  mswr::ComPtr<IDWriteFactory3> factory3;
  HRESULT hr = factory->QueryInterface(IID_PPV_ARGS(&factory3));
  mswr::ComPtr<IDWriteFontFileEnumerator> files;
  if (SUCCEEDED(hr)) {
    hr = loader->CreateEnumeratorFromKey(factory, key, key_size, &files);
  }
  if (FAILED(hr)) {
    return hr;
  }
  FontSetFaces faces(factory3.Get(), FontNaming::kCoreText);
  while (true) {
    BOOL has_file = FALSE;
    hr = files->MoveNext(&has_file);
    if (FAILED(hr) || !has_file) {
      break;
    }
    mswr::ComPtr<IDWriteFontFile> file;
    hr = files->GetCurrentFontFile(&file);
    if (SUCCEEDED(hr)) {
      hr = faces.AddFile(file.Get());
    }
    if (FAILED(hr)) {
      break;
    }
  }
  if (FAILED(hr)) {
    return hr;
  }
  return faces.CreateCollection(collection);
}

}  // namespace content::antidetect
