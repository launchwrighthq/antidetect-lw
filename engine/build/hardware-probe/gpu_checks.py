"""WebGL and WebGPU rows, in the row format of checks.py.

Each row also names the host keys it depends on (a GL constant, an extension,
a WebGPU limit or feature). compare.py reads a failed row as host-fit when every
one of those keys is a shortfall that the core's deviceFit names (spec D9).
"""

from checks import GL_KEYS_NOT_SHARED, LIMIT_ABOVE_ERROR, g, has_shared_worker, js_hash

ANY_EXTENSION = "*extension"
NO_ADAPTER = "*webgpu-adapter"


def row(group, name, want, got, kind, pred=None, keys=None):
    return (group, name, want, got, kind, pred, keys)


def gl_profile(cfg, version):
    """The claimed WebGL data of one context version, and its row kind.

    Without webgl2 data the rule is that a real GPU reports the same shared
    limits and shader precision in both versions, so the WebGL1 values hold.
    """
    w1 = cfg["webgl"]
    if version == 1:
        return w1["parameters"], w1["extensions"], w1.get("shaderPrecision"), "profile"
    w2 = cfg.get("webgl2")
    if w2:
        return w2["parameters"], w2["extensions"], w2.get("shaderPrecision"), "profile"
    shared = {k: v for k, v in w1["parameters"].items() if k not in GL_KEYS_NOT_SHARED}
    return shared, None, w1.get("shaderPrecision"), "rule"


def param_value(r, ctx_paths, key):
    for path in ctx_paths:
        v = g(r, f"{path}.parameters.{key}")
        if v is not None:
            return v
    return None


def extension_diff(want, got):
    if want == got:
        return f"{len(got)} in profile order"
    missing = [e for e in want if e not in got]
    extra = [e for e in got if e not in want]
    return f"{len(got)}; missing {missing}; extra {extra}" + ("" if missing or extra else "; order differs")


def extension_keys(want, got):
    """The missing extensions, or None when the list has extra ones or only a new order."""
    missing = [e for e in want if e not in got]
    return missing if missing and all(e in want for e in got) else None


def limit_rows(label, limits, params, kind):
    rows = []
    for name, t in (limits or {}).items():
        claimed = params.get(name, t.get("limit"))
        if name == "MAX_VIEWPORT_DIMS":
            rows.append(row("webgl", f"{label} viewport clamps to claimed MAX_VIEWPORT_DIMS", claimed,
                            t.get("clampedTo"), kind, keys=[name]))
        elif name == "MAX_VERTEX_UNIFORM_VECTORS":
            rows.append(row("webgl", f"{label} {name} + 1 uniforms fail to link", f"{claimed}: no link",
                            f"{t.get('limit')}: {'links' if t.get('aboveLimitLinks') else 'no link'}", kind,
                            keys=[name]))
        else:
            above = LIMIT_ABOVE_ERROR.get(name, "INVALID_VALUE")
            rows.append(row("webgl", f"{label} {name} enforced", f"{claimed}: NO_ERROR at, {above} above",
                            f"{t.get('limit')}: {t.get('atLimit')} at, {t.get('aboveLimit')} above", kind,
                            keys=[name]))
    return rows


def context_rows(cfg, r, version, label, path, per_key):
    info = g(r, path)
    if not isinstance(info, dict) or "parameters" not in info:
        return [row("webgl", f"{label} context", "a context", info, "profile")]
    params, extensions, precision, kind = gl_profile(cfg, version)
    paths = [path] if version == 2 else [path, path.replace("webgl", "webgl2", 1)]
    rows = [row("webgl", f"{label} renderer", cfg["webgl"]["unmaskedRenderer"],
                info["parameters"].get("UNMASKED_RENDERER_WEBGL"), "profile"),
            row("webgl", f"{label} vendor", cfg["webgl"]["unmaskedVendor"],
                info["parameters"].get("UNMASKED_VENDOR_WEBGL"), "profile")]
    if per_key:
        rows += [row("webgl", f"{label} {k}", v, param_value(r, paths, k), kind, keys=[k]) for k, v in params.items()]
    else:
        off = [k for k, v in params.items() if param_value(r, paths, k) != v]
        rows.append(row("webgl", f"{label} parameters that differ", [], off, kind, keys=off))
    if extensions is None:
        rows.append(row("webgl", f"{label} extensions", "webgl2 profile data", len(info["extensions"]), "nodata"))
    else:
        got = info["extensions"]
        rows.append(row("webgl", f"{label} extensions in profile order", f"{len(extensions)} profile extensions",
                        extension_diff(extensions, got), "profile", lambda v, e=extensions, x=got: e == x,
                        extension_keys(extensions, got)))
    if precision:
        off = [k for k, v in precision.items() if info["shaderPrecision"].get(k) != v]
        rows.append(row("webgl", f"{label} shader precision that differs", [], off, kind))
    rows += limit_rows(label, info.get("limits"), params, kind)
    return rows


def face_diff(page, scope):
    """The keys of a scope's WebGL face that differ from the page's (leak-test-fixes spec D2).
    A host shortfall is the same in every scope, so a difference is never host-fit."""
    if not isinstance(page, dict) or "parameters" not in page:
        return ["no page context"]
    if not isinstance(scope, dict) or "parameters" not in scope:
        return ["no context"]
    off = [] if scope.get("extensions") == page["extensions"] else ["extensions"]
    for part in ("parameters", "shaderPrecision", "limits"):
        mine = scope.get(part) or {}
        off += [f"{part}.{k}" for k, v in (page.get(part) or {}).items() if mine.get(k) != v]
    return off


def summary_rows(cfg, r):
    rows = []
    ext = cfg["webgl"]["extensions"]
    scopes = ("iframe", "crossSiteIframe", "sharedWorker", "serviceWorker", "dedicatedWorker")
    for where in (s for s in scopes if has_shared_worker(cfg) or s != "sharedWorker"):
        for key, version in (("webgl", 1), ("webgl2", 2)):
            s = g(r, f"{where}.{key}")
            rows.append(row("webgl", f"WebGL{version} renderer ({where})", cfg["webgl"]["unmaskedRenderer"],
                            g(s, "renderer"), "profile"))
            params, _, _, kind = gl_profile(cfg, version)
            rows.append(row("webgl", f"WebGL{version} MAX_TEXTURE_SIZE ({where})", params.get("MAX_TEXTURE_SIZE"),
                            g(s, "MAX_TEXTURE_SIZE"), kind, keys=["MAX_TEXTURE_SIZE"]))
            rows.append(row("webgl", f"WebGL{version} face that differs from the page ({where})", [],
                            face_diff(g(r, key), g(s, "face")), "profile"))
        rows.append(row("webgl", f"WebGL1 extension list hash ({where})", js_hash(",".join(ext)),
                        g(r, f"{where}.webgl.extensionHash"), "profile", keys=[ANY_EXTENSION]))
    return rows


def webgpu_rows(cfg, r):
    data = cfg.get("webgpu")
    rows = []
    for label, path in (("page", "webgpu"), ("worker", "dedicatedWorker.webgpu")):
        res = g(r, path)
        adapter = None if isinstance(res, dict) and res.get("present") is False else g(res, "adapter", res)
        if not data:
            rows.append(row("webgpu", f"adapter ({label}, no profile data: null)", None, adapter, "rule"))
            continue
        info = {k: (adapter or {}).get("info", {}).get(k) for k in data["info"]} if isinstance(adapter, dict) else adapter
        off = [k for k, v in data["limits"].items() if g(adapter, f"limits.{k}") != v]
        got_features = g(adapter, "features") or []
        missing_features = [f for f in data["features"] if f not in got_features]
        rows += [row("webgpu", f"adapter info ({label})", data["info"], info, "profile", keys=[NO_ADAPTER]),
                 row("webgpu", f"features ({label})", sorted(data["features"]), g(adapter, "features"), "profile",
                     keys=missing_features if all(f in data["features"] for f in got_features) else None),
                 row("webgpu", f"limits that differ ({label})", [], off, "profile", keys=off),
                 row("webgpu", f"requestDevice above maxTextureDimension2D ({label})", "OperationError",
                     g(res, "deviceAboveLimit"), "profile", lambda v: v not in (None, "ok"),
                     ["maxTextureDimension2D"])]
        missing = g(res, "missingFeature")
        if missing and missing not in data["features"]:
            rows.append(row("webgpu", f"requestDevice with {missing} ({label})", "TypeError",
                            g(res, "deviceMissingFeature"), "profile", lambda v: v not in (None, "ok")))
    return rows


def gpu_rows(cfg, r):
    rows = context_rows(cfg, r, 1, "WebGL1 (page)", "webgl", True)
    rows += context_rows(cfg, r, 2, "WebGL2 (page)", "webgl2", True)
    rows += context_rows(cfg, r, 1, "WebGL1 (worker)", "dedicatedWorker.webglFull", False)
    rows += context_rows(cfg, r, 2, "WebGL2 (worker)", "dedicatedWorker.webgl2Full", False)
    return rows + summary_rows(cfg, r) + webgpu_rows(cfg, r)
