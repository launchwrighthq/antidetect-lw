#include "content/browser/antidetect/gpu_off_desktop.h"

#include "base/callback_list.h"
#include "base/command_line.h"
#include "base/functional/bind.h"
#include "base/no_destructor.h"
#include "build/build_config.h"
#include "content/browser/gpu/gpu_process_host.h"
#include "services/viz/privileged/mojom/gl/gpu_service.mojom.h"
#include "ui/base/antidetect/desktop_presence.h"

#if BUILDFLAG(IS_OZONE)
#include "ui/ozone/public/ozone_platform.h"
#endif

namespace content::antidetect {

namespace {

// A client places its own windows on X11 and not on Wayland.
bool OnX11() {
#if BUILDFLAG(IS_OZONE)
  return ui::OzonePlatform::GetInstance()
      ->GetPlatformProperties()
      .supports_global_screen_coordinates;
#else
  return false;
#endif
}

void SendOffDesktop(bool off) {
  if (GpuProcessHost* host = GpuProcessHost::Get(
          GPU_PROCESS_KIND_SANDBOXED, /*force_create=*/false)) {
    host->gpu_service()->AntidetectSetOffDesktop(off);
  }
}

// Frames go to the X server again before the windows map.
void OnBeforeMove() {
  if (ui::antidetect::IsOffDesktop()) {
    SendOffDesktop(false);
  }
}

void OnMoved(bool off) {
  if (off) {
    SendOffDesktop(true);
  }
}

}  // namespace

void AppendGpuOffDesktop(base::CommandLine& gpu_command_line) {
  if (!OnX11()) {
    return;
  }
  static const base::NoDestructor<base::CallbackListSubscription> before(
      ui::antidetect::AddBeforeMoveCallback(
          base::BindRepeating(&OnBeforeMove)));
  static const base::NoDestructor<base::CallbackListSubscription> moved(
      ui::antidetect::AddOffDesktopCallback(base::BindRepeating(&OnMoved)));
  if (ui::antidetect::IsOffDesktop()) {
    gpu_command_line.AppendSwitch(ui::antidetect::kOffDesktopSwitch);
  }
}

}  // namespace content::antidetect
