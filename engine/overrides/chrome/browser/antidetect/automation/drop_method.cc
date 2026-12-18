#include <memory>
#include <string>
#include <utility>
#include <vector>

#include "base/files/file_path.h"
#include "base/functional/bind.h"
#include "base/memory/ref_counted.h"
#include "base/memory/weak_ptr.h"
#include "base/rand_util.h"
#include "build/build_config.h"
#include "chrome/browser/antidetect/automation/automation_methods.h"
#include "chrome/browser/antidetect/automation/gesture_plan.h"
#include "chrome/browser/antidetect/automation/input_replay.h"
#include "chrome/browser/antidetect/automation/input_start.h"
#include "content/public/browser/antidetect_automation.h"
#include "content/public/browser/web_contents.h"

#if defined(USE_AURA)
#include "content/public/browser/render_widget_host_view.h"
#include "ui/aura/client/drag_drop_delegate.h"
#include "ui/aura/window.h"
#include "ui/base/clipboard/file_info.h"
#include "ui/base/dragdrop/drag_drop_types.h"
#include "ui/base/dragdrop/drop_target_event.h"
#include "ui/base/dragdrop/mojom/drag_drop_types.mojom.h"
#include "ui/base/dragdrop/os_exchange_data.h"
#include "ui/compositor/layer_tree_owner.h"
#elif BUILDFLAG(IS_MAC)
#include "chrome/browser/antidetect/automation/file_drag_mac.h"
#endif

// dropFiles (agent-control spec 2.11, D14). The engine replays the planned
// path as an OS file drag into the drag-drop delegate of the tab's view: a
// drag enter at the first sample, a drag over at each later sample, and the
// drop at the last one after a short hover.

namespace antidetect {

#if defined(USE_AURA) || BUILDFLAG(IS_MAC)

namespace {

#if defined(USE_AURA)

// A file manager offers every operation; the page picks one in dragover.
constexpr int kSourceOperations = ui::DragDropTypes::DRAG_COPY |
                                  ui::DragDropTypes::DRAG_MOVE |
                                  ui::DragDropTypes::DRAG_LINK;

std::unique_ptr<ui::OSExchangeData> FilesData(
    const std::vector<base::FilePath>& paths) {
  std::vector<ui::FileInfo> files;
  for (const base::FilePath& path : paths) {
    files.emplace_back(path, path.BaseName());
  }
  auto data = std::make_unique<ui::OSExchangeData>();
  data->SetFilenames(files);
  return data;
}

// The drag of one dropFiles call. A drag that does not reach its drop exits
// when the replay goes away, so the page sees dragleave as with a person.
// While it lives, and until its drop completes, every drag event reads the
// screen point of its sample.
class FileDrag : public base::RefCounted<FileDrag> {
 public:
  FileDrag(content::WebContents* tab, std::vector<base::FilePath> paths)
      : tab_(tab->GetWeakPtr()),
        paths_(std::move(paths)),
        data_(FilesData(paths_)) {
    content::AntidetectSetAutomationDrag(tab, true);
  }
  FileDrag(const FileDrag&) = delete;
  FileDrag& operator=(const FileDrag&) = delete;

  bool Over(bool enter,
            gfx::PointF point,
            content::WebContents* tab,
            base::TimeTicks) {
    aura::client::DragDropDelegate* delegate = Delegate(tab);
    if (!delegate) {
      return false;
    }
    const ui::DropTargetEvent event = EventAt(tab, point);
    if (enter) {
      delegate->OnDragEntered(event);
      entered_ = true;
    }
    operation_ = delegate->OnDragUpdated(event).drag_operation;
    return true;
  }

  void Drop(gfx::PointF point,
            content::WebContents* tab,
            AutomationResponder responder) {
    aura::client::DragDropDelegate* delegate = Delegate(tab);
    if (!delegate || !entered_) {
      responder.Fail(kInternal, "the tab has no drop target");
      return;
    }
    // A page that does not take the drag would get the file as a navigation
    // on drop; the call refuses that as drop_rejected.
    if (operation_ == ui::DragDropTypes::DRAG_NONE ||
        !content::AntidetectPageHandlesDrag(tab)) {
      Exit();
      responder.Fail(kDropRejected, "the drop target did not accept the drop");
      return;
    }
    entered_ = false;
    ui::mojom::DragOperation operation = ui::mojom::DragOperation::kNone;
    // The drop reads its screen point after a hit test, which can answer
    // after this drag goes away; the pending drop keeps the mark until then.
    content::AntidetectSetAutomationDropPending(tab, true);
    std::move(delegate->GetDropCallback(EventAt(tab, point)))
        .Run(FilesData(paths_), operation, nullptr);
    if (operation == ui::mojom::DragOperation::kNone) {
      // A view that ignores input takes no drop and never exits one.
      content::AntidetectSetAutomationDropPending(tab, false);
      responder.Fail(kDropRejected, "the drop target did not accept the drop");
      return;
    }
    responder.ReplyOk();
  }

 private:
  friend class base::RefCounted<FileDrag>;
  ~FileDrag() {
    Exit();
    if (content::WebContents* tab = tab_.get()) {
      content::AntidetectSetAutomationDrag(tab, false);
    }
  }

  // WebContentsViewAura listens for drags on the window of the tab's view.
  static aura::Window* DropWindow(content::WebContents* tab) {
    content::RenderWidgetHostView* view = tab->GetRenderWidgetHostView();
    return view ? view->GetNativeView() : nullptr;
  }

  static aura::client::DragDropDelegate* Delegate(content::WebContents* tab) {
    aura::Window* window = DropWindow(tab);
    return window ? aura::client::GetDragDropDelegate(window) : nullptr;
  }

  void Exit() {
    content::WebContents* tab = tab_.get();
    if (entered_ && tab && Delegate(tab)) {
      Delegate(tab)->OnDragExited();
    }
    entered_ = false;
  }

  // A point in viewport CSS pixels, in DIP of the window that holds the
  // drag-drop delegate. Delegate() checked that the window exists.
  ui::DropTargetEvent EventAt(content::WebContents* tab, gfx::PointF point) {
    const float scale = content::AntidetectViewportScales(tab).dip_per_css;
    const gfx::PointF local(point.x() * scale, point.y() * scale);
    aura::Window* window = DropWindow(tab);
    gfx::PointF root = local;
    if (window->GetRootWindow()) {
      aura::Window::ConvertPointToTarget(window, window->GetRootWindow(),
                                         &root);
    }
    return ui::DropTargetEvent(*data_, local, root, kSourceOperations);
  }

  base::WeakPtr<content::WebContents> tab_;
  const std::vector<base::FilePath> paths_;
  const std::unique_ptr<ui::OSExchangeData> data_;
  bool entered_ = false;
  int operation_ = ui::DragDropTypes::DRAG_NONE;
};

#endif  // defined(USE_AURA)

void StartDrop(std::vector<base::FilePath> paths,
               std::vector<PointerSample> path,
               TabDriver* driver,
               content::WebContents* tab,
               const gfx::RectF& box,
               bool focused,
               AutomationResponder responder) {
  auto drag = base::MakeRefCounted<FileDrag>(tab, std::move(paths));
  auto replay = std::make_unique<InputReplay>(tab);
  for (size_t i = 0; i < path.size(); ++i) {
    replay->Add(path[i].at, base::BindOnce(&FileDrag::Over, drag, i == 0,
                                           path[i].point));
  }
  // A hand rests on the zone before it lets go; the page answers the last
  // dragover in that time, so the drop sees the page's decision.
  const base::TimeDelta hover =
      base::Milliseconds(base::RandIntInclusive(60, 120));
  replay->Add(path.back().at + hover,
              base::BindOnce(&FileDrag::Over, drag, false, path.back().point));
  replay->SetFinish(base::BindOnce(&FileDrag::Drop, drag, path.back().point));
  StartReplay(std::move(replay), driver, tab, std::move(responder));
}

}  // namespace

void DropFiles(const base::DictValue& params, AutomationResponder responder) {
  if (content::AntidetectIsMobileProfile()) {
    responder.Fail(kHoverNotSupportedOnTouch, "a phone has no file drag");
    return;
  }
  const std::string* ref = params.FindString("ref");
  const base::ListValue* list = params.FindList("paths");
  std::vector<PointerSample> path;
  if (!ref || !list || list->empty() ||
      !ParsePath(params.FindList("path"), path)) {
    responder.Fail(kInvalidParams, "dropFiles needs ref, paths and a path");
    return;
  }
  std::vector<base::FilePath> paths;
  for (const base::Value& item : *list) {
    if (!item.is_string() || item.GetString().empty()) {
      responder.Fail(kInvalidParams, "every path is a non-empty string");
      return;
    }
    paths.push_back(base::FilePath::FromUTF8Unsafe(item.GetString()));
  }
  AutomationSession* session = nullptr;
  TabDriver* driver = nullptr;
  content::WebContents* tab = nullptr;
  if (InputTarget(params, responder, &session, &driver, &tab)) {
    WithRef(tab, *ref, std::move(responder),
            base::BindOnce(&StartDrop, std::move(paths), std::move(path)));
  }
}

#else  // defined(USE_AURA) || BUILDFLAG(IS_MAC)

void DropFiles(const base::DictValue& params, AutomationResponder responder) {
  responder.Fail(kNotImplemented,
                 "the file drop runs on aura platforms and macOS");
}

#endif  // defined(USE_AURA) || BUILDFLAG(IS_MAC)

}  // namespace antidetect
