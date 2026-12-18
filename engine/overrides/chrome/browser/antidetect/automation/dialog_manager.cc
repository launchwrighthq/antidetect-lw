#include "chrome/browser/antidetect/automation/dialog_manager.h"

#include <map>
#include <vector>
#include <utility>

#include "base/command_line.h"
#include "base/functional/bind.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/rand_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "chrome/browser/antidetect/automation/automation_endpoint.h"
#include "chrome/browser/antidetect/automation/automation_target.h"
#include "chrome/browser/antidetect/automation/cursor_ring.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "components/javascript_dialogs/tab_modal_dialog_manager.h"
#include "content/public/browser/javascript_dialog_manager.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"

namespace antidetect {

namespace {

constexpr char kIpcSocketSwitch[] = "antidetect-ipc-socket";
constexpr size_t kHistoryEntries = 200;

double NowMs() {
  return base::Time::Now().InMillisecondsFSinceUnixEpoch();
}

const char* TypeName(content::JavaScriptDialogType type) {
  switch (type) {
    case content::JAVASCRIPT_DIALOG_TYPE_ALERT:
      return "alert";
    case content::JAVASCRIPT_DIALOG_TYPE_CONFIRM:
      return "confirm";
    case content::JAVASCRIPT_DIALOG_TYPE_PROMPT:
      return "prompt";
  }
  return "alert";
}

content::JavaScriptDialogManager* StockOf(content::WebContents* tab) {
  return javascript_dialogs::TabModalDialogManager::FromWebContents(tab);
}

// The tab key whose policy answers a dialog of `tab`, or -1 when the dialog
// goes to the stock manager: no agent session, or a web contents that is no
// tab.
int32_t PolicyOwner(content::WebContents* tab) {
  AutomationEndpoint* endpoint = AutomationEndpoint::Get();
  return endpoint && endpoint->session() ? TabKeyOf(tab) : -1;
}

class AutomationDialogManager : public content::JavaScriptDialogManager {
 public:
  using DialogClosedCallback =
      content::JavaScriptDialogManager::DialogClosedCallback;

  static AutomationDialogManager* Get() {
    static base::NoDestructor<AutomationDialogManager> manager;
    return manager.get();
  }

  void set_policy(int32_t tab, DialogPolicySpec policy) {
    tabs_[tab].policy = std::move(policy);
  }
  const CursorRing& history(int32_t tab) { return tabs_[tab].history; }
  void Reset() { tabs_.clear(); }
  void Forget(int32_t tab) { tabs_.erase(tab); }

  // content::JavaScriptDialogManager:
  void RunJavaScriptDialog(content::WebContents* tab,
                           content::RenderFrameHost* frame,
                           content::JavaScriptDialogType type,
                           const std::u16string& message,
                           const std::u16string& default_prompt,
                           DialogClosedCallback callback,
                           bool* did_suppress_message) override {
    content::JavaScriptDialogManager* stock = StockOf(tab);
    const int32_t owner = PolicyOwner(tab);
    if (owner < 0) {
      if (!stock) {
        *did_suppress_message = true;
        return;
      }
      stock->RunJavaScriptDialog(tab, frame, type, message, default_prompt,
                                 std::move(callback), did_suppress_message);
      return;
    }
    const DialogPolicySpec policy = tabs_[owner].policy;
    const bool prompt = type == content::JAVASCRIPT_DIALOG_TYPE_PROMPT;
    base::DictValue record;
    record.Set("type", TypeName(type));
    record.Set("message", base::UTF16ToUTF8(message));
    if (prompt) {
      record.Set("defaultPrompt", base::UTF16ToUTF8(default_prompt));
    }
    const uint64_t seq = Open(owner, frame, std::move(record));
    if (policy.action == "show" && stock) {
      stock->RunJavaScriptDialog(tab, frame, type, message, default_prompt,
                                 WhenShownCloses(owner, seq, prompt,
                                                 std::move(callback)),
                                 did_suppress_message);
      if (*did_suppress_message) {
        Close(owner, seq, false, prompt, std::u16string());
      }
      return;
    }
    *did_suppress_message = false;
    std::u16string answer = default_prompt;
    if (prompt && policy.prompt_text) {
      answer = base::UTF8ToUTF16(*policy.prompt_text);
    }
    Schedule(tab, owner, seq, policy.action == "accept", prompt,
             std::move(answer), std::move(callback));
  }

  void RunBeforeUnloadDialog(content::WebContents* tab,
                             content::RenderFrameHost* frame,
                             bool is_reload,
                             DialogClosedCallback callback) override {
    content::JavaScriptDialogManager* stock = StockOf(tab);
    const int32_t owner = PolicyOwner(tab);
    if (owner < 0) {
      if (!stock) {
        std::move(callback).Run(true, std::u16string());
        return;
      }
      stock->RunBeforeUnloadDialog(tab, frame, is_reload, std::move(callback));
      return;
    }
    const uint64_t seq = Open(
        owner, frame,
        base::DictValue().Set("type", "beforeunload").Set("message", ""));
    if (tabs_[owner].policy.action == "show" && stock) {
      stock->RunBeforeUnloadDialog(
          tab, frame, is_reload,
          WhenShownCloses(owner, seq, false, std::move(callback)));
      return;
    }
    // dismiss accepts it too: the page leaves, so a leave-page warning never
    // cancels a navigation (browser-client spec 2.7).
    Schedule(tab, owner, seq, /*accept=*/true, false, std::u16string(),
             std::move(callback));
  }

  bool HandleJavaScriptDialog(content::WebContents* tab,
                              bool accept,
                              const std::u16string* prompt_override) override {
    content::JavaScriptDialogManager* stock = StockOf(tab);
    return stock && stock->HandleJavaScriptDialog(tab, accept, prompt_override);
  }

  // A navigation or a closing tab cancels the dialogs: a dialog that waits
  // for its delay is dismissed at once.
  void CancelDialogs(content::WebContents* tab, bool reset_state) override {
    std::vector<int> ids;
    for (const auto& [id, pending] : pending_) {
      if (!pending.tab || pending.tab.get() == tab) {
        ids.push_back(id);
      }
    }
    for (int id : ids) {
      Answer(id, /*cancelled=*/true);
    }
    if (content::JavaScriptDialogManager* stock = StockOf(tab)) {
      stock->CancelDialogs(tab, reset_state);
    }
  }

 private:
  friend class base::NoDestructor<AutomationDialogManager>;

  // The policy and the history of one tab, by tab key (spec 2.13).
  struct TabDialogs {
    DialogPolicySpec policy;
    CursorRing history{kHistoryEntries};
  };

  struct Pending {
    base::WeakPtr<content::WebContents> tab;
    DialogClosedCallback callback;
    int32_t owner = 0;
    uint64_t seq = 0;
    bool accept = false;
    bool prompt = false;
    std::u16string input;
  };

  AutomationDialogManager() = default;

  // Adds the history entry of a new dialog of the tab and returns its seq.
  uint64_t Open(int32_t owner,
                content::RenderFrameHost* frame,
                base::DictValue record) {
    TabDialogs& dialogs = tabs_[owner];
    record.Set("frameId", FrameIdOf(frame->GetFrameTreeNodeId()));
    record.Set("url", frame->GetLastCommittedURL().spec());
    record.Set("action", dialogs.policy.action);
    record.Set("outcome", "pending");
    record.Set("openedAt", NowMs());
    return dialogs.history.Push(std::move(record));
  }

  DialogClosedCallback WhenShownCloses(int32_t owner,
                                       uint64_t seq,
                                       bool prompt,
                                       DialogClosedCallback callback) {
    return base::BindOnce(&AutomationDialogManager::OnShownClosed,
                          base::Unretained(this), owner, seq, prompt,
                          std::move(callback));
  }

  // Answers `accept` after a random delay in the policy range of the tab.
  void Schedule(content::WebContents* tab,
                int32_t owner,
                uint64_t seq,
                bool accept,
                bool prompt,
                std::u16string answer,
                DialogClosedCallback callback) {
    const int id = ++next_pending_;
    Pending& pending = pending_[id];
    pending.tab = tab->GetWeakPtr();
    pending.callback = std::move(callback);
    pending.owner = owner;
    pending.seq = seq;
    pending.accept = accept;
    pending.prompt = prompt;
    pending.input = std::move(answer);
    base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
        FROM_HERE,
        base::BindOnce(&AutomationDialogManager::Answer,
                       base::Unretained(this), id, /*cancelled=*/false),
        base::Milliseconds(
            base::RandIntInclusive(tabs_[owner].policy.min_delay_ms,
                                   tabs_[owner].policy.max_delay_ms)));
  }

  void Answer(int id, bool cancelled) {
    auto found = pending_.find(id);
    if (found == pending_.end()) {
      return;
    }
    Pending pending = std::move(found->second);
    pending_.erase(found);
    const bool accept = pending.accept && !cancelled;
    const std::u16string input = accept ? pending.input : std::u16string();
    Close(pending.owner, pending.seq, accept, pending.prompt, input);
    std::move(pending.callback).Run(accept, input);
  }

  void OnShownClosed(int32_t owner,
                     uint64_t seq,
                     bool prompt,
                     DialogClosedCallback callback,
                     bool success,
                     const std::u16string& user_input) {
    Close(owner, seq, success, prompt, user_input);
    std::move(callback).Run(success, user_input);
  }

  // The history entry gets its outcome and a new seq, so a cursor reader
  // sees the change. A reset session left no history to change.
  void Close(int32_t owner,
             uint64_t seq,
             bool accepted,
             bool prompt,
             const std::u16string& input) {
    auto dialogs = tabs_.find(owner);
    if (dialogs == tabs_.end()) {
      return;
    }
    dialogs->second.history.Change(seq, [&](base::DictValue& record) {
      record.Set("outcome", accepted ? "accepted" : "dismissed");
      record.Set("closedAt", NowMs());
      if (accepted && prompt) {
        record.Set("promptText", base::UTF16ToUTF8(input));
      }
    });
  }

  std::map<int32_t, TabDialogs> tabs_;
  std::map<int, Pending> pending_;
  int next_pending_ = 0;
};

}  // namespace

DialogPolicySpec::DialogPolicySpec() = default;
DialogPolicySpec::DialogPolicySpec(const DialogPolicySpec&) = default;
DialogPolicySpec& DialogPolicySpec::operator=(const DialogPolicySpec&) =
    default;
DialogPolicySpec::DialogPolicySpec(DialogPolicySpec&&) = default;
DialogPolicySpec& DialogPolicySpec::operator=(DialogPolicySpec&&) = default;
DialogPolicySpec::~DialogPolicySpec() = default;

content::JavaScriptDialogManager* AutomationDialogManagerOr(
    content::WebContents* source,
    content::JavaScriptDialogManager* stock) {
  if (!base::CommandLine::ForCurrentProcess()->HasSwitch(kIpcSocketSwitch)) {
    return stock;
  }
  return AutomationDialogManager::Get();
}

void ApplyDialogPolicy(content::WebContents* tab, DialogPolicySpec policy) {
  AutomationDialogManager::Get()->set_policy(TabKeyOf(tab), std::move(policy));
}

base::DictValue ReadDialogHistory(content::WebContents* tab,
                                  const CursorQuery& query) {
  return AutomationDialogManager::Get()
      ->history(TabKeyOf(tab))
      .Read("dialogs", query.since, query.limit);
}

void ResetDialogPolicy() {
  AutomationDialogManager::Get()->Reset();
}

void ForgetDialogs(int32_t tab) {
  AutomationDialogManager::Get()->Forget(tab);
}

}  // namespace antidetect
