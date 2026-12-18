#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_NETWORK_CAPTURE_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_NETWORK_CAPTURE_H_

#include <cstdint>
#include <map>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "base/containers/circular_deque.h"
#include "base/containers/span.h"
#include "base/functional/callback.h"
#include "base/memory/weak_ptr.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "chrome/browser/antidetect/automation/capture_params.h"
#include "chrome/browser/antidetect/automation/capture_record.h"
#include "mojo/public/cpp/bindings/pending_receiver.h"
#include "mojo/public/cpp/bindings/pending_remote.h"
#include "services/network/public/mojom/url_loader.mojom-forward.h"
#include "services/network/public/mojom/url_loader_factory.mojom-forward.h"
#include "services/network/public/mojom/url_response_head.mojom-forward.h"
#include "url/gurl.h"

namespace net {
class HttpRequestHeaders;
struct MutableNetworkTrafficAnnotationTag;
struct RedirectInfo;
}  // namespace net

namespace network {
struct ResourceRequest;
}

namespace antidetect {

class CaptureFactory;
class CaptureLoader;
class RequestBodyReader;

// How a teed body ended.
enum class BodyEnd { kDrained, kPageClosed, kSkipped };

// The network capture and the response waits of one browser process
// (browser-client spec 2.2, 2.3). It lives on one thread-pool sequence with
// every factory proxy and loader, never on the UI thread. The engine methods
// reach it through capture_hub.h.
//
// Each tab has its own capture, ring and waits (agent-control spec 2.13),
// by the tab key of tab_target.h. Each interposed request gets a
// CaptureRecord. A record joins the ring of a capture that matches it, and a
// response wait holds it when it matches the wait. A record of a tab joins
// only that tab's capture and waits; a record of no tab, from a shared or
// service worker, joins any. A record that nothing holds goes when its
// loader ends.
// network_capture.cc runs the requests, capture_log.cc the ring and its
// reads, and response_waits.cc the waits.
class NetworkCapture {
 public:
  NetworkCapture();
  NetworkCapture(const NetworkCapture&) = delete;
  NetworkCapture& operator=(const NetworkCapture&) = delete;
  ~NetworkCapture();

  // Engine methods, each on the capture of one tab.
  CaptureReply Start(int32_t tab, CaptureConfig config);
  CaptureReply Stop(int32_t tab);
  CaptureReply Read(int32_t tab, CaptureReadQuery query);
  CaptureReply ReadBody(int32_t tab,
                        std::string request_id,
                        size_t offset,
                        size_t length);
  CaptureReply ArmWait(int32_t tab, ResponseWaitSpec spec);
  void WaitOutcome(int32_t tab,
                   std::string wait_id,
                   base::TimeDelta wait_for,
                   base::OnceCallback<void(CaptureReply)> reply);
  // The agent session ended: every capture, its log and every wait go.
  void Reset();
  // The tab closed: its capture, its log and its waits go.
  void ForgetTab(int32_t tab);

  // The raw headers of an adx- request from the network service (D2).
  void OnWireHeaders(std::string devtools_request_id,
                     bool response,
                     HeaderPairs headers);

  // The factory proxies.
  void AddFactory(
      CaptureOrigin origin,
      mojo::PendingReceiver<network::mojom::URLLoaderFactory> receiver,
      mojo::PendingRemote<network::mojom::URLLoaderFactory> target);
  void RemoveFactory(CaptureFactory* factory);
  bool ShouldInterpose(const CaptureOrigin& origin,
                       const network::ResourceRequest& request) const;
  void StartLoader(
      const CaptureOrigin& origin,
      network::mojom::URLLoaderFactory* target,
      mojo::PendingReceiver<network::mojom::URLLoader> loader,
      int32_t request_id,
      uint32_t options,
      const network::ResourceRequest& request,
      mojo::PendingRemote<network::mojom::URLLoaderClient> client,
      const net::MutableNetworkTrafficAnnotationTag& traffic_annotation);

  // The events of one interposed request, by its serial.
  void OnRedirect(uint64_t serial,
                  const net::RedirectInfo& info,
                  const network::mojom::URLResponseHead& head);
  void OnFollowRedirect(uint64_t serial,
                        const std::vector<std::string>& removed,
                        const net::HttpRequestHeaders& modified,
                        const net::HttpRequestHeaders& modified_cors_exempt,
                        const std::optional<GURL>& new_url);
  // The body cap of the request. 0: the body passes with no tee.
  size_t OnResponse(uint64_t serial,
                    const network::mojom::URLResponseHead& head);
  // False: keep no more of this body.
  bool OnBodyChunk(uint64_t serial, base::span<const uint8_t> chunk);
  void OnBodyEnd(uint64_t serial, BodyEnd end);
  void OnComplete(uint64_t serial, int net_error);
  // Deletes the loader soon; its record stays while a reader holds it.
  void OnLoaderGone(uint64_t serial);

 private:
  // The capture of one tab and its ring.
  struct TabCapture {
    TabCapture();
    ~TabCapture();

    bool started = false;
    bool capturing = false;
    CaptureConfig config;
    base::circular_deque<uint64_t> ring;
    // The highest seq of an entry that left the ring.
    uint64_t dropped_seq = 0;
    // Bytes held by the records in the ring.
    size_t held_bytes = 0;
  };

  struct ResponseWait {
    ResponseWait();
    ~ResponseWait();

    int32_t tab = 0;
    ResponseWaitSpec spec;
    // The wait matches requests with a higher serial.
    uint64_t armed_after = 0;
    // The record that matched, 0 while none did.
    uint64_t serial = 0;
    base::OnceCallback<void(CaptureReply)> reply;
    base::OneShotTimer timer;
    // Runs from the arm until an outcome call starts.
    base::OneShotTimer expiry;
  };

  CaptureRecord* Find(uint64_t serial);
  // The started capture of `tab`, or null.
  TabCapture* FindCapture(int32_t tab);
  bool CaptureMatches(const TabCapture& capture,
                      int32_t tab,
                      const CaptureRecord& record) const;
  bool PassesFilters(const TabCapture& capture,
                     const CaptureOrigin& origin,
                     const std::string& resource_type) const;
  // True when the capture of any tab that takes `origin` may keep a request
  // with `resource_type`.
  bool AnyCaptureMayTake(const CaptureOrigin& origin,
                         const std::string& resource_type) const;
  // A new seq for a record in a ring, and a check of the waits that hold it.
  void Changed(CaptureRecord* record);
  void ReadRequestBody(CaptureRecord* record, size_t cap);
  void OnRequestBodyRead(uint64_t serial, base::ListValue parts, size_t bytes);
  void EndRawGrace(uint64_t serial);
  void MaybeForget(uint64_t serial);

  // capture_log.cc
  // Adds `record` to the ring of each capture that matches it.
  void PublishMatching(CaptureRecord* record);
  void Publish(int32_t tab, TabCapture& capture, CaptureRecord* record);
  void ClearRing(int32_t tab, TabCapture& capture);
  void DropOldest(int32_t tab, TabCapture& capture);
  // Bytes the body budget of every ring that holds `record` grants to it,
  // after each evicts older bodies when it must.
  size_t ReserveBytes(CaptureRecord* record, size_t want);
  bool EvictOldestBody(TabCapture& capture, const CaptureRecord* keep);

  // response_waits.cc
  bool AnyOpenWait(const CaptureOrigin& origin) const;
  bool AnyWaitMayMatch(const CaptureOrigin& origin,
                       const std::string& url,
                       const std::string& method) const;
  // Claims the waits that match `record` and returns the largest body cap
  // they ask for.
  size_t ClaimWaits(CaptureRecord* record, bool failed);
  void SettleWaits(const CaptureRecord& record);
  void Deliver(const std::string& wait_id);
  void OnWaitTimeout(const std::string& wait_id);
  void OnWaitExpired(const std::string& wait_id);
  void DropWait(const std::string& wait_id);

  uint64_t next_serial_ = 0;
  uint64_t seq_ = 0;
  uint64_t next_wait_ = 0;
  std::map<int32_t, TabCapture> captures_;
  std::map<uint64_t, std::unique_ptr<CaptureRecord>> records_;
  std::map<CaptureFactory*, std::unique_ptr<CaptureFactory>> factories_;
  std::map<uint64_t, std::unique_ptr<CaptureLoader>> loaders_;
  std::map<uint64_t, std::unique_ptr<RequestBodyReader>> body_readers_;
  std::map<std::string, std::unique_ptr<ResponseWait>> waits_;
  base::WeakPtrFactory<NetworkCapture> weak_factory_{this};
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_NETWORK_CAPTURE_H_
