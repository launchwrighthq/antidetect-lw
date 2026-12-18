"""Rows that compare one probe result with the device config it ran with.

Each row is (group, name, want, got, kind). kind "profile" compares with a config
value, "rule" with a spec rule that holds while the config has no data for that
surface, "nodata" and "info" never fail. A profile or rule row fails when
want != got, or when want is a callable that returns False for got.
"""

import json

GL_KEYS_NOT_SHARED = {"VERSION", "SHADING_LANGUAGE_VERSION"}
GENERICS = (("sans-serif", "sansSerif"), ("serif", "serif"), ("monospace", "monospace"),
            ("system-ui", "systemUi"), ("cursive", "cursive"), ("fantasy", "fantasy"))
WIDTH_TOLERANCE_PX = 0.5
BOX_TOLERANCE = 0.01
LIMIT_ABOVE_ERROR = {"MAX_COMBINED_TEXTURE_IMAGE_UNITS": "INVALID_ENUM"}
# Android vendor faces with no file in the font store: SamsungOne of One UI 6
# and 7 ("sec" from Android 14), OnePlus Sans ("sys-sans-en") and the Roboto
# Thin of One UI 3 ("sans-serif-thin" on the Galaxy M32). The BrowserStack
# widths in research/browserstack/ match no AOSP face and no face of the source
# phone that tools/collect-os-fonts.sh adds. The owner accepted these gaps
# (spec A6): their rows read "accepted", not FAIL. A family of
# KNOWN_GAP_FAMILIES gives a "known gap" row, which fails.
KNOWN_GAP_FAMILIES = {}
KNOWN_GAP_REASON = {"android": "no redistributable file"}
ACCEPTED_GAP_FAMILIES = {"android": {"sec", "sys-sans-en", "sans-serif-thin"}}
# Shape hashes of the Samsung emoji faces in research/browserstack/README.md
# that the source phone face does not draw:
# One UI 6 and 7 (ea92448c) ink 941 pixels where it inks 909. The One UI 3 and 4
# face (9c7896a5) passes: android-11 and android-12 serve the source phone face
# without Emoji 14.0 and later (tools/collect-os-fonts.sh, subset_phone_emoji).
KNOWN_GAP_EMOJI_SHAPES = set()
ACCEPTED_GAP_EMOJI_SHAPES = {"ea92448c"}


def g(obj, path, default=None):
    for part in path.split("."):
        if not isinstance(obj, dict) or part not in obj:
            return default
        obj = obj[part]
    return obj


def js_hash(text):
    h = 0x811C9DC5
    for ch in text:
        h = ((h ^ ord(ch)) * 0x01000193) & 0xFFFFFFFF
    return format(h, "x")


def os_family(cfg):
    return {"Win32": "windows", "MacIntel": "mac"}.get(cfg["navigator"]["platform"],
                                                       "android" if cfg["navigator"]["userAgentData"]["mobile"] else "linux")


def has_shared_worker(cfg):
    # Chrome 141 on Android has no SharedWorker (platform_checks.py).
    return os_family(cfg) != "android"


def widths_close(got, want):
    return (isinstance(got, list) and isinstance(want, list) and len(got) == len(want)
            and all(isinstance(a, (int, float)) and abs(a - b) <= WIDTH_TOLERANCE_PX for a, b in zip(got, want)))


def accept_language(languages):
    parts = [lang if i == 0 else f"{lang};q={max(10 - i, 1) / 10:g}" for i, lang in enumerate(languages)]
    return ",".join(parts)


def lower_keys(d):
    return {k.lower(): v for k, v in (d or {}).items()} if isinstance(d, dict) else {}


def navigator_rows(cfg, r):
    n, uad = cfg["navigator"], cfg["navigator"]["userAgentData"]
    fetch = lower_keys(g(r, "headers./echo"))
    rows = []
    scopes = ("navigator", "iframe.navigator", "crossSiteIframe.navigator", "dedicatedWorker.navigator",
              "sharedWorker.navigator", "serviceWorker.navigator")
    for where in (s for s in scopes if has_shared_worker(cfg) or not s.startswith("sharedWorker")):
        label = where.split(".")[0] if "." in where else "page"
        rows += [("navigator", f"cores ({label})", n["hardwareConcurrency"], g(r, where + ".hardwareConcurrency"), "profile"),
                 ("navigator", f"memory ({label})", n["deviceMemory"], g(r, where + ".deviceMemory"), "profile"),
                 ("navigator", f"platform ({label})", n["platform"], g(r, where + ".platform"), "profile"),
                 ("navigator", f"user agent ({label})", n["userAgent"], g(r, where + ".userAgent"), "profile")]
    rows += [
        ("navigator", "memory header", str(n["deviceMemory"]), fetch.get("sec-ch-device-memory"), "profile"),
        ("navigator", "user agent header", n["userAgent"], fetch.get("user-agent"), "profile"),
        ("navigator", "Sec-CH-UA-Platform header", f'"{uad["platform"]}"', fetch.get("sec-ch-ua-platform"), "profile"),
        ("navigator", "Sec-CH-UA-Mobile header", "?1" if uad["mobile"] else "?0", fetch.get("sec-ch-ua-mobile"), "profile"),
        ("navigator", "platformVersion (page)", uad["platformVersion"], g(r, "high.platformVersion"), "profile"),
        ("navigator", "platformVersion (worker)", uad["platformVersion"], g(r, "dedicatedWorker.high.platformVersion"), "profile"),
        ("navigator", "platformVersion header", f'"{uad["platformVersion"]}"', fetch.get("sec-ch-ua-platform-version"), "profile"),
        ("navigator", "architecture", uad["architecture"], g(r, "high.architecture"), "profile"),
        ("navigator", "architecture header", f'"{uad["architecture"]}"', fetch.get("sec-ch-ua-arch"), "profile"),
        ("navigator", "model", uad["model"], g(r, "high.model"), "profile"),
        ("navigator", "maxTouchPoints", n["maxTouchPoints"], g(r, "navigator.maxTouchPoints"), "profile"),
        ("navigator", "languages", n["languages"], g(r, "navigator.languages"), "profile"),
        ("navigator", "Accept-Language header", accept_language(n["languages"]), fetch.get("accept-language"), "profile"),
        ("navigator", "webdriver (CDP artifact)", False, g(r, "navigator.webdriver"), "info"),
        ("navigator", "timezone (page)", cfg["timezone"], g(r, "navigator.timezone"), "profile"),
        ("navigator", "timezone (worker)", cfg["timezone"], g(r, "dedicatedWorker.navigator.timezone"), "profile"),
        ("navigator", "battery level", cfg["battery"]["level"], g(r, "battery.level"), "profile"),
        ("navigator", "media device kinds", [d["kind"] for d in cfg["mediaDevices"]], g(r, "mediaDevices"), "profile"),
    ]
    return rows


def window_rows(s, sc, tag):
    inside_x = lambda v: isinstance(v, list) and v[0] >= 0 and v[0] + v[1] <= s["width"]
    inside_y = lambda v: isinstance(v, list) and v[0] >= 0 and v[0] + v[1] <= s["height"]
    return [
        ("screen", f"outerWidth <= availWidth{tag}", f"<= {s['availWidth']}",
         sc.get("outerWidth"), "profile", lambda v: isinstance(v, int) and v <= s["availWidth"]),
        ("screen", f"outerHeight <= availHeight{tag}", f"<= {s['availHeight']}",
         sc.get("outerHeight"), "profile", lambda v: isinstance(v, int) and v <= s["availHeight"]),
        ("screen", f"innerWidth <= availWidth{tag}", f"<= {s['availWidth']}",
         sc.get("innerWidth"), "profile", lambda v: isinstance(v, int) and v <= s["availWidth"]),
        ("screen", f"screenX + outerWidth inside screen{tag}", f"0 <= x, x + w <= {s['width']}",
         [sc.get("screenX"), sc.get("outerWidth")], "profile", inside_x),
        ("screen", f"screenY + outerHeight inside screen{tag}", f"0 <= y, y + h <= {s['height']}",
         [sc.get("screenY"), sc.get("outerHeight")], "profile", inside_y),
        ("screen", f"device-width media feature{tag}", s["width"], sc.get("mqDeviceWidth"), "profile"),
        ("screen", f"device-height media feature{tag}", s["height"], sc.get("mqDeviceHeight"), "profile"),
    ]


def box_rows(r, mobile):
    """Spec 3.3 readable size, desktop only: the box in device pixels equals the
    no-profile box within 1 %. A phone page draws scaled to fit by D38."""
    if mobile:
        return [("screen", "100 CSS px box (phone: not covered by spec 3.3)", "-", r.get("box"), "info")]
    box, base = r.get("box"), r.get("boxBaseline")
    if not box or not base:
        return [("screen", "100 CSS px box vs no profile", "box and baseline", "none", "nodata")]
    near = lambda a, b: b > 0 and abs(a - b) <= BOX_TOLERANCE * b
    return [("screen", "100 CSS px box in device px vs no profile (1 %)", f"{base['width']}x{base['height']}",
             f"{box['width']}x{box['height']}", "profile",
             lambda v: near(box["width"], base["width"]) and near(box["height"], base["height"]))]


def screen_rows(cfg, r, headful):
    s, mobile = cfg["screen"], cfg["navigator"]["userAgentData"]["mobile"]
    sc = r.get("screen") or {}
    fetch, frame = lower_keys(g(r, "headers./echo")), lower_keys((r.get("headers") or {}).get("/frame.html"))
    cross = lower_keys(next((v for k, v in (r.get("headers") or {}).items()
                             if k.startswith("localhost") and k.endswith("/frame.html")), None))
    num = lambda v: float(v) if v not in (None, "") else None
    rows = [
        ("screen", "screen width x height", f'{s["width"]}x{s["height"]}', f'{sc.get("width")}x{sc.get("height")}', "profile"),
        ("screen", "screen avail size", f'{s["availWidth"]}x{s["availHeight"]}', f'{sc.get("availWidth")}x{sc.get("availHeight")}', "profile"),
        ("screen", "colorDepth", s["colorDepth"], sc.get("colorDepth"), "profile"),
        ("screen", "orientation", s["orientation"]["type"], sc.get("orientation"), "profile"),
        ("screen", "devicePixelRatio (page)", s["devicePixelRatio"], sc.get("dpr"), "profile"),
        ("screen", "devicePixelRatio (iframe)", s["devicePixelRatio"], g(r, "iframe.screen.dpr"), "profile"),
        ("screen", "devicePixelRatio (cross-site iframe)", s["devicePixelRatio"], g(r, "crossSiteIframe.screen.dpr"), "profile"),
        ("screen", "resolution media feature", s["devicePixelRatio"], sc.get("mqResolution"), "profile"),
        ("screen", "Sec-CH-DPR header (fetch)", float(s["devicePixelRatio"]), num(fetch.get("sec-ch-dpr")), "profile"),
        ("screen", "Sec-CH-DPR header (iframe)", float(s["devicePixelRatio"]), num(frame.get("sec-ch-dpr")), "profile"),
        ("screen", "Sec-CH-DPR header (cross-site iframe)", float(s["devicePixelRatio"]), num(cross.get("sec-ch-dpr")), "profile"),
        ("screen", "screen.width (cross-site iframe)", s["width"], g(r, "crossSiteIframe.screen.width"), "profile"),
        ("screen", "device-width media feature (cross-site iframe)", s["width"],
         g(r, "crossSiteIframe.screen.mqDeviceWidth"), "profile"),
    ]
    rows += window_rows(s, sc, "")
    rows += box_rows(r, mobile)
    pointer_kind = "profile" if headful else "info"
    rows += [("screen", "pointer media feature", "coarse" if mobile else "fine", sc.get("pointer"), pointer_kind),
             ("screen", "hover media feature", "none" if mobile else "hover", sc.get("hover"), pointer_kind)]
    if "afterMaximize" in r:
        rows += window_rows(s, g(r, "afterMaximize.screen", {}), " (maximized)")
    return rows


def capped(names):
    return names[:12] + (["..."] if len(names) > 12 else [])


def known_gap(cfg):
    return KNOWN_GAP_FAMILIES.get(os_family(cfg), set())


def accepted_gap(cfg):
    return ACCEPTED_GAP_FAMILIES.get(os_family(cfg), set())


def gap_label(cfg, where):
    return f"known gap: {KNOWN_GAP_REASON.get(os_family(cfg), 'no source')} ({where})"


def accepted_label(where):
    return f"accepted gap: vendor face, spec A6 ({where})"


def presence_rows(cfg, fonts, where, ref, no_ref):
    """The real OS run decides presence: a listed family the reference shows
    absent must be absent in the engine too. Without a reference the row reads nodata."""
    if not isinstance(fonts, dict) or "presence" not in fonts:
        return [("fonts", f"font probe ({where})", "result", fonts, "profile")]
    presence, own, listed = fonts["presence"], os_family(cfg), cfg["fonts"]
    gap, accepted = known_gap(cfg), accepted_gap(cfg)
    foreign = [f for os, names in fonts["otherOs"].items() if os != own
               for f in names if presence.get(f) and f not in listed]
    rows = [("fonts", f"other-OS families absent ({where})", [], foreign, "profile")]
    ref_presence = g(ref, "fonts.presence", {}) if ref else {}
    uncovered = [f for f in listed if f not in ref_presence]
    if uncovered:
        rows.append(("fonts", f"device families, no OS reference ({where})", no_ref or "reference run",
                     capped([f for f in uncovered if not presence.get(f)]), "nodata"))
    covered = [f for f in listed if f in ref_presence]
    return rows + [
        ("fonts", f"device families present ({where})", [],
         capped([f for f in covered if ref_presence[f] and f not in gap | accepted and not presence.get(f)]),
         "profile"),
        ("fonts", f"families the real OS lacks absent ({where})", [],
         [f for f in covered if not ref_presence[f] and presence.get(f)], "profile"),
        ("fonts", gap_label(cfg, where), [],
         [f for f in covered if ref_presence[f] and f in gap and not presence.get(f)], "profile"),
        ("fonts", accepted_label(where), [],
         [f for f in covered if ref_presence[f] and f in accepted and not presence.get(f)], "accepted")]


def width_rows(cfg, r, ref, no_ref):
    if ref is None:
        return [("fonts", "test-string widths vs measured OS", "reference file", no_ref, "nodata")]
    want, got = g(ref, "fonts.widths", {}), g(r, "fonts.widths", {})
    gap, accepted = known_gap(cfg), accepted_gap(cfg)
    off = [f for f in cfg["fonts"] if f in want and not widths_close(got.get(f), want[f])]
    return [("fonts", "test-string widths within 0.5 px", [],
             capped([f for f in off if f not in gap | accepted]), "profile"),
            ("fonts", gap_label(cfg, "widths"), [], [f for f in off if f in gap], "profile"),
            ("fonts", accepted_label("widths"), [], [f for f in off if f in accepted], "accepted")]


def generic_rows(cfg, r, ref):
    """A CSS generic passes when its widths equal the OS reference. Without a
    reference, it must resolve to the config default or to a listed family."""
    generics, want, rows = g(r, "fonts.generics", {}), cfg.get("genericFonts") or {}, []
    for css, key in GENERICS:
        ref_widths = ((ref or {}).get("fonts", {}).get("generics", {}).get(css) or {}).get("widths")
        got = generics.get(css) or {}
        if ref_widths:
            rows.append(("fonts", f"{css} widths equal the OS reference", ref_widths, got.get("widths"), "profile",
                         lambda v, w=ref_widths: widths_close(v, w)))
        elif want.get(key):
            rows.append(("fonts", f"{css} resolves to", want[key], got.get("matches"), "profile",
                         lambda v, w=want[key]: isinstance(v, list) and w in v))
        elif css in ("sans-serif", "serif", "monospace"):
            rows.append(("fonts", f"{css} resolves to a listed family", "any listed family", got.get("matches"),
                         "rule", lambda v: isinstance(v, list) and len(v) > 0))
    return rows


def emoji_rows(cfg, r, ref, no_ref):
    """The emoji face comes from the config, else from the reference run. A
    reference face in KNOWN_GAP_EMOJI_SHAPES gives known-gap width and shape rows."""
    got = g(r, "emoji.resolvesTo")
    emoji = cfg.get("emojiFamily") or ((g(ref, "emoji.resolvesTo") or [None])[0] if ref else None)
    listed = {name.lower() for name in cfg.get("fonts", [])}
    if emoji and emoji.lower() not in listed:
        # Chrome on Android matches no emoji font by name (BrowserStack,
        # 2026-11-20); the engine keeps an unlisted emoji face fallback-only.
        rows = [("emoji", "emoji face not matchable by name (unlisted)", [], got, "profile",
                 lambda v: v == [])]
    elif emoji:
        rows = [("emoji", "emoji face", emoji, got, "profile", lambda v, e=emoji: isinstance(v, list) and e in v)]
    else:
        rows = [("emoji", "emoji face (no OS profile emoji, no reference)", "measured device data", got, "nodata")]
    if ref is None:
        return rows + [("emoji", "emoji widths and shape vs measured OS", "reference file", no_ref, "nodata")]
    inked = g(ref, "emoji.shape.inked", 0)
    shape_hash = g(ref, "emoji.shape.hash")
    kind = "accepted" if shape_hash in ACCEPTED_GAP_EMOJI_SHAPES else "profile"
    if kind == "accepted":
        widths_name, shape_name = accepted_label("emoji widths"), accepted_label("emoji shape")
    elif shape_hash in KNOWN_GAP_EMOJI_SHAPES:
        widths_name, shape_name = gap_label(cfg, "emoji widths"), gap_label(cfg, "emoji shape")
    else:
        widths_name, shape_name = "emoji widths within 0.5 px", "emoji shape (inked pixels, 2 %)"
    return rows + [
        ("emoji", widths_name, g(ref, "emoji.widths"), g(r, "emoji.widths"), kind,
         lambda v, w=g(ref, "emoji.widths"): widths_close(v, w)),
        ("emoji", shape_name, inked, g(r, "emoji.shape.inked"), kind,
         lambda v: isinstance(v, int) and abs(v - inked) <= 0.02 * max(inked, 1))]


def font_rows(cfg, r, ref, no_ref):
    rows = presence_rows(cfg, r.get("fonts"), "page", ref, no_ref)
    rows += presence_rows(cfg, g(r, "crossSiteIframe.fonts"), "cross-site iframe", ref, no_ref)
    rows += presence_rows(cfg, g(r, "dedicatedWorker.fonts"), "worker", ref, no_ref)
    rows += width_rows(cfg, r, ref, no_ref)
    rows += generic_rows(cfg, r, ref)
    mobile = cfg["navigator"]["userAgentData"]["mobile"]
    rows.append(("fonts", "queryLocalFonts exists", "undefined" if mobile else "function",
                 g(r, "localFontAccess.queryLocalFonts"), "profile"))
    return rows + emoji_rows(cfg, r, ref, no_ref)


def voice_rows(cfg, r):
    voices, got = cfg.get("voices"), g(r, "voices.voices")
    if not voices:
        return [("voices", "getVoices() (no profile data: empty)", [], got, "rule"),
                ("voices", "speak() events", "start, end", g(r, "speak.events"), "nodata")]
    keys = sorted({k for v in voices for k in v})
    trimmed = [{k: v.get(k) for k in keys} for v in got] if isinstance(got, list) else got
    events = [e["type"] for e in g(r, "speak.events", [])]
    return [("voices", "getVoices()", voices, trimmed, "profile"),
            ("voices", "speak() fires start and end", True, "start" in events and "end" in events, "profile")]


def plugin_rows(cfg, r):
    names = [p["name"] for p in cfg["plugins"]]
    return [("plugins", "navigator.plugins", names, g(r, "plugins.plugins"), "profile"),
            ("plugins", "navigator.mimeTypes", [m["type"] for m in cfg["mimeTypes"]], g(r, "plugins.mimeTypes"), "profile"),
            ("plugins", "pdfViewerEnabled", len(names) > 0, g(r, "plugins.pdfViewerEnabled"), "profile"),
            ("plugins", "plugins (cross-site iframe)", len(names), g(r, "crossSiteIframe.plugins"), "profile"),
            ("noise", "canvas hash (per seed)", "-", r.get("canvasHash"), "info"),
            ("noise", "audio hash (per seed)", "-", r.get("audioHash"), "info")]
