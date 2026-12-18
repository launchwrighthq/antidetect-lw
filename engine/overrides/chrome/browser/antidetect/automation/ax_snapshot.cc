#include "chrome/browser/antidetect/automation/ax_snapshot.h"

#include <memory>
#include <set>
#include <utility>
#include <vector>

#include "base/barrier_callback.h"
#include "base/functional/bind.h"
#include "base/memory/weak_ptr.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/browser/antidetect/automation/frame_layout.h"
#include "content/public/browser/antidetect_automation.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/web_contents.h"
#include "ui/accessibility/ax_enum_util.h"
#include "ui/accessibility/ax_enums.mojom.h"
#include "ui/accessibility/ax_node.h"
#include "ui/accessibility/ax_node_data.h"
#include "ui/accessibility/ax_tree.h"
#include "ui/accessibility/ax_tree_update.h"

namespace antidetect {

namespace {

using ax::mojom::BoolAttribute;
using ax::mojom::CheckedState;
using ax::mojom::Restriction;
using ax::mojom::Role;
using ax::mojom::State;
using ax::mojom::StringAttribute;

struct FrameResult {
  int frame_node_id = 0;
  std::string tree_id;
  std::optional<ui::AXTreeUpdate> update;
};

struct FrameTree {
  int frame_node_id = 0;
  ui::AXNodeID focus_id = ui::kInvalidAXNodeID;
  std::unique_ptr<ui::AXTree> tree;
};

// ARIA role names for the roles an agent acts on. Other roles keep the
// Chromium name.
std::string RoleName(Role role) {
  switch (role) {
    case Role::kRootWebArea:
      return "document";
    case Role::kTextField:
      return "textbox";
    case Role::kSearchBox:
      return "searchbox";
    case Role::kTextFieldWithComboBox:
    case Role::kComboBoxSelect:
      return "combobox";
    case Role::kCheckBox:
      return "checkbox";
    case Role::kRadioButton:
      return "radio";
    case Role::kListBoxOption:
    case Role::kMenuListOption:
      return "option";
    case Role::kStaticText:
      return "text";
    case Role::kGenericContainer:
      return "generic";
    case Role::kListItem:
      return "listitem";
    case Role::kMenuItem:
      return "menuitem";
    case Role::kSpinButton:
      return "spinbutton";
    case Role::kTreeItem:
      return "treeitem";
    case Role::kImage:
      return "img";
    case Role::kPopUpButton:
    case Role::kToggleButton:
    case Role::kDisclosureTriangle:
      return "button";
    default:
      return ui::ToString(role);
  }
}

bool IsEditable(const ui::AXNode* node) {
  return node->HasState(State::kEditable) ||
         node->HasState(State::kRichlyEditable);
}

// The state fields of the snapshot-element-states spec 2.2. A field that does
// not apply is absent. Chromium gives aria-pressed as the checked state of a
// toggle button, and ARIA names that state pressed.
base::DictValue StateJson(const ui::AXNodeData& data) {
  base::DictValue states;
  const CheckedState checked = data.GetCheckedState();
  if (checked != CheckedState::kNone) {
    const char* key = data.role == Role::kToggleButton ? "pressed" : "checked";
    if (checked == CheckedState::kMixed) {
      states.Set(key, "mixed");
    } else {
      states.Set(key, checked == CheckedState::kTrue);
    }
  }
  if (data.GetRestriction() == Restriction::kDisabled) {
    states.Set("disabled", true);
  }
  if (data.HasState(State::kExpanded)) {
    states.Set("expanded", true);
  } else if (data.HasState(State::kCollapsed)) {
    states.Set("expanded", false);
  }
  if (data.HasBoolAttribute(BoolAttribute::kSelected)) {
    states.Set("selected", data.GetBoolAttribute(BoolAttribute::kSelected));
  }
  return states;
}

// An element is a node an agent can act on or read by name. The text inside
// an input is an editable generic node, which only the input itself lists.
bool IsElement(const ui::AXNode* node) {
  if (node->HasState(State::kInvisible)) {
    return false;
  }
  switch (node->GetRole()) {
    case Role::kRootWebArea:
      return false;
    case Role::kGenericContainer:
    case Role::kStaticText:
    case Role::kInlineTextBox:
    case Role::kLineBreak:
    case Role::kNone:
      return node->HasState(State::kFocusable);
    default:
      break;
  }
  if (node->HasState(State::kFocusable) || IsEditable(node)) {
    return true;
  }
  switch (node->GetRole()) {
    case Role::kButton:
    case Role::kLink:
    case Role::kTextField:
    case Role::kSearchBox:
    case Role::kTextFieldWithComboBox:
    case Role::kCheckBox:
    case Role::kRadioButton:
    case Role::kComboBoxSelect:
    case Role::kComboBoxMenuButton:
    case Role::kListBox:
    case Role::kListBoxOption:
    case Role::kMenuItem:
    case Role::kMenuItemCheckBox:
    case Role::kMenuItemRadio:
    case Role::kMenuListOption:
    case Role::kTab:
    case Role::kSwitch:
    case Role::kSlider:
    case Role::kSpinButton:
    case Role::kHeading:
    case Role::kImage:
    case Role::kPopUpButton:
    case Role::kToggleButton:
    case Role::kTreeItem:
    case Role::kDisclosureTriangle:
      return true;
    default:
      return false;
  }
}

base::DictValue BoxJson(const gfx::RectF& box) {
  return base::DictValue()
      .Set("x", box.x())
      .Set("y", box.y())
      .Set("width", box.width())
      .Set("height", box.height());
}

class SnapshotBuilder {
 public:
  SnapshotBuilder(std::vector<FrameTree> frames,
                  float zoom,
                  std::map<int, gfx::PointF> frame_origins)
      : frames_(std::move(frames)),
        zoom_(zoom > 0 ? zoom : 1),
        frame_origins_(std::move(frame_origins)) {
    for (size_t i = 0; i < frames_.size(); ++i) {
      tree_index_[frames_[i].tree->data().tree_id.ToString()] = i;
    }
  }

  PageSnapshot Build(size_t main, int focused_frame_node_id) {
    PageSnapshot out;
    const ui::AXNode* root = frames_[main].tree->root();
    visited_.insert(main);
    base::ListValue top;
    Walk(main, root, gfx::Vector2dF(), top, out);
    base::Value tree = top.empty() ? base::Value(base::DictValue())
                                   : std::move(top.front());
    out.json.Set("tree", std::move(tree));
    out.json.Set("elements", std::move(elements_));
    for (const FrameTree& frame : frames_) {
      if (frame.frame_node_id != focused_frame_node_id) {
        continue;
      }
      const ui::AXNode* focus = frame.tree->GetFromId(frame.focus_id);
      if (focus && focus->GetRole() != Role::kRootWebArea) {
        out.json.Set("focusedRef", RefOf(frame, focus));
      }
    }
    return out;
  }

 private:
  static std::string RefOf(const FrameTree& frame, const ui::AXNode* node) {
    return base::StrCat({"f", base::NumberToString(frame.frame_node_id), "n",
                         base::NumberToString(node->id())});
  }

  gfx::RectF ClippedBox(const FrameTree& frame,
                        const ui::AXNode* node,
                        gfx::Vector2dF offset) const {
    gfx::RectF box = frame.tree->GetTreeBounds(node, nullptr, true);
    box = gfx::ScaleRect(box, 1 / zoom_);
    box.Offset(offset);
    return box;
  }

  // The box that a pointer call aims at. A control that its ancestors clip
  // to 1 px or less, such as the input of a react-aria checkbox, takes the
  // box of its enclosing <label>. Its own unclipped box can lie over the
  // next row of a list.
  gfx::RectF AimBox(const FrameTree& frame,
                    const ui::AXNode* node,
                    const gfx::RectF& box,
                    gfx::Vector2dF offset) const {
    const gfx::RectF shown = ClippedBox(frame, node, offset);
    if (shown.width() > 1 && shown.height() > 1) {
      return box;
    }
    for (const ui::AXNode* up = node->parent(); up; up = up->parent()) {
      if (up->data().GetStringAttribute(StringAttribute::kHtmlTag) != "label") {
        continue;
      }
      // A label clipped to 1 px too, or one off the viewport, keeps the box.
      const gfx::RectF label = ClippedBox(frame, up, offset);
      return label.width() > 1 && label.height() > 1 ? label : box;
    }
    return box;
  }

  void Walk(size_t index,
            const ui::AXNode* node,
            gfx::Vector2dF offset,
            base::ListValue& siblings,
            PageSnapshot& out) {
    const FrameTree& frame = frames_[index];
    gfx::RectF box = frame.tree->GetTreeBounds(node, nullptr, false);
    box = gfx::ScaleRect(box, 1 / zoom_);
    box.Offset(offset);
    if (node->IsIgnored()) {
      for (const ui::AXNode* child : node->children()) {
        Walk(index, child, offset, siblings, out);
      }
      WalkChildFrame(node, box, siblings, out);
      return;
    }
    const std::string ref = RefOf(frame, node);
    const gfx::RectF aim = AimBox(frame, node, box, offset);
    out.boxes[ref] = aim;
    const std::string role = RoleName(node->GetRole());
    // Read the serialized attributes only. AXNode computes the value of a
    // contenteditable and the name of an inline text box through
    // AXComputedNodeData, which needs an AXTreeManager that this standalone
    // tree does not have, and the browser crashed on a contenteditable field.
    const ui::AXNodeData& data = node->data();
    const std::string& name = data.GetStringAttribute(StringAttribute::kName);
    const base::DictValue states = StateJson(data);
    if (IsElement(node)) {
      base::DictValue element =
          base::DictValue()
              .Set("ref", ref)
              .Set("role", role)
              .Set("name", name)
              .Set("box", BoxJson(aim))
              .Set("focusable", node->HasState(State::kFocusable))
              .Set("editable", IsEditable(node));
      element.Merge(states.Clone());
      elements_.Append(std::move(element));
    }
    base::DictValue json;
    json.Set("ref", ref);
    json.Set("role", role);
    json.Set("name", name);
    if (data.HasStringAttribute(StringAttribute::kValue)) {
      json.Set("value", data.GetStringAttribute(StringAttribute::kValue));
    }
    json.Merge(states.Clone());
    base::ListValue children;
    for (const ui::AXNode* child : node->children()) {
      Walk(index, child, offset, children, out);
    }
    WalkChildFrame(node, box, children, out);
    json.Set("children", std::move(children));
    siblings.Append(std::move(json));
  }

  // An iframe node names the tree of its frame. The frame's boxes are
  // relative to its own viewport, so they move by the frame's content box
  // (frame_layout.h), which leaves out the border and padding of the iframe.
  // The iframe box is the fallback for a frame with no layout.
  void WalkChildFrame(const ui::AXNode* host,
                      const gfx::RectF& host_box,
                      base::ListValue& siblings,
                      PageSnapshot& out) {
    const std::string& child_tree =
        host->GetStringAttribute(StringAttribute::kChildTreeId);
    auto found = child_tree.empty() ? tree_index_.end()
                                    : tree_index_.find(child_tree);
    if (found == tree_index_.end() || !visited_.insert(found->second).second) {
      return;
    }
    const FrameTree& frame = frames_[found->second];
    auto origin = frame_origins_.find(frame.frame_node_id);
    const gfx::Vector2dF offset = origin != frame_origins_.end()
                                      ? origin->second.OffsetFromOrigin()
                                      : host_box.OffsetFromOrigin();
    Walk(found->second, frame.tree->root(), offset, siblings, out);
  }

  std::vector<FrameTree> frames_;
  const float zoom_;
  const std::map<int, gfx::PointF> frame_origins_;
  std::map<std::string, size_t> tree_index_;
  std::set<size_t> visited_;
  base::ListValue elements_;
};

void Assemble(base::WeakPtr<content::WebContents> web_contents,
              int main_frame_node_id,
              std::map<int, gfx::PointF> frame_origins,
              base::OnceCallback<void(std::optional<PageSnapshot>)> callback,
              std::vector<FrameResult> results) {
  if (!web_contents) {
    std::move(callback).Run(std::nullopt);
    return;
  }
  std::vector<FrameTree> frames;
  std::optional<size_t> main;
  for (FrameResult& result : results) {
    if (!result.update) {
      continue;
    }
    FrameTree frame;
    frame.frame_node_id = result.frame_node_id;
    frame.focus_id = result.update->tree_data.focus_id;
    result.update->has_tree_data = true;
    result.update->tree_data.tree_id = ui::AXTreeID::FromString(result.tree_id);
    frame.tree = std::make_unique<ui::AXTree>();
    if (!frame.tree->Unserialize(*result.update) || !frame.tree->root()) {
      continue;
    }
    if (result.frame_node_id == main_frame_node_id) {
      main = frames.size();
    }
    frames.push_back(std::move(frame));
  }
  if (!main) {
    std::move(callback).Run(std::nullopt);
    return;
  }
  content::RenderFrameHost* focused = web_contents->GetFocusedFrame();
  const int focused_frame_node_id =
      focused ? focused->GetFrameTreeNodeId().value() : main_frame_node_id;
  SnapshotBuilder builder(
      std::move(frames),
      content::AntidetectViewportScales(web_contents.get()).ax_per_css,
      std::move(frame_origins));
  PageSnapshot snapshot = builder.Build(*main, focused_frame_node_id);
  snapshot.json.Set("url", web_contents->GetLastCommittedURL().spec());
  snapshot.json.Set("title", base::UTF16ToUTF8(web_contents->GetTitle()));
  std::move(callback).Run(std::move(snapshot));
}

}  // namespace

PageSnapshot::PageSnapshot() = default;
PageSnapshot::PageSnapshot(PageSnapshot&&) = default;
PageSnapshot& PageSnapshot::operator=(PageSnapshot&&) = default;
PageSnapshot::~PageSnapshot() = default;

namespace {

// Takes the accessibility tree of every frame once the frame boxes are known.
void SnapshotFrames(
    base::WeakPtr<content::WebContents> tab,
    base::OnceCallback<void(std::optional<PageSnapshot>)> callback,
    std::vector<FrameLayout> layouts) {
  if (!tab) {
    std::move(callback).Run(std::nullopt);
    return;
  }
  content::WebContents* web_contents = tab.get();
  std::map<int, gfx::PointF> frame_origins;
  for (const FrameLayout& layout : layouts) {
    if (layout.box) {
      frame_origins[layout.id.value()] = layout.box->origin();
    }
  }
  content::RenderFrameHost* main = web_contents->GetPrimaryMainFrame();
  std::vector<content::RenderFrameHost*> frames;
  main->ForEachRenderFrameHost([&](content::RenderFrameHost* frame) {
    if (frame->GetMainFrame() == main && frame->IsRenderFrameLive()) {
      frames.push_back(frame);
    }
  });
  if (frames.empty()) {
    std::move(callback).Run(std::nullopt);
    return;
  }
  auto barrier = base::BarrierCallback<FrameResult>(
      frames.size(),
      base::BindOnce(&Assemble, web_contents->GetWeakPtr(),
                     main->GetFrameTreeNodeId().value(),
                     std::move(frame_origins), std::move(callback)));
  for (content::RenderFrameHost* frame : frames) {
    content::AntidetectSnapshotFrame(
        frame, base::BindOnce(
                   [](base::RepeatingCallback<void(FrameResult)> done,
                      int frame_node_id, std::string tree_id,
                      std::optional<ui::AXTreeUpdate> update) {
                     done.Run(FrameResult{frame_node_id, std::move(tree_id),
                                          std::move(update)});
                   },
                   barrier, frame->GetFrameTreeNodeId().value(),
                   frame->GetAXTreeID().ToString()));
  }
}

}  // namespace

void TakePageSnapshot(
    content::WebContents* web_contents,
    base::OnceCallback<void(std::optional<PageSnapshot>)> callback) {
  ReadFrameLayouts(web_contents,
                   base::BindOnce(&SnapshotFrames, web_contents->GetWeakPtr(),
                                  std::move(callback)));
}

}  // namespace antidetect
