#include "content/browser/antidetect/automation_page_drag.h"

#include <memory>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/memory/weak_ptr.h"
#include "base/no_destructor.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "build/build_config.h"
#include "content/public/browser/antidetect_automation.h"
#include "content/public/browser/web_contents.h"
#include "ui/base/dragdrop/mojom/drag_drop_types.mojom.h"
#include "ui/base/dragdrop/os_exchange_data.h"
#include "ui/events/event.h"

#if defined(USE_AURA)
#include "content/browser/renderer_host/render_widget_host_view_aura.h"
#include "content/browser/web_contents/web_contents_impl.h"
#include "content/browser/web_contents/web_contents_view_aura.h"
#include "ui/aura/client/drag_drop_delegate.h"
#include "ui/aura/window.h"
#include "ui/base/dragdrop/drop_target_event.h"
#elif BUILDFLAG(IS_MAC)
#include "content/browser/antidetect/automation_input_mac.h"
#include "content/public/common/drop_data.h"
#endif

namespace content {

#if defined(USE_AURA) || BUILDFLAG(IS_MAC)

namespace {

// The rest on the zone before a late or sudden drop, so the page answers the
// drag over first, as with dropFiles.
constexpr base::TimeDelta kHover = base::Milliseconds(100);

// A page drag that a replay took. Points are in DIP of the tab's view.
struct PageDrag {
#if defined(USE_AURA)
  std::unique_ptr<ui::OSExchangeData> data;
  AntidetectPageDragEnd end;
#else
  DropData data;
  AntidetectMacPageDragEnd end;
  // The operation that the page chose in its last drag over.
  uint32_t operation = 0;
#endif
  int operations = 0;
  bool entered = false;
  gfx::PointF last;
};

// The mouse of one tab's replay.
struct ReplayPointer {
  base::WeakPtr<WebContents> tab;
  // The ui::EventFlags of the buttons that the replay pressed and holds.
  int buttons = 0;
  // When the replay let go of its last button; null after a later press.
  base::TimeTicks released;
  gfx::PointF release_point;
  int release_flags = 0;
  std::unique_ptr<PageDrag> drag;
};

std::vector<std::unique_ptr<ReplayPointer>>& Pointers() {
  static base::NoDestructor<std::vector<std::unique_ptr<ReplayPointer>>>
      pointers;
  std::erase_if(*pointers, [](const std::unique_ptr<ReplayPointer>& pointer) {
    return !pointer->tab;
  });
  return *pointers;
}

ReplayPointer* FindPointer(const WebContents* web_contents) {
  for (std::unique_ptr<ReplayPointer>& pointer : Pointers()) {
    if (pointer->tab.get() == web_contents) {
      return pointer.get();
    }
  }
  return nullptr;
}

ReplayPointer& PointerOf(WebContents* web_contents) {
  if (ReplayPointer* pointer = FindPointer(web_contents)) {
    return *pointer;
  }
  auto pointer = std::make_unique<ReplayPointer>();
  pointer->tab = web_contents->GetWeakPtr();
  return *Pointers().emplace_back(std::move(pointer));
}

#if defined(USE_AURA)

// WebContentsViewAura takes the drags of the view's window.
WebContentsViewAura* DropView(WebContents* web_contents) {
  WebContentsView* view = static_cast<WebContentsImpl*>(web_contents)->GetView();
  return view ? static_cast<WebContentsViewAura*>(view) : nullptr;
}

aura::client::DragDropDelegate* DropTarget(WebContents* web_contents) {
  return DropView(web_contents);
}

aura::Window* ViewWindow(WebContents* web_contents) {
  RenderWidgetHostView* view = web_contents->GetRenderWidgetHostView();
  return view ? view->GetNativeView() : nullptr;
}

gfx::PointF RootPoint(aura::Window* window, gfx::PointF local) {
  if (window->GetRootWindow()) {
    aura::Window::ConvertPointToTarget(window, window->GetRootWindow(), &local);
  }
  return local;
}

// One drag over, after a drag enter for the first one.
void DragOver(WebContents* web_contents,
              PageDrag& drag,
              gfx::PointF local,
              int flags) {
  aura::client::DragDropDelegate* target = DropTarget(web_contents);
  aura::Window* window = ViewWindow(web_contents);
  drag.last = local;
  if (!target || !window) {
    return;
  }
  ui::DropTargetEvent event(*drag.data, local, RootPoint(window, local),
                            drag.operations);
  event.SetFlags(flags);
  if (!drag.entered) {
    target->OnDragEntered(event);
    drag.entered = true;
  }
  target->OnDragUpdated(event);
}

// Tells the source where its drag ended, as after the OS drag loop. The drag
// mark still holds, so the screen point is the release's own.
void EndDrag(WebContents* web_contents,
             std::unique_ptr<PageDrag> drag,
             ui::mojom::DragOperation operation) {
  aura::Window* window = ViewWindow(web_contents);
  const gfx::PointF screen =
      window ? AntidetectDragScreenPoint(web_contents,
                                         RootPoint(window, drag->last))
             : drag->last;
  AntidetectSetAutomationDrag(web_contents, false);
  std::move(drag->end).Run(operation, screen);
}

// The release: the drop when the page chose an operation in its last drag
// over, else an exit, as the OS drag client decides.
void Drop(WebContents* web_contents, ReplayPointer& pointer) {
  std::unique_ptr<PageDrag> drag = std::move(pointer.drag);
  drag->last = pointer.release_point;
  WebContentsViewAura* view = DropView(web_contents);
  aura::client::DragDropDelegate* target = view;
  aura::Window* window = ViewWindow(web_contents);
  ui::mojom::DragOperation operation = ui::mojom::DragOperation::kNone;
  if (target && window && drag->entered) {
    if (view->AntidetectDragOperation() == ui::mojom::DragOperation::kNone) {
      target->OnDragExited();
    } else {
      ui::DropTargetEvent event(*drag->data, drag->last,
                                RootPoint(window, drag->last),
                                drag->operations);
      event.SetFlags(pointer.release_flags);
      aura::client::DragDropDelegate::DropCallback drop =
          target->GetDropCallback(event);
      // The drop hit test can answer after this call, as for dropFiles.
      AntidetectSetAutomationDropPending(web_contents, true);
      std::move(drop).Run(std::move(drag->data), operation, nullptr);
      if (operation == ui::mojom::DragOperation::kNone) {
        AntidetectSetAutomationDropPending(web_contents, false);
      }
    }
  }
  EndDrag(web_contents, std::move(drag), operation);
}

// A cancel leaves the zone, as when Escape ends the OS drag loop.
void CancelDrag(WebContents* web_contents, std::unique_ptr<PageDrag> drag) {
  aura::client::DragDropDelegate* target = DropTarget(web_contents);
  if (target && drag->entered) {
    target->OnDragExited();
  }
  EndDrag(web_contents, std::move(drag), ui::mojom::DragOperation::kNone);
}

#else  // defined(USE_AURA)

// One drag over through the Cocoa drag host, after a drag enter with the
// drop data for the first one.
void DragOver(WebContents* web_contents,
              PageDrag& drag,
              gfx::PointF local,
              int flags) {
  drag.last = local;
  const std::optional<uint32_t> operation = AntidetectMacDragUpdate(
      web_contents, drag.entered ? nullptr : &drag.data, local,
      static_cast<uint32_t>(drag.operations));
  if (operation) {
    drag.entered = true;
    drag.operation = *operation;
  }
}

void EndDrag(WebContents* web_contents,
             std::unique_ptr<PageDrag> drag,
             uint32_t operation) {
  std::move(drag->end).Run(operation, drag->last,
                           AntidetectMacScreenPoint(web_contents, drag->last));
}

// The release: the drop when the page chose an operation in its last drag
// over, else an exit, as the Cocoa drag session decides. A drop that the view
// refuses ends with no operation.
void Drop(WebContents* web_contents, ReplayPointer& pointer) {
  std::unique_ptr<PageDrag> drag = std::move(pointer.drag);
  drag->last = pointer.release_point;
  uint32_t operation = 0;
  if (drag->entered) {
    if (drag->operation == 0) {
      AntidetectMacDragExit(web_contents);
    } else if (AntidetectMacDropAt(web_contents, drag->last,
                                   static_cast<uint32_t>(drag->operations))) {
      operation = drag->operation;
    }
  }
  EndDrag(web_contents, std::move(drag), operation);
}

void CancelDrag(WebContents* web_contents, std::unique_ptr<PageDrag> drag) {
  if (drag->entered) {
    AntidetectMacDragExit(web_contents);
  }
  EndDrag(web_contents, std::move(drag), 0);
}

#endif  // defined(USE_AURA)

void DropAfterHover(base::WeakPtr<WebContents> tab) {
  WebContents* web_contents = tab.get();
  ReplayPointer* pointer = web_contents ? FindPointer(web_contents) : nullptr;
  // A later press holds the drag until its own release.
  if (pointer && pointer->drag && !pointer->buttons) {
    Drop(web_contents, *pointer);
  }
}

// A drag that never moved over the page enters at the release point, and
// drops there after a hover.
void HoverThenDrop(base::WeakPtr<WebContents> tab) {
  WebContents* web_contents = tab.get();
  ReplayPointer* pointer = web_contents ? FindPointer(web_contents) : nullptr;
  if (!pointer || !pointer->drag || pointer->buttons) {
    return;
  }
  DragOver(web_contents, *pointer->drag, pointer->release_point,
           pointer->release_flags);
  base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
      FROM_HERE, base::BindOnce(&DropAfterHover, std::move(tab)), kHover);
}

// Hands the replay's mouse of the tab the drag. The view is inside its own
// StartDragging, so a drag after the release drops from a task.
void TakeDrag(WebContents* web_contents, std::unique_ptr<PageDrag> drag) {
  ReplayPointer& pointer = PointerOf(web_contents);
  drag->last = pointer.release_point;
  pointer.drag = std::move(drag);
  if (!pointer.buttons) {
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(&HoverThenDrop, web_contents->GetWeakPtr()));
  }
}

}  // namespace

bool AntidetectPageDragTakes(WebContents* web_contents,
                             const ui::MouseEvent& event) {
  const ui::EventType type = event.type();
  const bool press = type == ui::EventType::kMousePressed;
  const bool release = type == ui::EventType::kMouseReleased;
  if (!press && !release && type != ui::EventType::kMouseDragged &&
      type != ui::EventType::kMouseMoved) {
    return false;
  }
  ReplayPointer& pointer = PointerOf(web_contents);
  if (press) {
    pointer.buttons |= event.changed_button_flags();
    pointer.released = base::TimeTicks();
  } else if (release) {
    pointer.buttons &= ~event.changed_button_flags();
    if (!pointer.buttons) {
      pointer.released = base::TimeTicks::Now();
      pointer.release_point = event.location_f();
      pointer.release_flags = event.flags();
    }
  }
  if (!pointer.drag) {
    return false;
  }
  // The OS drag loop takes every button of the mouse while a drag runs.
  if (release && !pointer.buttons) {
    if (pointer.drag->entered) {
      Drop(web_contents, pointer);
    } else {
      HoverThenDrop(web_contents->GetWeakPtr());
    }
  } else if (!press && !release) {
    DragOver(web_contents, *pointer.drag, event.location_f(), event.flags());
  }
  return true;
}

// On Windows the view then skips DesktopDragDropClientWin, so no OLE
// DoDragDrop loop runs and the OS mouse state plays no part. On macOS no
// NSDraggingSession starts.
bool AntidetectWantsPageDrag(WebContents* web_contents, bool from_mouse) {
  // A page drag that reaches the browser this long after the replay let go
  // of its last button still drops at the release point. A direct gesture
  // sends every event in one task, so its release comes before the drag.
  constexpr base::TimeDelta kLateDrag = base::Seconds(1);
  ReplayPointer* pointer = FindPointer(web_contents);
  if (!from_mouse || !pointer || pointer->drag) {
    return false;
  }
  return pointer->buttons || (!pointer->released.is_null() &&
                              base::TimeTicks::Now() - pointer->released <
                                  kLateDrag);
}

void AntidetectCancelPageDrag(WebContents* web_contents) {
  ReplayPointer* pointer = FindPointer(web_contents);
  if (!pointer || !pointer->buttons) {
    return;
  }
  pointer->buttons = 0;
  std::unique_ptr<PageDrag> drag = std::move(pointer->drag);
  if (drag) {
    CancelDrag(web_contents, std::move(drag));
  }
}

#endif  // defined(USE_AURA) || BUILDFLAG(IS_MAC)

#if defined(USE_AURA)

void AntidetectTakePageDrag(WebContents* web_contents,
                            std::unique_ptr<ui::OSExchangeData> data,
                            int operations,
                            AntidetectPageDragEnd end) {
  auto drag = std::make_unique<PageDrag>();
  drag->data = std::move(data);
  drag->operations = operations;
  drag->end = std::move(end);
  // Each drag event reads the screen point of its own location.
  AntidetectSetAutomationDrag(web_contents, true);
  TakeDrag(web_contents, std::move(drag));
}

#else  // defined(USE_AURA)

void AntidetectTakePageDrag(WebContents*,
                            std::unique_ptr<ui::OSExchangeData>,
                            int,
                            AntidetectPageDragEnd end) {
  std::move(end).Run(ui::mojom::DragOperation::kNone, gfx::PointF());
}

#endif  // defined(USE_AURA)

#if BUILDFLAG(IS_MAC)

// Each drag event carries the screen point of its own location in its
// DraggingInfo, so no drag mark is needed.
void AntidetectTakeMacPageDrag(WebContents* web_contents,
                               const DropData& data,
                               uint32_t operations,
                               AntidetectMacPageDragEnd end) {
  auto drag = std::make_unique<PageDrag>();
  drag->data = data;
  drag->operations = static_cast<int>(operations);
  drag->end = std::move(end);
  TakeDrag(web_contents, std::move(drag));
}

#elif !defined(USE_AURA)

bool AntidetectWantsPageDrag(WebContents*, bool) {
  return false;
}

void AntidetectCancelPageDrag(WebContents*) {}

#endif  // BUILDFLAG(IS_MAC)

}  // namespace content
