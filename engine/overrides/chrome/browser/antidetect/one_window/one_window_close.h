#ifndef CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_ONE_WINDOW_CLOSE_H_
#define CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_ONE_WINDOW_CLOSE_H_

class BrowserWindowInterface;
class TabStripModel;

namespace antidetect {

// The close of normal window `browser` in one-window mode, called by
// BrowserView::OnWindowCloseRequested. True keeps the last normal window of
// the profile and reports windowClose. Any other window closes and reports
// nothing. While the engine quits it reports exiting once, with the bounds
// and the state of the last active normal window, and gives false.
bool OneWindowHoldsClose(BrowserWindowInterface* browser);

// The close of every tab of the normal window that holds `strip`, called by
// TabStripModel::CloseTabs. True keeps the last normal window of the profile,
// and the caller adds a new tab page. A close by the person then reports
// windowClose. Any other window closes with its last tab.
bool OneWindowKeepsLastTab(const TabStripModel* strip, bool by_person);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_ONE_WINDOW_CLOSE_H_
