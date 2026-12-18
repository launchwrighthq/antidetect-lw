#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_HELD_INPUT_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_HELD_INPUT_H_

#include <vector>

#include "base/memory/weak_ptr.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "chrome/browser/antidetect/automation/input_events.h"
#include "content/public/browser/web_contents_observer.h"

namespace antidetect {

struct TabDriver;

// The buttons and keys that down gestures hold in one window across calls
// (input-gaps spec 2.8, 2.9, 2.15). A replay step changes it when its event
// goes out. It releases what it holds at the pointer on a primary main-frame
// commit of the tab of the last held press, after kIdleRelease with no
// gesture of the window, and when the session ends. A closed tab drops it.
class HeldInput : public content::WebContentsObserver {
 public:
  // Spec amendment A3.
  static constexpr base::TimeDelta kIdleRelease = base::Seconds(300);

  struct Key {
    KeySpec key;
    // The ui::EventFlags bit of a modifier key, else 0.
    int flag = 0;
  };

  HeldInput();
  HeldInput(const HeldInput&) = delete;
  HeldInput& operator=(const HeldInput&) = delete;
  ~HeldInput() override;

  // The ui::EventFlags of the held buttons and of the held modifier keys.
  int buttons() const { return buttons_; }
  int modifiers() const;
  const std::vector<Key>& keys() const { return keys_; }

  void PressButton(content::WebContents* tab, int button);
  void ReleaseButton(int button);
  void PressKey(content::WebContents* tab, const Key& key);
  void ReleaseKey(ui::DomCode code);

  // A gesture of the window starts: the idle release waits.
  void Pause();
  // A gesture of the window ended: the idle release starts again.
  void Renew();
  // Releases each held button, then each held key in reverse order, under
  // the replay mark of `driver`. A null `driver` drops the state.
  void Release(TabDriver* driver);

  base::WeakPtr<HeldInput> GetWeakPtr() { return weak_factory_.GetWeakPtr(); }

  // content::WebContentsObserver:
  void DidFinishNavigation(content::NavigationHandle* navigation) override;
  void WebContentsDestroyed() override;

 private:
  void Hold(content::WebContents* tab);
  // Release with the driver of the session that holds the tab.
  void ReleaseInSession();
  void Clear();

  int buttons_ = 0;
  std::vector<Key> keys_;
  base::OneShotTimer idle_;
  base::WeakPtrFactory<HeldInput> weak_factory_{this};
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_HELD_INPUT_H_
