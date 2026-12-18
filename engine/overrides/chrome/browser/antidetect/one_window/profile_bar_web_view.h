#ifndef CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_PROFILE_BAR_WEB_VIEW_H_
#define CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_PROFILE_BAR_WEB_VIEW_H_

#include <string>

#include "base/memory/raw_ptr.h"
#include "content/public/browser/web_contents_delegate.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "ui/base/mojom/window_open_disposition.mojom-shared.h"
#include "ui/views/controls/webview/unhandled_keyboard_event_handler.h"
#include "ui/views/controls/webview/webview.h"

class GURL;
class Profile;

namespace antidetect {

// The web view of the bar and of its bubble (one-window-in-engine spec 2.8,
// 2.10). It opens no window: each window.open goes to the delegate, which
// acts on the engine requests among them. A mouse press reports barInput.
class ProfileBarWebView : public views::WebView {
  METADATA_HEADER(ProfileBarWebView, views::WebView)

 public:
  class Delegate {
   public:
    virtual void OnWindowOpen(const GURL& target) = 0;

   protected:
    virtual ~Delegate() = default;
  };

  ProfileBarWebView(Profile* bar_profile, Delegate* delegate);
  ProfileBarWebView(const ProfileBarWebView&) = delete;
  ProfileBarWebView& operator=(const ProfileBarWebView&) = delete;
  ~ProfileBarWebView() override;

  // content::WebContentsDelegate:
  bool HandleContextMenu(content::RenderFrameHost& render_frame_host,
                         const content::ContextMenuParams& params) override;
  bool IsWebContentsCreationOverridden(
      content::RenderFrameHost* opener,
      content::SiteInstance* source_site_instance,
      content::mojom::WindowContainerType window_container_type,
      const GURL& opener_url,
      const std::string& frame_name,
      const GURL& target_url) override;
  content::WebContents* CreateCustomWebContents(
      content::RenderFrameHost* opener,
      content::SiteInstance* source_site_instance,
      bool is_new_browsing_instance,
      const GURL& opener_url,
      const std::string& frame_name,
      const GURL& target_url,
      ui::mojom::WindowOpenDisposition disposition,
      const blink::mojom::WindowFeatures& window_features,
      const content::StoragePartitionConfig& partition_config,
      content::SessionStorageNamespaceHandle* session_storage_namespace)
      override;

  // A key the page does not take goes to the window's shortcuts, so a
  // browser shortcut works with the focus in the bar.
  bool HandleKeyboardEvent(content::WebContents* source,
                           const input::NativeWebKeyboardEvent& event) override;

  // content::WebContentsObserver:
  void DidGetUserInteraction(const blink::WebInputEvent& event) override;

 private:
  raw_ptr<Delegate> delegate_;
  views::UnhandledKeyboardEventHandler unhandled_keyboard_event_handler_;
};

}  // namespace antidetect

#endif  // CHROME_BROWSER_ANTIDETECT_ONE_WINDOW_PROFILE_BAR_WEB_VIEW_H_
