#include "chrome/browser/antidetect/automation/target_probe.h"

#include <optional>
#include <string>
#include <utility>

#include "base/functional/bind.h"
#include "base/json/json_writer.h"
#include "base/strings/strcat.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/browser/antidetect/automation/automation_target.h"
#include "chrome/common/chrome_isolated_world_ids.h"
#include "content/public/browser/antidetect_automation.h"
#include "content/public/browser/global_routing_id.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/render_process_host.h"

namespace antidetect {

namespace {

// roleOf, accName, idText and deepAll are copies of selectorScript.ts, so the
// core locator role=<role>[name="<name>"] with nth finds the same element.
// The target is the nearest ancestor with an interactive role or an editable
// one, so a press on a span inside a button names the button.
constexpr char16_t kProbeScript[] = uR"JS((req) => {
  const norm = (s) => String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  const deepAll = (root) => {
    const out = [];
    const walk = (node) => {
      for (let el = node.firstElementChild; el; el = el.nextElementSibling) {
        out.push(el);
        if (el.shadowRoot) walk(el.shadowRoot);
        walk(el);
      }
    };
    walk(root);
    return out;
  };
  const idText = (el, attr) => {
    const ids = (el.getAttribute(attr) || "").split(/\s+/).filter(Boolean);
    const scope = el.getRootNode();
    return norm(ids.map((id) => (scope.getElementById ? scope.getElementById(id) : document.getElementById(id)))
      .filter(Boolean).map((node) => node.textContent).join(" "));
  };
  const INPUT_ROLES = { button: "button", submit: "button", reset: "button", image: "button", checkbox: "checkbox",
    radio: "radio", range: "slider", number: "spinbutton", search: "searchbox", email: "textbox", tel: "textbox",
    text: "textbox", url: "textbox" };
  const TAG_ROLES = { button: "button", textarea: "textbox", option: "option", h1: "heading", h2: "heading",
    h3: "heading", h4: "heading", h5: "heading", h6: "heading", ul: "list", ol: "list", menu: "list",
    li: "listitem", nav: "navigation", main: "main", aside: "complementary", form: "form", dialog: "dialog",
    table: "table", tr: "row", td: "cell", th: "columnheader", progress: "progressbar", hr: "separator",
    article: "article", fieldset: "group", details: "group", header: "banner", footer: "contentinfo",
    section: "region", p: "paragraph", meter: "meter", output: "status" };
  const roleOf = (el) => {
    const explicit = (el.getAttribute("role") || "").trim().split(/\s+/)[0];
    if (explicit) return explicit.toLowerCase();
    const tag = el.localName;
    if (tag === "a" || tag === "area") return el.hasAttribute("href") ? "link" : null;
    if (tag === "input") {
      const role = INPUT_ROLES[(el.getAttribute("type") || "text").toLowerCase()] || null;
      return (role === "textbox" || role === "searchbox") && el.hasAttribute("list") ? "combobox" : role;
    }
    if (tag === "select") return el.multiple || el.size > 1 ? "listbox" : "combobox";
    if (tag === "img") return el.getAttribute("alt") === "" ? "presentation" : "img";
    return TAG_ROLES[tag] || null;
  };
  const NAME_FROM_CONTENT = new Set(["button", "link", "heading", "cell", "columnheader", "rowheader", "option",
    "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "checkbox", "radio", "switch", "treeitem", "tooltip",
    "row", "gridcell"]);
  const accName = (el, role) => {
    const byIds = idText(el, "aria-labelledby");
    if (byIds) return byIds;
    const aria = norm(el.getAttribute("aria-label"));
    if (aria) return aria;
    if (el.labels && el.labels.length) return norm([...el.labels].map((label) => label.textContent).join(" "));
    if (el.localName === "input" && /^(button|submit|reset)$/i.test(el.type)) return norm(el.value);
    if (el.localName === "img" || (el.localName === "input" && el.type === "image")) return norm(el.getAttribute("alt"));
    if (NAME_FROM_CONTENT.has(role)) { const text = norm(el.textContent); if (text) return text; }
    return norm(el.getAttribute("title") || el.getAttribute("placeholder"));
  };
  const ariaHidden = (el) => !!el.closest('[aria-hidden="true"]');
  const ACTIVE = new Set(["button", "link", "textbox", "searchbox", "combobox", "checkbox", "radio", "slider",
    "spinbutton", "option", "menuitem", "menuitemcheckbox", "menuitemradio", "tab", "switch", "listbox",
    "treeitem", "gridcell"]);
  const TEXT_TYPES = /^(text|search|email|tel|url|password|number|date|datetime-local|month|time|week)$/i;
  const editableOf = (el) => (el.localName === "input" && TEXT_TYPES.test(el.getAttribute("type") || "text")) ||
    el.localName === "textarea" || !!el.isContentEditable;
  const parentOf = (el) => el.parentElement || el.getRootNode().host || null;
  let doc = document;
  let x = req.x;
  let y = req.y;
  let offX = 0;
  let offY = 0;
  let el = null;
  for (let depth = 0; depth < 16; depth += 1) {
    el = doc.elementFromPoint(x, y);
    while (el && el.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    if (!el || (el.localName !== "iframe" && el.localName !== "frame")) break;
    let child = null;
    try { child = el.contentDocument; } catch (error) { child = null; }
    if (!child || !child.documentElement) break;
    const r = el.getBoundingClientRect();
    const style = doc.defaultView.getComputedStyle(el);
    const left = r.left + el.clientLeft + (parseFloat(style.paddingLeft) || 0);
    const top = r.top + el.clientTop + (parseFloat(style.paddingTop) || 0);
    x -= left;
    y -= top;
    offX += left;
    offY += top;
    doc = child;
  }
  if (!el) return null;
  let target = el;
  for (let n = el; n; n = parentOf(n)) {
    const role = roleOf(n);
    if ((role && ACTIVE.has(role)) || editableOf(n)) { target = n; break; }
  }
  const role = roleOf(target);
  const fullName = role ? accName(target, role) : "";
  const name = fullName ? fullName.slice(0, 120) : null;
  let nth = 0;
  if (role) {
    const want = (name || "").toLowerCase();
    const matches = deepAll(target.ownerDocument).filter((n) => roleOf(n) === role && !ariaHidden(n) &&
      (!name || accName(n, role).toLowerCase().includes(want)));
    nth = Math.max(0, matches.indexOf(target));
  }
  const parts = [];
  for (let n = target; n; n = n.parentElement) {
    if (n.id) { parts.unshift("#" + CSS.escape(n.id)); break; }
    if (n.localName === "body" || !n.parentElement) { parts.unshift(n.localName); break; }
    const same = [...n.parentElement.children].filter((c) => c.localName === n.localName);
    parts.unshift(same.length > 1 ? n.localName + ":nth-of-type(" + (same.indexOf(n) + 1) + ")" : n.localName);
  }
  const ownText = target.localName === "input" && /^(button|submit|reset)$/i.test(target.type)
    ? target.value : target.textContent;
  const text = norm(ownText).slice(0, 80);
  const box = target.getBoundingClientRect();
  return {
    frameUrl: doc.URL,
    frameName: (doc.defaultView && doc.defaultView.name) || "",
    role: role || null,
    name,
    tag: target.localName,
    id: target.id || null,
    testId: target.getAttribute("data-testid") || null,
    text: text || null,
    cssPath: parts.join(" > "),
    nth,
    box: { x: box.x + offX, y: box.y + offY, width: box.width, height: box.height },
    editable: editableOf(target),
  };
})JS";

// The frame that the script stopped in: a same-process frame of `root` with
// its URL and name, else `root`.
std::string FrameIdFor(content::RenderFrameHost* root,
                       const base::DictValue& found) {
  std::string id = FrameIdOf(root->GetFrameTreeNodeId());
  const std::string* url = found.FindString("frameUrl");
  const std::string* name = found.FindString("frameName");
  if (!url || !name) {
    return id;
  }
  using Action = content::RenderFrameHost::FrameIterationAction;
  root->ForEachRenderFrameHostWithAction(
      [&](content::RenderFrameHost* frame) {
        if (frame->GetProcess() != root->GetProcess()) {
          return Action::kSkipChildren;
        }
        if (frame->GetLastCommittedURL().spec() == *url &&
            frame->GetFrameName() == *name) {
          id = FrameIdOf(frame->GetFrameTreeNodeId());
          return Action::kStop;
        }
        return Action::kContinue;
      });
  return id;
}

void OnProbed(
    content::GlobalRenderFrameHostId root_id,
    gfx::Vector2dF frame_origin,
    base::OnceCallback<void(std::optional<base::DictValue>)> callback,
    content::AntidetectScriptResult result) {
  content::RenderFrameHost* root = content::RenderFrameHost::FromID(root_id);
  base::DictValue* found = result.ok ? result.value.GetIfDict() : nullptr;
  base::DictValue* box = found ? found->FindDict("box") : nullptr;
  if (!root || !box) {
    std::move(callback).Run(std::nullopt);
    return;
  }
  box->Set("x", box->FindDouble("x").value_or(0) + frame_origin.x());
  box->Set("y", box->FindDouble("y").value_or(0) + frame_origin.y());
  found->Set("frameId", FrameIdFor(root, *found));
  std::move(callback).Run(std::move(*found));
}

}  // namespace

void ProbeTarget(
    content::RenderFrameHost* frame,
    gfx::PointF point,
    gfx::Vector2dF frame_origin,
    base::OnceCallback<void(std::optional<base::DictValue>)> callback) {
  std::optional<std::string> request = base::WriteJson(
      base::DictValue().Set("x", point.x()).Set("y", point.y()));
  if (!frame || !frame->IsRenderFrameLive() || !request) {
    std::move(callback).Run(std::nullopt);
    return;
  }
  const std::u16string script = base::StrCat(
      {u"(", kProbeScript, u")(", base::UTF8ToUTF16(*request), u")"});
  content::AntidetectRunScript(
      frame, script,
      static_cast<int32_t>(ISOLATED_WORLD_ID_ANTIDETECT_AUTOMATION),
      base::BindOnce(&OnProbed, frame->GetGlobalId(), frame_origin,
                     std::move(callback)));
}

}  // namespace antidetect
