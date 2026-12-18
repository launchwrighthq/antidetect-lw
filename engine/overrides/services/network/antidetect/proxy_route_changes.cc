#include <memory>
#include <set>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "base/memory/weak_ptr.h"
#include "base/unguessable_token.h"
#include "build/build_config.h"
#include "net/antidetect/proxy_route_table.h"
#include "net/antidetect/proxy_routes.h"
#include "net/base/net_errors.h"
#include "net/net_buildflags.h"
#include "net/quic/web_transport_error.h"
#include "net/url_request/url_request.h"
#include "net/url_request/url_request_context.h"
#include "services/network/network_context.h"
#include "services/network/network_service.h"
#include "services/network/p2p/socket.h"
#include "services/network/p2p/socket_manager.h"
#include "services/network/proxy_resolving_client_socket_factory.h"
#include "services/network/public/mojom/network_service.mojom.h"
#include "services/network/url_loader.h"
#include "services/network/web_transport.h"
#include "services/network/websocket.h"
#include "services/network/websocket_factory.h"
#include "url/gurl.h"

// setProxyRoutes and setTabProxy in the network service (tab-and-domain-proxy
// spec 2.6): the new route table, and the end of each open connection whose
// route changed. The declarations sit in the stock headers.

namespace network {

using net::antidetect::ProxyRoutes;
using net::antidetect::ProxyRouteTable;
using net::antidetect::RouteKey;

void NetworkService::SetAntidetectProxyRoutes(
    mojom::AntidetectProxyRoutesPtr routes,
    SetAntidetectProxyRoutesCallback callback) {
  ProxyRouteTable table;
  for (const auto& [rule, port] : routes->ports) {
    table.SetPort(rule, port);
  }
  for (const mojom::AntidetectProxyDomainPtr& entry : routes->domains) {
    table.AddDomain(entry->domain, entry->rule);
  }
  for (const mojom::AntidetectProxyKeyPtr& entry : routes->keys) {
    table.SetKey(entry->key, {entry->epoch, entry->rule, entry->open});
  }
  const ProxyRouteTable before = ProxyRoutes::Get().table();
  ProxyRoutes::Get().Replace(
      std::move(table),
      std::set<base::UnguessableToken>(routes->muted_reporting_sources.begin(),
                                       routes->muted_reporting_sources.end()));
  for (NetworkContext* network_context : network_contexts_) {
    network_context->AntidetectEndChangedRoutes(before);
  }
  std::move(callback).Run();
}

void NetworkContext::AntidetectEndChangedRoutes(const ProxyRouteTable& before) {
  const ProxyRouteTable& now = ProxyRoutes::Get().table();
  // The end of one load can end another one, so each is held weakly.
  std::vector<base::WeakPtr<URLLoader>> changed;
  for (const net::URLRequest* request : *url_request_context_->url_requests()) {
    URLLoader* loader = URLLoader::ForRequest(*request);
    if (loader &&
        before.Resolve(request->url().host(),
                       request->antidetect_route_key()) !=
            now.Resolve(request->url().host(),
                        request->antidetect_route_key())) {
      changed.push_back(loader->AntidetectWeakPtr());
    }
  }
  for (const base::WeakPtr<URLLoader>& loader : changed) {
    if (loader) {
      loader->AntidetectEnd(net::ERR_NETWORK_CHANGED);
    }
  }
#if BUILDFLAG(ENABLE_WEBSOCKETS)
  if (websocket_factory_) {
    websocket_factory_->AntidetectEndChangedRoutes(before);
  }
#endif
  for (const std::unique_ptr<WebTransport>& transport : web_transports_) {
    transport->AntidetectEndIfRouted();
  }
#if BUILDFLAG(IS_P2P_ENABLED)
  for (const auto& [manager, owned] : socket_managers_) {
    manager->AntidetectEndChangedRoutes(before);
  }
#endif
}

void WebSocketFactory::AntidetectEndChangedRoutes(
    const ProxyRouteTable& before) {
  const ProxyRouteTable& now = ProxyRoutes::Get().table();
  // AntidetectEnd removes the socket from connections_.
  std::vector<WebSocket*> changed;
  for (const std::unique_ptr<WebSocket>& connection : connections_) {
    const std::string_view host = connection->antidetect_host();
    const RouteKey& key = connection->antidetect_route_key();
    if (before.Resolve(host, key) != now.Resolve(host, key)) {
      changed.push_back(connection.get());
    }
  }
  for (WebSocket* connection : changed) {
    connection->AntidetectEnd();
  }
}

void WebTransport::AntidetectEndIfRouted() {
  // A rule relay carries no UDP, so a session exists only while no rule takes
  // its route (spec 2.5).
  if (torn_down_ || !ProxyRoutes::Get()
                         .table()
                         .Resolve(url_.host(), antidetect_route_key_)
                         .routed()) {
    return;
  }
  if (handshake_client_) {
    handshake_client_->OnHandshakeFailed(
        net::WebTransportError(net::ERR_TUNNEL_CONNECTION_FAILED));
  }
  TearDown();
}

#if BUILDFLAG(IS_P2P_ENABLED)
void P2PSocketManager::AntidetectSetPage(std::string page_host,
                                         const RouteKey& key) {
  antidetect_page_host_ = std::move(page_host);
  antidetect_route_key_ = key;
}

bool P2PSocketManager::AntidetectRouted() const {
  return ProxyRoutes::Get()
      .table()
      .Resolve(antidetect_page_host_, antidetect_route_key_)
      .routed();
}

void P2PSocketManager::AntidetectEndChangedRoutes(
    const ProxyRouteTable& before) {
  if (before.Resolve(antidetect_page_host_, antidetect_route_key_) ==
      ProxyRoutes::Get().table().Resolve(antidetect_page_host_,
                                         antidetect_route_key_)) {
    return;
  }
  // As in the destructor: no socket calls back while its siblings go.
  auto sockets = std::exchange(sockets_, {});
  for (const auto& [socket_ptr, socket] : sockets) {
    socket->ClearDelegate();
  }
}
#endif  // BUILDFLAG(IS_P2P_ENABLED)

}  // namespace network
