#ifndef COMPONENTS_REMOTE_COCOA_APP_SHIM_ANTIDETECT_PRESENCE_MAC_H_
#define COMPONENTS_REMOTE_COCOA_APP_SHIM_ANTIDETECT_PRESENCE_MAC_H_

#import <Cocoa/Cocoa.h>

#include "base/functional/callback_forward.h"
#include "components/remote_cocoa/app_shim/remote_cocoa_app_shim_export.h"

// The macOS side of ui/base/antidetect/desktop_presence.h. Off the desktop a
// window stays ordered in, so no visibility change reaches the page. It is
// transparent, takes no mouse input and leaves the window cycle and Mission
// Control. The app has no Dock icon and gives the OS focus to another app.
// The browser keeps reading the values that it set, and its own key window.

namespace remote_cocoa::antidetect {

// Registers a browser that starts off the desktop as an app with no Dock icon.
// Call it before NSApp starts.
REMOTE_COCOA_APP_SHIM_EXPORT void StartWithNoDockIcon();

// Starts the macOS side in the browser process, before the first window.
REMOTE_COCOA_APP_SHIM_EXPORT void InitDesktopPresence();

// Takes `window` off the desktop while the state is off.
REMOTE_COCOA_APP_SHIM_EXPORT void AdoptWindow(NSWindow* window);

// Off the desktop, orders `window` in and makes it the emulated key window,
// and returns true. On the desktop it returns false and does nothing.
bool MakeKeyOffDesktop(NSWindow* window);

// Off the desktop, orders `window` in with no Dock tile in place of a
// minimize, and returns true. On the desktop it returns false.
bool StaysOutOfDock(NSWindow* window);

// True while a move orders `window` in and out to take it out of the Dock. The
// browser keeps it hidden.
bool HoldsVisibility(NSWindow* window);

// True while a fullscreen window that came back gets a new Space: it leaves
// and enters fullscreen once, and the browser must see neither.
bool HoldsFullscreen(NSWindow* window);

// A move can break the fullscreen transition of a hold. Returns true when the
// hold tries again, and false when the browser must handle the failure.
bool RetriesFullscreen(NSWindow* window);

// True when fullscreen of `window` is only a frame: off the desktop, unless
// AppKit made it fullscreen before. No fullscreen Space may appear there. The
// return gives the window its Space.
bool UsesFrameFullscreen(NSWindow* window);

// Gives such a window the frame of its screen, or its windowed frame again.
void SetFillsScreen(NSWindow* window, bool fills);

// True while `window` has the frame of its screen. AppKit must not limit that
// frame to the part of the screen outside the menu bar and the Dock.
bool FillsScreen(NSWindow* window);

// True for a key change of AppKit that the browser must not see: every one
// off the desktop, the late loss of the key window after a return, and the
// loss in a fullscreen hold.
REMOTE_COCOA_APP_SHIM_EXPORT bool IgnoresKeyNotification(
    NSNotification* notification);

// True for a mouse event that a move makes and no person: every enter, leave
// and move of the pointer off the desktop, and after a return until the
// pointer moves or 2 s pass.
REMOTE_COCOA_APP_SHIM_EXPORT bool IgnoresMouseEvent(NSEvent* event);

// Runs `task` when the browser is on the desktop: now, or at the return.
REMOTE_COCOA_APP_SHIM_EXPORT void RunOnDesktop(base::OnceClosure task);

}  // namespace remote_cocoa::antidetect

#endif  // COMPONENTS_REMOTE_COCOA_APP_SHIM_ANTIDETECT_PRESENCE_MAC_H_
