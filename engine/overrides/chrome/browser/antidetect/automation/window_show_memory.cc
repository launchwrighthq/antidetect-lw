#include "chrome/browser/antidetect/automation/window_show_memory.h"

#include <map>

#include "base/memory/raw_ptr.h"
#include "base/no_destructor.h"
#include "base/scoped_multi_source_observation.h"
#include "base/scoped_observation.h"
#include "chrome/browser/ui/browser_window/public/browser_collection_observer.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/browser_window/public/global_browser_collection.h"
#include "ui/base/base_window.h"
#include "ui/views/widget/widget.h"
#include "ui/views/widget/widget_observer.h"

namespace antidetect {

namespace {

views::Widget* WidgetOf(BrowserWindowInterface* browser) {
  ui::BaseWindow* window = browser->GetWindow();
  return window ? views::Widget::GetWidgetForNativeWindow(
                      window->GetNativeWindow())
                : nullptr;
}

const char* StateOf(const views::Widget* widget) {
  if (widget->IsFullscreen()) {
    return "fullscreen";
  }
  return widget->IsMaximized() ? "maximized" : "normal";
}

struct Shown {
  std::string state;
  gfx::Rect restored_bounds;
  // The bounds in the last normal state. A window manager that maximizes a
  // window by itself leaves Chrome no restored bounds.
  gfx::Rect normal_bounds;
};

class WindowShowMemory : public BrowserCollectionObserver,
                         public views::WidgetObserver {
 public:
  static WindowShowMemory& Get() {
    static base::NoDestructor<WindowShowMemory> memory;
    return *memory;
  }

  WindowShowMemory(const WindowShowMemory&) = delete;
  WindowShowMemory& operator=(const WindowShowMemory&) = delete;

  void Watch() {
    if (browsers_.IsObserving()) {
      return;
    }
    browsers_.Observe(GlobalBrowserCollection::GetInstance());
    GlobalBrowserCollection::GetInstance()->ForEach(
        [this](BrowserWindowInterface* browser) {
          Add(browser);
          return true;
        });
  }

  WindowShow ShowOf(BrowserWindowInterface* browser) {
    ui::BaseWindow* window = browser->GetWindow();
    WindowShow show;
    show.minimized = window->IsMinimized();
    views::Widget* widget = Add(browser);
    const auto found = widget ? shown_.find(widget) : shown_.end();
    if (found != shown_.end()) {
      show.state = found->second.state;
      show.restored_bounds = found->second.restored_bounds;
      return show;
    }
    show.state = "normal";
    if (!show.minimized) {
      show.state = window->IsFullscreen()  ? "fullscreen"
                   : window->IsMaximized() ? "maximized"
                                           : "normal";
    }
    show.restored_bounds = window->GetRestoredBounds();
    return show;
  }

 private:
  friend class base::NoDestructor<WindowShowMemory>;

  WindowShowMemory() = default;
  ~WindowShowMemory() override = default;

  views::Widget* Add(BrowserWindowInterface* browser) {
    views::Widget* widget = WidgetOf(browser);
    if (!widget) {
      return nullptr;
    }
    if (!widgets_.IsObservingSource(widget)) {
      widgets_.AddObservation(widget);
    }
    Record(widget);
    return widget;
  }

  void Record(views::Widget* widget) {
    if (widget->IsMinimized()) {
      return;
    }
    Shown& shown = shown_[widget];
    shown.state = StateOf(widget);
    const gfx::Rect bounds = widget->GetWindowBoundsInScreen();
    if (shown.state == "normal") {
      shown.normal_bounds = bounds;
      shown.restored_bounds = bounds;
      return;
    }
    const gfx::Rect restored = widget->GetRestoredBounds();
    shown.restored_bounds = restored != bounds || shown.normal_bounds.IsEmpty()
                                ? restored
                                : shown.normal_bounds;
  }

  // BrowserCollectionObserver:
  void OnBrowserCreated(BrowserWindowInterface* browser) override {
    Add(browser);
  }

  // views::WidgetObserver:
  void OnWidgetShowStateChanged(views::Widget* widget) override {
    Record(widget);
  }
  void OnWidgetBoundsChanged(views::Widget* widget,
                             const gfx::Rect& new_bounds) override {
    Record(widget);
  }
  void OnWidgetDestroying(views::Widget* widget) override {
    shown_.erase(widget);
    widgets_.RemoveObservation(widget);
  }

  base::ScopedObservation<GlobalBrowserCollection, BrowserCollectionObserver>
      browsers_{this};
  base::ScopedMultiSourceObservation<views::Widget, views::WidgetObserver>
      widgets_{this};
  std::map<raw_ptr<views::Widget>, Shown> shown_;
};

}  // namespace

void WatchWindowShows() {
  WindowShowMemory::Get().Watch();
}

WindowShow WindowShowOf(BrowserWindowInterface* browser) {
  return WindowShowMemory::Get().ShowOf(browser);
}

}  // namespace antidetect
