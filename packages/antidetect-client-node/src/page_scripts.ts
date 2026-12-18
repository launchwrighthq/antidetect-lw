// The isolated-world scripts behind the selector helpers (python-client spec D6) and the evaluate
// argument. JSON.stringify writes the selector as a JavaScript string literal, so a quote in it
// cannot end the string. Each script is one expression; the engine returns its value as JSON.

export function inputValueScript(selector: string): string {
  return `(() => { const el = document.querySelector(${JSON.stringify(selector)}); return el && "value" in el ? String(el.value) : null; })()`;
}

export function countScript(selector: string): string {
  return `document.querySelectorAll(${JSON.stringify(selector)}).length`;
}

export function innerTextScript(selector: string): string {
  return `(() => { const el = document.querySelector(${JSON.stringify(selector)}); return el ? el.innerText : null; })()`;
}

export const TITLE_SCRIPT = "document.title";

/** Call the function expression script with arg as a JSON literal. undefined leaves script as is. */
export function withArg(script: string, arg: unknown): string {
  if (arg === undefined) return script;
  return `(${script})(${strictJson(arg)})`;
}

/** JSON text of value. A NaN, an Infinity or a value with no JSON form throws. */
export function strictJson(value: unknown): string {
  const text = JSON.stringify(value, (_key, item: unknown) => {
    if (typeof item === "number" && !Number.isFinite(item)) throw new TypeError(`${item} has no JSON form`);
    return item;
  });
  if (text === undefined) throw new TypeError(`${typeof value} has no JSON form`);
  return text;
}
