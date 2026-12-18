#ifndef CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_PROFILE_BAR_REQUEST_H_
#define CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_PROFILE_BAR_REQUEST_H_

#include <optional>
#include <string>

#include "ui/gfx/geometry/rect.h"
#include "url/gurl.h"

namespace antidetect {

// A pop of the bar: kind is launch, menu or card, host the profile of the
// window, tab the profile of a hover card. anchor is in CSS px of the bar
// view, which shows at 100% zoom, so in DIP.
struct PopRequest {
  std::string kind;
  std::string host;
  std::string tab;
  gfx::Rect anchor;
};

// What a bar page or a pop page asks of its engine with window.open, the
// paths of contracts/src/profileBar.ts (one-window-in-engine spec 2.8).
struct EngineRequest {
  enum class Kind { kPop, kPopClose, kShowMain };
  Kind kind;
  PopRequest pop;
};

// The request in `target`, or nullopt for any other URL and for a pop with a
// bad parameter. Only a URL on the origin of `bar_url` is a request.
std::optional<EngineRequest> ParseEngineRequest(const GURL& target,
                                                const GURL& bar_url);

// <origin of bar_url>/profile-bar/pop?kind=&host=[&tab=].
GURL PopPageUrl(const GURL& bar_url, const PopRequest& pop);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_PROFILE_BAR_REQUEST_H_
