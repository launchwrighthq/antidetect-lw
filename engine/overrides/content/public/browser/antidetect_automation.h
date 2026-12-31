#ifndef CONTENT_PUBLIC_BROWSER_ANTIDETECT_AUTOMATION_H_
#define CONTENT_PUBLIC_BROWSER_ANTIDETECT_AUTOMATION_H_

#include <cstdint>
#include <memory>
#include <optional>
#include <string>
#include <vector>

#include "base/files/file_path.h"
#include "base/functional/callback.h"
#include "base/strings/string_split.h"
#include "base/values.h"
#include "build/build_config.h"
#include "content/common/content_export.h"
#include "ui/accessibility/ax_tree_update.h"
#include "ui/base/dragdrop/mojom/drag_drop_types.mojom-forward.h"
#include "ui/gfx/geometry/point_f.h"

#if BUILDFLAG(IS_MAC)
#include "ui/events/keycodes/dom/dom_code.h"
#include "ui/events/keycodes/keyboard_codes.h"
#endif

namespace ui {
class Event;
class KeyEvent;
class OSExchangeData;
}  // namespace ui

namespace content {

class RenderFrameHost;
class RenderWidgetHost;
class WebContents;
struct DropData;

// The content internals that the private automation endpoint of
// chrome/browser/antidetect/automation needs (agent-control spec 2.3, 2.4).

// Runs `callback` with a one-shot accessibility snapshot of `frame` alone. The
// node ids are the renderer ids, so a node that a DOM node backs keeps its id.
// nullopt means the frame went away before it answered.
CONTENT_EXPORT void AntidetectSnapshotFrame(
    RenderFrameHost* frame,
    base::OnceCallback<void(std::optional<ui::AXTreeUpdate>)> callback);

struct CONTENT_EXPORT AntidetectScriptResult {
  bool ok = false;
  base::Value value;
  std::string error;
};

// Runs `script` in `world_id` of `frame` (0 is the page world) and awaits a
// promise result. The result converts to a base::Value in the renderer with
// no page script call.
CONTENT_EXPORT void AntidetectRunScript(
    RenderFrameHost* frame,
    const std::u16string& script,
    int32_t world_id,
    base::OnceCallback<void(AntidetectScriptResult)> callback);

// The scales of the primary main frame. Blink reports accessibility bounds in
// layout pixels times the page scale. A layout pixel holds the view's device
// scale factor and the page zoom. The mobile emulation keeps its own pixel
// ratio out of layout and draws the phone viewport at a fit scale.
struct AntidetectViewportScale {
  float ax_per_css = 1;
  float dip_per_css = 1;
  // The view of a child frame in another process keeps its rect unscaled by
  // the desktop emulation.
  float child_view_dip_per_css = 1;
};
CONTENT_EXPORT AntidetectViewportScale
AntidetectViewportScales(WebContents* web_contents);

// The input replay of agent-control spec 2.5, in automation_input.cc.

// True when the engine runs a mobile device config, so the mouse input of the
// tab turns into touch input (spec D8).
CONTENT_EXPORT bool AntidetectIsMobileProfile();

// Hands a mouse or wheel `event`, located in DIP of the tab's view, to the
// event handler of the view's window. That is where the window event
// processing delivers a device event. A press first focuses the view's window
// as the window focus controller does, when its window is the active one, so
// no OS window activation happens (spec 2.5). On macOS the event goes to
// RenderWidgetHostViewMac as RenderWidgetHostViewCocoa hands it a converted
// NSEvent (automation_input_mac.mm). False on the other platforms.
CONTENT_EXPORT bool AntidetectDispatchViewEvent(WebContents* web_contents,
                                                ui::Event& event);

// A key event for the same handler. A press with a character then inserts
// it, as the window's input method does when no composition runs. The event
// flags carry the modifiers that the replay holds down (Shift, Control, Alt,
// Command), and a modifier key's own event carries the flags after it.
CONTENT_EXPORT bool AntidetectDispatchKey(WebContents* web_contents,
                                          ui::KeyEvent& event);

// Commits `text` through the view's text input client, as an IME does. False
// when no editable element has focus.
CONTENT_EXPORT bool AntidetectInsertText(WebContents* web_contents,
                                         const std::u16string& text);

// True when an editable element of the tab has focus, so text can go in.
CONTENT_EXPORT bool AntidetectTextInputReady(WebContents* web_contents);

// True while a pointer event of the tab waits in the browser for its target
// frame, as when the browser asks a renderer to hit test a press. A key goes
// to the focused frame at once, so it can pass that event.
CONTENT_EXPORT bool AntidetectPointerEventsPending(WebContents* web_contents);

// True while the page handles the file drag over it: it cancelled the last
// dragover, or the element under the drag takes files (spec 2.11).
CONTENT_EXPORT bool AntidetectPageHandlesDrag(WebContents* web_contents);

// Marks `web_contents` as the target of a replayed file drag, or clears it.
// While marked, the drag enter and the drop report the screen point of their
// own event, as the drag over does, since no OS cursor moves (spec 2.11).
CONTENT_EXPORT void AntidetectSetAutomationDrag(WebContents* web_contents,
                                                bool active);
// Keeps the mark of a replayed drag until its drop completes. The drop hit
// test can answer after the replay ends, such as for a cross-site frame.
// WebContentsViewAura ends the pending drop when the drop exits.
CONTENT_EXPORT void AntidetectSetAutomationDropPending(
    WebContents* web_contents,
    bool pending);
// The screen point of a drag event at `root_location` in the root window of
// `web_contents`: the event's own point during a replayed drag, else the OS
// cursor, as WebContentsViewAura reads it for a drag enter and a drop.
CONTENT_EXPORT gfx::PointF AntidetectDragScreenPoint(
    WebContents* web_contents,
    const gfx::PointF& root_location);

// The page's own drag of input-gaps spec 2.11. WebContentsViewAura and
// WebContentsViewMac ask when the page starts a drag. True for a mouse drag
// while a replayed gesture of the tab holds a mouse button, or less than 1 s
// after it let go. The view then hands the drag to AntidetectTakePageDrag,
// with no OS loop.
CONTENT_EXPORT bool AntidetectWantsPageDrag(WebContents* web_contents,
                                            bool from_mouse);
// Runs with the drop operation and the screen point of the release.
using AntidetectPageDragEnd =
    base::OnceCallback<void(ui::mojom::DragOperation, const gfx::PointF&)>;
// From here the replay's mouse events of the tab are drag events into the
// tab's view: each move a drag over, the first one also a drag enter. The
// release of the last button drops `data`, or exits when the page took no
// drop. `operations` holds ui::DragDropTypes bits.
CONTENT_EXPORT void AntidetectTakePageDrag(
    WebContents* web_contents,
    std::unique_ptr<ui::OSExchangeData> data,
    int operations,
    AntidetectPageDragEnd end);
// A replay stops with mouse buttons down that it never let go: they count as
// released, and a page drag that it took ends with drop operation none, as
// when Escape cancels a drag. No such button down: nothing happens.
CONTENT_EXPORT void AntidetectCancelPageDrag(WebContents* web_contents);

#if BUILDFLAG(IS_MAC)
// Runs with the drop operation (ui::DragDropTypes bits) and the release point
// in DIP of the view and on the screen, as WebContentsNSViewHost::EndDrag
// takes them after the Cocoa drag session.
using AntidetectMacPageDragEnd = base::OnceCallback<
    void(uint32_t, const gfx::PointF&, const gfx::PointF&)>;
// AntidetectTakePageDrag for WebContentsViewMac, which skips its Cocoa drag
// session. `operations` holds the operations that the page allows.
CONTENT_EXPORT void AntidetectTakeMacPageDrag(WebContents* web_contents,
                                              const DropData& data,
                                              uint32_t operations,
                                              AntidetectMacPageDragEnd end);
#endif

#if BUILDFLAG(IS_MAC)
// The file drag of spec 2.11 on macOS. Each call hands the tab's
// WebContentsViewMac what WebContentsViewCocoa hands it for an OS drag of
// files, with `point` in DIP of the tab's view as the drag location, so every
// drag event reads the screen point of its own sample. A drag enter sets the
// drop data of `paths`, then sends a drag over. Both return the operation
// that the page chose last, as ui::DragDropTypes bits (0 is none), or nullopt
// when the tab has no view.
CONTENT_EXPORT std::optional<uint32_t> AntidetectMacDragEnter(
    WebContents* web_contents,
    const std::vector<base::FilePath>& paths,
    const gfx::PointF& point);
CONTENT_EXPORT std::optional<uint32_t> AntidetectMacDragOver(
    WebContents* web_contents,
    const gfx::PointF& point);
// False when the view took no drop.
CONTENT_EXPORT bool AntidetectMacDrop(WebContents* web_contents,
                                      const gfx::PointF& point);
CONTENT_EXPORT void AntidetectMacDragExit(WebContents* web_contents);

// True when a Mac keyboard has the key. It has no Pause, NumLock, F21 to F24
// or ContextMenu key.
CONTENT_EXPORT bool AntidetectMacHasKey(ui::KeyboardCode key_code,
                                        ui::DomCode code);
#endif  // BUILDFLAG(IS_MAC)

// While held, the tab keeps page focus when its window loses OS focus (spec
// D7). Several tabs can be held at once, one per driven tab (D17). A hold on a tab whose window has no OS focus focuses the page. Focus
// that moves inside the window, such as to the omnibox, still blurs the page.
// A release gives the page the focus state of its window again. While held,
// a covered tab also stays visible: WebContentsViewAura and
// WebContentsViewMac report VISIBLE in place of OCCLUDED, with no capturer,
// so fullscreen stays stock.
CONTENT_EXPORT void AntidetectHoldPageFocus(WebContents* web_contents,
                                            bool hold);
CONTENT_EXPORT bool AntidetectPageFocusHeld(RenderWidgetHost* widget);
CONTENT_EXPORT bool AntidetectPageVisibilityHeld(WebContents* web_contents);

// The file chooser hooks of agent-control spec 2.6, in automation_file_picker.cc.

// The answer of the armed file slot to a chooser that opens files.
struct CONTENT_EXPORT AntidetectFileAnswer {
  enum class Kind { kShowDialog, kRefuse, kFiles };
  AntidetectFileAnswer();
  AntidetectFileAnswer(AntidetectFileAnswer&&);
  AntidetectFileAnswer& operator=(AntidetectFileAnswer&&);
  ~AntidetectFileAnswer();

  Kind kind = Kind::kShowDialog;
  std::vector<base::FilePath> paths;
};

// Answers the File System Access open picker of `web_contents`; `multiple`
// is the page's option. Chrome installs it, since the slot lives there (D13).
using AntidetectFilePickerHook =
    base::RepeatingCallback<AntidetectFileAnswer(WebContents* web_contents,
                                                 bool multiple)>;
CONTENT_EXPORT void SetAntidetectFilePickerHook(AntidetectFilePickerHook hook);

// The wire headers of browser-client spec D2, in automation_wire_headers.cc.
// The network service observer of a frame or a worker hands the raw request
// and response headers of each request whose devtools_request_id starts with
// "adx-" to this hook, on the UI thread, and no DevTools agent sees them.
// The response list holds Set-Cookie, which the loader proxy never sees.
using AntidetectWireHeadersHook = base::RepeatingCallback<void(
    const std::string& devtools_request_id,
    bool response,
    base::StringPairs headers)>;
CONTENT_EXPORT void SetAntidetectWireHeadersHook(
    AntidetectWireHeadersHook hook);

}  // namespace content

#endif  // CONTENT_PUBLIC_BROWSER_ANTIDETECT_AUTOMATION_H_
