#include "content/browser/antidetect/proxy_route_keys.h"

#include <cstdint>
#include <map>
#include <memory>
#include <set>
#include <string_view>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/functional/callback_helpers.h"
#include "base/location.h"
#include "base/memory/raw_ptr.h"
#include "base/no_destructor.h"
#include "content/browser/renderer_host/navigation_request.h"
#include "content/browser/storage_partition_impl.h"
#include "content/public/browser/back_forward_cache.h"
#include "content/public/browser/browser_task_traits.h"
#include "content/public/browser/browser_thread.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/network_service_instance.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/storage_partition.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_observer.h"
#include "content/public/browser/web_contents_user_data.h"
#include "mojo/public/cpp/bindings/callback_helpers.h"
#include "net/antidetect/proxy_route_table.h"
#include "net/antidetect/proxy_routes.h"
#include "services/network/public/cpp/wrapper_shared_url_loader_factory.h"
#include "services/network/public/mojom/network_context.mojom.h"
#include "services/network/public/mojom/network_service.mojom.h"
#include "third_party/blink/public/common/renderer_preferences/renderer_preferences.h"
#include "third_party/blink/public/common/storage_key/storage_key.h"
#include "third_party/blink/public/mojom/peerconnection/webrtc_ip_handling_policy.mojom.h"
#include "url/gurl.h"
#include "url/origin.h"

namespace content {

namespace {

using net::antidetect::ProxyRouteTable;
using net::antidetect::RouteKey;

// The host of a page for a domain rule. A page with no host in its URL, such
// as about:blank, has the host of its origin.
std::string HostOf(const GURL& url, const url::Origin& origin) {
  return url.has_host() ? url.GetHost()
                        : origin.GetTupleOrPrecursorTupleIfOpaque().host();
}

// The route key of one web contents and its rule. The contents of a guest
// take the rule of their outermost contents.
class TabRoute : public WebContentsObserver,
                 public WebContentsUserData<TabRoute> {
 public:
  ~TabRoute() override;

  // The route of the tab that holds `contents`, or null while it goes away.
  static TabRoute* ForTab(WebContents* contents) {
    return For(contents ? contents->GetOutermostWebContents() : nullptr);
  }
  static TabRoute* For(WebContents* contents) {
    return contents && !contents->IsBeingDestroyed()
               ? GetOrCreateForWebContents(contents)
               : nullptr;
  }

  const RouteKey& key() const { return key_; }
  const std::string& rule() const { return rule_; }
  void SetRule(const std::string& rule);

  // Sends the renderer preferences again when the WebRTC route of the page
  // started or ended.
  void UpdateWebRtcPolicy();
  const blink::RendererPreferences& PrefsFor(
      const blink::RendererPreferences& prefs);

  void AddReportingSources(std::vector<base::UnguessableToken>* sources) const;
  void AddCommittingSource(int64_t navigation,
                           const base::UnguessableToken& source) {
    committing_sources_[navigation] = source;
  }

  // WebContentsObserver:
  void ReadyToCommitNavigation(NavigationHandle* handle) override;
  void DidFinishNavigation(NavigationHandle* handle) override;
  void RenderFrameDeleted(RenderFrameHost* frame) override;
  void DidCloneToNewWebContents(WebContents* old_contents,
                                WebContents* new_contents) override;
  void AboutToBeDiscarded(WebContents* new_contents) override;
  void WebContentsDestroyed() override;

 private:
  friend class WebContentsUserData<TabRoute>;
  explicit TabRoute(WebContents* contents);

  bool PageHasRoute() const;

  RouteKey key_;
  std::string rule_;
  // The host of the page that shows, or of the page that is about to commit.
  std::string page_host_;
  // By navigation id. Frames of one page commit at the same time.
  std::map<int64_t, base::UnguessableToken> committing_sources_;
  bool webrtc_routed_ = false;
  std::unique_ptr<blink::RendererPreferences> routed_prefs_;

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

// The rules, the keys and the workers of the browser process.
class RouteState {
 public:
  static RouteState& Get() {
    static base::NoDestructor<RouteState> state;
    return *state;
  }

  bool active() const { return active_; }
  void Activate() { active_ = true; }

  int32_t NextKeyId() { return ++last_key_id_; }
  // The number of a rule id, the same for the life of the process.
  uint32_t RuleNumber(const std::string& rule) {
    if (rule.empty()) {
      return 0;
    }
    return rule_numbers_
        .try_emplace(rule, static_cast<uint32_t>(rule_numbers_.size() + 1))
        .first->second;
  }

  void AddTab(TabRoute* tab) { tabs_.insert(tab); }
  void RemoveTab(TabRoute* tab) {
    tabs_.erase(tab);
    auto it = keys_.find(tab->key().id);
    if (it != keys_.end()) {
      it->second.open = false;
    }
  }

  void SetTable(AntidetectProxyTable table);
  void SetKey(const RouteKey& key, bool open) {
    keys_[key.id] = {key.epoch, key.rule, open};
  }
  bool HasDomainRule(std::string_view host) const {
    return matcher_.DomainRuleOf(host) != 0;
  }

  base::UnguessableToken ServiceWorkerToken(const blink::StorageKey& key);
  void StartServiceWorker(const blink::StorageKey& key,
                          GlobalRenderFrameHostId creator);
  base::UnguessableToken SharedWorkerToken(
      const blink::SharedWorkerToken& worker,
      GlobalRenderFrameHostId creator);
  void AddSharedWorkerClient(const blink::SharedWorkerToken& worker,
                             GlobalRenderFrameHostId client);
  void RemoveSharedWorkerClient(const blink::SharedWorkerToken& worker,
                                GlobalRenderFrameHostId client);
  // The last requests of the worker keep its rule in keys_.
  void RemoveSharedWorker(const blink::SharedWorkerToken& worker) {
    shared_workers_.erase(worker);
  }
  // Gives each worker the rule that its client tabs share. True on a change.
  bool UpdateWorkers();

  void UpdateWebRtcPolicies() {
    // A copy: a synced preference can close a page.
    const std::set<TabRoute*> tabs(tabs_.begin(), tabs_.end());
    for (TabRoute* tab : tabs) {
      if (tabs_.contains(tab)) {
        tab->UpdateWebRtcPolicy();
      }
    }
  }

  network::mojom::AntidetectProxyRoutesPtr Snapshot() const;
  void Push(base::OnceClosure done);
  // Updates the workers and sends the state from a task of its own, for a
  // caller that runs while content makes or deletes a frame or a tab.
  void UpdateSoon();

 private:
  friend class base::NoDestructor<RouteState>;

  struct SharedWorker {
    RouteKey key;
    std::multiset<GlobalRenderFrameHostId> clients;
  };

  RouteState() = default;
  ~RouteState() = default;

  // The rule that every tab with a frame of `key` shares, "" when two differ,
  // or nullopt with no such tab.
  std::optional<std::string> SharedRule(const blink::StorageKey& key) const;
  std::optional<std::string> SharedRule(
      const std::multiset<GlobalRenderFrameHostId>& clients) const;
  bool SetWorkerRule(RouteKey* key, const std::optional<std::string>& rule);
  RouteKey& ServiceWorkerKey(const blink::StorageKey& key);

  bool active_ = false;
  bool update_pending_ = false;
  int32_t last_key_id_ = 0;
  std::map<std::string, uint32_t> rule_numbers_;
  AntidetectProxyTable table_;
  ProxyRouteTable matcher_;
  std::map<int32_t, ProxyRouteTable::KeyRule> keys_;
  std::set<raw_ptr<TabRoute>> tabs_;
  std::map<blink::StorageKey, RouteKey> service_workers_;
  std::map<blink::SharedWorkerToken, SharedWorker> shared_workers_;
};

// The rule of the tab that holds a frame, or nullopt once the frame is gone.
std::optional<std::string> RuleOfFrame(GlobalRenderFrameHostId frame) {
  const TabRoute* tab = TabRoute::ForTab(
      WebContents::FromRenderFrameHost(RenderFrameHost::FromID(frame)));
  return tab ? std::make_optional(tab->rule()) : std::nullopt;
}

// The rule that `rules` holds alone, "" for two or more.
std::optional<std::string> OnlyRule(const std::set<std::string>& rules) {
  if (rules.empty()) {
    return std::nullopt;
  }
  return rules.size() == 1 ? *rules.begin() : std::string();
}

void RouteState::SetTable(AntidetectProxyTable table) {
  table_ = std::move(table);
  matcher_ = ProxyRouteTable();
  for (const auto& [domain, rule] : table_.domains) {
    matcher_.AddDomain(domain, RuleNumber(rule));
  }
  for (const auto& [rule, port] : table_.ports) {
    RuleNumber(rule);
  }
  active_ = true;
}

std::optional<std::string> RouteState::SharedRule(
    const blink::StorageKey& key) const {
  std::set<std::string> rules;
  for (TabRoute* tab : tabs_) {
    if (tab->web_contents()->IsBeingDestroyed()) {
      continue;
    }
    bool holds = false;
    tab->web_contents()->ForEachRenderFrameHost([&](RenderFrameHost* frame) {
      holds = holds || (frame->IsActive() && frame->GetStorageKey() == key);
    });
    if (holds) {
      TabRoute* outer = TabRoute::ForTab(tab->web_contents());
      rules.insert(outer ? outer->rule() : std::string());
    }
  }
  return OnlyRule(rules);
}

std::optional<std::string> RouteState::SharedRule(
    const std::multiset<GlobalRenderFrameHostId>& clients) const {
  std::set<std::string> rules;
  for (const GlobalRenderFrameHostId& client : clients) {
    if (const std::optional<std::string> rule = RuleOfFrame(client)) {
      rules.insert(*rule);
    }
  }
  return OnlyRule(rules);
}

bool RouteState::SetWorkerRule(RouteKey* key,
                               const std::optional<std::string>& rule) {
  const uint32_t number = rule ? RuleNumber(*rule) : key->rule;
  if (number == key->rule) {
    return false;
  }
  ++key->epoch;
  key->rule = number;
  // Not open: the tabs alone decide whether a tab has a rule.
  SetKey(*key, /*open=*/false);
  return true;
}

bool RouteState::UpdateWorkers() {
  if (!active_) {
    return false;
  }
  bool changed = false;
  // SharedRule can create the route of a tab, which touches neither map.
  for (auto& [storage_key, key] : service_workers_) {
    changed |= SetWorkerRule(&key, SharedRule(storage_key));
  }
  for (auto& [token, worker] : shared_workers_) {
    changed |= SetWorkerRule(&worker.key, SharedRule(worker.clients));
  }
  return changed;
}

RouteKey& RouteState::ServiceWorkerKey(const blink::StorageKey& key) {
  auto [it, created] = service_workers_.try_emplace(key);
  if (created) {
    it->second.id = NextKeyId();
  }
  return it->second;
}

base::UnguessableToken RouteState::ServiceWorkerToken(
    const blink::StorageKey& key) {
  RouteKey& worker = ServiceWorkerKey(key);
  if (active_ && SetWorkerRule(&worker, SharedRule(key))) {
    Push(base::DoNothing());
  }
  return net::antidetect::MakeRouteToken(worker);
}

void RouteState::StartServiceWorker(const blink::StorageKey& key,
                                    GlobalRenderFrameHostId creator) {
  if (active_ && !SharedRule(key) &&
      SetWorkerRule(&ServiceWorkerKey(key), RuleOfFrame(creator))) {
    Push(base::DoNothing());
  }
}

base::UnguessableToken RouteState::SharedWorkerToken(
    const blink::SharedWorkerToken& worker,
    GlobalRenderFrameHostId creator) {
  auto [it, created] = shared_workers_.try_emplace(worker);
  if (created) {
    it->second.key.id = NextKeyId();
  }
  if (active_ && SetWorkerRule(&it->second.key, RuleOfFrame(creator))) {
    Push(base::DoNothing());
  }
  return net::antidetect::MakeRouteToken(it->second.key);
}

void RouteState::AddSharedWorkerClient(const blink::SharedWorkerToken& worker,
                                       GlobalRenderFrameHostId client) {
  auto it = shared_workers_.find(worker);
  if (it == shared_workers_.end()) {
    return;
  }
  it->second.clients.insert(client);
  if (UpdateWorkers()) {
    Push(base::DoNothing());
  }
}

void RouteState::RemoveSharedWorkerClient(
    const blink::SharedWorkerToken& worker,
    GlobalRenderFrameHostId client) {
  auto it = shared_workers_.find(worker);
  if (it == shared_workers_.end()) {
    return;
  }
  auto found = it->second.clients.find(client);
  if (found != it->second.clients.end()) {
    it->second.clients.erase(found);
  }
  if (UpdateWorkers()) {
    Push(base::DoNothing());
  }
}

network::mojom::AntidetectProxyRoutesPtr RouteState::Snapshot() const {
  auto routes = network::mojom::AntidetectProxyRoutes::New();
  for (const auto& [rule, port] : table_.ports) {
    routes->ports[rule_numbers_.at(rule)] = port;
  }
  for (const auto& [domain, rule] : table_.domains) {
    routes->domains.push_back(network::mojom::AntidetectProxyDomain::New(
        domain, rule_numbers_.at(rule)));
  }
  for (const auto& [id, key] : keys_) {
    routes->keys.push_back(network::mojom::AntidetectProxyKey::New(
        id, key.epoch, key.rule, key.open));
  }
  for (const TabRoute* tab : tabs_) {
    tab->AddReportingSources(&routes->muted_reporting_sources);
  }
  return routes;
}

void RouteState::Push(base::OnceClosure done) {
  // A service that crashes drops the callback. The new one gets the state from
  // AntidetectSendProxyRoutes.
  GetNetworkService()->SetAntidetectProxyRoutes(
      Snapshot(), mojo::WrapCallbackWithDefaultInvokeIfNotRun(std::move(done)));
}

void RouteState::UpdateSoon() {
  if (!active_ || update_pending_) {
    return;
  }
  update_pending_ = true;
  // Unretained: the state lives for the process.
  GetUIThreadTaskRunner({})->PostTask(
      FROM_HERE, base::BindOnce(
                     [](RouteState* state) {
                       state->update_pending_ = false;
                       state->UpdateWorkers();
                       state->Push(base::DoNothing());
                     },
                     base::Unretained(this)));
}

TabRoute::TabRoute(WebContents* contents)
    : WebContentsObserver(contents), WebContentsUserData<TabRoute>(*contents) {
  key_.id = RouteState::Get().NextKeyId();
  RouteState::Get().AddTab(this);
}

TabRoute::~TabRoute() = default;

void TabRoute::SetRule(const std::string& rule) {
  if (rule == rule_) {
    return;
  }
  RouteState& state = RouteState::Get();
  state.Activate();
  rule_ = rule;
  ++key_.epoch;
  key_.rule = state.RuleNumber(rule);
  state.SetKey(key_, /*open=*/true);
}

bool TabRoute::PageHasRoute() const {
  const TabRoute* tab = ForTab(web_contents());
  return (tab && !tab->rule_.empty()) ||
         RouteState::Get().HasDomainRule(page_host_);
}

void TabRoute::UpdateWebRtcPolicy() {
  if (PageHasRoute() != webrtc_routed_) {
    web_contents()->SyncRendererPrefs();
  }
}

const blink::RendererPreferences& TabRoute::PrefsFor(
    const blink::RendererPreferences& prefs) {
  webrtc_routed_ = PageHasRoute();
  if (!webrtc_routed_) {
    routed_prefs_.reset();
    return prefs;
  }
  routed_prefs_ = std::make_unique<blink::RendererPreferences>(prefs);
  routed_prefs_->webrtc_ip_handling_policy =
      blink::mojom::WebRtcIpHandlingPolicy::kDisableNonProxiedUdp;
  // An entry of this list wins over the policy.
  routed_prefs_->webrtc_ip_handling_urls.clear();
  routed_prefs_->webrtc_local_ips_allowed_urls.clear();
  return *routed_prefs_;
}

void TabRoute::AddReportingSources(
    std::vector<base::UnguessableToken>* sources) const {
  const TabRoute* tab = ForTab(web_contents());
  if (!tab || tab->rule_.empty()) {
    return;
  }
  web_contents()->ForEachRenderFrameHost([&](RenderFrameHost* frame) {
    sources->push_back(frame->GetReportingSource());
  });
  for (const auto& [navigation, source] : committing_sources_) {
    sources->push_back(source);
  }
}

void TabRoute::ReadyToCommitNavigation(NavigationHandle* handle) {
  if (!RouteState::Get().active() || handle->IsSameDocument() ||
      !handle->IsInPrimaryMainFrame()) {
    return;
  }
  // The preferences go to the renderer before the commit message, so the
  // policy is in force before the new page runs script. The network service
  // checks each socket by its own page, so the old page gains nothing here.
  page_host_ = HostOf(handle->GetURL(), NavigationRequest::From(handle)
                                            ->GetOriginToCommit()
                                            .value_or(url::Origin()));
  UpdateWebRtcPolicy();
}

void TabRoute::DidFinishNavigation(NavigationHandle* handle) {
  committing_sources_.erase(handle->GetNavigationId());
  if (handle->IsInPrimaryMainFrame()) {
    RenderFrameHost* page = web_contents()->GetPrimaryMainFrame();
    page_host_ = HostOf(page->GetLastCommittedURL(),
                        page->GetLastCommittedOrigin());
  }
  RouteState& state = RouteState::Get();
  if (!state.active()) {
    return;
  }
  UpdateWebRtcPolicy();
  if (state.UpdateWorkers()) {
    state.Push(base::DoNothing());
  }
}

void TabRoute::RenderFrameDeleted(RenderFrameHost* frame) {
  RouteState::Get().UpdateSoon();
}

void TabRoute::DidCloneToNewWebContents(WebContents* old_contents,
                                        WebContents* new_contents) {
  // The copy of a tab loads the same page, so it takes the same exit.
  if (TabRoute* copy = For(new_contents)) {
    copy->SetRule(rule_);
    RouteState::Get().UpdateSoon();
  }
}

void TabRoute::AboutToBeDiscarded(WebContents* new_contents) {
  if (TabRoute* next = For(new_contents)) {
    next->SetRule(rule_);
    RouteState::Get().UpdateSoon();
  }
}

void TabRoute::WebContentsDestroyed() {
  RouteState::Get().RemoveTab(this);
  RouteState::Get().UpdateSoon();
}

WEB_CONTENTS_USER_DATA_KEY_IMPL(TabRoute);

}  // namespace

AntidetectProxyTable::AntidetectProxyTable() = default;
AntidetectProxyTable::AntidetectProxyTable(AntidetectProxyTable&&) = default;
AntidetectProxyTable& AntidetectProxyTable::operator=(AntidetectProxyTable&&) =
    default;
AntidetectProxyTable::~AntidetectProxyTable() = default;

void StartWithAntidetectProxyTable(AntidetectProxyTable table) {
  RouteState::Get().SetTable(std::move(table));
}

void SetAntidetectProxyTable(AntidetectProxyTable table,
                             base::OnceClosure done) {
  CHECK_CURRENTLY_ON(BrowserThread::UI);
  RouteState& state = RouteState::Get();
  state.SetTable(std::move(table));
  state.UpdateWorkers();
  state.UpdateWebRtcPolicies();
  state.Push(std::move(done));
}

void SetAntidetectTabRule(WebContents* tab,
                          const std::string& rule,
                          base::OnceClosure done) {
  CHECK_CURRENTLY_ON(BrowserThread::UI);
  TabRoute* route = TabRoute::ForTab(tab);
  if (!route || route->rule() == rule) {
    std::move(done).Run();
    return;
  }
  route->SetRule(rule);
  tab->GetController().GetBackForwardCache().Flush();
  RouteState& state = RouteState::Get();
  state.UpdateWorkers();
  state.UpdateWebRtcPolicies();
  state.Push(std::move(done));
}

std::string AntidetectTabRuleOf(WebContents* contents) {
  const TabRoute* route = TabRoute::ForTab(contents);
  return route ? route->rule() : std::string();
}

void InheritAntidetectTabRule(WebContents* tab, RenderFrameHost* source) {
  TabRoute* from = TabRoute::ForTab(
      source ? WebContents::FromRenderFrameHost(source) : nullptr);
  TabRoute* to = TabRoute::For(tab);
  // The token of each request carries the rule, so nothing waits for the
  // network service here.
  if (from && to && !from->rule().empty() && to->rule() != from->rule()) {
    to->SetRule(from->rule());
    RouteState::Get().UpdateSoon();
  }
}

base::UnguessableToken AntidetectFrameToken(RenderFrameHost* frame,
                                            const base::UnguessableToken& id) {
  const TabRoute* route = TabRoute::ForTab(
      frame ? WebContents::FromRenderFrameHost(frame) : nullptr);
  const int32_t named = net::antidetect::RouteKeyOf(id).id;
  if (named != 0 && (!route || named == route->key().id)) {
    return id;
  }
  if (route) {
    return net::antidetect::MakeRouteToken(route->key());
  }
  return id.is_empty() ? base::UnguessableToken::Create() : id;
}

base::UnguessableToken AntidetectFrameTreeNodeToken(FrameTreeNodeId frame) {
  WebContents* contents = WebContents::FromFrameTreeNodeId(frame);
  return AntidetectFrameToken(contents ? contents->GetPrimaryMainFrame()
                                       : nullptr);
}

base::UnguessableToken AntidetectRuleToken(const std::string& rule) {
  RouteState& state = RouteState::Get();
  // The table never holds this key, so the rule in the token counts.
  return net::antidetect::MakeRouteToken(
      {state.NextKeyId(), /*epoch=*/0, state.RuleNumber(rule)});
}

std::optional<base::UnguessableToken> AntidetectNavigationToken(
    RenderFrameHost* frame) {
  if (!RouteState::Get().active()) {
    return std::nullopt;
  }
  return AntidetectFrameToken(frame);
}

base::UnguessableToken AntidetectServiceWorkerToken(
    const blink::StorageKey& key,
    const base::UnguessableToken& id) {
  return net::antidetect::RouteKeyOf(id).id != 0
             ? id
             : RouteState::Get().ServiceWorkerToken(key);
}

void AntidetectStartServiceWorker(const blink::StorageKey& key,
                                  GlobalRenderFrameHostId creator) {
  RouteState::Get().StartServiceWorker(key, creator);
}

base::UnguessableToken AntidetectSharedWorkerToken(
    const blink::SharedWorkerToken& worker,
    GlobalRenderFrameHostId creator) {
  return RouteState::Get().SharedWorkerToken(worker, creator);
}

void AntidetectSharedWorkerClientAdded(const blink::SharedWorkerToken& worker,
                                       GlobalRenderFrameHostId client) {
  RouteState::Get().AddSharedWorkerClient(worker, client);
}

void AntidetectSharedWorkerClientRemoved(const blink::SharedWorkerToken& worker,
                                         GlobalRenderFrameHostId client) {
  RouteState::Get().RemoveSharedWorkerClient(worker, client);
}

void AntidetectSharedWorkerDestroyed(const blink::SharedWorkerToken& worker) {
  RouteState::Get().RemoveSharedWorker(worker);
}

void AntidetectDocumentCommits(NavigationHandle* handle) {
  WebContents* contents = handle->GetWebContents();
  if (!AntidetectTabHasRule(contents)) {
    return;
  }
  if (TabRoute* route = TabRoute::For(contents)) {
    route->AddCommittingSource(
        handle->GetNavigationId(),
        NavigationRequest::From(handle)->GetDocumentToken().value());
    RouteState::Get().Push(base::DoNothing());
  }
}

bool AntidetectTabHasRule(WebContents* contents) {
  if (!RouteState::Get().active()) {
    return false;
  }
  const TabRoute* route = TabRoute::ForTab(contents);
  return route && !route->rule().empty();
}

const blink::RendererPreferences& AntidetectRendererPrefs(
    WebContents* contents,
    const blink::RendererPreferences& prefs) {
  if (!RouteState::Get().active()) {
    return prefs;
  }
  TabRoute* route = TabRoute::For(contents);
  return route ? route->PrefsFor(prefs) : prefs;
}

network::mojom::AntidetectP2PRoutePtr AntidetectP2PRouteOf(
    GlobalRenderFrameHostId frame_id) {
  RenderFrameHost* frame = RenderFrameHost::FromID(frame_id);
  if (!frame) {
    return nullptr;
  }
  RenderFrameHost* page = frame->GetOutermostMainFrame();
  return network::mojom::AntidetectP2PRoute::New(
      HostOf(page->GetLastCommittedURL(), page->GetLastCommittedOrigin()),
      AntidetectFrameToken(frame));
}

mojo::PendingRemote<network::mojom::URLLoaderFactory>
AntidetectPageRequestRemote(RenderFrameHost* frame) {
  mojo::PendingRemote<network::mojom::URLLoaderFactory> remote;
  if (!frame || !RouteState::Get().active()) {
    return remote;
  }
  auto* partition =
      static_cast<StoragePartitionImpl*>(frame->GetStoragePartition());
  network::mojom::URLLoaderFactoryParamsPtr params =
      partition->CreateURLLoaderFactoryParams();
  params->network_restrictions_id = AntidetectFrameToken(frame);
  partition->GetNetworkContext()->CreateURLLoaderFactory(
      remote.InitWithNewPipeAndPassReceiver(), std::move(params));
  return remote;
}

scoped_refptr<network::SharedURLLoaderFactory> AntidetectPageRequestFactory(
    RenderFrameHost* frame) {
  mojo::PendingRemote<network::mojom::URLLoaderFactory> remote =
      AntidetectPageRequestRemote(frame);
  if (!remote) {
    return frame->GetStoragePartition()->GetURLLoaderFactoryForBrowserProcess();
  }
  return base::MakeRefCounted<network::WrapperSharedURLLoaderFactory>(
      std::move(remote));
}

void AntidetectSendProxyRoutes(network::mojom::NetworkService* service) {
  if (RouteState::Get().active()) {
    service->SetAntidetectProxyRoutes(RouteState::Get().Snapshot(),
                                      base::DoNothing());
  }
}

}  // namespace content
