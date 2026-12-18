#include "chrome/browser/antidetect/automation/network_capture.h"

#include <algorithm>
#include <utility>

#include "base/functional/bind.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/antidetect/automation/capture_factory.h"
#include "chrome/browser/antidetect/automation/capture_loader.h"
#include "chrome/browser/antidetect/automation/request_body_reader.h"
#include "chrome/browser/antidetect/automation/resource_type.h"
#include "chrome/browser/antidetect/automation/url_glob.h"
#include "net/base/net_errors.h"
#include "net/http/http_request_headers.h"
#include "net/http/http_response_headers.h"
#include "net/url_request/redirect_info.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/mojom/url_response_head.mojom.h"

namespace antidetect {

namespace {

// A raw response that has not come this long after completion never comes,
// as for an answer from the HTTP cache.
constexpr base::TimeDelta kRawGrace = base::Milliseconds(300);

constexpr char kDevToolsIdPrefix[] = "adx-";

void AppendHeaders(const net::HttpRequestHeaders& headers, HeaderPairs* out) {
  for (const auto& pair : headers.GetHeaderVector()) {
    out->emplace_back(pair.key, pair.value);
  }
}

void RemoveHeader(std::string_view name, HeaderPairs* headers) {
  std::erase_if(*headers, [name](const auto& pair) {
    return base::EqualsCaseInsensitiveASCII(pair.first, name);
  });
}

CaptureOrigin ResolveOrigin(const CaptureOrigin& origin,
                            const network::ResourceRequest& request) {
  CaptureOrigin resolved = origin;
  if (origin.source != kWorkerScriptSource) {
    return resolved;
  }
  if (request.destination ==
      network::mojom::RequestDestination::kSharedWorker) {
    resolved.source = "sharedWorker";
    resolved.frame_tree_node_id.reset();
    resolved.tab.reset();
  } else {
    resolved.source = "dedicatedWorker";
  }
  return resolved;
}

}  // namespace

NetworkCapture::TabCapture::TabCapture() = default;
NetworkCapture::TabCapture::~TabCapture() = default;

NetworkCapture::ResponseWait::ResponseWait() = default;
NetworkCapture::ResponseWait::~ResponseWait() = default;

NetworkCapture::NetworkCapture() = default;
NetworkCapture::~NetworkCapture() = default;

void NetworkCapture::AddFactory(
    CaptureOrigin origin,
    mojo::PendingReceiver<network::mojom::URLLoaderFactory> receiver,
    mojo::PendingRemote<network::mojom::URLLoaderFactory> target) {
  auto factory = std::make_unique<CaptureFactory>(
      this, std::move(origin), std::move(receiver), std::move(target));
  CaptureFactory* key = factory.get();
  factories_[key] = std::move(factory);
}

void NetworkCapture::RemoveFactory(CaptureFactory* factory) {
  auto it = factories_.find(factory);
  if (it == factories_.end()) {
    return;
  }
  // The factory calls this from its own disconnect handler.
  base::SequencedTaskRunner::GetCurrentDefault()->DeleteSoon(
      FROM_HERE, std::move(it->second));
  factories_.erase(it);
}

bool NetworkCapture::ShouldInterpose(
    const CaptureOrigin& origin,
    const network::ResourceRequest& request) const {
  if (!request.url.SchemeIsHTTPOrHTTPS()) {
    return false;
  }
  const CaptureOrigin resolved = ResolveOrigin(origin, request);
  return AnyOpenWait(resolved) ||
         AnyCaptureMayTake(resolved, ResourceTypeName(request.destination));
}

void NetworkCapture::StartLoader(
    const CaptureOrigin& origin,
    network::mojom::URLLoaderFactory* target,
    mojo::PendingReceiver<network::mojom::URLLoader> loader,
    int32_t request_id,
    uint32_t options,
    const network::ResourceRequest& request,
    mojo::PendingRemote<network::mojom::URLLoaderClient> client,
    const net::MutableNetworkTrafficAnnotationTag& traffic_annotation) {
  auto record = std::make_unique<CaptureRecord>();
  CaptureRecord* entry = record.get();
  entry->serial = ++next_serial_;
  entry->origin = ResolveOrigin(origin, request);
  entry->method = request.method;
  entry->url = request.url.spec();
  entry->resource_type = ResourceTypeName(request.destination);
  AppendHeaders(request.headers, &entry->request_headers);
  AppendHeaders(request.cors_exempt_headers, &entry->request_headers);
  entry->request_body = request.request_body;
  entry->started_at = CaptureNowMs();
  records_[entry->serial] = std::move(record);

  // D2: a request that may match gets an adx- devtools_request_id, so the
  // network service observer reports its wire headers. A request that only
  // matches after a redirect has none.
  const bool raw_capture = std::ranges::any_of(
      captures_, [&](const auto& entry_capture) {
        return entry_capture.second.config.raw_headers &&
               CaptureMatches(entry_capture.second, entry_capture.first,
                              *entry);
      });
  const bool mark =
      !request.devtools_request_id &&
      (raw_capture ||
       AnyWaitMayMatch(entry->origin, entry->url, entry->method));
  auto proxy = std::make_unique<CaptureLoader>(this, entry->serial,
                                               std::move(loader),
                                               std::move(client));
  CaptureLoader* started = proxy.get();
  loaders_[entry->serial] = std::move(proxy);
  if (mark) {
    network::ResourceRequest marked = request;
    marked.devtools_request_id = base::StrCat(
        {kDevToolsIdPrefix, base::NumberToString(entry->serial)});
    entry->raw_marked = true;
    started->Start(target, request_id, options, marked, traffic_annotation);
  } else {
    started->Start(target, request_id, options, request, traffic_annotation);
  }
  PublishMatching(entry);
}

void NetworkCapture::OnRedirect(uint64_t serial,
                                const net::RedirectInfo& info,
                                const network::mojom::URLResponseHead& head) {
  CaptureRecord* record = Find(serial);
  if (!record) {
    return;
  }
  record->redirects.Append(
      base::DictValue()
          .Set("url", record->url)
          .Set("status", info.status_code)
          .Set("responseHeaders",
               HeaderListJson(head.headers ? ResponseHeaderPairs(*head.headers)
                                           : HeaderPairs())));
  record->url = info.new_url.spec();
  record->method = info.new_method;
  const size_t held = record->captures.size();
  PublishMatching(record);
  if (record->captures.size() == held) {
    Changed(record);
  }
}

void NetworkCapture::OnFollowRedirect(
    uint64_t serial,
    const std::vector<std::string>& removed,
    const net::HttpRequestHeaders& modified,
    const net::HttpRequestHeaders& modified_cors_exempt,
    const std::optional<GURL>& new_url) {
  CaptureRecord* record = Find(serial);
  if (!record) {
    return;
  }
  for (const std::string& name : removed) {
    RemoveHeader(name, &record->request_headers);
  }
  for (const net::HttpRequestHeaders* changed :
       {&modified, &modified_cors_exempt}) {
    for (const auto& pair : changed->GetHeaderVector()) {
      RemoveHeader(pair.key, &record->request_headers);
      record->request_headers.emplace_back(pair.key, pair.value);
    }
  }
  if (new_url) {
    record->url = new_url->spec();
  }
  Changed(record);
}

size_t NetworkCapture::OnResponse(uint64_t serial,
                                  const network::mojom::URLResponseHead& head) {
  CaptureRecord* record = Find(serial);
  if (!record) {
    return 0;
  }
  record->state = "responded";
  record->responded_at = CaptureNowMs();
  record->mime_type = head.mime_type;
  record->from_cache = head.was_fetched_via_cache;
  if (head.headers) {
    record->status = head.headers->response_code();
    record->status_text = head.headers->GetStatusText();
    record->response_headers = ResponseHeaderPairs(*head.headers);
  }
  PublishMatching(record);
  size_t cap = ClaimWaits(record, /*failed=*/false);
  for (int32_t tab : record->captures) {
    const CaptureConfig& config = captures_[tab].config;
    if (config.response_bodies) {
      cap = std::max(cap, config.max_response_body);
    }
  }
  record->body_cap = cap;
  record->body_state = cap > 0 ? "capturing" : "none";
  Changed(record);
  return cap;
}

bool NetworkCapture::OnBodyChunk(uint64_t serial,
                                 base::span<const uint8_t> chunk) {
  CaptureRecord* record = Find(serial);
  if (!record || record->body_state != "capturing") {
    return false;
  }
  size_t take = std::min(chunk.size(), record->body_cap - record->body.size());
  if (!record->captures.empty()) {
    take = ReserveBytes(record, take);
  }
  record->body.append(reinterpret_cast<const char*>(chunk.data()), take);
  if (take < chunk.size()) {
    record->body_cut = true;
    return false;
  }
  return true;
}

void NetworkCapture::OnBodyEnd(uint64_t serial, BodyEnd end) {
  CaptureRecord* record = Find(serial);
  if (!record || record->body_state != "capturing") {
    return;
  }
  if (end == BodyEnd::kSkipped) {
    record->body_state = "skipped";
  } else if (record->body_cut || end == BodyEnd::kPageClosed) {
    record->body_state = "truncated";
  } else {
    record->body_state = "complete";
  }
  Changed(record);
}

void NetworkCapture::OnComplete(uint64_t serial, int net_error) {
  CaptureRecord* record = Find(serial);
  if (!record) {
    return;
  }
  record->ended_at = CaptureNowMs();
  if (net_error == net::OK) {
    record->state = "complete";
  } else {
    record->state = "failed";
    record->net_error = net::ErrorToShortString(net_error);
    if (!record->status) {
      ClaimWaits(record, /*failed=*/true);
    }
  }
  PublishMatching(record);
  if (record->raw_marked && record->state == "complete") {
    base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
        FROM_HERE,
        base::BindOnce(&NetworkCapture::EndRawGrace,
                       weak_factory_.GetWeakPtr(), serial),
        kRawGrace);
  }
  Changed(record);
}

void NetworkCapture::OnLoaderGone(uint64_t serial) {
  auto it = loaders_.find(serial);
  if (it != loaders_.end()) {
    // The loader calls this from its own pipe handlers.
    base::SequencedTaskRunner::GetCurrentDefault()->DeleteSoon(
        FROM_HERE, std::move(it->second));
    loaders_.erase(it);
  }
  CaptureRecord* record = Find(serial);
  if (!record) {
    return;
  }
  record->loader_alive = false;
  if (!record->finished()) {
    record->state = "failed";
    record->net_error = net::ErrorToShortString(net::ERR_ABORTED);
    record->ended_at = CaptureNowMs();
  }
  if (record->body_state == "capturing") {
    record->body_state = "truncated";
  }
  Changed(record);
  MaybeForget(serial);
}

void NetworkCapture::OnWireHeaders(std::string devtools_request_id,
                                   bool response,
                                   HeaderPairs headers) {
  uint64_t serial = 0;
  if (!base::StartsWith(devtools_request_id, kDevToolsIdPrefix) ||
      !base::StringToUint64(
          std::string_view(devtools_request_id).substr(
              sizeof(kDevToolsIdPrefix) - 1),
          &serial)) {
    return;
  }
  CaptureRecord* record = Find(serial);
  if (!record) {
    return;
  }
  if (response) {
    record->raw_response_headers = std::move(headers);
    ++record->raw_responses;
  } else {
    record->raw_request_headers = std::move(headers);
  }
  Changed(record);
}

CaptureRecord* NetworkCapture::Find(uint64_t serial) {
  auto it = records_.find(serial);
  return it == records_.end() ? nullptr : it->second.get();
}

NetworkCapture::TabCapture* NetworkCapture::FindCapture(int32_t tab) {
  auto found = captures_.find(tab);
  return found != captures_.end() && found->second.started ? &found->second
                                                            : nullptr;
}

bool NetworkCapture::PassesFilters(const TabCapture& capture,
                                   const CaptureOrigin& origin,
                                   const std::string& resource_type) const {
  const CaptureConfig& config = capture.config;
  return (!config.sources || config.sources->contains(origin.source)) &&
         (!config.resource_types ||
          config.resource_types->contains(resource_type));
}

bool NetworkCapture::AnyCaptureMayTake(const CaptureOrigin& origin,
                                       const std::string& resource_type) const {
  return std::ranges::any_of(captures_, [&](const auto& entry) {
    return entry.second.capturing && origin.OpenTo(entry.first) &&
           PassesFilters(entry.second, origin, resource_type);
  });
}

bool NetworkCapture::CaptureMatches(const TabCapture& capture,
                                    int32_t tab,
                                    const CaptureRecord& record) const {
  return capture.capturing && record.origin.OpenTo(tab) &&
         PassesFilters(capture, record.origin, record.resource_type) &&
         MatchAnyUrlGlob(capture.config.urls, record.url);
}

void NetworkCapture::Changed(CaptureRecord* record) {
  if (!record->captures.empty()) {
    record->seq = ++seq_;
  }
  if (record->wait_refs > 0) {
    SettleWaits(*record);
  }
}

void NetworkCapture::ReadRequestBody(CaptureRecord* record, size_t cap) {
  if (!record->request_body || record->request_body_parts ||
      record->request_body_pending) {
    return;
  }
  record->request_body_pending = true;
  auto reader = std::make_unique<RequestBodyReader>(
      record->request_body, cap,
      base::BindOnce(&NetworkCapture::OnRequestBodyRead,
                     weak_factory_.GetWeakPtr(), record->serial));
  RequestBodyReader* started = reader.get();
  body_readers_[record->serial] = std::move(reader);
  started->Start();
}

void NetworkCapture::OnRequestBodyRead(uint64_t serial,
                                       base::ListValue parts,
                                       size_t bytes) {
  auto reader = body_readers_.find(serial);
  if (reader != body_readers_.end()) {
    // The reader calls this as its last step.
    base::SequencedTaskRunner::GetCurrentDefault()->DeleteSoon(
        FROM_HERE, std::move(reader->second));
    body_readers_.erase(reader);
  }
  CaptureRecord* record = Find(serial);
  if (!record) {
    return;
  }
  record->request_body_parts = std::move(parts);
  record->request_body_bytes = bytes;
  record->request_body_pending = false;
  if (!record->captures.empty()) {
    for (int32_t tab : record->captures) {
      captures_[tab].held_bytes += bytes;
    }
    ReserveBytes(record, 0);
  }
  Changed(record);
}

void NetworkCapture::EndRawGrace(uint64_t serial) {
  if (CaptureRecord* record = Find(serial)) {
    record->raw_grace_over = true;
    Changed(record);
  }
}

void NetworkCapture::MaybeForget(uint64_t serial) {
  CaptureRecord* record = Find(serial);
  if (record && record->captures.empty() && record->wait_refs == 0 &&
      !record->loader_alive) {
    records_.erase(serial);
    body_readers_.erase(serial);
  }
}

}  // namespace antidetect
