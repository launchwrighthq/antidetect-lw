#ifndef UI_BASE_ANTIDETECT_MONITOR_RATE_H_
#define UI_BASE_ANTIDETECT_MONITOR_RATE_H_

#include "base/component_export.h"

namespace ui::antidetect {

// Records the refresh rate of a monitor in Hz. Ozone Wayland calls it for
// each current output mode, because its display::Screen holds no rate.
COMPONENT_EXPORT(UI_BASE) void NoteMonitorRate(float hz);

// The fastest rate that NoteMonitorRate recorded, or 0 with none.
COMPONENT_EXPORT(UI_BASE) float FastestNotedMonitorRate();

}  // namespace ui::antidetect

#endif  // UI_BASE_ANTIDETECT_MONITOR_RATE_H_
