#include "chrome/browser/antidetect/one_window/profile_bar_web_view.h"

#include "base/values.h"
#include "chrome/browser/antidetect/automation/profile_bar_keys.h"
#include "chrome/browser/profiles/profile.h"
#include "content/public/browser/context_menu_params.h"
#include "third_party/blink/public/common/input/web_input_event.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "url/gurl.h"

namespace antidetect {

ProfileBarWebView::ProfileBarWebView(Profile* bar_profile, Delegate* delegate)
    : views::WebView(bar_profile), delegate_(delegate) {}

ProfileBarWebView::~ProfileBarWebView() = default;

bool ProfileBarWebView::HandleContextMenu(
    content::RenderFrameHost& render_frame_host,
    const content::ContextMenuParams& params) {
  return true;
}

bool ProfileBarWebView::IsWebContentsCreationOverridden(
    content::RenderFrameHost* opener,
    content::SiteInstance* source_site_instance,
    content::mojom::WindowContainerType window_container_type,
    const GURL& opener_url,
    const std::string& frame_name,
    const GURL& target_url) {
  return true;
}

content::WebContents* ProfileBarWebView::CreateCustomWebContents(
    content::RenderFrameHost* opener,
    content::SiteInstance* source_site_instance,
    bool is_new_browsing_instance,
    const GURL& opener_url,
    const std::string& frame_name,
    const GURL& target_url,
    ui::mojom::WindowOpenDisposition disposition,
    const blink::mojom::WindowFeatures& window_features,
    const content::StoragePartitionConfig& partition_config,
    content::SessionStorageNamespaceHandle* session_storage_namespace) {
  delegate_->OnWindowOpen(target_url);
  return nullptr;
}

bool ProfileBarWebView::HandleKeyboardEvent(
    content::WebContents* source,
    const input::NativeWebKeyboardEvent& event) {
  return unhandled_keyboard_event_handler_.HandleKeyboardEvent(
      event, GetFocusManager());
}

void ProfileBarWebView::DidGetUserInteraction(
    const blink::WebInputEvent& event) {
  if (event.GetType() == blink::WebInputEvent::Type::kMouseDown) {
    ProfileBarKeys::Get().Report(base::DictValue().Set("action", "barInput"));
  }
}

BEGIN_METADATA(ProfileBarWebView)
END_METADATA

}  // namespace antidetect
