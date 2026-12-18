#ifndef CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_ONE_WINDOW_CLOSE_H_
#define CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_ONE_WINDOW_CLOSE_H_

namespace antidetect {

// The close of a normal window in one-window mode (one-window-in-engine spec
// 2.6, D6), called by BrowserView::OnWindowCloseRequested. True keeps the
// window and reports windowClose. While the engine quits it reports exiting
// once, with the bounds and the state of the last active normal window, and
// gives false.
bool OneWindowHoldsClose();

// The close of every tab of a normal window, called by
// TabStripModel::CloseTabs. True keeps the window, and the caller adds a new
// tab page. A close by the person reports windowClose.
bool OneWindowKeepsLastTab(bool by_person);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_ONE_WINDOW_CLOSE_H_
