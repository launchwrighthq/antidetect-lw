// Claimed voices and a silent speech engine (hardware-leaks spec D11). With a
// device config, getVoices() lists the config voices, and speak() fires the
// start, word boundary and end events on a timer at voiceTiming.charsPerSecond
// (14 when absent), with no audio and no host voice, on every host.

#ifndef THIRD_PARTY_BLINK_RENDERER_MODULES_SPEECH_ANTIDETECT_SPEECH_H_
#define THIRD_PARTY_BLINK_RENDERER_MODULES_SPEECH_ANTIDETECT_SPEECH_H_

#include "base/task/single_thread_task_runner.h"
#include "base/time/time.h"
#include "third_party/blink/public/mojom/speech/speech_synthesis.mojom-blink.h"
#include "third_party/blink/renderer/platform/heap/garbage_collected.h"
#include "third_party/blink/renderer/platform/heap/member.h"
#include "third_party/blink/renderer/platform/scheduler/public/post_cancellable_task.h"
#include "third_party/blink/renderer/platform/wtf/vector.h"

namespace blink {

class SpeechSynthesis;
class SpeechSynthesisUtterance;

namespace antidetect {

// True when a device config drives speechSynthesis.
bool SpeechClaimed();

// The config voices in config order, empty without a voices list.
Vector<mojom::blink::SpeechSynthesisVoicePtr> ClaimedVoices();

// Speaks one utterance at a time and reports its events to the synthesis, as
// the browser speech service does. Nothing reaches an audio device.
class SilentSpeechEngine final : public GarbageCollected<SilentSpeechEngine> {
 public:
  SilentSpeechEngine(SpeechSynthesis* synthesis,
                     scoped_refptr<base::SingleThreadTaskRunner> task_runner);

  void Speak(SpeechSynthesisUtterance* utterance);
  void Pause();
  void Resume();
  void Cancel();

  void Trace(Visitor* visitor) const;

 private:
  struct Word {
    unsigned index;
    unsigned length;
  };

  // The offset of event `step` from the start: step 0 is start, steps 1 to
  // words_.size() are the word boundaries, the last step is end.
  base::TimeDelta OffsetOf(size_t step) const;
  void ScheduleNext();
  void RunStep();

  Member<SpeechSynthesis> synthesis_;
  Member<SpeechSynthesisUtterance> utterance_;
  scoped_refptr<base::SingleThreadTaskRunner> task_runner_;
  Vector<Word> words_;
  double chars_per_second_ = 14;
  unsigned text_length_ = 0;
  size_t next_step_ = 0;
  base::TimeTicks started_;
  base::TimeDelta elapsed_at_pause_;
  bool paused_ = false;
  TaskHandle pending_;
};

}  // namespace antidetect
}  // namespace blink

#endif  // THIRD_PARTY_BLINK_RENDERER_MODULES_SPEECH_ANTIDETECT_SPEECH_H_
