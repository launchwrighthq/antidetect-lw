// Spec R8: Pixelscan's two masking checks, repeated as its fingerprint page runs
// them, and two fingerprint drawings whose hash must change with the noise seed
// and repeat within one seed. window.__masking() returns the section.

// The SHA-256 that Pixelscan compares its red-quad readPixels buffer with.
const PIXELSCAN_RED_QUAD = "bf9da7959d914298f9ce9e41a480fd66f76fac5c6f5e0a9b5a99b18cfc6fd997";
// Pixelscan's 14 solid colors (core test C14), one block each.
const BLOCK_COLORS = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [255, 0, 255], [0, 255, 255],
  [1, 1, 1], [254, 254, 254], [0, 0, 0], [51, 51, 51], [102, 102, 102], [153, 153, 153], [204, 204, 204],
  [255, 255, 255]];

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function glProgram(gl, vertex, fragment) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  gl.useProgram(program);
  return program;
}

function glAttribute(gl, program, name, values, size) {
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(values), gl.STATIC_DRAW);
  const location = gl.getAttribLocation(program, name);
  gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
  gl.enableVertexAttribArray(location);
}

// Pixelscan's drawRectangle: a quad from -0.75 to 0.75 in solid red.
function drawRedQuad(canvas) {
  const gl = canvas.getContext("webgl", { preserveDrawingBuffer: true });
  const program = glProgram(gl, "attribute vec3 coordinates;\nvoid main(void) { gl_Position = vec4(coordinates, 1.0);}",
    "void main(void) { gl_FragColor = vec4(255, 0, 0, 1);}");
  glAttribute(gl, program, "coordinates", [-0.75, 0.75, 0, -0.75, -0.75, 0, 0.75, -0.75, 0, 0.75, 0.75, 0], 3);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array([3, 2, 1, 3, 1, 0]), gl.STATIC_DRAW);
  gl.clearColor(0, 0, 0, 0);
  gl.enable(gl.DEPTH_TEST);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_SHORT, 0);
}

// The buffer of an exact quad: red at x 32..223 and y 3..20, transparent around it.
function exactRedQuad() {
  const px = new Uint8Array(256 * 24 * 4);
  for (let y = 3; y < 21; y++) {
    for (let x = 32; x < 224; x++) px.set([255, 0, 0, 255], (y * 256 + x) * 4);
  }
  return px;
}

async function redQuad() {
  const canvas = document.createElement("canvas");
  canvas.width = 256; canvas.height = 24;
  drawRedQuad(canvas);
  document.body.appendChild(canvas);
  await pause(500);
  const gl = canvas.getContext("webgl", { preserveDrawingBuffer: true });
  const px = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
  gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, px);
  canvas.remove();
  const exact = exactRedQuad();
  const changedBytes = px.length === exact.length ? px.reduce((n, b, i) => n + (b !== exact[i]), 0) : null;
  return { hash: await sha256(px), exactHash: await sha256(exact), pixelscanHash: PIXELSCAN_RED_QUAD, changedBytes };
}

function blocksExact(ctx, size) {
  return BLOCK_COLORS.every((rgb, i) => {
    const want = new Uint32Array(new Uint8Array([...rgb, 255]).buffer)[0];
    return new Uint32Array(ctx.getImageData(size * i, 0, size, size).data.buffer).every((v) => v === want);
  });
}

// One run of Pixelscan's canvasNoiseOn2d: fill, toDataURL, draw the image into
// a second canvas, read every block back.
async function blockRun(size) {
  const canvas = document.createElement("canvas");
  document.body.append(canvas);
  Object.assign(canvas, { width: size * BLOCK_COLORS.length, height: size });
  const ctx = canvas.getContext("2d");
  BLOCK_COLORS.forEach((rgb, i) => {
    ctx.fillStyle = "#" + rgb.map((v) => v.toString(16).padStart(2, "0")).join("");
    ctx.fillRect(size * i, 0, size * (1 + i), size);
  });
  const url = canvas.toDataURL();
  const img = document.createElement("img");
  await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = reject; img.src = url; });
  const copy = document.createElement("canvas");
  Object.assign(copy, { width: size * BLOCK_COLORS.length, height: size });
  const copyCtx = copy.getContext("2d");
  copyCtx.drawImage(img, 0, 0);
  const result = { url, directExact: blocksExact(ctx, size), roundTripExact: blocksExact(copyCtx, size) };
  canvas.remove();
  return result;
}

async function solidBlocks() {
  const [a, b] = await Promise.all([blockRun(5), blockRun(5)]);
  return { exact: a.directExact && a.roundTripExact && b.directExact && b.roundTripExact,
    sameDataUrl: a.url === b.url, urlHash: hash(a.url) };
}

// A BrowserLeaks and CreepJS style drawing: text, emoji, arcs, a gradient, a shadow.
async function canvasFingerprint() {
  const canvas = document.createElement("canvas");
  canvas.width = 280; canvas.height = 80;
  const ctx = canvas.getContext("2d");
  const gradient = ctx.createLinearGradient(0, 0, 280, 80);
  gradient.addColorStop(0, "#f60"); gradient.addColorStop(1, "#06c");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 280, 80);
  ctx.textBaseline = "alphabetic"; ctx.font = "18px Arial";
  ctx.fillStyle = "rgba(102, 204, 0, 0.7)";
  ctx.fillText("Cwm fjordbank glyphs vext quiz \u{1F603}", 4, 30);
  ctx.shadowBlur = 6; ctx.shadowColor = "#30f";
  ctx.beginPath(); ctx.arc(60, 55, 20, 0, Math.PI * 2); ctx.fillStyle = "rgba(255, 0, 255, 0.6)"; ctx.fill();
  ctx.globalCompositeOperation = "multiply";
  ctx.beginPath(); ctx.arc(90, 55, 20, 0, Math.PI * 2); ctx.fillStyle = "#2ff"; ctx.fill();
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  return { dataUrl: hash(canvas.toDataURL()), imageData: await sha256(data) };
}

// A WebGL fingerprint drawing: a triangle with one color per vertex, read with readPixels.
async function webglFingerprint() {
  const canvas = document.createElement("canvas");
  canvas.width = 256; canvas.height = 128;
  const gl = canvas.getContext("webgl", { preserveDrawingBuffer: true });
  const program = glProgram(gl,
    "attribute vec2 p; attribute vec3 c; varying vec3 v; void main() { v = c; gl_Position = vec4(p, 0.0, 1.0); }",
    "precision mediump float; varying vec3 v; void main() { gl_FragColor = vec4(v, 1.0); }");
  glAttribute(gl, program, "p", [-0.9, -0.8, 0.85, -0.6, -0.1, 0.9], 2);
  glAttribute(gl, program, "c", [1, 0.2, 0, 0, 0.8, 0.3, 0.1, 0.2, 1], 3);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  const px = new Uint8Array(canvas.width * canvas.height * 4);
  gl.readPixels(0, 0, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
  return await sha256(px);
}

window.__masking = async () => ({
  redQuad: await section(redQuad),
  solidBlocks: await section(solidBlocks),
  canvas: [await section(canvasFingerprint), await section(canvasFingerprint)],
  webgl: [await section(webglFingerprint), await section(webglFingerprint)],
});
