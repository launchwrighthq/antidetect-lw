#ifndef COMPONENTS_VIZ_SERVICE_DISPLAY_EMBEDDER_ANTIDETECT_OFF_DESKTOP_H_
#define COMPONENTS_VIZ_SERVICE_DISPLAY_EMBEDDER_ANTIDETECT_OFF_DESKTOP_H_

#include <atomic>

namespace viz {

// True while the X11 windows of the browser are off the desktop. An output
// device then reports each frame as presented and gives none to the X server,
// which paces a withdrawn window at about 57 frames per second. The GPU
// process starts with the state of --antidetect-off-desktop, and any of its
// threads may read it.
std::atomic<bool>& AntidetectOffDesktop();

}  // namespace viz

#endif  // COMPONENTS_VIZ_SERVICE_DISPLAY_EMBEDDER_ANTIDETECT_OFF_DESKTOP_H_
