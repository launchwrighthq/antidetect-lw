#include "chrome/browser/antidetect/automation/frame_layout.h"

#include <algorithm>
#include <map>
#include <utility>

#include "base/barrier_callback.h"
#include "base/functional/bind.h"
#include "base/memory/weak_ptr.h"
#include "chrome/browser/antidetect/automation/automation_target.h"
#include "chrome/common/chrome_isolated_world_ids.h"
#include "content/public/browser/antidetect_automation.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/web_contents.h"

namespace antidetect {

namespace {

// Runs in a parent frame. Entry i describes the owner element of
// window.frames[i], the child order the browser keeps too: its place in
// document order, its content box in the parent viewport, and whether CSS
// shows it. An owner in a closed shadow root is not found (null).
constexpr char16_t kOwnerScript[] = uR"((() => {
  const owners = Array.from(
      document.querySelectorAll('iframe,frame,object,fencedframe'));
  const out = [];
  for (let i = 0; i < window.frames.length; i++) {
    const at = owners.findIndex(el => el.contentWindow === window.frames[i]);
    if (at < 0) { out.push(null); continue; }
    const el = owners[at];
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    const px = name => parseFloat(s[name]) || 0;
    const left = px('borderLeftWidth') + px('paddingLeft');
    const top = px('borderTopWidth') + px('paddingTop');
    const right = px('borderRightWidth') + px('paddingRight');
    const bottom = px('borderBottomWidth') + px('paddingBottom');
    out.push({order: at, x: r.left + left, y: r.top + top,
              width: Math.max(r.width - left - right, 0),
              height: Math.max(r.height - top - bottom, 0),
              visible: el.checkVisibility({opacityProperty: true,
                                           visibilityProperty: true})});
  }
  return out;
})())";

struct OwnerBox {
  double order = 0;
  gfx::RectF box;
  bool visible = false;
};

struct ParentOwners {
  int parent = 0;
  std::vector<std::optional<OwnerBox>> owners;
};

struct FrameNode {
  content::FrameTreeNodeId id;
  std::optional<content::FrameTreeNodeId> parent;
  size_t child_index = 0;
  bool display_none = false;
  std::optional<gfx::RectF> view_box;
};

// The view of an out-of-process frame, relative to the root view, in CSS
// pixels. A child view places itself in screen DIP from its rect in the
// parent view, so the root view origin is the viewport origin. The corner
// transform of TransformPointToRootCoordSpaceF needs viz hit-test data, and
// under new headless it gave a box 87 px above the frame (2026-11-20).
std::optional<gfx::RectF> ViewBox(content::WebContents* tab,
                                  content::RenderFrameHost* frame,
                                  float dip_per_css) {
  content::RenderWidgetHostView* view = frame->GetView();
  content::RenderWidgetHostView* root = tab->GetRenderWidgetHostView();
  if (!view || !root || dip_per_css <= 0) {
    return std::nullopt;
  }
  gfx::RectF bounds(view->GetViewBounds());
  if (bounds.IsEmpty()) {
    return std::nullopt;
  }
  bounds.Offset(-gfx::Vector2dF(root->GetViewBounds().OffsetFromOrigin()));
  return gfx::ScaleRect(bounds, 1 / dip_per_css);
}

std::vector<std::optional<OwnerBox>> ParseOwners(
    const content::AntidetectScriptResult& result) {
  std::vector<std::optional<OwnerBox>> owners;
  if (!result.ok || !result.value.is_list()) {
    return owners;
  }
  for (const base::Value& item : result.value.GetList()) {
    const base::DictValue* dict = item.GetIfDict();
    if (!dict) {
      owners.emplace_back();
      continue;
    }
    OwnerBox owner;
    owner.order = dict->FindDouble("order").value_or(0);
    owner.box = gfx::RectF(dict->FindDouble("x").value_or(0),
                           dict->FindDouble("y").value_or(0),
                           dict->FindDouble("width").value_or(0),
                           dict->FindDouble("height").value_or(0));
    owner.visible = dict->FindBool("visible").value_or(false);
    owners.push_back(owner);
  }
  return owners;
}

const OwnerBox* FindOwner(const std::map<int, ParentOwners>& parents,
                          const FrameNode& node) {
  auto found = parents.find(node.parent->value());
  if (found == parents.end() ||
      node.child_index >= found->second.owners.size() ||
      !found->second.owners[node.child_index]) {
    return nullptr;
  }
  return &*found->second.owners[node.child_index];
}

// Depth first from `id`, each parent's children in document order.
void AppendInOrder(int id,
                   const std::map<int, FrameLayout>& layouts,
                   std::map<int, std::vector<std::pair<double, int>>>& children,
                   std::vector<FrameLayout>& out) {
  out.push_back(layouts.at(id));
  std::vector<std::pair<double, int>>& mine = children[id];
  std::stable_sort(mine.begin(), mine.end(),
                   [](const auto& a, const auto& b) { return a.first < b.first; });
  for (const auto& [order, child] : mine) {
    AppendInOrder(child, layouts, children, out);
  }
}

void Finish(base::WeakPtr<content::WebContents> tab,
            std::vector<FrameNode> nodes,
            base::OnceCallback<void(std::vector<FrameLayout>)> callback,
            std::vector<ParentOwners> results) {
  if (!tab || nodes.empty()) {
    std::move(callback).Run({});
    return;
  }
  std::map<int, ParentOwners> parents;
  for (ParentOwners& result : results) {
    parents[result.parent] = std::move(result);
  }
  const gfx::RectF viewport(ViewportCss(tab.get()));
  std::map<int, FrameLayout> layouts;
  std::map<int, std::vector<std::pair<double, int>>> children;
  for (const FrameNode& node : nodes) {
    FrameLayout layout;
    layout.id = node.id;
    layout.parent = node.parent;
    if (!node.parent) {
      layout.box = viewport;
      layout.visible = true;
      layouts[node.id.value()] = layout;
      continue;
    }
    auto parent = layouts.find(node.parent->value());
    if (parent == layouts.end()) {
      continue;
    }
    const OwnerBox* owner = FindOwner(parents, node);
    if (node.view_box) {
      layout.box = node.view_box;
    } else if (owner && parent->second.box) {
      layout.box = owner->box;
      layout.box->Offset(parent->second.box->OffsetFromOrigin());
    }
    layout.visible = layout.box && layout.box->Intersects(viewport) &&
                     !node.display_none && (!owner || owner->visible) &&
                     parent->second.visible;
    layouts[node.id.value()] = layout;
    // A frame with no owner found goes after the found ones.
    const double order =
        owner ? owner->order : 1e9 + static_cast<double>(node.child_index);
    children[node.parent->value()].emplace_back(order, node.id.value());
  }
  std::vector<FrameLayout> out;
  AppendInOrder(nodes.front().id.value(), layouts, children, out);
  std::move(callback).Run(std::move(out));
}

}  // namespace

void ReadFrameLayouts(
    content::WebContents* tab,
    base::OnceCallback<void(std::vector<FrameLayout>)> callback) {
  content::RenderFrameHost* main = tab->GetPrimaryMainFrame();
  const float dip_per_css =
      content::AntidetectViewportScales(tab).child_view_dip_per_css;
  std::vector<FrameNode> nodes;
  std::map<int, size_t> child_counts;
  std::vector<content::RenderFrameHost*> parents;
  // Breadth first, so a parent comes before its children, and the children
  // of one parent keep the order of window.frames.
  main->ForEachRenderFrameHost([&](content::RenderFrameHost* frame) {
    if (frame->GetMainFrame() != main) {
      return;
    }
    FrameNode node;
    node.id = frame->GetFrameTreeNodeId();
    if (content::RenderFrameHost* parent = frame->GetParent()) {
      node.parent = parent->GetFrameTreeNodeId();
      size_t& count = child_counts[parent->GetFrameTreeNodeId().value()];
      node.child_index = count++;
      if (count == 1 && parent->IsRenderFrameLive()) {
        parents.push_back(parent);
      }
      node.display_none = frame->IsFrameDisplayNone();
      if (frame->IsCrossProcessSubframe()) {
        node.view_box = ViewBox(tab, frame, dip_per_css);
      }
    }
    nodes.push_back(std::move(node));
  });
  auto done = base::BindOnce(&Finish, tab->GetWeakPtr(), std::move(nodes),
                             std::move(callback));
  if (parents.empty()) {
    std::move(done).Run({});
    return;
  }
  auto barrier =
      base::BarrierCallback<ParentOwners>(parents.size(), std::move(done));
  for (content::RenderFrameHost* parent : parents) {
    content::AntidetectRunScript(
        parent, kOwnerScript,
        ISOLATED_WORLD_ID_ANTIDETECT_AUTOMATION,
        base::BindOnce(
            [](base::RepeatingCallback<void(ParentOwners)> barrier, int parent,
               content::AntidetectScriptResult result) {
              barrier.Run(ParentOwners{parent, ParseOwners(result)});
            },
            barrier, parent->GetFrameTreeNodeId().value()));
  }
}

}  // namespace antidetect
