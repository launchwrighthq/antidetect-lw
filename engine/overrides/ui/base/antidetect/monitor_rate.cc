#include "ui/base/antidetect/monitor_rate.h"

#include <atomic>

namespace ui::antidetect {

namespace {

std::atomic<float>& Fastest() {
  static std::atomic<float> fastest{0};
  return fastest;
}

}  // namespace

void NoteMonitorRate(float hz) {
  float seen = Fastest().load();
  // compare_exchange_weak reloads `seen` when another thread wrote first.
  while (hz > seen && !Fastest().compare_exchange_weak(seen, hz)) {
  }
}

float FastestNotedMonitorRate() {
  return Fastest().load();
}

}  // namespace ui::antidetect
