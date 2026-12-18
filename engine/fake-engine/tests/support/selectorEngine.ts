// A compact selector engine in the form the core sends through evaluate
// (browser-client spec 2.4, D4): CSS through open shadow roots, text=, role=,
// label=, placeholder= and xpath=. The test runs it against the fake page DOM
// to prove the DOM answers every read such an engine makes.

const ENGINE_SOURCE = String.raw`
  function* roots(root) {
    yield root;
    for (const el of root.querySelectorAll("*")) if (el.shadowRoot) yield* roots(el.shadowRoot);
  }
  const deepAll = (css) => [...roots(document)].flatMap((root) => [...root.querySelectorAll(css)]);
  const norm = (text) => (text || "").replace(/\s+/g, " ").trim();
  const query = (value) => {
    const exact = /^"(.*)"$/.exec(value);
    return exact ? { exact: true, text: exact[1] } : { exact: false, text: value.toLowerCase() };
  };
  const textMatch = (actual, q) => (q.exact ? norm(actual) === q.text : norm(actual).toLowerCase().includes(q.text));
  const implicitRoles = { BUTTON: "button", A: "link", H1: "heading", SELECT: "combobox", IFRAME: "iframe" };
  const roleOf = (el) => {
    if (el.getAttribute("role")) return el.getAttribute("role");
    if (el.tagName === "INPUT") return el.type === "checkbox" ? "checkbox" : el.type === "hidden" ? null : "textbox";
    return implicitRoles[el.tagName] || null;
  };
  const nameOf = (el) => {
    if (el.getAttribute("aria-label")) return el.getAttribute("aria-label");
    if (el.labels && el.labels.length > 0) return norm(el.labels[0].textContent);
    return norm(el.textContent);
  };
  function resolve(selector) {
    if (selector.startsWith("text=")) {
      const q = query(selector.slice(5));
      return deepAll("*").filter((el) => textMatch(el.textContent, q) && ![...el.children].some((child) => textMatch(child.textContent, q)));
    }
    if (selector.startsWith("role=")) {
      const [, role, name, strict] = /^role=([a-z]+)(?:\[name="(.*)"( s)?\])?$/.exec(selector);
      return deepAll("*").filter((el) => roleOf(el) === role && (name === undefined || (strict ? nameOf(el) === name : nameOf(el).toLowerCase().includes(name.toLowerCase()))));
    }
    if (selector.startsWith("label=")) {
      const q = query(selector.slice(6));
      return deepAll("label").filter((label) => textMatch(label.textContent, q)).map((label) => label.control).filter(Boolean);
    }
    if (selector.startsWith("placeholder=")) {
      const q = query(selector.slice(12));
      return deepAll("[placeholder]").filter((el) => textMatch(el.getAttribute("placeholder"), q));
    }
    if (selector.startsWith("xpath=")) {
      const found = document.evaluate(selector.slice(6), document, null, XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null);
      return Array.from({ length: found.snapshotLength }, (_, index) => found.snapshotItem(index));
    }
    return deepAll(selector.startsWith("css=") ? selector.slice(4) : selector);
  }
`;

export interface ResolvedElement {
  ref: string | null;
  box: { x: number; y: number; width: number; height: number };
  visible: boolean;
  text: string;
}

// An expression whose value is the matches of selector, in document order.
export function resolveScript(selector: string): string {
  return `(() => {
    ${ENGINE_SOURCE}
    return resolve(${JSON.stringify(selector)}).map((el) => {
      const rect = el.getBoundingClientRect();
      return { ref: el.getAttribute("data-ref"), box: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, visible: el.checkVisibility(), text: norm(el.textContent) };
    });
  })()`;
}

// An expression that runs action on the first match and returns its result.
export function actScript(selector: string, action: string): string {
  return `(() => {
    ${ENGINE_SOURCE}
    const el = resolve(${JSON.stringify(selector)})[0];
    return (${action})(el);
  })()`;
}
