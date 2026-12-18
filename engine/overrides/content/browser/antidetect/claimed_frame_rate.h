// Antidetect LW: the page frame rate of the launch (agent-display spec 2.5).
// The browser reads --antidetect-frame-rate once, caps it at the fastest
// monitor connected at that time and gives the GPU process the result. The
// rate then holds for the whole session, on and off the desktop.

#ifndef CONTENT_BROWSER_ANTIDETECT_CLAIMED_FRAME_RATE_H_
#define CONTENT_BROWSER_ANTIDETECT_CLAIMED_FRAME_RATE_H_

namespace base {
class CommandLine;
}

namespace content::antidetect {

// The capped rate in Hz, or 0 when the launch claims no rate.
double ClaimedFrameRate();

// Adds the capped rate to the command line of a GPU process.
void AppendClaimedFrameRate(base::CommandLine& gpu_command_line);

}  // namespace content::antidetect

#endif  // CONTENT_BROWSER_ANTIDETECT_CLAIMED_FRAME_RATE_H_
