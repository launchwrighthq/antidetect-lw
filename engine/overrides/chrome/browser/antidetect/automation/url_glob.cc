#include "chrome/browser/antidetect/automation/url_glob.h"

namespace antidetect {

// Greedy match with one backtrack point: the last "*" seen. Linear in the
// URL for each star, with no recursion.
bool MatchUrlGlob(std::string_view glob, std::string_view url) {
  size_t g = 0;
  size_t u = 0;
  size_t star = std::string_view::npos;
  size_t resume = 0;
  while (u < url.size()) {
    if (g < glob.size() && glob[g] == '*') {
      star = g++;
      resume = u;
    } else if (g < glob.size() && glob[g] == url[u]) {
      ++g;
      ++u;
    } else if (star != std::string_view::npos) {
      g = star + 1;
      u = ++resume;
    } else {
      return false;
    }
  }
  while (g < glob.size() && glob[g] == '*') {
    ++g;
  }
  return g == glob.size();
}

bool MatchAnyUrlGlob(const std::vector<std::string>& globs,
                     std::string_view url) {
  if (globs.empty()) {
    return true;
  }
  for (const std::string& glob : globs) {
    if (MatchUrlGlob(glob, url)) {
      return true;
    }
  }
  return false;
}

}  // namespace antidetect
