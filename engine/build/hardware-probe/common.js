// Probe functions that run in a page, an iframe and every kind of worker.
// Each section returns plain JSON. A section that throws returns {error}, so one
// broken surface still leaves the other rows readable.

const OTHER_OS_FONTS = {
  windows: ["Segoe UI", "Calibri", "Consolas", "Cambria", "Segoe UI Emoji", "MS Gothic"],
  mac: ["Helvetica Neue", "Menlo", "Apple Color Emoji", "Avenir", "Geneva", "Lucida Grande"],
  linux: ["DejaVu Sans", "Liberation Sans", "Ubuntu", "Cantarell", "Nimbus Sans", "Liberation Mono"],
  android: ["Roboto", "Noto Sans", "Droid Sans", "Noto Color Emoji", "SamsungOne", "Google Sans"],
};

const TEST_STRINGS = ["mmmmmmmmmmlli1WQ@#&", "The quick brown fox jumps over the lazy dog 0123456789"];
const GENERIC_FAMILIES = ["sans-serif", "serif", "monospace", "system-ui", "cursive", "fantasy"];

const GL1_PARAMETERS = [
  "ALIASED_LINE_WIDTH_RANGE", "ALIASED_POINT_SIZE_RANGE", "MAX_COMBINED_TEXTURE_IMAGE_UNITS",
  "MAX_CUBE_MAP_TEXTURE_SIZE", "MAX_FRAGMENT_UNIFORM_VECTORS", "MAX_RENDERBUFFER_SIZE",
  "MAX_TEXTURE_IMAGE_UNITS", "MAX_TEXTURE_SIZE", "MAX_VARYING_VECTORS", "MAX_VERTEX_ATTRIBS",
  "MAX_VERTEX_TEXTURE_IMAGE_UNITS", "MAX_VERTEX_UNIFORM_VECTORS", "MAX_VIEWPORT_DIMS",
  "RED_BITS", "GREEN_BITS", "BLUE_BITS", "ALPHA_BITS", "DEPTH_BITS", "STENCIL_BITS",
  "SUBPIXEL_BITS", "SAMPLES", "SAMPLE_BUFFERS", "VERSION", "SHADING_LANGUAGE_VERSION", "VENDOR",
  "RENDERER", "MAX_TEXTURE_MAX_ANISOTROPY_EXT", "MAX_DRAW_BUFFERS", "MAX_COLOR_ATTACHMENTS",
];

const GL2_PARAMETERS = GL1_PARAMETERS.concat([
  "MAX_3D_TEXTURE_SIZE", "MAX_ARRAY_TEXTURE_LAYERS", "MAX_CLIENT_WAIT_TIMEOUT_WEBGL",
  "MAX_COMBINED_FRAGMENT_UNIFORM_COMPONENTS", "MAX_COMBINED_UNIFORM_BLOCKS",
  "MAX_COMBINED_VERTEX_UNIFORM_COMPONENTS", "MAX_ELEMENT_INDEX", "MAX_ELEMENTS_INDICES",
  "MAX_ELEMENTS_VERTICES", "MAX_FRAGMENT_INPUT_COMPONENTS", "MAX_FRAGMENT_UNIFORM_BLOCKS",
  "MAX_FRAGMENT_UNIFORM_COMPONENTS", "MAX_PROGRAM_TEXEL_OFFSET", "MIN_PROGRAM_TEXEL_OFFSET",
  "MAX_SAMPLES", "MAX_SERVER_WAIT_TIMEOUT", "MAX_TEXTURE_LOD_BIAS",
  "MAX_TRANSFORM_FEEDBACK_INTERLEAVED_COMPONENTS", "MAX_TRANSFORM_FEEDBACK_SEPARATE_ATTRIBS",
  "MAX_TRANSFORM_FEEDBACK_SEPARATE_COMPONENTS", "MAX_UNIFORM_BLOCK_SIZE",
  "MAX_UNIFORM_BUFFER_BINDINGS", "MAX_VARYING_COMPONENTS", "MAX_VERTEX_OUTPUT_COMPONENTS",
  "MAX_VERTEX_UNIFORM_BLOCKS", "MAX_VERTEX_UNIFORM_COMPONENTS", "UNIFORM_BUFFER_OFFSET_ALIGNMENT",
]);

const GL_ERRORS = { 0: "NO_ERROR", 0x500: "INVALID_ENUM", 0x501: "INVALID_VALUE",
  0x502: "INVALID_OPERATION", 0x505: "OUT_OF_MEMORY", 0x506: "INVALID_FRAMEBUFFER_OPERATION",
  0x9242: "CONTEXT_LOST_WEBGL" };

async function section(fn) {
  try {
    return await fn();
  } catch (e) {
    return { error: String(e && e.stack || e) };
  }
}

function withTimeout(promise, ms, label) {
  return Promise.race([promise, new Promise((resolve) => setTimeout(() => resolve({ error: "timeout " + label }), ms))]);
}

function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16);
}

async function sha256(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function plain(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === "object" && typeof v.length === "number") return Array.from(v);
  if (typeof v === "object") return String(v);
  return v;
}

function navigatorInfo(nav) {
  const uad = nav.userAgentData;
  return {
    hardwareConcurrency: nav.hardwareConcurrency, deviceMemory: nav.deviceMemory,
    platform: nav.platform, userAgent: nav.userAgent, appVersion: nav.appVersion,
    vendor: nav.vendor, languages: Array.from(nav.languages || []), maxTouchPoints: nav.maxTouchPoints,
    webdriver: nav.webdriver, uaPlatform: uad ? uad.platform : null, uaMobile: uad ? uad.mobile : null,
    uaBrands: uad ? uad.brands.map((b) => b.brand + "/" + b.version) : null,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

async function highEntropy(nav) {
  return section(() => nav.userAgentData.getHighEntropyValues(
    ["architecture", "bitness", "model", "platformVersion", "fullVersionList", "wow64", "formFactors"]));
}

function cssFamily(name) {
  return GENERIC_FAMILIES.includes(name) ? name : '"' + name.replace(/["\\]/g, "\\$&") + '"';
}

function measurer() {
  const ctx = new OffscreenCanvas(8, 8).getContext("2d");
  return (font, text) => {
    ctx.font = font;
    return ctx.measureText(text).width;
  };
}

// A family is present when it changes the width of a test string against at
// least one of three generic bases.
function fontPresence(names) {
  const measure = measurer();
  const out = {};
  for (const name of names) {
    out[name] = ["monospace", "serif", "sans-serif"].some((base) =>
      TEST_STRINGS.some((t) => measure("72px " + cssFamily(name) + ", " + base, t) !== measure("72px " + base, t)));
  }
  return out;
}

function textWidths(names) {
  const measure = measurer();
  const out = {};
  for (const name of names) out[name] = TEST_STRINGS.map((t) => measure("48px " + cssFamily(name), t));
  return out;
}

function fontSection(families) {
  const names = Array.from(new Set(families.concat(...Object.values(OTHER_OS_FONTS))));
  return { presence: fontPresence(names), otherOs: OTHER_OS_FONTS };
}

function resolveEnum(gl, exts, name) {
  if (typeof gl[name] === "number") return gl[name];
  for (const ext of exts) {
    for (const key of [name, name + "_WEBGL", name + "_EXT"]) {
      if (ext && typeof ext[key] === "number") return ext[key];
    }
  }
  return null;
}

function glParameters(gl, exts, names) {
  const dbg = gl.getExtension("WEBGL_debug_renderer_info");
  const out = {};
  for (const name of names) {
    const e = resolveEnum(gl, exts, name);
    out[name] = e === null ? null : plain(gl.getParameter(e));
    while (gl.getError()) { /* drain the INVALID_ENUM of an unsupported name */ }
  }
  out.UNMASKED_VENDOR_WEBGL = dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : null;
  out.UNMASKED_RENDERER_WEBGL = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : null;
  return out;
}

function shaderPrecision(gl) {
  const out = {};
  for (const shader of ["VERTEX_SHADER", "FRAGMENT_SHADER"]) {
    for (const type of ["LOW_FLOAT", "MEDIUM_FLOAT", "HIGH_FLOAT", "LOW_INT", "MEDIUM_INT", "HIGH_INT"]) {
      const f = gl.getShaderPrecisionFormat(gl[shader], gl[type]);
      out[shader + "." + type] = f ? { rangeMin: f.rangeMin, rangeMax: f.rangeMax, precision: f.precision } : null;
    }
  }
  return out;
}

function glError(gl, fn) {
  while (gl.getError()) { /* start from a clean error state */ }
  fn();
  return GL_ERRORS[gl.getError()] || "unknown";
}

function uniformArrayLinks(gl, count) {
  const vs = gl.createShader(gl.VERTEX_SHADER);
  gl.shaderSource(vs, "attribute float i; uniform vec4 u[" + count + "]; void main() { gl_Position = u[int(i)]; }");
  gl.compileShader(vs);
  const fs = gl.createShader(gl.FRAGMENT_SHADER);
  gl.shaderSource(fs, "void main() { gl_FragColor = vec4(1.0); }");
  gl.compileShader(fs);
  const p = gl.createProgram();
  gl.attachShader(p, vs);
  gl.attachShader(p, fs);
  gl.linkProgram(p);
  return gl.getProgramParameter(p, gl.LINK_STATUS) === true;
}

// Each test asks for one unit at the claimed limit and one unit above it. The
// sizes stay one texel high, so a host that accepts the call allocates little.
function glLimits(gl, version) {
  const P = (k) => gl.getParameter(gl[k]);
  const out = {};
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  const t = P("MAX_TEXTURE_SIZE");
  out.MAX_TEXTURE_SIZE = { limit: t,
    atLimit: glError(gl, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, t, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)),
    aboveLimit: glError(gl, () => gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, t + 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)) };
  gl.deleteTexture(tex);
  const rb = gl.createRenderbuffer();
  gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
  const r = P("MAX_RENDERBUFFER_SIZE");
  out.MAX_RENDERBUFFER_SIZE = { limit: r,
    atLimit: glError(gl, () => gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA4, r, 1)),
    aboveLimit: glError(gl, () => gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA4, r + 1, 1)) };
  gl.deleteRenderbuffer(rb);
  const dims = Array.from(P("MAX_VIEWPORT_DIMS"));
  gl.viewport(0, 0, dims[0] + 1, dims[1] + 1);
  out.MAX_VIEWPORT_DIMS = { limit: dims, clampedTo: Array.from(P("VIEWPORT")).slice(2) };
  gl.viewport(0, 0, 8, 8);
  const a = P("MAX_VERTEX_ATTRIBS");
  out.MAX_VERTEX_ATTRIBS = { limit: a,
    atLimit: glError(gl, () => gl.vertexAttrib1f(a - 1, 0)),
    aboveLimit: glError(gl, () => gl.vertexAttrib1f(a, 0)) };
  const u = P("MAX_COMBINED_TEXTURE_IMAGE_UNITS");
  out.MAX_COMBINED_TEXTURE_IMAGE_UNITS = { limit: u,
    atLimit: glError(gl, () => gl.activeTexture(gl.TEXTURE0 + u - 1)),
    aboveLimit: glError(gl, () => gl.activeTexture(gl.TEXTURE0 + u)) };
  gl.activeTexture(gl.TEXTURE0);
  const v = P("MAX_VERTEX_UNIFORM_VECTORS");
  out.MAX_VERTEX_UNIFORM_VECTORS = { limit: v, aboveLimitLinks: uniformArrayLinks(gl, v + 1) };
  if (version === 2) {
    const t3 = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, t3);
    const d = P("MAX_3D_TEXTURE_SIZE");
    out.MAX_3D_TEXTURE_SIZE = { limit: d,
      atLimit: glError(gl, () => gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, d, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)),
      aboveLimit: glError(gl, () => gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, d + 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)) };
    gl.deleteTexture(t3);
    const buf = gl.createBuffer();
    const b = P("MAX_UNIFORM_BUFFER_BINDINGS");
    out.MAX_UNIFORM_BUFFER_BINDINGS = { limit: b,
      atLimit: glError(gl, () => gl.bindBufferBase(gl.UNIFORM_BUFFER, b - 1, buf)),
      aboveLimit: glError(gl, () => gl.bindBufferBase(gl.UNIFORM_BUFFER, b, buf)) };
    gl.deleteBuffer(buf);
  }
  return out;
}

function glInfo(canvas, version) {
  const gl = canvas.getContext(version === 2 ? "webgl2" : "webgl");
  if (!gl) return null;
  const extensions = gl.getSupportedExtensions() || [];
  const exts = extensions.map((n) => gl.getExtension(n));
  return {
    parameters: glParameters(gl, exts, version === 2 ? GL2_PARAMETERS : GL1_PARAMETERS),
    extensions,
    shaderPrecision: shaderPrecision(gl),
    limits: glLimits(gl, version),
  };
}

// `face` is the glInfo of the scope, which gpu_checks.py compares with the page.
function glSummary(canvas, version) {
  const face = glInfo(canvas, version);
  if (!face) return null;
  return {
    renderer: face.parameters.UNMASKED_RENDERER_WEBGL,
    MAX_TEXTURE_SIZE: face.parameters.MAX_TEXTURE_SIZE,
    extensionCount: face.extensions.length, extensionHash: hash(face.extensions.join(",")),
    face,
  };
}

function propsOf(obj) {
  const out = {};
  for (const k in obj) if (typeof obj[k] !== "function") out[k] = obj[k];
  return out;
}

async function gpuDeviceError(adapter, descriptor) {
  try {
    const device = await adapter.requestDevice(descriptor);
    device.destroy();
    return "ok";
  } catch (e) {
    return e.name || String(e);
  }
}

const GPU_FEATURE_PROBES = ["texture-compression-astc", "texture-compression-etc2", "texture-compression-bc",
  "shader-f16", "float32-filterable", "timestamp-query"];

async function gpuInfo(nav) {
  if (!nav.gpu) return { present: false };
  const adapter = await nav.gpu.requestAdapter();
  if (!adapter) return { present: true, adapter: null };
  const features = Array.from(adapter.features).sort();
  const limits = propsOf(adapter.limits);
  const missing = GPU_FEATURE_PROBES.find((f) => !adapter.features.has(f));
  const tex = limits.maxTextureDimension2D;
  return {
    present: true,
    adapter: { info: propsOf(adapter.info || {}), features, limits },
    deviceAtLimit: await gpuDeviceError(adapter, { requiredLimits: { maxTextureDimension2D: tex } }),
    deviceAboveLimit: await gpuDeviceError(adapter, { requiredLimits: { maxTextureDimension2D: tex + 1 } }),
    missingFeature: missing || null,
    deviceMissingFeature: missing ? await gpuDeviceError(adapter, { requiredFeatures: [missing] }) : null,
  };
}

const SUPPLIED_SIDE = 32;
const TEXT_DRAWING_SIZE = [240, 60];

// Fingerprint-consistency spec 2.3: a canvas that holds only putImageData pixels
// reads back exact. The 1024 colors are distinct and opaque, and each one differs
// from its 4 neighbours, which is the case the canvas noise looks for.
function suppliedPixels(canvas) {
  const ctx = suppliedContext(canvas);
  const written = suppliedImageData(ctx);
  ctx.putImageData(written, 0, 0);
  return suppliedReadback(ctx, written);
}

// A same-size reset clears the canvas, so the text before it leaves no noise
// trigger for the supplied pixels after it.
function suppliedAfterReset(canvas) {
  const ctx = suppliedContext(canvas);
  ctx.fillText("reset", 2, 16);
  canvas.width = SUPPLIED_SIDE;
  const written = suppliedImageData(ctx);
  ctx.putImageData(written, 0, 0);
  return suppliedReadback(ctx, written);
}

// drawImage of supplied pixels under a composite operation other than
// source-over. Stock Chrome counts that operation as a noise trigger.
async function suppliedComposite(canvas) {
  const ctx = suppliedContext(canvas);
  const written = suppliedImageData(ctx);
  ctx.globalCompositeOperation = "copy";
  ctx.drawImage(await createImageBitmap(written), 0, 0);
  return suppliedReadback(ctx, written);
}

function suppliedContext(canvas) {
  canvas.width = canvas.height = SUPPLIED_SIDE;
  return canvas.getContext("2d");
}

function suppliedImageData(ctx) {
  const written = ctx.createImageData(SUPPLIED_SIDE, SUPPLIED_SIDE);
  for (let i = 0; i < SUPPLIED_SIDE * SUPPLIED_SIDE; i++) {
    written.data.set([i & 255, (i >> 8) * 64 + 17, (i * 37) & 255, 255], i * 4);
  }
  return written;
}

function suppliedReadback(ctx, written) {
  const read = ctx.getImageData(0, 0, SUPPLIED_SIDE, SUPPLIED_SIDE).data;
  let differing = 0;
  for (let i = 0; i < read.length; i += 4) {
    differing += [0, 1, 2, 3].some((c) => read[i + c] !== written.data[i + c]) ? 1 : 0;
  }
  return { pixels: SUPPLIED_SIDE * SUPPLIED_SIDE, differing };
}

// One text drawing for a page canvas and a worker OffscreenCanvas: the same
// font, text and size, so the two scopes must read the same bytes. Stock Chrome
// moves a GPU page canvas to the CPU at the second getImageData, and its first
// read then differs from the later ones (8 pixels by 1 on Chrome 149 with ANGLE
// GL, 2026-11-23). So the first read compares across scopes and launches, and
// the second and third compare with each other.
async function textDrawing(canvas, font) {
  const [width, height] = TEXT_DRAWING_SIZE;
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext("2d");
  ctx.textBaseline = "top"; ctx.font = "20px " + cssFamily(font); ctx.fillStyle = "#069";
  ctx.fillText("Cwm fjordbank glyphs vext quiz", 4, 18);
  const first = ctx.getImageData(0, 0, width, height).data;
  let inked = 0;
  for (let i = 3; i < first.length; i += 4) inked += first[i] > 0 ? 1 : 0;
  const second = ctx.getImageData(0, 0, width, height).data;
  const third = ctx.getImageData(0, 0, width, height).data;
  let firstReadDrift = 0;
  for (let i = 0; i < first.length; i += 4) {
    firstReadDrift += [0, 1, 2, 3].some((c) => first[i + c] !== second[i + c]) ? 1 : 0;
  }
  return { font, fontPresent: fontPresence([font])[font], inked, firstReadDrift,
    reads: [await sha256(first), await sha256(second), await sha256(third)] };
}

// The probe surfaces a worker answers. `full` adds the WebGL limits, WebGPU, the
// fonts and the two canvas readings; the shared and service workers answer the
// short form.
async function workerProbe(families, full, canvasFont) {
  const out = { navigator: navigatorInfo(self.navigator), high: await highEntropy(self.navigator) };
  out.webgl = await section(() => glSummary(new OffscreenCanvas(8, 8), 1));
  out.webgl2 = await section(() => glSummary(new OffscreenCanvas(8, 8), 2));
  if (!full) return out;
  out.webglFull = await section(() => glInfo(new OffscreenCanvas(8, 8), 1));
  out.webgl2Full = await section(() => glInfo(new OffscreenCanvas(8, 8), 2));
  out.webgpu = await section(() => withTimeout(gpuInfo(self.navigator), 8000, "webgpu"));
  out.fonts = await section(() => fontSection(families));
  out.suppliedPixels = await section(() => suppliedPixels(new OffscreenCanvas(1, 1)));
  out.suppliedAfterReset = await section(() => suppliedAfterReset(new OffscreenCanvas(1, 1)));
  out.suppliedComposite = await section(() => suppliedComposite(new OffscreenCanvas(1, 1)));
  out.textDrawing = await section(() => textDrawing(new OffscreenCanvas(1, 1), canvasFont));
  return out;
}
