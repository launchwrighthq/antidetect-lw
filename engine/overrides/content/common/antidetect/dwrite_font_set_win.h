// The faces of a launch font set on a Windows host (hardware-leaks spec 2.4).
// The browser builds its DirectWrite collection from them. A renderer that
// claims macOS groups the files of one family the same way, so the family the
// browser finds by name is the family the renderer draws.

#ifndef CONTENT_COMMON_ANTIDETECT_DWRITE_FONT_SET_WIN_H_
#define CONTENT_COMMON_ANTIDETECT_DWRITE_FONT_SET_WIN_H_

#include <dwrite_3.h>
#include <windows.h>
#include <wrl/client.h>

#include <vector>

namespace content::antidetect {

enum class FontNaming {
  // DirectWrite names each face and each named instance, as on Windows.
  kDirectWrite,
  // The family of a face is name ID 16, else name ID 1, as CoreText lists it.
  // DirectWrite would move "Sukhumvit Set Text" and "Arial Rounded MT Bold"
  // into other families. Named instances stay out: the 369 of SFNS.ttf alone
  // take DirectWrite 4 s to add.
  kCoreText,
};

struct FontSetFace;

class FontSetFaces {
 public:
  FontSetFaces(IDWriteFactory3* factory, FontNaming naming);
  FontSetFaces(const FontSetFaces&) = delete;
  FontSetFaces& operator=(const FontSetFaces&) = delete;
  ~FontSetFaces();

  // Adds the faces of `file`. A face without outline or bitmap tables draws
  // nothing, and a face whose family name starts with "." is one that CoreText
  // hides from a name lookup; both stay out.
  HRESULT AddFile(IDWriteFontFile* file);

  // The collection of the added faces. With kCoreText naming, a face that
  // DirectWrite also puts in its CoreText family comes first, so it wins a
  // weight, stretch and style tie, as in CoreText: "Hoefler Text" draws its
  // Regular face, not the Ornaments face of the same weight.
  HRESULT CreateCollection(IDWriteFontCollection** collection);

 private:
  Microsoft::WRL::ComPtr<IDWriteFactory3> factory_;
  const FontNaming naming_;
  Microsoft::WRL::ComPtr<IDWriteFontSetBuilder> builder_;
  std::vector<FontSetFace> deferred_;
};

// True in a child process whose device config lists fonts and claims macOS.
bool ChildClaimsCoreTextNaming();

// The collection of the files that `loader` enumerates for `key`, with
// kCoreText naming. A renderer builds one for each family it loads.
HRESULT CreateCoreTextCollection(IDWriteFactory* factory,
                                 IDWriteFontCollectionLoader* loader,
                                 const void* key,
                                 UINT32 key_size,
                                 IDWriteFontCollection** collection);

}  // namespace content::antidetect

#endif  // CONTENT_COMMON_ANTIDETECT_DWRITE_FONT_SET_WIN_H_
