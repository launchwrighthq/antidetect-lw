// The DirectWrite collection of the launch font set on a Windows host
// (hardware-leaks spec 2.4 item 3). The browser-side font proxy serves this
// collection to every renderer instead of the system collection, so a page
// finds, measures and falls back only within the set's files.

#ifndef CONTENT_BROWSER_ANTIDETECT_FONT_SET_WIN_H_
#define CONTENT_BROWSER_ANTIDETECT_FONT_SET_WIN_H_

#include <dwrite_3.h>
#include <windows.h>

namespace content::antidetect {

struct FontSet;

// The collection of the faces that AddFontFileFaces keeps from the files of
// the set, named as CoreText names them for a macOS set. Every call returns
// the collection of the first. A file that DirectWrite cannot read fails the
// call with its HRESULT.
HRESULT CreateFontSetCollection(IDWriteFactory3* factory,
                                const FontSet& set,
                                IDWriteFontCollection** collection);

}  // namespace content::antidetect

#endif  // CONTENT_BROWSER_ANTIDETECT_FONT_SET_WIN_H_
