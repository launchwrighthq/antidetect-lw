#ifndef CONTENT_BROWSER_ANTIDETECT_AUTOMATION_PAGE_DRAG_H_
#define CONTENT_BROWSER_ANTIDETECT_AUTOMATION_PAGE_DRAG_H_

namespace ui {
class MouseEvent;
}  // namespace ui

namespace content {

class WebContents;

// The page's own drag of input-gaps spec 2.11. AntidetectDispatchViewEvent
// hands each replayed mouse event of a tab here before the view, so the
// buttons that the replay holds are known. True when a page drag that the
// replay took turned the event into a drag event: the view then gets none.
bool AntidetectPageDragTakes(WebContents* web_contents,
                             const ui::MouseEvent& event);

}  // namespace content

#endif  // CONTENT_BROWSER_ANTIDETECT_AUTOMATION_PAGE_DRAG_H_
