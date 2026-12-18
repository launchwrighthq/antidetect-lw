#ifndef CHROME_BROWSER_ANTIDETECT_AUTOMATION_INPUT_REPLAY_H_
#define CHROME_BROWSER_ANTIDETECT_AUTOMATION_INPUT_REPLAY_H_

#include <memory>
#include <optional>
#include <vector>

#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "chrome/browser/antidetect/automation/automation_responder.h"
#include "chrome/browser/ui/tabs/tab_strip_model_observer.h"

namespace content {
class WebContents;
}

namespace antidetect {

struct TabDriver;

// Plays one planned gesture into a tab (agent-control spec 2.5). Each step
// runs at its offset from the start, from a timer on the UI thread. The tab's
// driver owns the replay while it plays, so a disconnect stops it. A replay
// whose tab stops being the active tab of its window stops at once with
// tab_hidden, so no hidden page gets an event (spec 2.13). Each step runs
// under the replay mark of its tab driver (tab_driver.h), which the leader
// capture skips.
class InputReplay : public TabStripModelObserver {
 public:
  // A step gets its planned time, which stamps its events as a device
  // stamps an event when it happens. It returns false when the tab's view
  // refused the event.
  using Step =
      base::OnceCallback<bool(content::WebContents*, base::TimeTicks)>;
  // Answers the call after the last step. The default answer is ok.
  using Finish =
      base::OnceCallback<void(content::WebContents*, AutomationResponder)>;

  explicit InputReplay(content::WebContents* tab);
  InputReplay(const InputReplay&) = delete;
  InputReplay& operator=(const InputReplay&) = delete;
  ~InputReplay() override;

  void Add(base::TimeDelta at, Step step);
  // A key step. While a pointer event of an earlier step waits in the browser
  // for its target, it waits too, up to 6 s, and every later step waits as
  // long. Then the gesture fails with timeout. So a key never passes the
  // press that focuses its field.
  void AddKey(base::TimeDelta at, Step step);
  // A step that commits text. It waits as a key step does, then up to 500 ms
  // for an editable element to take focus. Then the gesture fails with
  // text_input_unavailable (spec 2.5).
  void AddText(base::TimeDelta at, Step step);
  void SetFinish(Finish finish);

  // Hands the replay to `driver` and starts it. `responder` gets the answer.
  // When the driver activated the tab for this gesture, the first step waits
  // until the page is visible and has presented a frame, up to 2 s, so no
  // event comes before the page's visibilitychange (spec 2.13).
  static void Play(std::unique_ptr<InputReplay> replay,
                   TabDriver* driver,
                   AutomationResponder responder);

  // Ends the replay with `code`, as when its tab closes.
  void Stop(const char* code, const char* message);

  // TabStripModelObserver:
  void OnTabStripModelChanged(
      TabStripModel* tab_strip_model,
      const TabStripModelChange& change,
      const TabStripSelectionChange& selection) override;

 private:
  // What a step waits for before it runs.
  enum class Gate { kNone, kPointerEvents, kTextInput };

  struct Timed {
    Timed(base::TimeDelta at, Step step, Gate gate);
    Timed(Timed&&);
    Timed& operator=(Timed&&);
    ~Timed();

    base::TimeDelta at;
    Step step;
    Gate gate;
  };

  void Start();
  void PollShown();
  void OnFramePresented(bool presented);
  void RunDue();
  // Moves the rest of the plan one poll later while the step that is `due`
  // waits. False when the step has waited `limit` since `wait_start`.
  bool Postpone(base::TimeTicks now,
                base::TimeTicks due,
                base::TimeTicks& wait_start,
                base::TimeDelta limit);
  // A null `code` answers through the finish callback. A second call does
  // nothing.
  void Complete(const char* code, const char* message);

  raw_ptr<TabDriver> driver_ = nullptr;
  base::WeakPtr<content::WebContents> tab_;
  std::vector<Timed> steps_;
  size_t next_ = 0;
  base::TimeTicks start_;
  // When the current step first found a pointer event pending or no text
  // input; null when it is not waiting.
  base::TimeTicks pointer_wait_start_;
  base::TimeTicks text_wait_start_;
  base::DeadlineTimer timer_;
  // The wait for the page to show after an activation.
  base::RepeatingTimer show_poll_;
  base::OneShotTimer show_deadline_;
  std::optional<AutomationResponder> responder_;
  Finish finish_;
  base::WeakPtrFactory<InputReplay> weak_factory_{this};
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_AUTOMATION_INPUT_REPLAY_H_
