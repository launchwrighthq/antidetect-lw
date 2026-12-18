#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_URL_GLOB_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_URL_GLOB_H_

#include <string>
#include <string_view>
#include <vector>

namespace antidetect {

// The UrlGlob of contracts/src/engineCapture.ts: "*" matches any run of
// characters, "/" included, and every other character is literal. The glob
// matches the whole URL.
bool MatchUrlGlob(std::string_view glob, std::string_view url);

// True when `globs` is empty or one of them matches.
bool MatchAnyUrlGlob(const std::vector<std::string>& globs,
                     std::string_view url);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_URL_GLOB_H_
