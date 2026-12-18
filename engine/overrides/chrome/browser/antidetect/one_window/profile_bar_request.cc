#include "chrome/browser/antidetect/one_window/profile_bar_request.h"

#include <string_view>
#include <utility>

#include "base/strings/string_number_conversions.h"
#include "net/base/url_util.h"
#include "url/origin.h"

namespace antidetect {

namespace {

// ENGINE_POP_PATH, ENGINE_POP_CLOSE_PATH, ENGINE_SHOW_MAIN_PATH and
// PROFILE_BAR_POP_PAGE of contracts/src/profileBar.ts.
constexpr std::string_view kPopPath = "/__antidetect-engine/pop";
constexpr std::string_view kPopClosePath = "/__antidetect-engine/pop-close";
constexpr std::string_view kShowMainPath = "/__antidetect-engine/show-main";
constexpr char kPopPage[] = "/profile-bar/pop";

std::string QueryValue(const GURL& url, std::string_view key) {
  std::string value;
  net::GetValueForKeyInQuery(url, key, &value);
  return value;
}

bool ReadInt(const GURL& url, std::string_view key, int* out) {
  return base::StringToInt(QueryValue(url, key), out);
}

std::optional<PopRequest> ReadPop(const GURL& target) {
  PopRequest pop;
  pop.kind = QueryValue(target, "kind");
  pop.host = QueryValue(target, "host");
  pop.tab = QueryValue(target, "tab");
  int x = 0;
  int y = 0;
  int width = 0;
  int height = 0;
  if ((pop.kind != "launch" && pop.kind != "menu" && pop.kind != "card") ||
      pop.host.empty() || !ReadInt(target, "x", &x) ||
      !ReadInt(target, "y", &y) || !ReadInt(target, "w", &width) ||
      !ReadInt(target, "h", &height) || width < 0 || height < 0) {
    return std::nullopt;
  }
  pop.anchor = gfx::Rect(x, y, width, height);
  return pop;
}

}  // namespace

std::optional<EngineRequest> ParseEngineRequest(const GURL& target,
                                                const GURL& bar_url) {
  if (!target.is_valid() ||
      !url::Origin::Create(target).IsSameOriginWith(
          url::Origin::Create(bar_url))) {
    return std::nullopt;
  }
  const std::string_view path = target.path();
  if (path == kPopClosePath) {
    return EngineRequest{EngineRequest::Kind::kPopClose, {}};
  }
  if (path == kShowMainPath) {
    return EngineRequest{EngineRequest::Kind::kShowMain, {}};
  }
  if (path != kPopPath) {
    return std::nullopt;
  }
  std::optional<PopRequest> pop = ReadPop(target);
  if (!pop) {
    return std::nullopt;
  }
  return EngineRequest{EngineRequest::Kind::kPop, std::move(*pop)};
}

GURL PopPageUrl(const GURL& bar_url, const PopRequest& pop) {
  GURL page = bar_url.DeprecatedGetOriginAsURL().Resolve(kPopPage);
  page = net::AppendQueryParameter(page, "kind", pop.kind);
  page = net::AppendQueryParameter(page, "host", pop.host);
  if (!pop.tab.empty()) {
    page = net::AppendQueryParameter(page, "tab", pop.tab);
  }
  return page;
}

}  // namespace antidetect
