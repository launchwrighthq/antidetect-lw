// The page sections of docs/specs/2026-11-23-fingerprint-consistency.md, 2.5:
// four rectangle APIs on one fixed box, the two canvas readings of common.js on
// a page canvas, and the pointer-type media features.

const RECT_BOX_CSS = "position:fixed;left:100px;top:100px;width:200px;height:50px;margin:0;padding:0;border:0";

const rectOf = (r) => [r.x, r.y, r.width, r.height];

async function rectangles() {
  const box = document.createElement("div");
  box.style.cssText = RECT_BOX_CSS;
  document.body.appendChild(box);
  try {
    const range = document.createRange();
    range.selectNode(box);
    const observed = await withTimeout(new Promise((resolve) => {
      new IntersectionObserver((entries, observer) => {
        observer.disconnect();
        resolve(rectOf(entries[0].boundingClientRect));
      }).observe(box);
    }), 5000, "IntersectionObserver");
    return { getBoundingClientRect: rectOf(box.getBoundingClientRect()), getClientRects: rectOf(box.getClientRects()[0]),
      rangeGetBoundingClientRect: rectOf(range.getBoundingClientRect()), intersectionObserver: observed };
  } finally {
    box.remove();
  }
}

function pointerTypes() {
  return { anyPointerCoarse: mq("(any-pointer: coarse)"), anyPointerFine: mq("(any-pointer: fine)"),
    anyHover: mq("(any-hover: hover)"), hover: mq("(hover)"), ontouchstart: "ontouchstart" in window };
}

// The first listed family that the page has. The font rows of checks.py fail
// when the worker lacks a family that the page has, so both scopes hold it.
function textDrawingFont(families) {
  return families.find((f) => fontPresence([f])[f]) || "sans-serif";
}

async function consistency(canvasFont) {
  return {
    rects: await section(rectangles),
    pointerTypes: await section(pointerTypes),
    suppliedPixels: await section(() => suppliedPixels(document.createElement("canvas"))),
    suppliedAfterReset: await section(() => suppliedAfterReset(document.createElement("canvas"))),
    suppliedComposite: await section(() => suppliedComposite(document.createElement("canvas"))),
    textDrawing: await section(() => textDrawing(document.createElement("canvas"), canvasFont)),
  };
}

// run.py reads the text drawing again in the two relaunches of the profile.
window.__textDrawing = (font) => section(() => textDrawing(document.createElement("canvas"), font));
