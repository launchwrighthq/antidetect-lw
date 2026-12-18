#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_INPUT_CAPTURE_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_INPUT_CAPTURE_H_

#include <cstdint>
#include <list>
#include <map>
#include <memory>
#include <string>

#include "base/containers/circular_deque.h"
#include "base/scoped_observation.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "base/values.h"
#include "chrome/browser/antidetect/automation/automation_responder.h"
#include "chrome/browser/antidetect/automation/cursor_ring.h"
#include "chrome/browser/ui/browser_window/public/browser_collection_observer.h"
#include "chrome/browser/ui/browser_window/public/global_browser_collection.h"
#include "chrome/browser/ui/tabs/tab_strip_model_observer.h"

class BrowserWindowInterface;

namespace content {
class RenderWidgetHost;
class WebContents;
}  // namespace content

namespace antidetect {

class CaptureTab;

// The leader capture of window-synchronizer spec 2.3 (D1, D2, D11). While
// armed, each tab of the profile has a CaptureTab that observes the widget
// of every local root frame, and the tab strips report tab events. Events go
// to one ring of INPUT_EVENT_RING_ENTRIES in the order they happened: an
// event that waits for its target probe holds the later ones back. The
// capture belongs to the client that started it and stops when that client
// leaves. Nothing here delays, changes or consumes an event.
class InputCapture : public TabStripModelObserver,
                     public BrowserCollectionObserver {
 public:
  // INPUT_EVENT_RING_ENTRIES of contracts/src/engineInput.ts.
  static constexpr size_t kRingEntries = 2000;

  // Null before the first start.
  static InputCapture* Get();
  static InputCapture& GetOrCreate();

  InputCapture(const InputCapture&) = delete;
  InputCapture& operator=(const InputCapture&) = delete;

  // Starts or restarts the capture for every tab, for client `client_id`,
  // and clears the ring. Returns startedAt in ms since the Unix epoch.
  double Start(uint64_t client_id);
  void Stop();
  // True when `client_id` started the capture and has not left since.
  bool StartedBy(uint64_t client_id) const;
  // True while armed and the starting client is attached.
  bool Active() const;

  // Answers {events, cursor, truncated, capturing}: at once when an event
  // above `since` exists or `wait` is zero, else at the first such event or
  // at the deadline. Other calls answer meanwhile.
  void Read(double since,
            size_t limit,
            base::TimeDelta wait,
            AutomationResponder responder);

  // An event that waits for `holds` releases before it enters the ring. A
  // held event older than 2 s enters anyway, with target null when
  // `wants_target`. Returns its ticket.
  uint64_t Hold(base::DictValue event, int holds, bool wants_target);
  // A key event that also waits for DecideKey. Undecided when it enters the
  // ring, a down enters as redacted and an up is dropped (D11).
  uint64_t HoldKey(base::DictValue event, bool down, int holds);
  // Releases one hold of the key. A password key becomes a redacted down
  // with no key and no text, or a dropped up.
  void DecideKey(uint64_t ticket, bool password);
  // The held event, to fill in, or null once it entered the ring.
  base::DictValue* Held(uint64_t ticket);
  void Release(uint64_t ticket);
  void Emit(base::DictValue event);

  // The page opened a file chooser that no armed slot answered.
  void OnFileChooser(content::WebContents* tab);

  // TabStripModelObserver:
  void OnTabStripModelChanged(
      TabStripModel* tab_strip_model,
      const TabStripModelChange& change,
      const TabStripSelectionChange& selection) override;

  // BrowserCollectionObserver:
  void OnBrowserCreated(BrowserWindowInterface* browser) override;

 private:
  struct Slot;
  struct Waiter;

  InputCapture();
  ~InputCapture() override;

  void AttachTab(content::WebContents* tab);
  void DetachAll();
  void ForgetTab(int32_t key);
  CaptureTab* TabOfWidget(content::RenderWidgetHost* widget);
  void EmitTab(TabStripModel* model,
               content::WebContents* tab,
               const char* type,
               int index);
  void OnImeCommit(content::RenderWidgetHost* widget,
                   const std::u16string& text);
  void OnDrop(content::WebContents* tab);
  void Flush();
  void WakeWaiters();
  void Answer(Waiter* waiter);
  base::DictValue Result(double since, size_t limit) const;
  bool HasAbove(double since) const;
  // Resets the capture when its client left (D1: a disconnect stops it).
  void CheckOwner();

  friend class CaptureTab;

  CursorRing ring_{kRingEntries};
  bool capturing_ = false;
  bool started_ = false;
  uint64_t owner_ = 0;
  uint64_t next_ticket_ = 0;
  base::circular_deque<std::unique_ptr<Slot>> slots_;
  std::list<std::unique_ptr<Waiter>> waiters_;
  // By tab key (tab_target.h).
  std::map<int32_t, std::unique_ptr<CaptureTab>> tabs_;
  base::RepeatingTimer owner_watch_;
  base::ScopedObservation<GlobalBrowserCollection, BrowserCollectionObserver>
      browsers_{this};
};

// The file chooser hook of file_chooser_hook.cc calls it for a chooser that
// shows its dialog.
void NotifyPersonFileChooser(content::WebContents* tab);

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_INPUT_CAPTURE_H_
