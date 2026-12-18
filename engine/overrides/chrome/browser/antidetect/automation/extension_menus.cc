#include "chrome/browser/antidetect/automation/extension_menus.h"

#include <cmath>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <utility>

#include "base/functional/bind.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/utf_string_conversions.h"
#include "base/time/time.h"
#include "base/timer/timer.h"
#include "chrome/browser/antidetect/automation/automation_session.h"
#include "chrome/browser/antidetect/automation/automation_target.h"
#include "chrome/browser/antidetect/automation/extension_automation.h"
#include "chrome/browser/antidetect/automation/gesture_plan.h"
#include "chrome/browser/antidetect/automation/input_replay.h"
#include "chrome/browser/antidetect/automation/input_start.h"
#include "chrome/browser/antidetect/automation/tab_driver.h"
#include "chrome/browser/antidetect/automation/tab_target.h"
#include "chrome/browser/extensions/context_menu_helpers.h"
#include "chrome/browser/extensions/context_menu_matcher.h"
#include "chrome/browser/extensions/menu_manager.h"
#include "components/renderer_context_menu/render_view_context_menu_base.h"
#include "content/public/browser/context_menu_params.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_contents_user_data.h"
#include "ui/base/accelerators/accelerator.h"
#include "ui/events/event_constants.h"
#include "ui/gfx/geometry/point_f.h"
#include "ui/gfx/geometry/size_f.h"
#include "ui/menus/simple_menu_model.h"
#include "url/gurl.h"

namespace antidetect {

namespace {

// The renderer sends the menu after the mouse down (mouse up on Windows),
// so it can come after the replay ends.
constexpr base::TimeDelta kMenuWait = base::Seconds(2);
// A catch that no finished replay waits on, as after a failed replay, ends.
constexpr base::TimeDelta kCatchLife = base::Seconds(10);

// Holds the menu of the agent's right click in one tab until the call reads
// it. It removes itself from the tab when it hands the menu over or ends.
class MenuCatch : public content::WebContentsUserData<MenuCatch> {
 public:
  using Then =
      base::OnceCallback<void(std::unique_ptr<RenderViewContextMenuBase>)>;

  ~MenuCatch() override = default;

  bool has_menu() const { return !!menu_; }
  bool waiting() const { return !then_.is_null(); }

  void Take(std::unique_ptr<RenderViewContextMenuBase> menu) {
    menu_ = std::move(menu);
    if (then_) {
      End();
    }
  }

  // Runs `then` with the menu, or with null after kMenuWait.
  void Wait(Then then) {
    then_ = std::move(then);
    if (menu_) {
      End();
      return;
    }
    // Unretained: the timer belongs to this object.
    life_.Start(FROM_HERE, kMenuWait,
                base::BindOnce(&MenuCatch::End, base::Unretained(this)));
  }

 private:
  friend class content::WebContentsUserData<MenuCatch>;

  explicit MenuCatch(content::WebContents* contents)
      : content::WebContentsUserData<MenuCatch>(*contents) {
    life_.Start(FROM_HERE, kCatchLife,
                base::BindOnce(&MenuCatch::End, base::Unretained(this)));
  }

  void End() {
    // Removing the user data deletes this, so the members move out first.
    Then then = std::move(then_);
    std::unique_ptr<RenderViewContextMenuBase> menu = std::move(menu_);
    GetWebContents().RemoveUserData(UserDataKey());
    if (then) {
      std::move(then).Run(std::move(menu));
    }
  }

  std::unique_ptr<RenderViewContextMenuBase> menu_;
  Then then_;
  base::OneShotTimer life_;

  WEB_CONTENTS_USER_DATA_KEY_DECL();
};

WEB_CONTENTS_USER_DATA_KEY_IMPL(MenuCatch);

struct MenuQuery {
  gfx::PointF point;
  std::optional<std::string> frame_id;
  bool run = false;
  std::string extension_id;
  std::string item_id;
};

// The delegate of the model that the matcher fills. The call reads the model
// and runs items through the matcher, so no command reaches it.
class MatcherDelegate : public ui::SimpleMenuModel::Delegate {
 public:
  void ExecuteCommand(int command_id, int event_flags) override {}
  bool GetAcceleratorForCommandId(int command_id,
                                  ui::Accelerator* accelerator) const override {
    return false;
  }
};

std::string_view ItemTypeName(extensions::MenuItem::Type type) {
  switch (type) {
    case extensions::MenuItem::NORMAL:
      return "normal";
    case extensions::MenuItem::CHECKBOX:
      return "checkbox";
    case extensions::MenuItem::RADIO:
      return "radio";
    case extensions::MenuItem::SEPARATOR:
      return "separator";
  }
}

std::string PointText(const gfx::PointF& point) {
  return base::NumberToString(point.x()) + "," +
         base::NumberToString(point.y());
}

// Lists the extension items of the menu, or runs the one of the query, as
// RenderViewContextMenu does with the same matcher and filter.
void AnswerFromMenu(const MenuQuery& query,
                    content::WebContents* contents,
                    content::RenderFrameHost* frame,
                    const content::ContextMenuParams& params,
                    AutomationResponder& responder) {
  content::BrowserContext* context = contents->GetBrowserContext();
  MatcherDelegate delegate;
  ui::SimpleMenuModel model(&delegate);
  extensions::ContextMenuMatcher matcher(
      context, &delegate, &model,
      base::BindRepeating(
          extensions::context_menu_helpers::MenuItemMatchesParams, params));
  extensions::context_menu_helpers::PopulateExtensionItems(context, params,
                                                           matcher);
  extensions::MenuManager* manager = extensions::MenuManager::Get(context);
  base::ListValue items;
  const std::map<int, extensions::MenuItem::Id> item_ids =
      matcher.extension_item_map();
  for (const auto& [command_id, id] : item_ids) {
    const extensions::MenuItem* item = manager->GetItemById(id);
    if (!item || !matcher.IsCommandIdVisible(command_id)) {
      continue;
    }
    const std::string item_id =
        extensions::context_menu_helpers::GetIDString(id);
    const bool enabled = matcher.IsCommandIdEnabled(command_id);
    if (!query.run) {
      const extensions::MenuItem::Id* parent = item->parent_id();
      items.Append(
          base::DictValue()
              .Set("extensionId", id.extension_key.extension_id)
              .Set("id", item_id)
              .Set("parentId",
                   parent ? base::Value(
                                extensions::context_menu_helpers::GetIDString(
                                    *parent))
                          : base::Value())
              .Set("title",
                   item->TitleWithReplacement(
                       params.selection_text,
                       extensions::ContextMenuMatcher::
                           kMaxExtensionItemTitleLength))
              .Set("type", ItemTypeName(item->type()))
              .Set("checked", item->checked())
              .Set("enabled", enabled));
      continue;
    }
    if (id.extension_key.extension_id != query.extension_id ||
        item_id != query.item_id) {
      continue;
    }
    if (!enabled || item->type() == extensions::MenuItem::SEPARATOR) {
      responder.Fail(kItemDisabled, "item " + item_id + " of " +
                                        query.extension_id + " is disabled");
      return;
    }
    matcher.ExecuteCommand(command_id, contents, frame, params);
    responder.Reply(base::Value(base::DictValue().Set("ran", true)));
    return;
  }
  if (query.run) {
    responder.Fail(kUnknownMenuItem, "the menu at " + PointText(query.point) +
                                         " has no item " + query.item_id +
                                         " of " + query.extension_id);
    return;
  }
  responder.Reply(
      base::Value(base::DictValue().Set("items", std::move(items))));
}

void OnMenu(MenuQuery query,
            AutomationResponder responder,
            std::unique_ptr<RenderViewContextMenuBase> menu) {
  if (!menu) {
    responder.Fail(kNoMenu, "no context menu reached the browser in 2 s "
                            "after the right click at " +
                                PointText(query.point) +
                                ": the page may cancel its contextmenu event");
    return;
  }
  content::WebContents* contents = menu->GetWebContents();
  content::RenderFrameHost* frame = menu->GetRenderFrameHost();
  const std::string landed =
      frame ? FrameIdOf(frame->GetFrameTreeNodeId()) : std::string();
  if (!frame) {
    responder.Fail(kNoMenu, "the frame of the menu at " +
                                PointText(query.point) + " went away");
  } else if (query.frame_id && *query.frame_id != landed) {
    responder.Fail(kNoMenu, "the right click at " + PointText(query.point) +
                                " opened the menu of frame " + landed +
                                ", not of " + *query.frame_id);
  } else {
    AnswerFromMenu(query, contents, frame, menu->params(), responder);
  }
  // The menu never showed: the page learns that it closed, as after a
  // person dismissed it.
  contents->NotifyContextMenuClosed(GURL());
}

void AfterRightClick(MenuQuery query,
                     content::WebContents* tab,
                     AutomationResponder responder) {
  MenuCatch* menu_catch = MenuCatch::FromWebContents(tab);
  if (!menu_catch) {
    responder.Fail(kNoMenu, "no context menu opened at " +
                                PointText(query.point));
    return;
  }
  menu_catch->Wait(
      base::BindOnce(&OnMenu, std::move(query), std::move(responder)));
}

// False after it failed the responder with invalid_params.
bool ReadQuery(const base::DictValue& params,
               bool run,
               MenuQuery* query,
               AutomationResponder& responder) {
  const std::optional<double> x = params.FindDouble("x");
  const std::optional<double> y = params.FindDouble("y");
  const base::Value* frame_id = params.Find("frameId");
  if (!x || !y || !std::isfinite(*x) || !std::isfinite(*y) ||
      (frame_id && !frame_id->is_string())) {
    responder.Fail(kInvalidParams,
                   "x and y are numbers of viewport CSS pixels, and frameId "
                   "is a frame id string");
    return false;
  }
  query->point = gfx::PointF(*x, *y);
  if (frame_id) {
    query->frame_id = frame_id->GetString();
  }
  query->run = run;
  if (!run) {
    return true;
  }
  const std::string* extension = params.FindString("extension");
  const std::string* item = params.FindString("item");
  if (!extension || extension->empty() || !item || item->empty()) {
    responder.Fail(kInvalidParams,
                   "runExtensionMenuItem needs an extension and an item id");
    return false;
  }
  query->extension_id = *extension;
  query->item_id = *item;
  return true;
}

}  // namespace

bool TakeAgentContextMenu(std::unique_ptr<RenderViewContextMenuBase>& menu) {
  content::WebContents* contents = menu ? menu->GetWebContents() : nullptr;
  MenuCatch* menu_catch =
      contents ? MenuCatch::FromWebContents(contents) : nullptr;
  if (!menu_catch || menu_catch->has_menu()) {
    return false;
  }
  menu_catch->Take(std::move(menu));
  return true;
}

void ExtensionMenuCall(const base::DictValue& params,
                       AutomationResponder responder,
                       bool run) {
  if (!RequireExtensionAutomation(responder)) {
    return;
  }
  MenuQuery query;
  if (!ReadQuery(params, run, &query, responder)) {
    return;
  }
  AutomationSession* session = nullptr;
  TabDriver* driver = nullptr;
  content::WebContents* tab = nullptr;
  if (!InputTarget(params, responder, &session, &driver, &tab)) {
    return;
  }
  if (query.frame_id && !FindFrame(tab, *query.frame_id)) {
    responder.Fail(kNoSuchFrame, "no frame " + *query.frame_id + " in " +
                                     TabIdOf(tab));
    return;
  }
  const gfx::SizeF viewport = ViewportCss(tab);
  if (query.point.x() < 0 || query.point.y() < 0 ||
      query.point.x() >= viewport.width() ||
      query.point.y() >= viewport.height()) {
    responder.Fail(kNoMenu, "no context menu opens at " +
                                PointText(query.point) +
                                ", outside the viewport of " + TabIdOf(tab));
    return;
  }
  if (MenuCatch* old = MenuCatch::FromWebContents(tab)) {
    if (old->waiting()) {
      responder.Fail(kGestureInProgress,
                     "another menu call waits for its menu in " +
                         TabIdOf(tab));
      return;
    }
    tab->RemoveUserData(MenuCatch::UserDataKey());
  }
  GesturePlan plan(tab, driver, /*human=*/false);
  if (!plan.AddPointer("click", ui::EF_RIGHT_MOUSE_BUTTON,
                       {{query.point, base::TimeDelta()}},
                       /*touch=*/false)) {
    responder.Fail(plan.failure_code() ? plan.failure_code() : kInvalidParams,
                   plan.failure_message());
    return;
  }
  MenuCatch::CreateForWebContents(tab);
  // A right click sent right after a load reached no page in 6 of 20 runs on
  // the CI engine (2026-12-14); a presented frame first makes it land.
  driver->awaiting_shown = true;
  std::unique_ptr<InputReplay> replay = plan.Take();
  replay->SetFinish(base::BindOnce(&AfterRightClick, std::move(query)));
  StartReplay(std::move(replay), driver, tab, std::move(responder));
}

}  // namespace antidetect
