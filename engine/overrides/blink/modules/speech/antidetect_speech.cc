#include "third_party/blink/renderer/modules/speech/antidetect_speech.h"

#include <algorithm>
#include <string>
#include <utility>

#include "base/location.h"
#include "base/values.h"
#include "third_party/blink/renderer/modules/speech/speech_synthesis.h"
#include "third_party/blink/renderer/modules/speech/speech_synthesis_utterance.h"
#include "third_party/blink/renderer/platform/antidetect/device_profile.h"
#include "third_party/blink/renderer/platform/heap/persistent.h"
#include "third_party/blink/renderer/platform/wtf/functional.h"
#include "third_party/blink/renderer/platform/wtf/text/ascii_ctype.h"

namespace blink::antidetect {

namespace {

// The speaking rate of the config, in characters per second at rate 1.
constexpr double kDefaultCharsPerSecond = 14;
// The time a platform engine takes from speak() to the start event.
constexpr base::TimeDelta kStartDelay = base::Milliseconds(40);

String StringField(const base::DictValue& voice, const char* key) {
  const std::string* value = voice.FindString(key);
  return value ? String::FromUtf8(*value) : g_empty_string;
}

}  // namespace

bool SpeechClaimed() {
  return DeviceProfile::Get().loaded();
}

Vector<mojom::blink::SpeechSynthesisVoicePtr> ClaimedVoices() {
  Vector<mojom::blink::SpeechSynthesisVoicePtr> voices;
  const base::ListValue* claimed = DeviceProfile::Get().GetList("voices");
  if (!claimed) {
    return voices;
  }
  for (const base::Value& item : *claimed) {
    const base::DictValue* voice = item.GetIfDict();
    if (!voice) {
      continue;
    }
    auto mojom_voice = mojom::blink::SpeechSynthesisVoice::New();
    mojom_voice->voice_uri = StringField(*voice, "voiceURI");
    mojom_voice->name = StringField(*voice, "name");
    mojom_voice->lang = StringField(*voice, "lang");
    mojom_voice->is_local_service =
        voice->FindBool("localService").value_or(true);
    mojom_voice->is_default = voice->FindBool("default").value_or(false);
    voices.push_back(std::move(mojom_voice));
  }
  return voices;
}

SilentSpeechEngine::SilentSpeechEngine(
    SpeechSynthesis* synthesis,
    scoped_refptr<base::SingleThreadTaskRunner> task_runner)
    : synthesis_(synthesis), task_runner_(std::move(task_runner)) {}

void SilentSpeechEngine::Speak(SpeechSynthesisUtterance* utterance) {
  pending_.Cancel();
  utterance_ = utterance;
  paused_ = false;
  next_step_ = 0;
  words_.clear();
  const String& text = utterance->text();
  text_length_ = text.length();
  for (unsigned i = 0; i < text_length_;) {
    while (i < text_length_ && IsAsciiSpace(text[i])) {
      ++i;
    }
    const unsigned start = i;
    while (i < text_length_ && !IsAsciiSpace(text[i])) {
      ++i;
    }
    if (i > start) {
      words_.push_back(Word{start, i - start});
    }
  }
  const double rate = std::clamp<double>(utterance->rate(), 0.1, 10);
  chars_per_second_ =
      DeviceProfile::Get().GetDouble("voiceTiming.charsPerSecond",
                                     kDefaultCharsPerSecond) *
      rate;
  if (chars_per_second_ <= 0) {
    chars_per_second_ = kDefaultCharsPerSecond * rate;
  }
  started_ = base::TimeTicks::Now();
  ScheduleNext();
}

void SilentSpeechEngine::Pause() {
  if (!utterance_ || paused_) {
    return;
  }
  paused_ = true;
  elapsed_at_pause_ = base::TimeTicks::Now() - started_;
  pending_.Cancel();
  synthesis_->DidPauseSpeaking(utterance_);
}

void SilentSpeechEngine::Resume() {
  if (!utterance_ || !paused_) {
    return;
  }
  paused_ = false;
  started_ = base::TimeTicks::Now() - elapsed_at_pause_;
  synthesis_->DidResumeSpeaking(utterance_);
  ScheduleNext();
}

void SilentSpeechEngine::Cancel() {
  pending_.Cancel();
  paused_ = false;
  if (!utterance_) {
    return;
  }
  SpeechSynthesisUtterance* interrupted = utterance_;
  utterance_ = nullptr;
  task_runner_->PostTask(
      FROM_HERE,
      BindOnce(
          [](SpeechSynthesis* synthesis, SpeechSynthesisUtterance* utterance) {
            if (synthesis) {
              synthesis->DidFinishSpeaking(
                  utterance,
                  mojom::blink::SpeechSynthesisErrorCode::kInterrupted);
            }
          },
          WrapWeakPersistent(synthesis_.Get()), WrapPersistent(interrupted)));
}

base::TimeDelta SilentSpeechEngine::OffsetOf(size_t step) const {
  unsigned chars = text_length_;
  if (step == 0) {
    chars = 0;
  } else if (step <= words_.size()) {
    chars = words_[static_cast<wtf_size_t>(step - 1)].index;
  }
  return kStartDelay + base::Seconds(chars / chars_per_second_);
}

void SilentSpeechEngine::ScheduleNext() {
  if (!utterance_ || paused_ || next_step_ > words_.size() + 1) {
    return;
  }
  const base::TimeDelta delay = std::max(
      base::TimeDelta(),
      OffsetOf(next_step_) - (base::TimeTicks::Now() - started_));
  pending_ = PostDelayedCancellableTask(
      *task_runner_, FROM_HERE,
      BindOnce(&SilentSpeechEngine::RunStep, WrapWeakPersistent(this)), delay);
}

void SilentSpeechEngine::RunStep() {
  SpeechSynthesisUtterance* utterance = utterance_;
  if (!utterance) {
    return;
  }
  const size_t step = next_step_++;
  if (step == 0) {
    synthesis_->DidStartSpeaking(utterance);
  } else if (step <= words_.size()) {
    const Word& word = words_[static_cast<wtf_size_t>(step - 1)];
    synthesis_->WordBoundaryEventOccurred(utterance, word.index, word.length);
  } else {
    utterance_ = nullptr;
    synthesis_->DidFinishSpeaking(
        utterance, mojom::blink::SpeechSynthesisErrorCode::kNoError);
    return;
  }
  // An event listener can cancel the utterance or speak another one.
  if (utterance_ == utterance) {
    ScheduleNext();
  }
}

void SilentSpeechEngine::Trace(Visitor* visitor) const {
  visitor->Trace(synthesis_);
  visitor->Trace(utterance_);
}

}  // namespace blink::antidetect
