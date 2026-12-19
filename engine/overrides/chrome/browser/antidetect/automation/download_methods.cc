#include <algorithm>
#include <optional>
#include <string>
#include <utility>

#include "base/files/file_path.h"
#include "base/functional/bind.h"
#include "chrome/browser/antidetect/automation/automation_methods.h"
#include "chrome/browser/antidetect/automation/download_hub.h"
#include "chrome/browser/antidetect/automation/download_store.h"
#include "chrome/browser/antidetect/automation/method_params.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "chrome/browser/profiles/profile.h"
#include "content/public/browser/web_contents.h"

// The download methods. Each one checks its params on the UI thread and calls
// the DownloadStore through download_hub.h.

namespace antidetect {

namespace {

// The scope of a download policy: the tab its "tab" param names, or the session
// when the param is absent.
std::optional<int32_t> ScopeOf(const base::DictValue& params,
                               content::WebContents* tab) {
  return params.Find("tab") ? std::optional<int32_t>(TabKeyOf(tab))
                            : std::nullopt;
}

Profile* ProfileOf(content::WebContents* tab) {
  return Profile::FromBrowserContext(tab->GetBrowserContext());
}

void Answer(AutomationResponder responder, DownloadReply reply) {
  if (reply.code.empty()) {
    responder.Reply(std::move(reply.value));
  } else {
    responder.Fail(reply.code, reply.message);
  }
}

// Reads the policy fields shared by setDownloadPolicy and startDownload. For
// startDownload `policy` may be absent: a folder means "save", else "memory".
bool ReadPolicySpec(const base::DictValue& params,
                    bool policy_required,
                    DownloadPolicySpec* spec,
                    AutomationResponder& responder) {
  const std::string* policy = params.FindString("policy");
  if (policy) {
    if (*policy != "memory" && *policy != "save" && *policy != "default") {
      responder.Fail(kInvalidParams, "policy is memory, save or default");
      return false;
    }
    spec->policy = *policy;
  } else if (policy_required) {
    responder.Fail(kInvalidParams, "policy is memory, save or default");
    return false;
  } else {
    spec->policy = params.Find("folder") ? "save" : "memory";
  }
  if (const std::string* folder = params.FindString("folder")) {
    spec->folder = base::FilePath::FromUTF8Unsafe(*folder);
  }
  if (const base::Value* folder = params.Find("folder");
      folder && !folder->is_string()) {
    responder.Fail(kInvalidParams, "folder is a string");
    return false;
  }
  if (spec->policy == "save" && spec->folder.empty()) {
    responder.Fail(kInvalidParams, "a save policy needs a folder");
    return false;
  }
  if (const std::string* filename = params.FindString("filename")) {
    spec->filename = *filename;
  }
  if (!ReadBool(params, "overwrite", &spec->overwrite, responder) ||
      !ReadBool(params, "acceptDanger", &spec->accept_danger, responder)) {
    return false;
  }
  std::optional<double> max_bytes;
  if (!ReadCount(params, "maxDownloadBytes", &max_bytes, responder)) {
    return false;
  }
  if (max_bytes) {
    spec->max_download_bytes = static_cast<size_t>(
        std::min(*max_bytes, static_cast<double>(kDownloadBytesMax)));
  }
  return true;
}

}  // namespace

void SetDownloadPolicy(const base::DictValue& params,
                       AutomationResponder responder) {
  DownloadPolicySpec spec;
  if (!ReadPolicySpec(params, /*policy_required=*/true, &spec, responder)) {
    return;
  }
  content::WebContents* tab = ResolveTab(params, responder);
  if (!tab) {
    return;
  }
  Answer(std::move(responder), DownloadStoreInstance().SetPolicy(
                                   ScopeOf(params, tab), std::move(spec),
                                   ProfileOf(tab)));
}

void ClearDownloadPolicy(const base::DictValue& params,
                         AutomationResponder responder) {
  content::WebContents* tab = ResolveTab(params, responder);
  if (!tab) {
    return;
  }
  Answer(std::move(responder),
         DownloadStoreInstance().ClearPolicy(ScopeOf(params, tab)));
}

void StartDownload(const base::DictValue& params,
                   AutomationResponder responder) {
  const std::string* url = params.FindString("url");
  if (!url || url->empty()) {
    responder.Fail(kInvalidParams, "url is a non-empty string");
    return;
  }
  content::WebContents* tab = ResolveTab(params, responder);
  if (!tab) {
    return;
  }
  // The policy fields arm the session when it armed none yet.
  if (params.Find("policy") || params.Find("folder")) {
    DownloadPolicySpec spec;
    if (!ReadPolicySpec(params, /*policy_required=*/false, &spec, responder)) {
      return;
    }
    DownloadStoreInstance().SetPolicy(std::nullopt, std::move(spec),
                                      ProfileOf(tab));
  }
  Answer(std::move(responder),
         DownloadStoreInstance().Start(TabKeyOf(tab), *url, ProfileOf(tab)));
}

void ReadDownloads(const base::DictValue& params,
                   AutomationResponder responder) {
  CursorQuery query;
  if (!ReadCursor(params, &query, responder)) {
    return;
  }
  content::WebContents* tab = ResolveTab(params, responder);
  if (!tab) {
    return;
  }
  Answer(std::move(responder),
         DownloadStoreInstance().Read(TabKeyOf(tab), query.since, query.limit));
}

void ReadDownloadBody(const base::DictValue& params,
                      AutomationResponder responder) {
  const std::string* download_id = params.FindString("downloadId");
  if (!download_id) {
    responder.Fail(kInvalidParams, "downloadId is a string");
    return;
  }
  std::optional<double> offset;
  size_t length = kDownloadChunkMax;
  if (!ReadCount(params, "offset", &offset, responder) ||
      !ReadLimit(params, "length", kDownloadChunkMax, &length, responder)) {
    return;
  }
  content::WebContents* tab = ResolveTab(params, responder);
  if (!tab) {
    return;
  }
  Answer(std::move(responder),
         DownloadStoreInstance().ReadBody(
             TabKeyOf(tab), *download_id,
             static_cast<size_t>(offset.value_or(0)), length));
}

void WaitForDownload(const base::DictValue& params,
                     AutomationResponder responder) {
  std::optional<double> wait_ms;
  std::optional<double> since;
  if (!ReadCount(params, "waitMs", &wait_ms, responder) ||
      !ReadCount(params, "since", &since, responder)) {
    return;
  }
  if (!wait_ms) {
    responder.Fail(kInvalidParams, "waitMs is a number of 0 or more");
    return;
  }
  DownloadWait wait;
  wait.since = static_cast<uint64_t>(since.value_or(0));
  if (const base::Value* url = params.Find("url")) {
    if (!url->is_string()) {
      responder.Fail(kInvalidParams, "url is a URL glob");
      return;
    }
    wait.url = url->GetString();
  }
  content::WebContents* tab = ResolveTab(params, responder);
  if (!tab) {
    return;
  }
  DownloadStoreInstance().ArmWait(
      TabKeyOf(tab), std::move(wait), base::Milliseconds(*wait_ms),
      base::BindOnce(&Answer, std::move(responder)));
}

void CancelDownload(const base::DictValue& params,
                    AutomationResponder responder) {
  const std::string* download_id = params.FindString("downloadId");
  if (!download_id) {
    responder.Fail(kInvalidParams, "downloadId is a string");
    return;
  }
  content::WebContents* tab = ResolveTab(params, responder);
  if (!tab) {
    return;
  }
  Answer(std::move(responder),
         DownloadStoreInstance().Cancel(TabKeyOf(tab), *download_id));
}

}  // namespace antidetect
