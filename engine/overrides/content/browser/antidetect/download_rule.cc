#include "content/browser/antidetect/download_rule.h"

#include <memory>
#include <utility>

#include "base/supports_user_data.h"
#include "components/download/public/common/download_item.h"
#include "components/download/public/common/download_url_parameters.h"
#include "content/browser/antidetect/proxy_route_keys.h"
#include "content/browser/download/embedder_download_data.pb.h"
#include "content/public/browser/antidetect_proxy_routes.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"

namespace content {

namespace {

// The core names its rules rule-<uuid>, so no rule has this id.
constexpr char kClosedTabRule[] = "closed-tab";

constexpr char kRestoredRuleKey[] = "antidetect_restored_download_rule";

struct RestoredRule : public base::SupportsUserData::Data {
  explicit RestoredRule(std::string id) : rule(std::move(id)) {}
  const std::string rule;
};

std::string RuleInData(const std::string& data) {
  proto::EmbedderDownloadData parsed;
  return parsed.ParseFromString(data) ? parsed.antidetect_proxy_rule()
                                      : std::string();
}

}  // namespace

std::string AntidetectDownloadRule(
    const download::DownloadUrlParameters& params) {
  if (!params.antidetect_proxy_rule().empty()) {
    return params.antidetect_proxy_rule();
  }
  RenderFrameHost* frame =
      RenderFrameHost::FromID(params.render_process_host_id(),
                              params.render_frame_host_routing_id());
  return frame ? AntidetectTabRuleOf(WebContents::FromRenderFrameHost(frame))
               : std::string();
}

std::string AntidetectInterceptedDownloadRule(RenderFrameHost* frame) {
  if (frame) {
    return AntidetectTabRuleOf(WebContents::FromRenderFrameHost(frame));
  }
  return AntidetectNavigationToken(nullptr) ? kClosedTabRule : std::string();
}

std::string AntidetectDownloadData(std::string data, const std::string& rule) {
  proto::EmbedderDownloadData parsed;
  if (rule.empty() || !parsed.ParseFromString(data)) {
    return data;
  }
  parsed.set_antidetect_proxy_rule(rule);
  return parsed.SerializeAsString();
}

std::string AntidetectDownloadRuleOf(const download::DownloadItem& item) {
  std::string rule = RuleInData(item.GetSerializedEmbedderDownloadData());
  if (!rule.empty()) {
    return rule;
  }
  const auto* restored =
      static_cast<const RestoredRule*>(item.GetUserData(kRestoredRuleKey));
  return restored ? restored->rule : std::string();
}

void RestoreAntidetectDownloadRule(download::DownloadItem* item,
                                   const std::string& embedder_download_data) {
  std::string rule = RuleInData(embedder_download_data);
  if (!rule.empty()) {
    item->SetUserData(kRestoredRuleKey,
                      std::make_unique<RestoredRule>(std::move(rule)));
  }
}

}  // namespace content
