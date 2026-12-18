#import "components/remote_cocoa/app_shim/antidetect_presence_mac.h"

#include <ApplicationServices/ApplicationServices.h>
#import <objc/runtime.h>
#include <unistd.h>

#include <utility>
#include <vector>

#include "base/apple/bridging.h"
#import "base/apple/foundation_util.h"
#import "base/apple/scoped_cftyperef.h"
#import "base/apple/scoped_objc_class_swizzler.h"
#include "base/callback_list.h"
#include "base/functional/bind.h"
#include "base/functional/callback.h"
#include "base/location.h"
#include "base/no_destructor.h"
#include "base/task/single_thread_task_runner.h"
#include "base/time/time.h"
#import "components/remote_cocoa/app_shim/native_widget_mac_nswindow.h"
#import "components/remote_cocoa/app_shim/window_occlusion_checker_mac.h"
#include "ui/base/antidetect/desktop_presence.h"

// The values that the browser set on a window while the window is off.
@interface AntidetectOffDesktopClaim : NSObject
@property(nonatomic) CGFloat alphaValue;
@property(nonatomic) BOOL ignoresMouseEvents;
@property(nonatomic) NSWindowCollectionBehavior collectionBehavior;
@property(nonatomic) NSWindowAnimationBehavior animationBehavior;
// The Dock held the window when the browser left the desktop.
@property(nonatomic) BOOL wasMinimized;
// The frame before SetFillsScreen, empty without one.
@property(nonatomic) NSRect windowedFrame;
@end

@implementation AntidetectOffDesktopClaim
@synthesize alphaValue = _alphaValue;
@synthesize ignoresMouseEvents = _ignoresMouseEvents;
@synthesize collectionBehavior = _collectionBehavior;
@synthesize animationBehavior = _animationBehavior;
@synthesize wasMinimized = _wasMinimized;
@synthesize windowedFrame = _windowedFrame;
@end

// A fullscreen window loses its Space when the app leaves the Dock. The hold
// lasts until the window has a new one.
@interface AntidetectFullscreenHold : NSObject
@property(nonatomic) BOOL spaceLost;
@property(nonatomic) BOOL inTransition;
@property(nonatomic) int failures;
// The window lost the key state in the hold, and the browser does not know.
@property(nonatomic) BOOL lostKey;
@end

@implementation AntidetectFullscreenHold
@synthesize spaceLost = _spaceLost;
@synthesize inTransition = _inTransition;
@synthesize failures = _failures;
@synthesize lostKey = _lostKey;
@end

// Gives the order call of every NSWindow to the presence first, so a window
// that AppKit or another component orders in while off starts off.
@interface AntidetectWindowOrderDonor : NSWindow
@end

namespace remote_cocoa::antidetect {

namespace {

// The addresses are the keys of the associated claim and fullscreen hold.
const char kClaimKey = 0;
const char kHoldKey = 0;
// Marks a key notification that the emulation posts.
NSString* const kEmulatedKey = @"AntidetectEmulatedKey";
// The longest wait for AppKit to make a window key and to place the pointer
// after a return.
constexpr base::TimeDelta kSettleTime = base::Seconds(2);
constexpr int kMaxFullscreenFailures = 5;

struct Presence {
  // The window that the browser treats as key while off, and after a return
  // until AppKit makes a window key.
  NSWindow* __weak key = nil;
  bool settling = false;
  uint64_t settle_round = 0;
  NSHashTable<NSWindow*>* __strong windows = nil;
  // The window that leaves the Dock now.
  NSWindow* __weak leaving_dock = nil;
  NSHashTable<NSMenu*>* __strong menus = nil;
  id<NSObject> __strong activity = nil;
  // The pointer at the last return, and the end of the crossing filter.
  NSPoint pointer_at_return = NSZeroPoint;
  base::TimeTicks crossings_end;
  std::vector<base::OnceClosure> on_desktop;
  base::CallbackListSubscription subscription;
};

Presence& Get() {
  static base::NoDestructor<Presence> presence;
  return *presence;
}

AntidetectOffDesktopClaim* ClaimOf(NSWindow* window) {
  return objc_getAssociatedObject(window, &kClaimKey);
}

AntidetectFullscreenHold* HoldOf(NSWindow* window) {
  return objc_getAssociatedObject(window, &kHoldKey);
}

void SetHold(NSWindow* window, AntidetectFullscreenHold* hold) {
  objc_setAssociatedObject(window, &kHoldKey, hold,
                           OBJC_ASSOCIATION_RETAIN_NONATOMIC);
}

// The key state that the browser reads: `real` on the desktop, the emulated
// key window off the desktop.
bool IsWindowKey(NSWindow* window, bool real) {
  return ui::antidetect::IsOffDesktop() ? window == Get().key : real;
}

base::apple::ScopedObjCClassSwizzler& OrderSwizzler() {
  static base::NoDestructor<base::apple::ScopedObjCClassSwizzler> swizzler(
      [NSWindow class], [AntidetectWindowOrderDonor class],
      @selector(orderWindow:relativeTo:));
  return *swizzler;
}

void Post(NSString* name, NSWindow* window) {
  [NSNotificationCenter.defaultCenter postNotificationName:name
                                                    object:window
                                                  userInfo:@{
                                                    kEmulatedKey : @YES
                                                  }];
}

void SetKey(NSWindow* window) {
  NSWindow* old = Get().key;
  if (old == window) {
    return;
  }
  Get().key = window;
  if (old) {
    Post(NSWindowDidResignKeyNotification, old);
  }
  if (window) {
    // A window that takes the key is in front of its own windows.
    NSWindow* root = window;
    while (root.parentWindow) {
      root = root.parentWindow;
    }
    [root setOccluded:NO];
    Post(NSWindowDidBecomeKeyNotification, window);
  }
}

bool IsBrowserWindow(NSWindow* window) {
  return [window isKindOfClass:[NativeWidgetMacNSWindow class]] &&
         window.visible && window.canBecomeKeyWindow;
}

// The window that AppKit makes key when `leaving` stops being key.
NSWindow* NextKeyWindow(NSWindow* leaving) {
  NSWindow* parent = leaving.parentWindow;
  if (parent && IsBrowserWindow(parent)) {
    return parent;
  }
  for (NSWindow* window in NSApp.orderedWindows) {
    if (window != leaving && IsBrowserWindow(window)) {
      return window;
    }
  }
  return nil;
}

void LeaveKey(NSWindow* window) {
  if (ui::antidetect::IsOffDesktop() && Get().key == window) {
    SetKey(NextKeyWindow(window));
  }
}

// A window off the desktop is in every Space, so no Space switch reaches it,
// and it is in no window cycle and no Mission Control.
constexpr NSWindowCollectionBehavior kOffBehavior =
    NSWindowCollectionBehaviorCanJoinAllSpaces |
    NSWindowCollectionBehaviorTransient |
    NSWindowCollectionBehaviorIgnoresCycle |
    NSWindowCollectionBehaviorFullScreenAuxiliary;

void PutBack(NSWindow* window) {
  AntidetectOffDesktopClaim* claim = ClaimOf(window);
  if (!claim) {
    return;
  }
  objc_setAssociatedObject(window, &kClaimKey, nil,
                           OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  if (!(window.styleMask & NSWindowStyleMaskFullScreen)) {
    window.collectionBehavior = claim.collectionBehavior;
  }
  window.animationBehavior = claim.animationBehavior;
  window.ignoresMouseEvents = claim.ignoresMouseEvents;
  window.alphaValue = claim.alphaValue;
}

// The Dock gives up the tile of a window only when the window orders in.
void LeaveDock(NSWindow* window) {
  ClaimOf(window).wasMinimized = YES;
  Get().leaving_dock = window;
  [window orderWindow:NSWindowAbove relativeTo:0];
  [window orderOut:nil];
  Get().leaving_dock = nil;
}

void RestoreWindowedFrame(NSWindow* window) {
  if (FillsScreen(window)) {
    AntidetectOffDesktopClaim* claim = ClaimOf(window);
    [window setFrame:claim.windowedFrame display:YES];
    claim.windowedFrame = NSZeroRect;
  }
}

// The content view keeps its fullscreen size in a hold. After the hold any new
// size makes it take the size of the window.
void EndHold(NSWindow* window) {
  const bool lost_key = HoldOf(window).lostKey;
  SetHold(window, nil);
  [window.contentView setFrameSize:NSZeroSize];
  if (lost_key && !window.keyWindow) {
    Post(NSWindowDidResignKeyNotification, window);
  }
}

// Runs after the return and after each fullscreen transition of `window`.
void RejoinFullscreen(NSWindow* window) {
  AntidetectFullscreenHold* hold = HoldOf(window);
  if (!hold || hold.inTransition || ui::antidetect::IsOffDesktop()) {
    return;
  }
  const bool fullscreen = window.styleMask & NSWindowStyleMaskFullScreen;
  if (fullscreen && !hold.spaceLost) {
    EndHold(window);
    return;
  }
  if (!fullscreen) {
    hold.spaceLost = NO;
    RestoreWindowedFrame(window);
    PutBack(window);
    [Get().windows removeObject:window];
  }
  hold.inTransition = YES;
  [window toggleFullScreen:nil];
}

void OnFullscreenTransition(NSWindow* window) {
  AntidetectFullscreenHold* hold = HoldOf(window);
  if (hold) {
    hold.inTransition = NO;
    NSWindow* __weak weak_window = window;
    base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, base::BindOnce(^{
          if (weak_window) {
            RejoinFullscreen(weak_window);
          }
        }));
  }
}

// The app that owns the front window of another app, else the Finder.
NSRunningApplication* NextApp() {
  base::apple::ScopedCFTypeRef<CFArrayRef> list(CGWindowListCopyWindowInfo(
      kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements,
      kCGNullWindowID));
  NSArray* windows = base::apple::CFToNSPtrCast(list.get());
  for (NSDictionary* info in windows) {
    NSNumber* layer = info[base::apple::CFToNSPtrCast(kCGWindowLayer)];
    NSNumber* pid = info[base::apple::CFToNSPtrCast(kCGWindowOwnerPID)];
    NSNumber* alpha = info[base::apple::CFToNSPtrCast(kCGWindowAlpha)];
    if (layer.intValue != 0 || pid.intValue == getpid() ||
        alpha.doubleValue <= 0) {
      continue;
    }
    NSRunningApplication* app = [NSRunningApplication
        runningApplicationWithProcessIdentifier:pid.intValue];
    if (app.activationPolicy == NSApplicationActivationPolicyRegular) {
      return app;
    }
  }
  return [NSRunningApplication
             runningApplicationsWithBundleIdentifier:@"com.apple.finder"]
      .firstObject;
}

void YieldActivation() {
  if (!NSApp.active) {
    return;
  }
  NSRunningApplication* next = NextApp();
  if (@available(macOS 14, *)) {
    if (next) {
      [NSApp yieldActivationToApplication:next];
      [next activateFromApplication:NSRunningApplication.currentApplication
                            options:0];
    }
  } else {
    [next activateWithOptions:0];
  }
  [NSApp deactivate];
}

void TakeAllOff() {
  Presence& presence = Get();
  NSWindow* real_key = NSApp.keyWindow;
  if (real_key || !presence.settling) {
    presence.key = real_key;
  }
  presence.settling = false;
  for (NSWindow* window in NSApp.windows) {
    AdoptWindow(window);
    if (window.miniaturized) {
      LeaveDock(window);
    }
    HoldOf(window).spaceLost = YES;
  }
  for (NSMenu* menu in presence.menus.allObjects) {
    [menu cancelTrackingWithoutAnimation];
  }
  [NSApp setActivationPolicy:NSApplicationActivationPolicyAccessory];
  // A hidden app with no visible window would nap, and its timers with it.
  if (!presence.activity) {
    presence.activity = [NSProcessInfo.processInfo
        beginActivityWithOptions:NSActivityUserInitiatedAllowingIdleSystemSleep
                          reason:@"Background work"];
  }
  YieldActivation();
}

void EndSettling(uint64_t round) {
  Presence& presence = Get();
  if (presence.settle_round == round && !ui::antidetect::IsOffDesktop()) {
    presence.settling = false;
    presence.key = nil;
  }
}

// Puts back every window but the fullscreen ones, which it returns: each of
// them takes a hold. Adds the windows that left the Dock to `roots`.
NSArray<NSWindow*>* PutAllBack(NSMutableArray<NSWindow*>* roots) {
  NSMutableArray<NSWindow*>* fullscreen = [NSMutableArray array];
  for (NSWindow* window in Get().windows.allObjects) {
    if (ClaimOf(window).wasMinimized && !window.visible) {
      [roots addObject:window];
    }
    if ((window.styleMask & NSWindowStyleMaskFullScreen ||
         FillsScreen(window)) &&
        !HoldOf(window)) {
      AntidetectFullscreenHold* hold = [[AntidetectFullscreenHold alloc] init];
      hold.spaceLost = YES;
      SetHold(window, hold);
    }
    if (HoldOf(window)) {
      [fullscreen addObject:window];
      continue;
    }
    PutBack(window);
    [Get().windows removeObject:window];
  }
  return fullscreen;
}

void BringAllBack() {
  Presence& presence = Get();
  NSWindow* target = presence.key;
  NSMutableArray<NSWindow*>* roots = [NSMutableArray array];
  for (NSWindow* window in NSApp.orderedWindows) {
    if (ClaimOf(window) && !window.parentWindow && window.visible) {
      [roots addObject:window];
    }
  }
  NSArray<NSWindow*>* fullscreen = PutAllBack(roots);
  if (!target && roots.count) {
    target = roots.firstObject;
  }
  presence.pointer_at_return = NSEvent.mouseLocation;
  presence.crossings_end = base::TimeTicks::Now() + kSettleTime;
  [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
  if (presence.activity) {
    [NSProcessInfo.processInfo endActivity:presence.activity];
    presence.activity = nil;
  }
  // The front window stays in front: order the others first.
  for (NSWindow* window in roots.reverseObjectEnumerator) {
    [window orderFrontRegardless];
  }
  presence.settling = target != nil;
  presence.key = target;
  const uint64_t round = ++presence.settle_round;
  [NSApp activateIgnoringOtherApps:YES];
  [target makeKeyAndOrderFront:nil];
  for (NSWindow* window in fullscreen) {
    RejoinFullscreen(window);
  }
  base::SingleThreadTaskRunner::GetCurrentDefault()->PostDelayedTask(
      FROM_HERE, base::BindOnce(&EndSettling, round), kSettleTime);
  std::vector<base::OnceClosure> tasks = std::move(presence.on_desktop);
  for (base::OnceClosure& task : tasks) {
    base::SingleThreadTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE, std::move(task));
  }
}

void OnPresenceChanged(bool off) {
  if (off) {
    TakeAllOff();
  } else {
    BringAllBack();
  }
}

void Observe(NSNotificationName name, void (^block)(NSNotification*)) {
  [NSNotificationCenter.defaultCenter addObserverForName:name
                                                  object:nil
                                                   queue:nil
                                              usingBlock:block];
}

}  // namespace

void StartWithNoDockIcon() {
  if (ui::antidetect::IsOffDesktop()) {
    ProcessSerialNumber process = {0, kCurrentProcess};
    TransformProcessType(&process, kProcessTransformToUIElementApplication);
  }
}

void InitDesktopPresence() {
  Presence& presence = Get();
  if (presence.windows) {
    return;
  }
  presence.windows = [NSHashTable weakObjectsHashTable];
  presence.menus = [NSHashTable weakObjectsHashTable];
  OrderSwizzler();
  Observe(NSMenuDidBeginTrackingNotification, ^(NSNotification* note) {
    [Get().menus addObject:note.object];
  });
  Observe(NSMenuDidEndTrackingNotification, ^(NSNotification* note) {
    [Get().menus removeObject:note.object];
  });
  Observe(NSWindowWillCloseNotification, ^(NSNotification* note) {
    ClaimOf(note.object).wasMinimized = NO;
    LeaveKey(note.object);
  });
  for (NSNotificationName name in @[
         NSWindowDidEnterFullScreenNotification,
         NSWindowDidExitFullScreenNotification
       ]) {
    Observe(name, ^(NSNotification* note) {
      OnFullscreenTransition(note.object);
    });
  }
  Observe(NSWindowDidBecomeKeyNotification, ^(NSNotification* note) {
    if (!note.userInfo[kEmulatedKey] && !ui::antidetect::IsOffDesktop()) {
      Get().settling = false;
      Get().key = nil;
    }
  });
  presence.subscription = ui::antidetect::AddOffDesktopCallback(
      base::BindRepeating(&OnPresenceChanged));
  if (ui::antidetect::IsOffDesktop()) {
    TakeAllOff();
  }
}

void AdoptWindow(NSWindow* window) {
  if (!ui::antidetect::IsOffDesktop() || !window || ClaimOf(window)) {
    return;
  }
  AntidetectOffDesktopClaim* claim = [[AntidetectOffDesktopClaim alloc] init];
  claim.alphaValue = window.alphaValue;
  claim.ignoresMouseEvents = window.ignoresMouseEvents;
  claim.collectionBehavior = window.collectionBehavior;
  claim.animationBehavior = window.animationBehavior;
  window.alphaValue = 0;
  window.ignoresMouseEvents = YES;
  window.animationBehavior = NSWindowAnimationBehaviorNone;
  if (!(window.styleMask & NSWindowStyleMaskFullScreen)) {
    window.collectionBehavior = kOffBehavior;
  }
  objc_setAssociatedObject(window, &kClaimKey, claim,
                           OBJC_ASSOCIATION_RETAIN_NONATOMIC);
  [Get().windows addObject:window];
}

bool MakeKeyOffDesktop(NSWindow* window) {
  if (!ui::antidetect::IsOffDesktop()) {
    return false;
  }
  if (window == Get().leaving_dock) {
    // AppKit makes a window key when the Dock gives it up.
    return true;
  }
  AdoptWindow(window);
  [window orderWindow:NSWindowAbove relativeTo:0];
  if (window.canBecomeKeyWindow) {
    SetKey(window);
  }
  return true;
}

bool StaysOutOfDock(NSWindow* window) {
  if (!ui::antidetect::IsOffDesktop()) {
    return false;
  }
  AdoptWindow(window);
  [window orderWindow:NSWindowAbove relativeTo:0];
  return true;
}

bool HoldsVisibility(NSWindow* window) {
  return window && window == Get().leaving_dock;
}

bool HoldsFullscreen(NSWindow* window) {
  return HoldOf(window) != nil;
}

bool RetriesFullscreen(NSWindow* window) {
  AntidetectFullscreenHold* hold = HoldOf(window);
  if (!hold) {
    return false;
  }
  if (!ui::antidetect::IsOffDesktop() &&
      ++hold.failures > kMaxFullscreenFailures) {
    EndHold(window);
    return false;
  }
  OnFullscreenTransition(window);
  return true;
}

bool UsesFrameFullscreen(NSWindow* window) {
  return ui::antidetect::IsOffDesktop() &&
         !(window.styleMask & NSWindowStyleMaskFullScreen);
}

void SetFillsScreen(NSWindow* window, bool fills) {
  AdoptWindow(window);
  if (fills) {
    ClaimOf(window).windowedFrame = window.frame;
    NSScreen* screen = window.screen ?: NSScreen.mainScreen;
    [window setFrame:screen.frame display:YES];
    return;
  }
  if (HoldOf(window)) {
    EndHold(window);
  }
  RestoreWindowedFrame(window);
}

bool FillsScreen(NSWindow* window) {
  AntidetectOffDesktopClaim* claim = ClaimOf(window);
  return claim && !NSIsEmptyRect(claim.windowedFrame);
}

bool IgnoresKeyNotification(NSNotification* notification) {
  if (notification.userInfo[kEmulatedKey]) {
    return false;
  }
  if (ui::antidetect::IsOffDesktop()) {
    return true;
  }
  if (![notification.name isEqualToString:NSWindowDidResignKeyNotification]) {
    return false;
  }
  if (AntidetectFullscreenHold* hold = HoldOf(notification.object)) {
    hold.lostKey = YES;
    return true;
  }
  const Presence& presence = Get();
  return presence.settling && notification.object == presence.key;
}

bool IgnoresMouseEvent(NSEvent* event) {
  if (event.type != NSEventTypeMouseEntered &&
      event.type != NSEventTypeMouseExited &&
      event.type != NSEventTypeMouseMoved) {
    return false;
  }
  if (ui::antidetect::IsOffDesktop()) {
    return true;
  }
  Presence& presence = Get();
  if (base::TimeTicks::Now() >= presence.crossings_end) {
    return false;
  }
  if (!NSEqualPoints(NSEvent.mouseLocation, presence.pointer_at_return)) {
    presence.crossings_end = base::TimeTicks();
    return false;
  }
  return true;
}

void RunOnDesktop(base::OnceClosure task) {
  if (ui::antidetect::IsOffDesktop()) {
    Get().on_desktop.push_back(std::move(task));
  } else {
    std::move(task).Run();
  }
}

}  // namespace remote_cocoa::antidetect

@implementation AntidetectWindowOrderDonor

- (void)orderWindow:(NSWindowOrderingMode)place relativeTo:(NSInteger)other {
  NSWindow* window = base::apple::ObjCCastStrict<NSWindow>(self);
  if (place != NSWindowOut) {
    remote_cocoa::antidetect::AdoptWindow(window);
  }
  remote_cocoa::antidetect::OrderSwizzler()
      .InvokeOriginal<void, NSWindowOrderingMode, NSInteger>(
          window, @selector(orderWindow:relativeTo:), place, other);
  if (place == NSWindowOut) {
    remote_cocoa::antidetect::LeaveKey(window);
  }
}

@end

// Off the desktop the browser reads the values that it set, its own key
// window, and a window that nothing covers on the active Space.
@implementation NativeWidgetMacNSWindow (AntidetectPresence)

- (CGFloat)alphaValue {
  AntidetectOffDesktopClaim* claim = remote_cocoa::antidetect::ClaimOf(self);
  return claim ? claim.alphaValue : [super alphaValue];
}

- (void)setAlphaValue:(CGFloat)value {
  AntidetectOffDesktopClaim* claim = remote_cocoa::antidetect::ClaimOf(self);
  if (claim) {
    claim.alphaValue = value;
  } else {
    [super setAlphaValue:value];
  }
}

- (BOOL)ignoresMouseEvents {
  AntidetectOffDesktopClaim* claim = remote_cocoa::antidetect::ClaimOf(self);
  return claim ? claim.ignoresMouseEvents : [super ignoresMouseEvents];
}

- (void)setIgnoresMouseEvents:(BOOL)value {
  AntidetectOffDesktopClaim* claim = remote_cocoa::antidetect::ClaimOf(self);
  if (claim) {
    claim.ignoresMouseEvents = value;
  } else {
    [super setIgnoresMouseEvents:value];
  }
}

- (NSWindowCollectionBehavior)collectionBehavior {
  AntidetectOffDesktopClaim* claim = remote_cocoa::antidetect::ClaimOf(self);
  return claim ? claim.collectionBehavior : [super collectionBehavior];
}

- (void)setCollectionBehavior:(NSWindowCollectionBehavior)value {
  AntidetectOffDesktopClaim* claim = remote_cocoa::antidetect::ClaimOf(self);
  if (claim) {
    claim.collectionBehavior = value;
  } else {
    [super setCollectionBehavior:value];
  }
}

- (NSWindowAnimationBehavior)animationBehavior {
  AntidetectOffDesktopClaim* claim = remote_cocoa::antidetect::ClaimOf(self);
  return claim ? claim.animationBehavior : [super animationBehavior];
}

- (void)setAnimationBehavior:(NSWindowAnimationBehavior)value {
  AntidetectOffDesktopClaim* claim = remote_cocoa::antidetect::ClaimOf(self);
  if (claim) {
    claim.animationBehavior = value;
  } else {
    [super setAnimationBehavior:value];
  }
}

- (NSWindowOcclusionState)occlusionState {
  if (remote_cocoa::antidetect::ClaimOf(self)) {
    return self.visible ? NSWindowOcclusionStateVisible : 0;
  }
  return [super occlusionState];
}

- (BOOL)isOnActiveSpace {
  return remote_cocoa::antidetect::ClaimOf(self) ? self.visible
                                                 : [super isOnActiveSpace];
}

- (BOOL)isKeyWindow {
  return remote_cocoa::antidetect::IsWindowKey(self, [super isKeyWindow]);
}

@end
