#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/memory/weak_ptr.h"
#include "base/strings/string_number_conversions.h"
#include "base/time/time.h"
#include "chrome/browser/antidetect/automation/automation_methods.h"
#include "chrome/browser/antidetect/automation/automation_target.h"
#include "chrome/browser/antidetect/automation/frame_layout.h"
#include "chrome/browser/antidetect/automation/frame_recorder.h"
#include "chrome/browser/antidetect/automation/method_params.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"

// The frame and load state methods of browser-client spec 2.5 and 2.6.

namespace antidetect {

namespace {

// The recorder of the call's tab, or null after the responder failed.
FrameRecorder* TabFrameRecorder(const base::DictValue& params,
                                AutomationResponder& responder) {
  content::WebContents* tab = ResolveTab(params, responder);
  if (!tab) {
    return nullptr;
  }
  FrameRecorder* recorder = FrameRecorder::FromWebContents(tab);
  if (!recorder) {
    responder.Fail(kInternal, "the tab has no frame recorder");
  }
  return recorder;
}

base::DictValue BoxJson(const gfx::RectF& box) {
  return base::DictValue()
      .Set("x", box.x())
      .Set("y", box.y())
      .Set("width", box.width())
      .Set("height", box.height());
}

void ReplyFrames(base::WeakPtr<content::WebContents> tab,
                 AutomationResponder responder,
                 std::vector<FrameLayout> layouts) {
  if (!tab) {
    responder.Fail(kNoTab, "the tab closed during listFrames");
    return;
  }
  const FrameRecorder* recorder = FrameRecorder::FromWebContents(tab.get());
  base::ListValue frames;
  for (const FrameLayout& layout : layouts) {
    content::RenderFrameHost* frame =
        tab->UnsafeFindFrameByFrameTreeNodeId(layout.id);
    if (!frame) {
      continue;
    }
    base::DictValue info;
    info.Set("frameId", FrameIdOf(layout.id));
    if (layout.parent) {
      info.Set("parentFrameId", FrameIdOf(*layout.parent));
    }
    info.Set("url", frame->GetLastCommittedURL().spec());
    info.Set("name", frame->GetFrameName());
    info.Set("origin", frame->GetLastCommittedOrigin().Serialize());
    info.Set("isOOPIF", frame->IsCrossProcessSubframe());
    if (layout.box) {
      info.Set("box", BoxJson(*layout.box));
    }
    info.Set("visible", layout.visible);
    info.Set("loadState",
             FrameRecorder::PhaseName(
                 recorder ? recorder->PhaseOf(layout.id)
                          : FrameRecorder::Phase::kLoad));
    frames.Append(std::move(info));
  }
  responder.Reply(
      base::Value(base::DictValue().Set("frames", std::move(frames))));
}

}  // namespace

void ListFrames(const base::DictValue& params,
                AutomationResponder responder) {
  content::WebContents* tab = ResolveTab(params, responder);
  if (!tab) {
    return;
  }
  ReadFrameLayouts(tab, base::BindOnce(&ReplyFrames, tab->GetWeakPtr(),
                                       std::move(responder)));
}

void ReadFrameEvents(const base::DictValue& params,
                     AutomationResponder responder) {
  CursorQuery query;
  if (!ReadCursor(params, &query, responder)) {
    return;
  }
  if (const FrameRecorder* recorder = TabFrameRecorder(params, responder)) {
    responder.Reply(base::Value(recorder->ReadEvents(query)));
  }
}

void ReadLoadState(const base::DictValue& params,
                   AutomationResponder responder) {
  if (const FrameRecorder* recorder = TabFrameRecorder(params, responder)) {
    responder.Reply(base::Value(recorder->LoadState()));
  }
}

void WaitForLoadState(const base::DictValue& params,
                      AutomationResponder responder) {
  const std::string* state = params.FindString("state");
  FrameRecorder::LoadWait wait;
  if (state && *state == "commit") {
    wait.phase = FrameRecorder::Phase::kCommit;
  } else if (state && *state == "domcontentloaded") {
    wait.phase = FrameRecorder::Phase::kDomContentLoaded;
  } else if (state && (*state == "load" || *state == "networkidle")) {
    wait.network_idle = *state == "networkidle";
  } else {
    responder.Fail(kInvalidParams,
                   "state is commit, domcontentloaded, load or networkidle");
    return;
  }
  std::optional<double> timeout_ms;
  std::optional<double> min_count;
  if (!ReadCount(params, "timeoutMs", &timeout_ms, responder) ||
      !ReadCount(params, "minNavigationCount", &min_count, responder)) {
    return;
  }
  if (!timeout_ms) {
    responder.Fail(kInvalidParams, "timeoutMs is a number of 0 or more");
    return;
  }
  wait.timeout = base::Milliseconds(*timeout_ms);
  wait.wanted = *state;
  if (min_count) {
    wait.min_navigation_count = static_cast<int>(*min_count);
    wait.wanted += " after navigation " + base::NumberToString(
                                              *wait.min_navigation_count);
  }
  if (FrameRecorder* recorder = TabFrameRecorder(params, responder)) {
    recorder->Wait(std::move(wait), std::move(responder));
  }
}

}  // namespace antidetect
