#include "components/viz/service/display_embedder/antidetect_off_desktop.h"

#include "base/command_line.h"

namespace viz {

std::atomic<bool>& AntidetectOffDesktop() {
  static std::atomic<bool> off{
      base::CommandLine::ForCurrentProcess()->HasSwitch(
          "antidetect-off-desktop")};
  return off;
}

}  // namespace viz
