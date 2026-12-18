#ifndef CONTENT_BROWSER_ANTIDETECT_PROXY_ROUTE_KEYS_H_
#define CONTENT_BROWSER_ANTIDETECT_PROXY_ROUTE_KEYS_H_

#include <optional>
#include <string>

#include "base/unguessable_token.h"
#include "content/public/browser/antidetect_proxy_routes.h"
#include "content/public/browser/frame_tree_node_id.h"
#include "content/public/browser/global_routing_id.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "services/network/public/mojom/network_context.mojom-forward.h"
#include "services/network/public/mojom/network_service.mojom-forward.h"
#include "services/network/public/mojom/url_loader_factory.mojom.h"
#include "third_party/blink/public/common/tokens/tokens.h"

namespace blink {
class StorageKey;
struct RendererPreferences;
}  // namespace blink

namespace content {

class NavigationHandle;
class RenderFrameHost;
class WebContents;

// What the stock files of content ask for tab-and-domain-proxy spec 2.4 and
// 2.5. Each token is a network restrictions id that names a route key
// (net/antidetect/proxy_routes.h). UI thread only.

// `id` when it names the key of the tab of `frame`, else a token of that tab.
// An id with no key has no Connection-Allowlist, so a new id loses nothing.
base::UnguessableToken AntidetectFrameToken(
    RenderFrameHost* frame,
    const base::UnguessableToken& id = base::UnguessableToken::Null());

base::UnguessableToken AntidetectFrameTreeNodeToken(FrameTreeNodeId frame);

// A token that takes `rule` and belongs to no tab. A rule that the table does
// not hold is missing, so its requests fail.
base::UnguessableToken AntidetectRuleToken(const std::string& rule);

// The token of a navigation in `frame`, or nullopt while no rule exists and
// the navigation can use the shared factory of the browser process.
std::optional<base::UnguessableToken> AntidetectNavigationToken(
    RenderFrameHost* frame);

// `id` when it names a key, else a token of the service workers of `key`.
// They take the rule that every tab with a frame of `key` shares. With no such
// tab left, a running worker keeps its last rule.
base::UnguessableToken AntidetectServiceWorkerToken(
    const blink::StorageKey& key,
    const base::UnguessableToken& id = base::UnguessableToken::Null());

// Gives the service workers of `key` the rule of the tab of `creator`, unless
// a tab shows `key`. For a page that registers a worker of another site.
void AntidetectStartServiceWorker(const blink::StorageKey& key,
                                  GlobalRenderFrameHostId creator);

// The token of a shared worker, and the frames that connect to it. The worker
// takes the rule that the tabs of those frames share, and starts with the one
// of `creator`. With no client left, a live worker keeps its last rule.
base::UnguessableToken AntidetectSharedWorkerToken(
    const blink::SharedWorkerToken& worker,
    GlobalRenderFrameHostId creator = GlobalRenderFrameHostId());
void AntidetectSharedWorkerClientAdded(const blink::SharedWorkerToken& worker,
                                       GlobalRenderFrameHostId client);
void AntidetectSharedWorkerClientRemoved(const blink::SharedWorkerToken& worker,
                                         GlobalRenderFrameHostId client);
void AntidetectSharedWorkerDestroyed(const blink::SharedWorkerToken& worker);

// Tells the network service the reporting source of the document that `handle`
// is about to commit, so a tab with a rule sends no network error report for
// it. `handle` has its document token.
void AntidetectDocumentCommits(NavigationHandle* handle);

// True when the tab that holds `contents` has a rule. Such a tab bypasses
// service workers.
bool AntidetectTabHasRule(WebContents* contents);

// `prefs` as a renderer of `contents` gets them: with a rule for the page or
// its tab, WebRTC sends no UDP past the proxy, whatever the prefs say.
const blink::RendererPreferences& AntidetectRendererPrefs(
    WebContents* contents,
    const blink::RendererPreferences& prefs);

// The page of `frame` for the WebRTC sockets of the network service.
network::mojom::AntidetectP2PRoutePtr AntidetectP2PRouteOf(
    GlobalRenderFrameHostId frame);

// The pipe of AntidetectPageRequestFactory, or null while no rule exists.
mojo::PendingRemote<network::mojom::URLLoaderFactory>
AntidetectPageRequestRemote(RenderFrameHost* frame);

// Sends the table to a network service that just started.
void AntidetectSendProxyRoutes(network::mojom::NetworkService* service);

}  // namespace content

#endif  // CONTENT_BROWSER_ANTIDETECT_PROXY_ROUTE_KEYS_H_
