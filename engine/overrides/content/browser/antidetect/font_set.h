// The private font set of a launch in the browser (hardware-leaks spec 2.4,
// D4). The core writes it as the --antidetect-font-set JSON file:
// {"osKey", "files": [absolute font file paths], "families": [listed names],
// "fallbackFamilies": [names]}.
// The files sit in one OS folder of the operator font store, beside its
// manifest.json, which names the families of each file.

#ifndef CONTENT_BROWSER_ANTIDETECT_FONT_SET_H_
#define CONTENT_BROWSER_ANTIDETECT_FONT_SET_H_

#include <string>
#include <vector>

#include "base/files/file_path.h"
#include "base/values.h"

namespace base {
class CommandLine;
}

namespace content::antidetect {

struct FontSet {
  FontSet();
  FontSet(FontSet&&);
  FontSet& operator=(FontSet&&);
  ~FontSet();

  std::string os_key;
  std::vector<base::FilePath> files;
  std::vector<std::string> families;
  // The character fallback order of the core (fallbackFamilies).
  std::vector<std::string> fallback_families;
  // The OS folder of the store that holds the files.
  base::FilePath directory;
  // Each listed family, lower case, to the other names that the manifest
  // gives its file and its alias target, in manifest order.
  base::DictValue aliases;
};

// The font set of the launch, read once, or null without the switch. A switch
// whose file is unreadable or malformed stops the browser: the launch would
// otherwise draw with the host fonts.
const FontSet* GetFontSet();

// Adds the font switches to a renderer command line: the alias map, and the
// disabled Local Font Access API for a phone config, which real Chrome on
// Android does not expose.
void AppendRendererFontSwitches(base::CommandLine& renderer_command_line);

}  // namespace content::antidetect

#endif  // CONTENT_BROWSER_ANTIDETECT_FONT_SET_H_
