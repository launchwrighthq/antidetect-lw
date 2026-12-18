#include <cstdint>
#include <optional>
#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/memory/weak_ptr.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/utf_string_conversions.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "chrome/browser/antidetect/automation/extension_automation.h"
#include "chrome/browser/antidetect/automation/extension_methods.h"
#include "chrome/browser/profiles/profile.h"
#include "content/public/browser/antidetect_automation.h"
#include "content/public/browser/service_worker_context.h"
#include "content/public/browser/web_contents.h"
#include "content/public/common/child_process_id.h"
#include "content/public/common/isolated_world_ids.h"
#include "extensions/browser/api/offscreen/offscreen_document_manager.h"
#include "extensions/browser/extension_registry.h"
#include "extensions/browser/extension_util.h"
#include "extensions/browser/offscreen_document_host.h"
#include "extensions/common/extension.h"
#include "extensions/common/manifest_handlers/background_info.h"
#include "third_party/blink/public/common/service_worker/service_worker_status_code.h"
#include "third_party/blink/public/common/storage_key/storage_key.h"
#include "third_party/blink/public/common/tokens/tokens.h"
#include "url/gurl.h"
#include "url/origin.h"

// evaluateExtensionBackground of extension-automation spec 2.5 (D9). The
// worker path starts the worker with ServiceWorkerContext::StartWorkerForScope,
// as ServiceWorkerState::StartWorker does, then runs the script through
// ExecuteScriptForTest, which returns no promise result. So the script first
// runs as an expression inside an async function that parks its outcome in a
// slot of the worker global, and the method reads the slot until it settles.
// A script that is no expression, such as two statements, is a syntax error
// there and runs once more as it is, with its completion value as the
// answer. The offscreen path runs the script in the main world of the
// offscreen document, as evaluate does in a page.

namespace antidetect {

namespace {

constexpr base::TimeDelta kWorkerStartDeadline = base::Seconds(10);
// A loaded extension registers its worker about 1 s after launch, and until
// then a start answers kErrorNotFound (measured on macOS, 2026-12-14).
constexpr base::TimeDelta kRegisterPoll = base::Milliseconds(200);
constexpr base::TimeDelta kSettleDeadline = base::Seconds(30);
constexpr base::TimeDelta kSettlePoll = base::Milliseconds(50);
constexpr char kSlots[] = "globalThis[Symbol.for('antidetect.background')]";

base::Value ScriptAnswer(bool ok, base::Value json, const std::string& error) {
  base::DictValue out;
  out.Set("kind", "script");
  out.Set("world", "main");
  out.Set("ok", ok);
  if (ok) {
    out.Set("json", std::move(json));
  } else {
    out.Set("error", error);
  }
  return base::Value(std::move(out));
}

std::string ParkScript(const std::string& key, const std::string& script) {
  return base::StrCat(
      {"(() => {\n  const slots = (", kSlots, " ??= new Map());\n",
       "  slots.set('", key, "', {done: false});\n",
       "  (async () => (\n", script, "\n  ))().then(\n",
       "    (value) => slots.set('", key, "', {done: true, ok: true, value}),\n",
       "    (error) => slots.set('", key, "', {done: true, ok: false, ",
       "error: String(error?.stack ?? error)}));\n",
       "})();\n"});
}

std::string ReadSlotScript(const std::string& key) {
  return base::StrCat(
      {"(() => {\n  const slot = ", kSlots, "?.get('", key, "');\n",
       "  if (!slot) return {lost: true};\n",
       "  if (slot.done) ", kSlots, ".delete('", key, "');\n",
       "  return slot;\n})();\n"});
}

// One worker call. It deletes itself after it answers; the deadline timer
// makes sure that it answers.
class WorkerScript {
 public:
  WorkerScript(std::string extension_id,
               std::string script,
               AutomationResponder responder)
      : extension_id_(std::move(extension_id)),
        script_(std::move(script)),
        responder_(std::move(responder)) {
    static int64_t next_key = 0;
    key_ = base::NumberToString(++next_key);
  }

  void Start() {
    ArmDeadline(kWorkerStartDeadline, kWorkerStartTimeout,
                "the service worker did not start within 10 s");
    StartWorker(Step::kPark);
  }

 private:
  enum class Step { kPark, kPlain, kReadSlot };

  // Null after it answered extension_not_loaded.
  content::ServiceWorkerContext* Context() {
    Profile* profile = ExtensionProfile();
    if (!profile || !extensions::ExtensionRegistry::Get(profile)
                         ->enabled_extensions()
                         .Contains(extension_id_)) {
      Finish(kExtensionNotLoaded,
             extension_id_ + " left the running profile");
      return nullptr;
    }
    return extensions::util::GetServiceWorkerContextForExtensionId(
        extension_id_, profile);
  }

  // A running worker answers at once, a stopped one after it starts.
  void StartWorker(Step step) {
    content::ServiceWorkerContext* context = Context();
    if (!context) {
      return;
    }
    const GURL scope =
        extensions::Extension::GetServiceWorkerScopeFromExtensionId(
            extension_id_);
    context->StartWorkerForScope(
        scope, blink::StorageKey::CreateFirstParty(url::Origin::Create(scope)),
        base::BindOnce(&WorkerScript::OnStarted, weak_factory_.GetWeakPtr(),
                       step),
        base::BindOnce(&WorkerScript::OnStartFailed,
                       weak_factory_.GetWeakPtr(), step));
  }

  void OnStartFailed(Step step, content::StatusCodeResponse response) {
    if (!started_ &&
        response.status_code == blink::ServiceWorkerStatusCode::kErrorNotFound) {
      // Unretained: the timer belongs to this object. The start deadline
      // answers when the worker never registers.
      register_poll_.Start(FROM_HERE, kRegisterPoll,
                           base::BindOnce(&WorkerScript::StartWorker,
                                          base::Unretained(this), step));
      return;
    }
    Finish(kNoWorker,
           "the service worker of " + extension_id_ + " did not start: " +
               blink::ServiceWorkerStatusToString(response.status_code));
  }

  void OnStarted(Step step,
                 int64_t version_id,
                 content::ChildProcessId process_id,
                 int thread_id,
                 const blink::ServiceWorkerToken& token) {
    if (!started_) {
      started_ = true;
      ArmDeadline(kSettleDeadline, kTimeout,
                  "the script did not settle within 30 s");
    }
    content::ServiceWorkerContext* context = Context();
    if (!context) {
      return;
    }
    std::string source;
    switch (step) {
      case Step::kPark:
        source = ParkScript(key_, script_);
        break;
      case Step::kPlain:
        source = script_;
        break;
      case Step::kReadSlot:
        source = ReadSlotScript(key_);
        break;
    }
    // The callback stays unrun when the worker stops during the script; the
    // deadline answers then.
    if (!context->ExecuteScriptForTest(  // IN-TEST
            source, version_id,
            base::BindOnce(&WorkerScript::OnScript,
                           weak_factory_.GetWeakPtr(), step))) {
      Finish(kNoWorker, "the service worker of " + extension_id_ +
                            " stopped before the script ran");
    }
  }

  void OnScript(Step step,
                base::Value value,
                const std::optional<std::string>& error) {
    switch (step) {
      case Step::kPark:
        if (error) {
          StartWorker(Step::kPlain);
        } else {
          StartWorker(Step::kReadSlot);
        }
        return;
      case Step::kPlain:
        Answer(!error, std::move(value), error.value_or(std::string()));
        return;
      case Step::kReadSlot:
        OnSlot(std::move(value), error);
        return;
    }
  }

  void OnSlot(base::Value value, const std::optional<std::string>& error) {
    const base::DictValue* slot = value.GetIfDict();
    if (error || !slot) {
      Answer(false, base::Value(),
             error.value_or("the slot of the script holds no result"));
      return;
    }
    if (slot->FindBool("lost").value_or(false)) {
      Answer(false, base::Value(),
             "the service worker stopped before the script settled");
      return;
    }
    if (!slot->FindBool("done").value_or(false)) {
      poll_.Start(FROM_HERE, kSettlePoll,
                  base::BindOnce(&WorkerScript::StartWorker,
                                 weak_factory_.GetWeakPtr(), Step::kReadSlot));
      return;
    }
    if (slot->FindBool("ok").value_or(false)) {
      const base::Value* json = slot->Find("value");
      Answer(true, json ? json->Clone() : base::Value(), std::string());
      return;
    }
    const std::string* thrown = slot->FindString("error");
    Answer(false, base::Value(), thrown ? *thrown : "the script threw");
  }

  void ArmDeadline(base::TimeDelta delay,
                   const char* code,
                   const char* message) {
    deadline_.Start(FROM_HERE, delay,
                    base::BindOnce(&WorkerScript::Finish,
                                   base::Unretained(this), code,
                                   std::string(message)));
  }

  void Answer(bool ok, base::Value json, const std::string& error) {
    responder_.Reply(ScriptAnswer(ok, std::move(json), error));
    delete this;
  }

  void Finish(const char* code, const std::string& message) {
    responder_.Fail(code, message);
    delete this;
  }

  const std::string extension_id_;
  const std::string script_;
  std::string key_;
  AutomationResponder responder_;
  bool started_ = false;
  base::OneShotTimer deadline_;
  base::OneShotTimer poll_;
  base::OneShotTimer register_poll_;
  base::WeakPtrFactory<WorkerScript> weak_factory_{this};
};

void RunOffscreen(Profile* profile,
                  const extensions::Extension& extension,
                  const std::string& script,
                  AutomationResponder responder) {
  extensions::OffscreenDocumentHost* host =
      extensions::OffscreenDocumentManager::Get(profile)
          ->GetOffscreenDocumentForExtension(extension);
  content::WebContents* contents = host ? host->host_contents() : nullptr;
  if (!contents) {
    responder.Fail(kNoOffscreenDocument,
                   extension.id() + " has no offscreen document");
    return;
  }
  content::AntidetectRunScript(
      contents->GetPrimaryMainFrame(), base::UTF8ToUTF16(script),
      static_cast<int32_t>(content::ISOLATED_WORLD_ID_GLOBAL),
      base::BindOnce(
          [](AutomationResponder responder,
             content::AntidetectScriptResult result) {
            responder.Reply(ScriptAnswer(result.ok, std::move(result.value),
                                         result.error));
          },
          std::move(responder)));
}

}  // namespace

void EvaluateExtensionBackground(const base::DictValue& params,
                                 AutomationResponder responder) {
  if (!RequireExtensionAutomation(responder)) {
    return;
  }
  const extensions::Extension* extension =
      ReadLoadedExtension(params, responder);
  if (!extension) {
    return;
  }
  const std::string* script = params.FindString("script");
  const std::string* context_param = params.FindString("context");
  const std::string context = context_param ? *context_param : "worker";
  if (!script || (context != "worker" && context != "offscreen")) {
    responder.Fail(kInvalidParams,
                   "evaluateExtensionBackground needs a script and a "
                   "context of worker or offscreen");
    return;
  }
  if (context == "offscreen") {
    RunOffscreen(ExtensionProfile(), *extension, *script,
                 std::move(responder));
    return;
  }
  if (!extensions::BackgroundInfo::IsServiceWorkerBased(extension)) {
    responder.Fail(kNoWorker, extension->id() + " has no service worker");
    return;
  }
  // The call deletes itself after it answers.
  (new WorkerScript(extension->id(), *script, std::move(responder)))->Start();
}

}  // namespace antidetect
