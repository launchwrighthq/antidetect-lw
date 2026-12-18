// The selector engine of browser-client spec 2.4 (D4), as page script source.
// The locator tools send it through evaluate in the isolated world of the page
// or of one frame, so the page sees no resolver. It is a string, not a
// function, because a bundler may rewrite a function's source text.
//
// Input: { selector, nth, hasText?, has?, op, attribute?, arg? } and, for op
// "evaluate", the caller function. Output is JSON: { selectorError } for a
// bad selector, else { count, found } plus the fields of the op.

export const SELECTOR_SCRIPT = String.raw`(req, userFn) => {
  const norm = (s) => String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  const unquote = (body) => {
    if (/^"(?:[^"\\]|\\.)*"$/.test(body)) return JSON.parse(body);
    const m = /^'((?:[^'\\]|\\.)*)'$/.exec(body);
    return m ? m[1].replace(/\\(.)/g, "$1") : null;
  };
  const textRule = (body) => {
    const exact = unquote(body.trim());
    if (exact !== null) { const v = norm(exact); return (s) => norm(s) === v; }
    const v = norm(body).toLowerCase();
    return (s) => norm(s).toLowerCase().includes(v);
  };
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
  const SKIP = new Set(["script", "style", "noscript", "template", "head", "title", "meta", "link"]);
  const ownText = (el) => {
    if (el.localName === "input" && /^(button|submit|reset)$/i.test(el.type)) return el.value;
    return el.textContent;
  };
  const childrenOf = (el) => {
    const kids = [...el.children];
    if (el.shadowRoot) kids.push(...el.shadowRoot.children);
    return kids;
  };
  const byText = (root, body) => {
    const test = textRule(body);
    const hits = new Set(deepAll(root).filter((el) => !SKIP.has(el.localName) && test(ownText(el))));
    return [...hits].filter((el) => !childrenOf(el).some((kid) => hits.has(kid)));
  };
  const idText = (el, attr) => {
    const ids = (el.getAttribute(attr) || "").split(/\s+/).filter(Boolean);
    const scope = el.getRootNode();
    return norm(ids.map((id) => (scope.getElementById ? scope.getElementById(id) : document.getElementById(id)))
      .filter(Boolean).map((node) => node.textContent).join(" "));
  };
  const labelTexts = (el) => {
    const texts = el.labels ? [...el.labels].map((label) => norm(label.textContent)) : [];
    const byIds = idText(el, "aria-labelledby");
    if (byIds) texts.push(byIds);
    if (el.hasAttribute("aria-label")) texts.push(norm(el.getAttribute("aria-label")));
    return texts.filter(Boolean);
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
  const byRole = (root, body) => {
    const m = /^([a-zA-Z-]+)\s*(?:\[\s*name\s*=\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')\s*([is])?\s*\])?$/.exec(body.trim());
    if (!m) throw new Error("role= takes a role and an optional [name=\"...\"], such as role=button[name=\"Next\"]");
    const role = m[1].toLowerCase();
    const name = m[2] === undefined ? null : norm(unquote(m[2]));
    const nameTest = name === null ? () => true
      : m[3] === "s" ? (s) => s === name : (s) => s.toLowerCase().includes(name.toLowerCase());
    return deepAll(root).filter((el) => roleOf(el) === role && !ariaHidden(el) && nameTest(accName(el, role)));
  };
  const byLabel = (root, body) => {
    const test = textRule(body);
    return deepAll(root).filter((el) => el.localName !== "label" && labelTexts(el).some(test));
  };
  const byPlaceholder = (root, body) => {
    const test = textRule(body);
    return deepAll(root).filter((el) => el.hasAttribute("placeholder") && test(el.getAttribute("placeholder")));
  };
  const byXpath = (root, body) => {
    const doc = root.ownerDocument || root;
    const snap = doc.evaluate(body, root, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
    const out = [];
    for (let i = 0; i < snap.snapshotLength; i += 1) {
      const node = snap.snapshotItem(i);
      if (node.nodeType === 1) out.push(node);
    }
    return out;
  };
  const resolve = (root, selector) => {
    const m = /^(css|text|role|label|placeholder|xpath)=([\s\S]*)$/.exec(selector);
    if (!m) {
      if (selector.startsWith("//") || selector.startsWith("..")) return byXpath(root, selector);
      return deepAll(root).filter((el) => el.matches(selector));
    }
    const [, kind, body] = m;
    if (kind === "css") return deepAll(root).filter((el) => el.matches(body));
    if (kind === "text") return byText(root, body);
    if (kind === "role") return byRole(root, body);
    if (kind === "label") return byLabel(root, body);
    if (kind === "placeholder") return byPlaceholder(root, body);
    return byXpath(root, body);
  };
  let matches;
  try {
    matches = resolve(document, req.selector);
    if (req.hasText !== undefined) {
      const wanted = norm(req.hasText).toLowerCase();
      matches = matches.filter((el) => norm(el.textContent).toLowerCase().includes(wanted));
    }
    if (req.has !== undefined) matches = matches.filter((el) => resolve(el, req.has).length > 0);
  } catch (error) {
    return { selectorError: String(error && error.message ? error.message : error) };
  }
  const count = matches.length;
  const el = matches[req.nth < 0 ? count + req.nth : req.nth];
  if (!el) return { count, found: false };
  const rect = (node) => {
    const r = node.getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  };
  const visible = (node) => {
    const r = node.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return false;
    const style = getComputedStyle(node);
    return style.visibility !== "hidden" && style.visibility !== "collapse";
  };
  if (req.op === "focus") { el.focus(); return { count, found: true }; }
  if (req.op === "blur") { el.blur(); return { count, found: true }; }
  if (req.op === "evaluate") {
    const value = userFn(el, req.arg);
    const wrap = (v) => ({ count, found: true, value: v === undefined ? null : v });
    return value && typeof value.then === "function" ? value.then(wrap) : wrap(value);
  }
  let active = document.activeElement;
  while (active && active.shadowRoot && active.shadowRoot.activeElement) active = active.shadowRoot.activeElement;
  const ariaChecked = el.getAttribute("aria-checked");
  const checkable = el.localName === "input" && /^(checkbox|radio)$/i.test(el.type);
  const label = (el.labels && el.labels[0]) || el.closest("label");
  const state = {
    count,
    found: true,
    box: rect(el),
    visible: visible(el),
    checked: checkable ? el.checked : ariaChecked === null ? null : ariaChecked === "true",
    focused: active === el,
    value: "value" in el && (el.localName === "input" || el.localName === "textarea" || el.localName === "select")
      ? String(el.value) : null,
    text: el.textContent || "",
    innerText: typeof el.innerText === "string" ? el.innerText : el.textContent || "",
    viewport: { width: innerWidth, height: innerHeight },
  };
  if (label && label !== el && visible(label)) state.labelBox = rect(label);
  const box = state.box;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  if (cx >= 0 && cy >= 0 && cx < innerWidth && cy < innerHeight) {
    const root = el.getRootNode();
    let hit = (root.elementFromPoint ? root : document).elementFromPoint(cx, cy);
    while (hit && hit !== el) hit = hit.parentNode || hit.host || null;
    state.hitSelf = hit === el;
  }
  if (el.localName === "select") {
    state.options = [...el.options].map((o) => ({ value: o.value, label: norm(o.label || o.textContent), disabled: o.disabled }));
    state.selectedIndex = el.selectedIndex;
  }
  if (req.attribute !== undefined) state.attribute = el.getAttribute(req.attribute);
  return state;
}`;
