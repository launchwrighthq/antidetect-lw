#include <algorithm>
#include <utility>

#include "base/base64.h"
#include "base/functional/bind.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "chrome/browser/antidetect/automation/automation_responder.h"
#include "chrome/browser/antidetect/automation/network_capture.h"
#include "chrome/browser/antidetect/automation/url_glob.h"

// The response waits of NetworkCapture (browser-client spec 2.3, D3). A wait
// arms before the action, claims the first record that starts after it and
// matches, and answers once that record settles. A wait with no outcome
// call by its expire time goes with its record. A wait belongs to one tab
// and claims records of that tab or of no tab (agent-control spec 2.13).

namespace antidetect {

CaptureReply NetworkCapture::ArmWait(int32_t tab, ResponseWaitSpec spec) {
  const std::string id = base::StrCat({"w", base::NumberToString(++next_wait_)});
  auto wait = std::make_unique<ResponseWait>();
  wait->tab = tab;
  wait->spec = std::move(spec);
  wait->armed_after = next_serial_;
  // Unretained: the timer belongs to the wait, which this object owns.
  wait->expiry.Start(FROM_HERE, wait->spec.expire,
                     base::BindOnce(&NetworkCapture::OnWaitExpired,
                                    base::Unretained(this), id));
  waits_[id] = std::move(wait);
  return CaptureReply::Result(
      base::Value(base::DictValue().Set("waitId", id)));
}

void NetworkCapture::WaitOutcome(int32_t tab,
                                 std::string wait_id,
                                 base::TimeDelta wait_for,
                                 base::OnceCallback<void(CaptureReply)> reply) {
  auto it = waits_.find(wait_id);
  if (it == waits_.end() || it->second->tab != tab) {
    std::move(reply).Run(CaptureReply::Error(
        kNoSuchWait, "no armed response wait " + wait_id + " in the tab"));
    return;
  }
  ResponseWait& wait = *it->second;
  if (wait.reply) {
    std::move(reply).Run(CaptureReply::Error(
        kInvalidParams, "a responseWaitOutcome call already waits for " +
                            wait_id));
    return;
  }
  wait.expiry.Stop();
  wait.reply = std::move(reply);
  const CaptureRecord* record = wait.serial ? Find(wait.serial) : nullptr;
  if (record && record->settled()) {
    Deliver(wait_id);
    return;
  }
  if (!wait_for.is_positive()) {
    OnWaitTimeout(wait_id);
    return;
  }
  // Unretained: the timer belongs to the wait, which this object owns.
  wait.timer.Start(FROM_HERE, wait_for,
                   base::BindOnce(&NetworkCapture::OnWaitTimeout,
                                  base::Unretained(this), wait_id));
}

bool NetworkCapture::AnyOpenWait(const CaptureOrigin& origin) const {
  return std::ranges::any_of(waits_, [&](const auto& entry) {
    return entry.second->serial == 0 && origin.OpenTo(entry.second->tab);
  });
}

bool NetworkCapture::AnyWaitMayMatch(const CaptureOrigin& origin,
                                     const std::string& url,
                                     const std::string& method) const {
  return std::ranges::any_of(waits_, [&](const auto& entry) {
    const ResponseWait& wait = *entry.second;
    return wait.serial == 0 && origin.OpenTo(wait.tab) &&
           MatchUrlGlob(wait.spec.url, url) &&
           (!wait.spec.method ||
            base::EqualsCaseInsensitiveASCII(*wait.spec.method, method));
  });
}

size_t NetworkCapture::ClaimWaits(CaptureRecord* record, bool failed) {
  size_t cap = 0;
  size_t request_cap = 0;
  for (auto& [id, wait] : waits_) {
    const ResponseWaitSpec& spec = wait->spec;
    const bool status_ok =
        failed ? !spec.status : (!spec.status || spec.status == record->status);
    if (wait->serial != 0 || record->serial <= wait->armed_after ||
        !record->origin.OpenTo(wait->tab) || !status_ok ||
        !MatchUrlGlob(spec.url, record->url) ||
        (spec.method &&
         !base::EqualsCaseInsensitiveASCII(*spec.method, record->method))) {
      continue;
    }
    wait->serial = record->serial;
    ++record->wait_refs;
    cap = std::max(cap, spec.max_body);
    const TabCapture* capture = FindCapture(wait->tab);
    request_cap = std::max(request_cap, capture && capture->capturing
                                            ? capture->config.max_request_body
                                            : kRequestBodyDefault);
  }
  if (record->wait_refs > 0) {
    ReadRequestBody(record, request_cap);
  }
  return cap;
}

void NetworkCapture::SettleWaits(const CaptureRecord& record) {
  if (!record.settled()) {
    return;
  }
  std::vector<std::string> ready;
  for (const auto& [id, wait] : waits_) {
    if (wait->serial == record.serial && wait->reply) {
      ready.push_back(id);
    }
  }
  for (const std::string& id : ready) {
    Deliver(id);
  }
}

void NetworkCapture::Deliver(const std::string& wait_id) {
  auto it = waits_.find(wait_id);
  std::unique_ptr<ResponseWait> wait = std::move(it->second);
  waits_.erase(it);
  CaptureRecord* record = Find(wait->serial);
  const size_t size = std::min(record->body.size(), wait->spec.max_body);
  base::DictValue body =
      base::DictValue()
          .Set("dataBase64", base::Base64Encode(
                                 base::as_byte_span(record->body).first(size)))
          .Set("size", static_cast<double>(size))
          .Set("truncated", record->body_state == "truncated" ||
                                record->body.size() > size);
  base::DictValue outcome = base::DictValue()
                                  .Set("request", record->ToJson())
                                  .Set("body", std::move(body));
  base::OnceCallback<void(CaptureReply)> reply = std::move(wait->reply);
  --record->wait_refs;
  MaybeForget(wait->serial);
  std::move(reply).Run(CaptureReply::Result(base::Value(std::move(outcome))));
}

void NetworkCapture::OnWaitTimeout(const std::string& wait_id) {
  auto it = waits_.find(wait_id);
  if (it == waits_.end()) {
    return;
  }
  base::OnceCallback<void(CaptureReply)> reply = std::move(it->second->reply);
  const std::string message =
      it->second->serial
          ? "responseWaitOutcome: the response to " + it->second->spec.url +
                " did not complete in time"
          : "responseWaitOutcome: no response matched " +
                it->second->spec.url + " in time";
  DropWait(wait_id);
  std::move(reply).Run(CaptureReply::Error(kTimeout, message));
}

void NetworkCapture::OnWaitExpired(const std::string& wait_id) {
  DropWait(wait_id);
}

void NetworkCapture::DropWait(const std::string& wait_id) {
  auto it = waits_.find(wait_id);
  if (it == waits_.end()) {
    return;
  }
  const uint64_t serial = it->second->serial;
  waits_.erase(it);
  if (CaptureRecord* record = serial ? Find(serial) : nullptr) {
    --record->wait_refs;
    MaybeForget(serial);
  }
}

void NetworkCapture::Reset() {
  std::vector<std::string> ids;
  for (const auto& [id, wait] : waits_) {
    ids.push_back(id);
  }
  for (const std::string& id : ids) {
    DropWait(id);
  }
  for (auto& [tab, capture] : captures_) {
    ClearRing(tab, capture);
  }
  captures_.clear();
}

}  // namespace antidetect
