#include "chrome/browser/antidetect/automation/extension_surfaces.h"

#include <algorithm>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/no_destructor.h"
#include "base/scoped_observation.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/timer/timer.h"
#include "chrome/browser/antidetect/automation/page_recorder.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "chrome/browser/extensions/extension_view_host.h"
#include "chrome/browser/extensions/window_controller.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "components/sessions/core/session_id.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_user_data.h"
#include "extensions/browser/extension_host.h"
#include "extensions/browser/extension_host_registry.h"
#include "extensions/common/constants.h"
#include "extensions/common/mojom/view_type.mojom.h"

namespace antidetect {

namespace {

constexpr char kPopupPrefix[] = "popup-";
constexpr char kPanelPrefix[] = "panel-";
constexpr base::TimeDelta kViewPoll = base::Milliseconds(50);

// The key, the kind and the keep-open mark of one popup or panel.
class ExtensionViewKey
    : public content::WebContentsUserData<ExtensionViewKey> {
 public:
  ~ExtensionViewKey() override = default;

  int32_t key() const { return key_; }
  SurfaceKind kind() const { return kind_; }
  bool keep_open() const { return keep_open_; }
  void set_keep_open() { keep_open_ = true; }

 private:
  friend class content::WebContentsUserData<ExtensionViewKey>;
  ExtensionViewKey(content::WebContents* contents, SurfaceKind kind)
      : content::WebContentsUserData<ExtensionViewKey>(*contents),
        key_(SessionID::NewUnique().id()),
        kind_(kind) {}

  const int32_t key_;
  const SurfaceKind kind_;
  bool keep_open_ = false;

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

WEB_CONTENTS_USER_DATA_KEY_IMPL(ExtensionViewKey);

bool KindOfHost(const extensions::ExtensionHost* host, SurfaceKind* kind) {
  switch (host->extension_host_type()) {
    case extensions::mojom::ViewType::kExtensionPopup:
      *kind = SurfaceKind::kExtensionPopup;
      return true;
    case extensions::mojom::ViewType::kExtensionSidePanel:
      *kind = SurfaceKind::kSidePanel;
      return true;
    default:
      return false;
  }
}

// The key first, then the recorders: TabLifetime reads the key when it
// attaches.
void EnsureKey(content::WebContents* contents, SurfaceKind kind) {
  if (ExtensionViewKey::FromWebContents(contents)) {
    return;
  }
  ExtensionViewKey::CreateForWebContents(contents, kind);
  AttachAutomationRecorder(contents);
}

// The window of a popup is the window of its toolbar. ExtensionViewHost is
// the only host class of the popup and side panel view types.
BrowserWindowInterface* WindowOfHost(extensions::ExtensionHost* host) {
  extensions::WindowController* controller =
      static_cast<extensions::ExtensionViewHost*>(host)
          ->GetExtensionWindowController();
  return controller ? controller->GetBrowserWindowInterface() : nullptr;
}

class ExtensionViewWatch : public extensions::ExtensionHostRegistry::Observer {
 public:
  void Watch(Profile* profile) {
    if (!observation_.IsObserving()) {
      observation_.Observe(extensions::ExtensionHostRegistry::Get(profile));
    }
  }

  // extensions::ExtensionHostRegistry::Observer:
  void OnExtensionHostRenderProcessReady(
      content::BrowserContext* browser_context,
      extensions::ExtensionHost* host) override {
    SurfaceKind kind;
    if (KindOfHost(host, &kind) && host->host_contents()) {
      EnsureKey(host->host_contents(), kind);
    }
  }
  void OnExtensionHostRegistryShutdown(
      extensions::ExtensionHostRegistry* registry) override {
    observation_.Reset();
  }

 private:
  base::ScopedObservation<extensions::ExtensionHostRegistry,
                          extensions::ExtensionHostRegistry::Observer>
      observation_{this};
};

// A side panel commits before the browser lays it out, and a click on a
// view of 0 x 0 hits nothing (measured on the CI engine, 2026-12-14). A
// headless browser never lays out a side panel.
bool HasSize(content::WebContents* contents) {
  content::RenderWidgetHostView* view = contents->GetRenderWidgetHostView();
  return view && !view->GetViewBounds().IsEmpty();
}

// One WaitForExtensionView call. It deletes itself after `done` runs.
class ExtensionViewWaiter {
 public:
  ExtensionViewWaiter(std::string window_id,
                      SurfaceKind kind,
                      std::string extension_id,
                      base::TimeDelta deadline,
                      ExtensionViewCallback done)
      : window_id_(std::move(window_id)),
        kind_(kind),
        extension_id_(std::move(extension_id)),
        done_(std::move(done)) {
    // Unretained: both timers belong to this object.
    deadline_.Start(FROM_HERE, deadline,
                    base::BindOnce(&ExtensionViewWaiter::Finish,
                                   base::Unretained(this), nullptr));
  }

  void Poll() {
    BrowserWindowInterface* window = FindWindow(window_id_);
    if (!window) {
      Finish(nullptr);
      return;
    }
    content::WebContents* found = nullptr;
    ForEachExtensionView(window, [&](const ExtensionView& view) {
      if (!found && view.kind == kind_ &&
          view.extension_id == extension_id_ &&
          view.contents->GetLastCommittedURL().SchemeIs(
              extensions::kExtensionScheme) &&
          HasSize(view.contents)) {
        found = view.contents;
      }
    });
    if (found) {
      Finish(found);
      return;
    }
    poll_.Start(FROM_HERE, kViewPoll,
                base::BindOnce(&ExtensionViewWaiter::Poll,
                               base::Unretained(this)));
  }

 private:
  void Finish(content::WebContents* contents) {
    std::move(done_).Run(contents);
    delete this;
  }

  const std::string window_id_;
  const SurfaceKind kind_;
  const std::string extension_id_;
  ExtensionViewCallback done_;
  base::OneShotTimer poll_;
  base::OneShotTimer deadline_;
};

}  // namespace

std::string_view SurfaceKindName(SurfaceKind kind) {
  switch (kind) {
    case SurfaceKind::kTab:
      return "tab";
    case SurfaceKind::kExtensionPage:
      return "extension_page";
    case SurfaceKind::kExtensionWindow:
      return "extension_window";
    case SurfaceKind::kExtensionPopup:
      return "extension_popup";
    case SurfaceKind::kSidePanel:
      return "side_panel";
  }
}

void ForEachExtensionView(BrowserWindowInterface* window,
                          base::FunctionRef<void(const ExtensionView&)> visit) {
  std::vector<ExtensionView> views;
  for (extensions::ExtensionHost* host :
       extensions::ExtensionHostRegistry::Get(window->GetProfile())
           ->extension_hosts()) {
    SurfaceKind kind;
    content::WebContents* contents = host->host_contents();
    if (!KindOfHost(host, &kind) || !contents ||
        WindowOfHost(host) != window) {
      continue;
    }
    EnsureKey(contents, kind);
    views.push_back({window, kind, contents, host->extension_id()});
  }
  std::sort(views.begin(), views.end(),
            [](const ExtensionView& a, const ExtensionView& b) {
              return a.kind != b.kind
                         ? a.kind < b.kind
                         : ExtensionViewKeyOf(a.contents) <
                               ExtensionViewKeyOf(b.contents);
            });
  for (const ExtensionView& view : views) {
    visit(view);
  }
}

int32_t ExtensionViewKeyOf(const content::WebContents* contents) {
  const ExtensionViewKey* key = ExtensionViewKey::FromWebContents(contents);
  return key ? key->key() : -1;
}

std::string ExtensionViewIdOf(const content::WebContents* contents) {
  const ExtensionViewKey* key = ExtensionViewKey::FromWebContents(contents);
  if (!key) {
    return std::string();
  }
  return base::StrCat(
      {key->kind() == SurfaceKind::kExtensionPopup ? kPopupPrefix
                                                   : kPanelPrefix,
       base::NumberToString(key->key())});
}

bool IsExtensionViewId(std::string_view id) {
  return base::StartsWith(id, kPopupPrefix) ||
         base::StartsWith(id, kPanelPrefix);
}

content::WebContents* FindExtensionView(std::string_view id) {
  content::WebContents* found = nullptr;
  ForEachWindow([&](BrowserWindowInterface* window) {
    ForEachExtensionView(window, [&](const ExtensionView& view) {
      if (!found && ExtensionViewIdOf(view.contents) == id) {
        found = view.contents;
      }
    });
  });
  return found;
}

void CloseExtensionView(content::WebContents* contents) {
  extensions::ExtensionHost* host =
      extensions::ExtensionHostRegistry::Get(contents->GetBrowserContext())
          ->GetExtensionHostForPrimaryMainFrame(
              contents->GetPrimaryMainFrame());
  if (host) {
    host->Close();
  }
}

void KeepPopupOpen(content::WebContents* contents) {
  if (ExtensionViewKey* key = ExtensionViewKey::FromWebContents(contents)) {
    key->set_keep_open();
  }
}

bool AgentKeepsPopupOpen(content::WebContents* contents) {
  const ExtensionViewKey* key = ExtensionViewKey::FromWebContents(contents);
  return key && key->keep_open();
}

void WatchExtensionViews(Profile* profile) {
  static base::NoDestructor<ExtensionViewWatch> watch;
  watch->Watch(profile);
}

void WaitForExtensionView(std::string window_id,
                          SurfaceKind kind,
                          std::string extension_id,
                          base::TimeDelta deadline,
                          ExtensionViewCallback done) {
  // The waiter deletes itself when it finishes.
  auto* waiter =
      new ExtensionViewWaiter(std::move(window_id), kind,
                              std::move(extension_id), deadline,
                              std::move(done));
  waiter->Poll();
}

}  // namespace antidetect
