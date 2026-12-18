#include "content/browser/antidetect/claimed_frame_rate.h"

#include <algorithm>
#include <string>

#include "base/command_line.h"
#include "base/logging.h"
#include "base/strings/string_number_conversions.h"
#include "ui/base/antidetect/monitor_rate.h"
#include "ui/display/display.h"
#include "ui/display/screen.h"

namespace content::antidetect {

namespace {

constexpr char kFrameRateSwitch[] = "antidetect-frame-rate";

// A monitor sold as 60 Hz reports down to 59.94 Hz. A claimed rate within
// this factor of the monitor stays as claimed, so the page reads no fraction
// of the host monitor.
constexpr double kNominalRateSlack = 1.01;

double FastestMonitorRate() {
  double fastest = ui::antidetect::FastestNotedMonitorRate();
  if (const display::Screen* screen = display::Screen::Get()) {
    for (const display::Display& display : screen->GetAllDisplays()) {
      fastest = std::max<double>(fastest, display.display_frequency());
    }
  }
  return fastest;
}

double ReadClaimedFrameRate() {
  const std::string value =
      base::CommandLine::ForCurrentProcess()->GetSwitchValueASCII(
          kFrameRateSwitch);
  if (value.empty()) {
    return 0;
  }
  double claimed = 0;
  if (!base::StringToDouble(value, &claimed) || claimed < 1 || claimed > 1000) {
    LOG(ERROR) << "antidetect: --" << kFrameRateSwitch << "=" << value
               << " is no rate from 1 to 1000 Hz, the page reads the monitor "
                  "rate";
    return 0;
  }
  const double fastest = FastestMonitorRate();
  return fastest > 0 && claimed > fastest * kNominalRateSlack ? fastest
                                                              : claimed;
}

}  // namespace

double ClaimedFrameRate() {
  static const double rate = ReadClaimedFrameRate();
  return rate;
}

void AppendClaimedFrameRate(base::CommandLine& gpu_command_line) {
  if (const double rate = ClaimedFrameRate(); rate > 0) {
    gpu_command_line.AppendSwitchASCII(kFrameRateSwitch,
                                       base::NumberToString(rate));
  }
}

}  // namespace content::antidetect
