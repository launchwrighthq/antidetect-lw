#ifndef CONTENT_BROWSER_ANTIDETECT_GPU_OFF_DESKTOP_H_
#define CONTENT_BROWSER_ANTIDETECT_GPU_OFF_DESKTOP_H_

namespace base {
class CommandLine;
}  // namespace base

namespace content::antidetect {

// Gives a starting GPU process the desktop presence of the browser, and keeps
// it up to date (agent-display spec 2.3). Only X11 needs it: the Wayland frame
// code and the window code of Windows and macOS pace a window off the desktop.
void AppendGpuOffDesktop(base::CommandLine& gpu_command_line);

}  // namespace content::antidetect

#endif  // CONTENT_BROWSER_ANTIDETECT_GPU_OFF_DESKTOP_H_
