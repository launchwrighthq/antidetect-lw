#include "chrome/browser/antidetect/automation/download_store.h"

#include <algorithm>
#include <utility>
#include <vector>

#include "base/base64.h"
#include "base/containers/span.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/utf_string_conversions.h"
#include "base/time/time.h"
#include "chrome/browser/antidetect/automation/automation_responder.h"
#include "chrome/browser/antidetect/automation/download_delegate.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "chrome/browser/antidetect/automation/url_glob.h"
#include "chrome/browser/profiles/profile.h"
#include "components/download/public/common/download_url_parameters.h"
#include "content/public/browser/antidetect_proxy_routes.h"
#include "content/public/browser/download_item_utils.h"
#include "content/public/browser/web_contents.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "url/gurl.h"

namespace antidetect {

namespace {

double NowMs() {
  return base::Time::Now().InMillisecondsFSinceUnixEpoch();
}

// The short reason the record carries when the browser flags a download. An
// accepted or validated flag, and a clean download, carry none.
std::optional<std::string> DangerReason(download::DownloadDangerType type) {
  switch (type) {
    case download::DOWNLOAD_DANGER_TYPE_DANGEROUS_FILE:
      return "dangerous_file";
    case download::DOWNLOAD_DANGER_TYPE_DANGEROUS_URL:
      return "dangerous_url";
    case download::DOWNLOAD_DANGER_TYPE_DANGEROUS_CONTENT:
      return "dangerous_content";
    case download::DOWNLOAD_DANGER_TYPE_UNCOMMON_CONTENT:
      return "uncommon_content";
    case download::DOWNLOAD_DANGER_TYPE_POTENTIALLY_UNWANTED:
      return "potentially_unwanted";
    case download::DOWNLOAD_DANGER_TYPE_DANGEROUS_HOST:
      return "dangerous_host";
    default:
      return std::nullopt;
  }
}

// The state name of contracts/src/engineDownloads.ts for a download item.
std::string StateOf(const download::DownloadItem& item) {
  switch (item.GetState()) {
    case download::DownloadItem::IN_PROGRESS:
      return item.GetReceivedBytes() > 0 ? "receiving" : "started";
    case download::DownloadItem::COMPLETE:
      return "complete";
    case download::DownloadItem::CANCELLED:
      return "canceled";
    case download::DownloadItem::INTERRUPTED:
      return "interrupted";
    default:
      return "started";
  }
}

constexpr net::NetworkTrafficAnnotationTag kDownloadAnnotation =
    net::DefineNetworkTrafficAnnotation("antidetect_automation_download", R"(
        semantics {
          sender: "Antidetect LW automation"
          description:
            "A startDownload engine method fetches a URL on the driven tab, "
            "keeping its cookies and proxy route."
          trigger: "An automation client calls startDownload."
          destination: WEBSITE
        }
        policy {
          cookies_allowed: YES
          setting: "Only in a browser the automation endpoint drives."
        })");

}  // namespace

DownloadReply::DownloadReply() = default;
DownloadReply::DownloadReply(DownloadReply&&) = default;
DownloadReply& DownloadReply::operator=(DownloadReply&&) = default;
DownloadReply::~DownloadReply() = default;

DownloadReply DownloadReply::Result(base::Value value) {
  DownloadReply reply;
  reply.value = std::move(value);
  return reply;
}

DownloadReply DownloadReply::Error(std::string code, std::string message) {
  DownloadReply reply;
  reply.code = std::move(code);
  reply.message = std::move(message);
  return reply;
}

DownloadPolicySpec::DownloadPolicySpec() = default;
DownloadPolicySpec::DownloadPolicySpec(const DownloadPolicySpec&) = default;
DownloadPolicySpec& DownloadPolicySpec::operator=(const DownloadPolicySpec&) =
    default;
DownloadPolicySpec::~DownloadPolicySpec() = default;

DownloadRecord::DownloadRecord() = default;
DownloadRecord::~DownloadRecord() = default;

DownloadWait::DownloadWait() = default;
DownloadWait::~DownloadWait() = default;

base::DictValue DownloadRecord::ToJson() const {
  base::DictValue out;
  out.Set("downloadId", download_id);
  out.Set("seq", static_cast<double>(seq));
  out.Set("url", url);
  out.Set("suggestedFilename", suggested_filename);
  out.Set("mimeType", mime_type);
  out.Set("totalBytes", total_bytes ? base::Value(static_cast<double>(*total_bytes))
                                    : base::Value());
  out.Set("receivedBytes", static_cast<double>(received_bytes));
  out.Set("state", state);
  out.Set("proxyRule", proxy_rule ? base::Value(*proxy_rule) : base::Value());
  out.Set("savedPath", saved_path ? base::Value(*saved_path) : base::Value());
  out.Set("danger", danger ? base::Value(*danger) : base::Value());
  out.Set("startedAt", started_at);
  out.Set("endedAt", ended_at ? base::Value(*ended_at) : base::Value());
  return out;
}

DownloadStore::DownloadStore() = default;

DownloadStore::~DownloadStore() {
  RestoreDelegate();
}

bool DownloadStore::AnyHoldingPolicy() const {
  auto holds = [](const DownloadPolicySpec& spec) {
    return spec.policy == "memory" || spec.policy == "save";
  };
  if (session_policy_ && holds(*session_policy_)) {
    return true;
  }
  for (const auto& [tab, spec] : tab_policies_) {
    if (holds(spec)) {
      return true;
    }
  }
  return false;
}

const DownloadPolicySpec* DownloadStore::PolicyForTab(
    std::optional<int32_t> tab) const {
  if (tab) {
    auto it = tab_policies_.find(*tab);
    if (it != tab_policies_.end()) {
      return &it->second;
    }
  }
  return session_policy_ ? &*session_policy_ : nullptr;
}

void DownloadStore::EnsureInstalled(Profile* profile) {
  if (manager_ || !profile) {
    return;
  }
  manager_ = profile->GetDownloadManager();
  if (manager_) {
    manager_observation_.Observe(manager_);
  }
}

void DownloadStore::InstallDelegate() {
  if (!manager_ || delegate_) {
    return;
  }
  stock_delegate_ = manager_->GetDelegate();
  delegate_ = std::make_unique<AntidetectDownloadDelegate>(this, stock_delegate_);
  manager_->SetDelegate(delegate_.get());
}

void DownloadStore::RestoreDelegate() {
  if (manager_ && delegate_ && manager_->GetDelegate() == delegate_.get()) {
    manager_->SetDelegate(stock_delegate_);
  }
  delegate_.reset();
  stock_delegate_ = nullptr;
}

DownloadReply DownloadStore::SetPolicy(std::optional<int32_t> tab,
                                       DownloadPolicySpec spec,
                                       Profile* profile) {
  EnsureInstalled(profile);
  if (tab) {
    tab_policies_[*tab] = std::move(spec);
  } else {
    session_policy_ = std::move(spec);
  }
  if (AnyHoldingPolicy()) {
    InstallDelegate();
  } else {
    RestoreDelegate();
  }
  base::DictValue result;
  result.Set("policy", PolicyForTab(tab)->policy);
  return DownloadReply::Result(base::Value(std::move(result)));
}

DownloadReply DownloadStore::ClearPolicy(std::optional<int32_t> tab) {
  if (tab) {
    tab_policies_.erase(*tab);
  } else {
    session_policy_.reset();
    tab_policies_.clear();
  }
  if (!AnyHoldingPolicy()) {
    RestoreDelegate();
    // Drop each held body: the policy no longer keeps the bytes.
    for (auto& [id, record] : records_) {
      record->body.clear();
    }
  }
  return DownloadReply::Result(base::Value(base::DictValue().Set("ok", true)));
}

DownloadReply DownloadStore::Start(int32_t tab,
                                   const std::string& url,
                                   Profile* profile) {
  const GURL target(url);
  if (!target.is_valid() ||
      (!target.SchemeIs("http") && !target.SchemeIs("https"))) {
    return DownloadReply::Error(kInvalidArgument,
                                "url is an http or https URL");
  }
  EnsureInstalled(profile);
  if (!manager_) {
    return DownloadReply::Error(kInternal, "the profile has no download manager");
  }
  // A startDownload always records. With no holding policy for the tab, it
  // holds the bytes in memory. The delegate must sit on the manager before the
  // download starts, so its target determination applies the policy.
  const DownloadPolicySpec* effective = PolicyForTab(tab);
  if (!effective || effective->policy == "default") {
    if (!session_policy_ || session_policy_->policy == "default") {
      DownloadPolicySpec memory;
      memory.policy = "memory";
      session_policy_ = memory;
    }
  }
  InstallDelegate();
  auto params =
      std::make_unique<download::DownloadUrlParameters>(target, kDownloadAnnotation);
  params->set_download_source(download::DownloadSource::INTERNAL_API);
  params->set_prompt(false);
  // The download keeps the tab's proxy route: AntidetectDownloadRule reads it.
  content::WebContents* contents = nullptr;
  ForEachTab([&](BrowserWindowInterface*, int, content::WebContents* web) {
    if (TabKeyOf(web) == tab) {
      contents = web;
    }
  });
  if (contents) {
    params->set_antidetect_proxy_rule(content::AntidetectTabRuleOf(contents));
  }
  manager_->DownloadUrl(std::move(params));
  // The item appears in OnDownloadCreated, which gives its record this id.
  const std::string download_id = "dl-" + base::NumberToString(++next_id_);
  pending_starts_.push_back({download_id, url, tab});
  return DownloadReply::Result(
      base::Value(base::DictValue().Set("downloadId", download_id)));
}

void DownloadStore::OnDownloadCreated(content::DownloadManager* manager,
                                      download::DownloadItem* item) {
  std::optional<int32_t> tab;
  if (content::WebContents* web =
          content::DownloadItemUtils::GetWebContents(item)) {
    tab = TabKeyOf(web);
  }
  // A startDownload registered a pending start; it takes that id and tab.
  std::string download_id;
  for (auto it = pending_starts_.begin(); it != pending_starts_.end(); ++it) {
    if (it->url == item->GetOriginalUrl().spec() ||
        it->url == item->GetURL().spec()) {
      download_id = it->download_id;
      if (!tab) {
        tab = it->tab;
      }
      pending_starts_.erase(it);
      break;
    }
  }
  const DownloadPolicySpec* policy = PolicyForTab(tab);
  // A download under the default policy keeps the stock behavior unrecorded.
  if (!policy || policy->policy == "default") {
    return;
  }
  if (download_id.empty()) {
    download_id = "dl-" + base::NumberToString(++next_id_);
  }
  auto record = std::make_unique<DownloadRecord>();
  record->download_id = download_id;
  record->policy = *policy;
  record->url = item->GetURL().spec();
  record->suggested_filename =
      base::UTF16ToUTF8(item->GetSuggestedFilename());
  record->mime_type = item->GetMimeType();
  record->started_at = NowMs();
  record->state = "started";
  const std::string rule = content::AntidetectDownloadRuleOf(*item);
  if (!rule.empty()) {
    record->proxy_rule = rule;
  }
  DownloadRecord* raw = record.get();
  records_[download_id] = std::move(record);
  item_ids_[item] = download_id;
  PushRing(download_id);
  item->AddObserver(this);
  Changed(raw);
}

void DownloadStore::OnDownloadUpdated(download::DownloadItem* item) {
  auto it = item_ids_.find(item);
  if (it == item_ids_.end()) {
    return;
  }
  DownloadRecord* record = Find(it->second);
  if (!record) {
    return;
  }
  record->received_bytes = item->GetReceivedBytes();
  record->total_bytes = item->GetTotalBytes() > 0
                            ? std::optional<int64_t>(item->GetTotalBytes())
                            : std::nullopt;
  if (!record->danger) {
    record->danger = DangerReason(item->GetDangerType());
  }
  if (record->policy.policy == "save" && !item->GetTargetFilePath().empty()) {
    record->saved_path = item->GetTargetFilePath().AsUTF8Unsafe();
  }
  // Under "memory", read the bytes the item has written so far, up to the cap.
  if (record->policy.policy == "memory" && !record->read_path.empty()) {
    std::string bytes;
    if (base::ReadFileToStringWithMaxSize(
            record->read_path, &bytes, record->policy.max_download_bytes + 1)) {
      if (bytes.size() > record->policy.max_download_bytes) {
        record->body.clear();
        record->state = "interrupted";
        item->Cancel(/*user_cancel=*/false);
        Changed(record);
        return;
      }
      record->body = std::move(bytes);
    }
  }
  record->state = StateOf(*item);
  if (record->finished() && !record->ended_at) {
    record->ended_at = NowMs();
  }
  Changed(record);
}

void DownloadStore::OnDownloadDestroyed(download::DownloadItem* item) {
  item->RemoveObserver(this);
  item_ids_.erase(item);
}

void DownloadStore::ManagerGoingDown(content::DownloadManager* manager) {
  manager_observation_.Reset();
  delegate_.reset();
  stock_delegate_ = nullptr;
  manager_ = nullptr;
}

base::FilePath DownloadStore::TargetForItem(download::DownloadItem* item,
                                            bool* accept_danger,
                                            bool* path_refused) {
  *accept_danger = true;
  *path_refused = false;
  auto it = item_ids_.find(item);
  DownloadRecord* record = it != item_ids_.end() ? Find(it->second) : nullptr;
  if (!record) {
    return base::FilePath();
  }
  *accept_danger = record->policy.accept_danger;
  if (record->policy.policy == "save") {
    const base::FilePath& folder = record->policy.folder;
    if (folder.empty() || !folder.IsAbsolute()) {
      *path_refused = true;
      return base::FilePath();
    }
    std::string name = record->policy.filename.empty()
                           ? base::UTF16ToUTF8(item->GetSuggestedFilename())
                           : record->policy.filename;
    base::FilePath target = folder.Append(base::FilePath::FromUTF8Unsafe(name));
    if (!record->policy.overwrite) {
      // A clash becomes name (1), name (2) and so on.
      int suffix = 1;
      base::FilePath candidate = target;
      while (base::PathExists(candidate)) {
        candidate = target.InsertBeforeExtensionASCII(
            " (" + base::NumberToString(suffix++) + ")");
      }
      target = candidate;
    }
    record->read_path = target;
    record->saved_path = target.AsUTF8Unsafe();
    return target;
  }
  // "memory": a managed temp file the store reads as the download writes.
  if (!temp_dir_.IsValid() && !temp_dir_.CreateUniqueTempDir()) {
    *path_refused = true;
    return base::FilePath();
  }
  base::FilePath target =
      temp_dir_.GetPath().AppendASCII(record->download_id);
  record->read_path = target;
  return target;
}

DownloadReply DownloadStore::Read(int32_t tab, double since, size_t limit) {
  std::vector<const DownloadRecord*> found;
  for (const std::string& id : ring_) {
    const DownloadRecord* record = Find(id);
    if (record && record->seq > since) {
      found.push_back(record);
    }
  }
  std::sort(found.begin(), found.end(),
            [](const DownloadRecord* a, const DownloadRecord* b) {
              return a->seq < b->seq;
            });
  if (found.size() > limit) {
    found.resize(limit);
  }
  base::ListValue downloads;
  for (const DownloadRecord* record : found) {
    downloads.Append(record->ToJson());
  }
  const double cursor =
      found.empty() ? since : static_cast<double>(found.back()->seq);
  base::DictValue result;
  result.Set("downloads", std::move(downloads));
  result.Set("cursor", cursor);
  result.Set("truncated", static_cast<double>(dropped_seq_) > since);
  return DownloadReply::Result(base::Value(std::move(result)));
}

DownloadReply DownloadStore::ReadBody(int32_t tab,
                                      const std::string& download_id,
                                      size_t offset,
                                      size_t length) {
  DownloadRecord* record = Find(download_id);
  if (!record) {
    return DownloadReply::Error(kNoSuchDownload,
                                "no download " + download_id + " in the profile");
  }
  std::string bytes = record->body;
  if (record->policy.policy == "save" && !record->read_path.empty()) {
    base::ReadFileToString(record->read_path, &bytes);
  }
  const size_t total = bytes.size();
  const size_t start = std::min(offset, total);
  const size_t size = std::min(std::min(length, kDownloadChunkMax), total - start);
  const bool growing = record->state == "receiving" || record->state == "started";
  base::DictValue result;
  result.Set("downloadId", download_id);
  result.Set("offset", static_cast<double>(start));
  result.Set("size", static_cast<double>(size));
  result.Set("totalSize", static_cast<double>(total));
  result.Set("dataBase64",
             base::Base64Encode(base::as_byte_span(bytes).subspan(start, size)));
  result.Set("eof", !growing && start + size >= total);
  return DownloadReply::Result(base::Value(std::move(result)));
}

void DownloadStore::ArmWait(int32_t tab,
                            DownloadWait wait,
                            base::TimeDelta wait_for,
                            base::OnceCallback<void(DownloadReply)> reply) {
  const std::string wait_id = "wait-" + base::NumberToString(++next_wait_);
  auto held = std::make_unique<DownloadWait>(std::move(wait));
  held->tab = tab;
  held->reply = std::move(reply);
  held->timer.Start(FROM_HERE, wait_for,
                    base::BindOnce(&DownloadStore::OnWaitTimeout,
                                   weak_factory_.GetWeakPtr(), wait_id));
  waits_[wait_id] = std::move(held);
  // A download that already started after `since` may match at once.
  for (const std::string& id : ring_) {
    if (const DownloadRecord* record = Find(id)) {
      SettleWaits(*record);
    }
  }
}

DownloadReply DownloadStore::Cancel(int32_t tab,
                                    const std::string& download_id) {
  DownloadRecord* record = Find(download_id);
  if (!record) {
    return DownloadReply::Error(kNoSuchDownload,
                                "no download " + download_id + " in the profile");
  }
  for (auto& [item, id] : item_ids_) {
    if (id == download_id) {
      item->Cancel(/*user_cancel=*/true);
      break;
    }
  }
  record->body.clear();
  record->state = "canceled";
  if (!record->ended_at) {
    record->ended_at = NowMs();
  }
  Changed(record);
  return DownloadReply::Result(base::Value(base::DictValue().Set("ok", true)));
}

void DownloadStore::Reset() {
  std::vector<std::string> wait_ids;
  for (const auto& [id, wait] : waits_) {
    wait_ids.push_back(id);
  }
  for (const std::string& id : wait_ids) {
    DropWait(id);
  }
  for (auto& [item, id] : item_ids_) {
    item->RemoveObserver(this);
  }
  item_ids_.clear();
  records_.clear();
  ring_.clear();
  pending_starts_.clear();
  session_policy_.reset();
  tab_policies_.clear();
  dropped_seq_ = 0;
  RestoreDelegate();
}

void DownloadStore::ForgetTab(int32_t tab) {
  tab_policies_.erase(tab);
  std::vector<std::string> wait_ids;
  for (const auto& [id, wait] : waits_) {
    if (wait->tab == tab) {
      wait_ids.push_back(id);
    }
  }
  for (const std::string& id : wait_ids) {
    DropWait(id);
  }
  if (!AnyHoldingPolicy()) {
    RestoreDelegate();
  }
}

DownloadRecord* DownloadStore::Find(const std::string& download_id) {
  auto it = records_.find(download_id);
  return it != records_.end() ? it->second.get() : nullptr;
}

void DownloadStore::PushRing(const std::string& download_id) {
  ring_.push_back(download_id);
  while (ring_.size() > kDownloadRing) {
    const std::string gone = ring_.front();
    ring_.pop_front();
    if (DownloadRecord* record = Find(gone)) {
      dropped_seq_ = std::max(dropped_seq_, record->seq);
    }
    records_.erase(gone);
  }
}

void DownloadStore::Changed(DownloadRecord* record) {
  record->seq = ++seq_;
  SettleWaits(*record);
}

void DownloadStore::SettleWaits(const DownloadRecord& record) {
  std::vector<std::string> ready;
  for (auto& [id, wait] : waits_) {
    if (wait->download_id.empty() && record.seq > wait->since &&
        MatchUrlGlob(wait->url.empty() ? "*" : wait->url, record.url)) {
      wait->download_id = record.download_id;
    }
    if (wait->download_id == record.download_id &&
        (record.state == "complete" || record.finished())) {
      ready.push_back(id);
    }
  }
  for (const std::string& id : ready) {
    auto it = waits_.find(id);
    if (it == waits_.end()) {
      continue;
    }
    DownloadRecord* matched = Find(it->second->download_id);
    auto reply = std::move(it->second->reply);
    waits_.erase(it);
    if (matched) {
      std::move(reply).Run(DownloadReply::Result(
          base::Value(base::DictValue().Set("download", matched->ToJson()))));
    }
  }
}

void DownloadStore::OnWaitTimeout(const std::string& wait_id) {
  auto it = waits_.find(wait_id);
  if (it == waits_.end()) {
    return;
  }
  DownloadWait* wait = it->second.get();
  DownloadRecord* matched =
      wait->download_id.empty() ? nullptr : Find(wait->download_id);
  auto reply = std::move(wait->reply);
  const bool had_match = matched != nullptr;
  base::DictValue payload;
  if (matched) {
    payload.Set("download", matched->ToJson());
  }
  waits_.erase(it);
  if (had_match) {
    std::move(reply).Run(DownloadReply::Result(base::Value(std::move(payload))));
  } else {
    std::move(reply).Run(DownloadReply::Error(
        kTimeout, "no download started in the wait window"));
  }
}

void DownloadStore::DropWait(const std::string& wait_id) {
  auto it = waits_.find(wait_id);
  if (it == waits_.end()) {
    return;
  }
  auto reply = std::move(it->second->reply);
  waits_.erase(it);
  if (reply) {
    std::move(reply).Run(
        DownloadReply::Error(kNoSuchWait, "the wait was dropped"));
  }
}

}  // namespace antidetect
