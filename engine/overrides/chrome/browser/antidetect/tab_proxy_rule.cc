#include "chrome/browser/antidetect/tab_proxy_rule.h"

#include <optional>
#include <utility>

#include "base/command_line.h"
#include "base/files/file_path.h"
#include "base/files/file_util.h"
#include "base/functional/callback_helpers.h"
#include "base/json/json_reader.h"
#include "base/logging.h"
#include "base/no_destructor.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/sessions/session_service.h"
#include "chrome/browser/sessions/session_service_factory.h"
#include "chrome/browser/ui/navigator/browser_navigator_params.h"
#include "components/sessions/content/session_tab_helper.h"
#include "components/sessions/core/session_id.h"
#include "content/public/browser/antidetect_proxy_routes.h"
#include "content/public/browser/global_routing_id.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"

namespace antidetect {

namespace {

// The rule of the live ScopedNewTabProxyRule.
std::optional<std::string>& NewTabRule() {
  static base::NoDestructor<std::optional<std::string>> rule;
  return *rule;
}

bool ReadRoute(const base::Value& value, content::AntidetectProxyTable* table) {
  const base::DictValue* entry = value.GetIfDict();
  const std::string* rule = entry ? entry->FindString("rule") : nullptr;
  const std::optional<int> port =
      entry ? entry->FindInt("port") : std::nullopt;
  if (!rule || rule->empty() || !port || *port < 1 || *port > 65535) {
    return false;
  }
  table->ports[*rule] = static_cast<uint16_t>(*port);
  return true;
}

bool ReadDomain(const base::Value& value,
                content::AntidetectProxyTable* table) {
  const base::DictValue* entry = value.GetIfDict();
  const std::string* domain = entry ? entry->FindString("domain") : nullptr;
  const std::string* rule = entry ? entry->FindString("rule") : nullptr;
  if (!domain || domain->empty() || !rule || rule->empty()) {
    return false;
  }
  table->domains[*domain] = *rule;
  return true;
}

}  // namespace

base::expected<content::AntidetectProxyTable, std::string> ParseProxyRoutes(
    const base::DictValue& params) {
  const base::ListValue* routes = params.FindList("routes");
  const base::ListValue* domains = params.FindList("domains");
  if (!routes || !domains) {
    return base::unexpected("routes and domains are lists");
  }
  content::AntidetectProxyTable table;
  for (const base::Value& route : *routes) {
    if (!ReadRoute(route, &table)) {
      return base::unexpected(
          "each route has a rule id and a port from 1 to 65535");
    }
  }
  for (const base::Value& domain : *domains) {
    if (!ReadDomain(domain, &table)) {
      return base::unexpected("each domains entry has a domain and a rule id");
    }
  }
  return base::ok(std::move(table));
}

bool LoadProxyRoutesFile(const base::CommandLine& command_line) {
  if (!command_line.HasSwitch(kProxyRoutesSwitch)) {
    return true;
  }
  const base::FilePath path =
      command_line.GetSwitchValuePath(kProxyRoutesSwitch);
  std::string text;
  if (!base::ReadFileToString(path, &text)) {
    LOG(ERROR) << "antidetect: proxy routes: cannot read " << path;
    return false;
  }
  std::optional<base::DictValue> params =
      base::JSONReader::ReadDict(text, base::JSON_PARSE_RFC);
  if (!params) {
    LOG(ERROR) << "antidetect: proxy routes: " << path
               << " is not a JSON object";
    return false;
  }
  base::expected<content::AntidetectProxyTable, std::string> table =
      ParseProxyRoutes(*params);
  if (!table.has_value()) {
    LOG(ERROR) << "antidetect: proxy routes: " << path << ": "
               << table.error();
    return false;
  }
  content::StartWithAntidetectProxyTable(std::move(table.value()));
  return true;
}

void SetTabProxyRule(content::WebContents* tab,
                     const std::string& rule,
                     base::OnceClosure done) {
  content::SetAntidetectTabRule(tab, rule, std::move(done));
  SessionService* session_service = SessionServiceFactory::GetForProfile(
      Profile::FromBrowserContext(tab->GetBrowserContext()));
  const SessionID window_id =
      sessions::SessionTabHelper::IdForWindowContainingTab(tab);
  const SessionID tab_id = sessions::SessionTabHelper::IdForTab(tab);
  // A tab in no window yet gets its session data when a window takes it
  // (SessionServiceBase::TabInserted).
  if (session_service && window_id.is_valid() && tab_id.is_valid()) {
    session_service->AddTabExtraData(window_id, tab_id, kTabProxySessionKey,
                                     rule);
  }
}

void RestoreTabProxyRule(
    content::WebContents* tab,
    const std::map<std::string, std::string>& extra_data) {
  const auto rule = extra_data.find(kTabProxySessionKey);
  if (rule != extra_data.end() && !rule->second.empty()) {
    SetTabProxyRule(tab, rule->second, base::DoNothing());
  }
}

void AddTabProxyExtraData(content::WebContents* tab,
                          std::map<std::string, std::string>* extra_data) {
  std::string rule = content::AntidetectTabRuleOf(tab);
  if (!rule.empty()) {
    (*extra_data)[kTabProxySessionKey] = std::move(rule);
  }
}

void StartTabProxyRule(const NavigateParams& params,
                       content::WebContents* tab) {
  if (NewTabRule()) {
    const std::string rule = *std::exchange(NewTabRule(), std::nullopt);
    SetTabProxyRule(tab, rule, base::DoNothing());
    return;
  }
  if (!params.initiator_frame_token) {
    return;
  }
  content::RenderFrameHost* source = content::RenderFrameHost::FromFrameToken(
      content::GlobalRenderFrameHostToken(params.initiator_process_id,
                                          *params.initiator_frame_token));
  // A click that closes or replaces its own frame leaves no source frame.
  if (!source && params.source_contents) {
    source = params.source_contents->GetPrimaryMainFrame();
  }
  content::InheritAntidetectTabRule(tab, source);
}

ScopedNewTabProxyRule::ScopedNewTabProxyRule(std::string rule) {
  if (!rule.empty()) {
    NewTabRule() = std::move(rule);
  }
}

ScopedNewTabProxyRule::~ScopedNewTabProxyRule() {
  NewTabRule() = std::nullopt;
}

}  // namespace antidetect
