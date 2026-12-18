#include <algorithm>
#include <utility>
#include <vector>

#include "base/base64.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "chrome/browser/antidetect/automation/automation_responder.h"
#include "chrome/browser/antidetect/automation/network_capture.h"
#include "chrome/browser/antidetect/automation/url_glob.h"

// The capture rings of NetworkCapture: start, stop, the cursor read, the body
// read, and the body budget of each tab's capture (browser-client spec 2.2).

namespace antidetect {

namespace {

constexpr char kNotStartedMessage[] =
    "no startNetworkCapture came for this tab in this session";

}  // namespace

CaptureReply NetworkCapture::Start(int32_t tab, CaptureConfig config) {
  TabCapture& capture = captures_[tab];
  ClearRing(tab, capture);
  capture.started = true;
  capture.capturing = true;
  capture.config = std::move(config);
  return CaptureReply::Result(
      base::Value(base::DictValue().Set("startedAt", CaptureNowMs())));
}

CaptureReply NetworkCapture::Stop(int32_t tab) {
  TabCapture* capture = FindCapture(tab);
  if (!capture) {
    return CaptureReply::Error(kCaptureNotStarted, kNotStartedMessage);
  }
  capture->capturing = false;
  return CaptureReply::Result(
      base::Value(base::DictValue().Set("ok", true)));
}

CaptureReply NetworkCapture::Read(int32_t tab, CaptureReadQuery query) {
  const TabCapture* capture = FindCapture(tab);
  if (!capture) {
    return CaptureReply::Error(kCaptureNotStarted, kNotStartedMessage);
  }
  std::vector<const CaptureRecord*> found;
  for (uint64_t serial : capture->ring) {
    const CaptureRecord* record = Find(serial);
    if (record && record->seq > query.since &&
        MatchAnyUrlGlob(query.urls, record->url)) {
      found.push_back(record);
    }
  }
  std::sort(found.begin(), found.end(),
            [](const CaptureRecord* a, const CaptureRecord* b) {
              return a->seq < b->seq;
            });
  if (found.size() > query.limit) {
    found.resize(query.limit);
  }
  base::ListValue requests;
  for (const CaptureRecord* record : found) {
    requests.Append(record->ToJson());
  }
  const double cursor =
      found.empty() ? query.since : static_cast<double>(found.back()->seq);
  return CaptureReply::Result(base::Value(
      base::DictValue()
          .Set("requests", std::move(requests))
          .Set("cursor", cursor)
          .Set("truncated",
               static_cast<double>(capture->dropped_seq) > query.since)
          .Set("capturing", capture->capturing)));
}

CaptureReply NetworkCapture::ReadBody(int32_t tab,
                                      std::string request_id,
                                      size_t offset,
                                      size_t length) {
  if (!FindCapture(tab)) {
    return CaptureReply::Error(kCaptureNotStarted, kNotStartedMessage);
  }
  uint64_t serial = 0;
  const CaptureRecord* record =
      base::StartsWith(request_id, "cap-") &&
              base::StringToUint64(std::string_view(request_id).substr(4),
                                   &serial)
          ? Find(serial)
          : nullptr;
  if (!record || !record->captures.contains(tab)) {
    return CaptureReply::Error(kNoSuchRequest,
                               "no captured request " + request_id +
                                   " in the tab");
  }
  if (record->body_state == "evicted") {
    return CaptureReply::Error(
        kBodyEvicted,
        "the session body budget dropped the body of " + request_id);
  }
  const size_t total = record->body.size();
  const size_t start = std::min(offset, total);
  const size_t size = std::min(std::min(length, kBodyChunkMax), total - start);
  const bool growing = record->body_state == "capturing";
  return CaptureReply::Result(base::Value(
      base::DictValue()
          .Set("requestId", request_id)
          .Set("bodyState", record->body_state)
          .Set("offset", static_cast<double>(start))
          .Set("size", static_cast<double>(size))
          .Set("totalSize", static_cast<double>(total))
          .Set("dataBase64", base::Base64Encode(base::as_byte_span(
                                 record->body).subspan(start, size)))
          .Set("eof", !growing && start + size >= total)));
}

void NetworkCapture::ForgetTab(int32_t tab) {
  std::vector<std::string> waits;
  for (const auto& [id, wait] : waits_) {
    if (wait->tab == tab) {
      waits.push_back(id);
    }
  }
  for (const std::string& id : waits) {
    DropWait(id);
  }
  auto capture = captures_.find(tab);
  if (capture != captures_.end()) {
    ClearRing(tab, capture->second);
    captures_.erase(capture);
  }
}

void NetworkCapture::PublishMatching(CaptureRecord* record) {
  for (auto& [tab, capture] : captures_) {
    if (!record->captures.contains(tab) &&
        CaptureMatches(capture, tab, *record)) {
      Publish(tab, capture, record);
    }
  }
}

void NetworkCapture::Publish(int32_t tab,
                             TabCapture& capture,
                             CaptureRecord* record) {
  record->captures.insert(tab);
  capture.held_bytes += record->held_bytes();
  capture.ring.push_back(record->serial);
  if (capture.ring.size() > kRingEntries) {
    DropOldest(tab, capture);
  }
  if (capture.config.request_bodies) {
    ReadRequestBody(record, capture.config.max_request_body);
  }
  Changed(record);
}

void NetworkCapture::ClearRing(int32_t tab, TabCapture& capture) {
  capture.dropped_seq = seq_;
  while (!capture.ring.empty()) {
    DropOldest(tab, capture);
  }
  capture.held_bytes = 0;
}

void NetworkCapture::DropOldest(int32_t tab, TabCapture& capture) {
  const uint64_t serial = capture.ring.front();
  capture.ring.pop_front();
  CaptureRecord* record = Find(serial);
  if (!record) {
    return;
  }
  capture.dropped_seq = std::max(capture.dropped_seq, record->seq);
  capture.held_bytes -= std::min(capture.held_bytes, record->held_bytes());
  record->captures.erase(tab);
  MaybeForget(serial);
}

size_t NetworkCapture::ReserveBytes(CaptureRecord* record, size_t want) {
  size_t granted = want;
  for (int32_t tab : record->captures) {
    TabCapture& capture = captures_[tab];
    while (capture.held_bytes + want > capture.config.max_total_body &&
           EvictOldestBody(capture, record)) {
    }
    const size_t room = capture.config.max_total_body > capture.held_bytes
                            ? capture.config.max_total_body -
                                  capture.held_bytes
                            : 0;
    granted = std::min(granted, room);
  }
  for (int32_t tab : record->captures) {
    captures_[tab].held_bytes += granted;
  }
  return granted;
}

bool NetworkCapture::EvictOldestBody(TabCapture& capture,
                                     const CaptureRecord* keep) {
  for (uint64_t serial : capture.ring) {
    CaptureRecord* record = Find(serial);
    if (!record || record == keep || record->wait_refs > 0 ||
        record->body.empty()) {
      continue;
    }
    // Every ring that holds the record gives the bytes back.
    for (int32_t tab : record->captures) {
      TabCapture& holder = captures_[tab];
      holder.held_bytes -= std::min(holder.held_bytes, record->body.size());
    }
    record->body = std::string();
    record->body_state = "evicted";
    Changed(record);
    return true;
  }
  return false;
}

}  // namespace antidetect
