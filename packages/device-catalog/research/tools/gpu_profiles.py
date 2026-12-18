"""Write data/gpu/<gpu-key>.json from the measured probe runs (spec 2.8, D12, D15).

  python3 research/tools/gpu_profiles.py           write every GPU profile
  python3 research/tools/gpu_profiles.py --check   exit 1 when a file differs from the runs

research/public/family-rule.md gives the family rule and the Chromium 141 source of each
constant below. A desktop profile comes from a Chrome 141 run. A phone profile comes from the
BrowserStack run of a catalog phone with that GPU, on the Chrome of the phone. The script reads
only files in this package and the standard library.
"""

import argparse
import json
import re
import sys
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

PACKAGE = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(PACKAGE / "python"))

from antidetect_device_catalog import load_profiles, os_key_for  # noqa: E402

DATA = PACKAGE / "data"
FAMILY_RULE = "research/public/family-rule.md"

# Exposed by default: gpu/command_buffer/service/webgpu_decoder_impl.cc IsFeatureExposed, a
# FeatureState::Stable entry in dawn/native/Features.cpp, and a GPUFeatureName in Blink.
CHROME141_FEATURES = frozenset({
    "core-features-and-limits", "depth-clip-control", "depth32float-stencil8",
    "texture-compression-bc", "texture-compression-bc-sliced-3d", "texture-compression-etc2",
    "texture-compression-astc", "texture-compression-astc-sliced-3d", "timestamp-query",
    "indirect-first-instance", "shader-f16", "rg11b10ufloat-renderable", "bgra8unorm-storage",
    "float32-filterable", "float32-blendable", "clip-distances", "dual-source-blending",
    "subgroups",
})
# gpu_supported_limits.idl without the four [RuntimeEnabled=WebGPUCompatibilityMode] limits.
CHROME141_LIMITS = frozenset({
    "maxTextureDimension1D", "maxTextureDimension2D", "maxTextureDimension3D",
    "maxTextureArrayLayers", "maxBindGroups", "maxBindGroupsPlusVertexBuffers",
    "maxBindingsPerBindGroup", "maxDynamicUniformBuffersPerPipelineLayout",
    "maxDynamicStorageBuffersPerPipelineLayout", "maxSampledTexturesPerShaderStage",
    "maxSamplersPerShaderStage", "maxStorageBuffersPerShaderStage",
    "maxStorageTexturesPerShaderStage", "maxUniformBuffersPerShaderStage",
    "maxUniformBufferBindingSize", "maxStorageBufferBindingSize",
    "minUniformBufferOffsetAlignment", "minStorageBufferOffsetAlignment", "maxVertexBuffers",
    "maxBufferSize", "maxVertexAttributes", "maxVertexBufferArrayStride",
    "maxInterStageShaderVariables", "maxColorAttachments", "maxColorAttachmentBytesPerSample",
    "maxComputeWorkgroupStorageSize", "maxComputeInvocationsPerWorkgroup",
    "maxComputeWorkgroupSizeX", "maxComputeWorkgroupSizeY", "maxComputeWorkgroupSizeZ",
    "maxComputeWorkgroupsPerDimension",
})
# gpu_adapter_info.idl attributes that need no WebGPUDeveloperFeatures flag.
CHROME141_INFO = ("vendor", "architecture", "device", "description", "subgroupMinSize",
                  "subgroupMaxSize", "isFallbackAdapter")
# RegisterExtension calls of webgl_rendering_context.cc and webgl2_rendering_context.cc,
# without the kDraftExtension ones.
COMMON_EXTENSIONS = {
    "EXT_clip_control", "EXT_color_buffer_half_float", "EXT_depth_clamp", "EXT_float_blend",
    "EXT_polygon_offset_clamp", "EXT_texture_compression_bptc", "EXT_texture_compression_rgtc",
    "EXT_texture_filter_anisotropic", "EXT_texture_mirror_clamp_to_edge",
    "KHR_parallel_shader_compile", "OES_texture_float_linear", "WEBGL_blend_func_extended",
    "WEBGL_compressed_texture_astc", "WEBGL_compressed_texture_etc",
    "WEBGL_compressed_texture_etc1", "WEBGL_compressed_texture_pvrtc",
    "WEBGL_compressed_texture_s3tc", "WEBGL_compressed_texture_s3tc_srgb",
    "WEBGL_debug_renderer_info", "WEBGL_debug_shaders", "WEBGL_lose_context", "WEBGL_multi_draw",
    "WEBGL_polygon_mode",
}
CHROME141_EXTENSIONS = {
    "webgl": frozenset(COMMON_EXTENSIONS | {
        "ANGLE_instanced_arrays", "EXT_blend_minmax", "EXT_disjoint_timer_query",
        "EXT_frag_depth", "EXT_shader_texture_lod", "EXT_sRGB", "OES_element_index_uint",
        "OES_fbo_render_mipmap", "OES_standard_derivatives", "OES_texture_float",
        "OES_texture_half_float", "OES_texture_half_float_linear", "OES_vertex_array_object",
        "WEBGL_color_buffer_float", "WEBGL_depth_texture", "WEBGL_draw_buffers",
    }),
    "webgl2": frozenset(COMMON_EXTENSIONS | {
        "EXT_color_buffer_float", "EXT_conservative_depth", "EXT_disjoint_timer_query_webgl2",
        "EXT_render_snorm", "EXT_texture_norm16", "NV_shader_noperspective_interpolation",
        "OES_draw_buffers_indexed", "OES_sample_variables",
        "OES_shader_multisample_interpolation", "OVR_multiview2", "WEBGL_clip_cull_distance",
        "WEBGL_provoking_vertex", "WEBGL_render_shared_exponent", "WEBGL_stencil_texturing",
    }),
}
# The device file holds these two, so a GPU profile leaves them out.
DEVICE_PARAMETERS = ("UNMASKED_RENDERER_WEBGL", "UNMASKED_VENDOR_WEBGL")
# Dawn Metal reads both from [MTLDevice maxBufferLength], which no family fixes.
METAL_DEVICE_LIMITS = ("maxBufferSize", "maxStorageBufferBindingSize")

# Chrome 121 is the first Chrome with WebGPU on Android, so an older run says nothing about it.
ANDROID_WEBGPU_MAJOR = 121
BLOCKS = ("webgl", "webgl2", "webgpu", "check")


@dataclass(frozen=True)
class Measured:
    gpu: str
    run: str
    backend: str
    note: str
    twins: tuple[str, ...] = ()
    # The Dawn identity of a GPU that the run measured with no WebGPU adapter, from gpu_info.json.
    family: str = ""


MEASURED = {
    "apple-m4": Measured(
        "Apple M4", "research/chrome141/macos-26.5-apple-m4.json", "ANGLE Metal, Dawn Metal",
        "Real Apple M4 GPU, measured on macOS 26.5 from a background session."),
    "apple-m1": Measured(
        "Apple M1", "research/browserstack/macos-14.json", "ANGLE Metal, Dawn Metal",
        "Real Apple M1 GPU of a BrowserStack macOS 14.3 host. The macOS 15.4 run on an M1 "
        "(research/browserstack/macos-15.json) gives the same values.",
        ("research/browserstack/macos-15.json",)),
    "rtx4090-laptop": Measured(
        "NVIDIA GeForce RTX 4090 Laptop GPU", "research/chrome141/windows-11-rtx4090-laptop.json",
        "ANGLE D3D11, Dawn D3D12", "Real RTX 4090 Laptop GPU, selected by its adapter LUID."),
    "intel-uhd-a788": Measured(
        "Intel UHD Graphics 0xA788", "research/chrome141/windows-11-intel-uhd.json",
        "ANGLE D3D11, Dawn D3D12", "Real Intel UHD Graphics (0xA788), the default adapter."),
    "intel-adl-gt2-linux": Measured(
        "Intel Iris Xe Graphics (ADL GT2, 8086:46A6)",
        "research/linux-laptop-adl/ubuntu-26.04-adl-gt2-chrome141-desktop-gl.json",
        "ANGLE desktop OpenGL 4.6 (GLX, Mesa iris)",
        "Real Intel Iris Xe (Alder Lake-P GT2) of linux-laptop-adl on the Mesa iris driver.",
        family="the vendor intel, the architecture gen-12lp (Dawn gpu_info.json, and the adapter "
               "of research/linux-laptop-adl/"
               "ubuntu-26.04-adl-gt2-chrome141-desktop-gl-webgpu.json)"),
}


def metal(gpu: str) -> str:
    return f"ANGLE (Apple, ANGLE Metal Renderer: {gpu}, Unspecified Version)"


def d3d11(vendor: str, gpu: str) -> str:
    return f"ANGLE ({vendor}, {gpu} Direct3D11 vs_5_0 ps_5_0, D3D11)"


# Catalog renderer -> the measured GPU of the same vendor, architecture family and backend.
TARGETS = {
    metal("Apple M1"): "apple-m1",
    **{metal(gpu): "apple-m4" for gpu in ("Apple M4", "Apple M1 Pro", "Apple M2", "Apple M2 Pro",
                                          "Apple M3")},
    **{d3d11("NVIDIA", f"NVIDIA GeForce {gpu}"): "rtx4090-laptop" for gpu in (
        "RTX 4060 Laptop GPU (0x000028A0)", "RTX 4060 Laptop GPU (0x000028E0)",
        "RTX 4070 Laptop GPU (0x00002860)", "RTX 4070 SUPER (0x00002783)")},
    **{d3d11("Intel", f"Intel(R) Iris(R) Xe Graphics (0x0000{device})"): "intel-uhd-a788"
       for device in ("46A6", "46A8", "9A49", "A7A0", "A7A1")},
    "ANGLE (Intel, Mesa Intel(R) Graphics (RPL-P), OpenGL 4.6)": "intel-adl-gt2-linux",
}


class ProfileError(Exception):
    pass


ANGLE_GLES = re.compile(r"ANGLE \(([^,]+), (.+), OpenGL ES [0-9.]+\)")


def gpu_key(renderer: str) -> str:
    """Equal to gpu_key of the Python reader: the ANGLE OpenGL ES form of Chrome on Android
    gives the key of the driver renderer inside it."""
    wrapped = ANGLE_GLES.fullmatch(renderer)
    inner = wrapped.group(2) if wrapped else renderer
    return re.sub(r"[^a-z0-9]+", "-", inner.lower()).strip("-")


def read_json(relative: str) -> dict:
    return json.loads((PACKAGE / relative).read_text(encoding="utf-8"))


@dataclass(frozen=True)
class Run:
    """One probe run. A BrowserStack file holds the probe result under result."""

    file: str
    head: dict
    probe: dict

    @property
    def renderer(self) -> str:
        return self.probe["webgl"]["parameters"]["UNMASKED_RENDERER_WEBGL"]

    @property
    def major(self) -> int:
        return int(self.head["chromeVersion"].split(".")[0])

    @property
    def version(self) -> tuple[int, ...]:
        return tuple(int(part) for part in self.head["chromeVersion"].split("."))

    @property
    def host(self) -> str:
        if "host" in self.head:
            return self.head["host"]
        target, version = self.head["target"], self.probe["high"]["platformVersion"]
        if "device" in target:
            return f"BrowserStack real device {target['device']}, Android {version}"
        return f"BrowserStack Automate, {target['os']} {target['osVersion']} ({version})"


def load_run(relative: str) -> Run:
    head = read_json(relative)
    return Run(relative, head, head.get("result", head))


def catalog_devices() -> list[dict]:
    return [json.loads(path.read_text(encoding="utf-8"))
            for path in sorted((DATA / "devices").glob("*.json"))]


def unmasked_vendor(renderer: str) -> str:
    """The one WebGL unmasked vendor that the catalog devices of this renderer report."""
    vendors = {
        device["device"]["webgl"]["unmaskedVendor"] for device in catalog_devices()
        if device["device"]["webgl"]["unmaskedRenderer"] == renderer
    }
    if len(vendors) != 1:
        raise ProfileError(f"{renderer}: catalog devices give the unmasked vendors {vendors}")
    return vendors.pop()


def dawn_identities(key: str) -> dict[str | None, tuple[str, str]]:
    """The Dawn 141 vendor and architecture of research/public/<key>.json, by OS key, or under
    None when one value holds for every OS key. An unknown architecture is "", as Dawn reports
    for a device id outside its table. Empty when Chrome 141 blocks the adapter."""
    value = read_json(f"research/public/{key}.json")["webgpu"]["info"]["value"]
    if value is None:
        return {}
    infos = {None: value} if "vendor" in value else value
    return {os_key: (info["vendor"], info["architecture"] or "") for os_key, info in infos.items()}


def kept(names: list[str], allowed: frozenset[str], where: str, dropped: list[str]) -> list[str]:
    dropped += [f"{where} {name}" for name in names if name not in allowed]
    return [name for name in names if name in allowed]


def webgl_block(run: Run, context: str, dropped: list[str]) -> dict:
    """A parameter that getParameter answered with null has no value: the Android WebGL1 runs
    give null for MAX_DRAW_BUFFERS and MAX_COLOR_ATTACHMENTS, as WEBGL_draw_buffers is off."""
    measured = run.probe[context]
    dropped += [f"{context} parameter {name}, which is null"
                for name, value in measured["parameters"].items() if value is None]
    return {
        "parameters": {
            name: value for name, value in measured["parameters"].items()
            if name not in DEVICE_PARAMETERS and value is not None
        },
        "extensions": kept(measured["extensions"], CHROME141_EXTENSIONS[context], context, dropped),
        "shaderPrecision": measured["shaderPrecision"],
    }


def webgpu_block(run: Run, identity: tuple[str, str], left_out: tuple[str, ...],
                 dropped: list[str]) -> dict:
    adapter = run.probe["webgpu"]["adapter"]
    info = {name: adapter["info"][name] for name in CHROME141_INFO}
    info["vendor"], info["architecture"] = identity
    limits = adapter["limits"]
    names = kept(list(limits), CHROME141_LIMITS, "webgpu limit", dropped)
    return {
        "info": info,
        "features": kept(adapter["features"], CHROME141_FEATURES, "webgpu feature", dropped),
        "limits": {name: limits[name] for name in names if name not in left_out},
    }


def blocks(run: Run, identity: tuple[str, str] | None, left_out: tuple[str, ...],
           dropped: list[str]) -> dict:
    """webgl, webgl2, webgpu (when the run has an adapter) and check of one run."""
    found = {"webgl": webgl_block(run, "webgl", dropped),
             "webgl2": webgl_block(run, "webgl2", dropped)}
    if run.probe["webgpu"].get("adapter"):
        if identity is None:
            raise ProfileError(f"{run.file}: an adapter, but Chrome 141 blocks this GPU")
        found["webgpu"] = webgpu_block(run, identity, left_out, dropped)
    found["check"] = {
        "webglLimits": run.probe["webgl"]["limits"],
        "webgl2Limits": run.probe["webgl2"]["limits"],
    }
    if "deviceAboveLimit" in run.probe["webgpu"]:
        found["check"]["webgpuDeviceAboveLimit"] = run.probe["webgpu"]["deviceAboveLimit"]
    return found


def base_source(run: Run, file: str, inferred: bool, note: str) -> dict:
    return {"source": run.head["source"], "host": run.host,
            "chromeVersion": run.head["chromeVersion"], "date": run.head["date"],
            "method": run.head["method"], "file": file, "inferred": inferred, "note": note}


def measured_on(run: Run, gpu: str) -> dict:
    return {"gpu": gpu, "renderer": run.renderer, "file": run.file,
            "chromeVersion": run.head["chromeVersion"], "date": run.head["date"]}


def family_source(run: Run, measured: Measured, renderer: str, inferred: bool,
                  left_out: tuple[str, ...]) -> dict:
    source = base_source(run, measured.run, inferred, measured.note)
    if inferred:
        adapter = run.probe["webgpu"].get("adapter")
        if adapter:
            family = (f"the vendor {adapter['info']['vendor']}, the architecture "
                      f"{adapter['info']['architecture']}")
            webgpu = (f" webgpu.info vendor and architecture come from "
                      f"research/public/{gpu_key(renderer)}.json.")
        else:
            family, webgpu = measured.family, " Chrome 141 gives no WebGPU adapter on Linux."
        source["note"] = (f"Inferred by the family rule of {FAMILY_RULE}: {family} and the "
                          f"backends {measured.backend} of the measured {measured.gpu}.{webgpu}")
        if left_out:
            source["note"] += f" Left out, as the family does not fix them: {', '.join(left_out)}."
        source["measuredOn"] = measured_on(run, measured.gpu)
    return source


def os_identity_overrides(key: str, base: dict, identities: dict, source: dict) -> dict:
    """An osOverrides entry for each OS key whose Dawn identity differs from the base one."""
    overrides = {}
    for os_key, identity in sorted((k, v) for k, v in identities.items() if k is not None):
        if "webgpu" not in base or identity == (base["webgpu"]["info"]["vendor"],
                                                base["webgpu"]["info"]["architecture"]):
            continue
        webgpu = json.loads(json.dumps(base["webgpu"]))
        webgpu["info"]["vendor"], webgpu["info"]["architecture"] = identity
        note = (f"Dawn 141 reports the architecture {identity[1]} on {os_key} "
                f"(research/public/{key}.json). The other values come from {source['file']}; "
                f"no run measured this GPU on {os_key}.")
        overrides[os_key] = {"webgpu": webgpu,
                             "source": {**{k: v for k, v in source.items() if k != "note"},
                                        "inferred": True, "note": note}}
    return overrides


def build_family(renderer: str) -> tuple[dict, list[str], list[str]]:
    measured = MEASURED[TARGETS[renderer]]
    run = load_run(measured.run)
    if run.major != 141:
        raise ProfileError(f"{measured.run}: Chrome {run.head['chromeVersion']}, not 141")
    inferred = renderer != run.renderer
    key = gpu_key(renderer)
    identities = dawn_identities(key)
    adapter = run.probe["webgpu"].get("adapter")
    measured_identity = ((adapter["info"]["vendor"], adapter["info"]["architecture"])
                         if adapter else None)
    if measured_identity is None:
        if identities:
            raise ProfileError(f"{renderer}: Chrome 141 gives it an adapter, {measured.run} none")
    elif measured_identity not in identities.values():
        raise ProfileError(f"{renderer}: no Dawn identity {sorted(identities.values())} is the "
                           f"measured {measured_identity}")
    if inferred and identities and len(set(identities.values())) != 1:
        raise ProfileError(f"{renderer}: an inferred profile needs one Dawn identity")
    left_out = METAL_DEVICE_LIMITS if inferred and "Metal" in measured.backend else ()
    dropped: list[str] = []
    found = blocks(run, measured_identity, left_out, dropped)
    for twin in measured.twins:
        if blocks(load_run(twin), measured_identity, left_out, []) != found:
            raise ProfileError(f"{twin}: differs from {measured.run} on the same GPU")
    source = family_source(run, measured, renderer, inferred, left_out)
    profile = {"gpuKey": key, "unmaskedVendor": unmasked_vendor(renderer),
               "unmaskedRenderer": renderer, **found}
    overrides = os_identity_overrides(key, found, identities, source)
    if overrides:
        profile["osOverrides"] = overrides
    profile["source"] = source
    return profile, dropped, []


def android_devices(renderer: str) -> dict[str, list[dict]]:
    """The Android catalog devices of one renderer, by OS key."""
    rules = load_profiles(DATA).os_keys
    groups: dict[str, list[dict]] = defaultdict(list)
    for device in catalog_devices():
        if (device["platform"] == "Android"
                and device["device"]["webgl"]["unmaskedRenderer"] == renderer):
            groups[os_key_for(device, rules)].append(device)
    return groups


def android_renderers() -> list[str]:
    return sorted({device["device"]["webgl"]["unmaskedRenderer"] for device in catalog_devices()
                   if device["platform"] == "Android"})


def android_note(run: Run, label: str, key: str, newer_elsewhere: bool) -> str:
    decoder = ("the passthrough command decoder (the ANGLE renderer string)"
               if ANGLE_GLES.fullmatch(run.renderer) else "the validating command decoder")
    note = (
        f"Measured on the real GPU of the {label} with Chrome {run.head['chromeVersion']}, the "
        f"Chrome installed on the phone. Inferred for Chrome 141: the WebGL extensions and the "
        f"WebGPU features and limits keep the names that Chrome 141 exposes ({FAMILY_RULE} "
        f"section 3), and webgpu.info vendor and architecture come from "
        f"research/public/{key}.json. This run used {decoder}. Chrome 141 on Android uses the "
        f"validating decoder unless the DefaultPassthroughCommandDecoder field trial turns on "
        f"the passthrough decoder, and some WebGL limits differ between the two ({FAMILY_RULE} "
        f"section 8)."
    )
    if newer_elsewhere:
        note += (f" Chrome {run.major} is the newest run of this GPU on this OS key. A newer "
                 f"run exists only on another OS key, whose phone has another vendor driver.")
    if run.major < ANDROID_WEBGPU_MAJOR:
        note += (f" Chrome {run.major} has no WebGPU on Android, so webgpu is the one of the "
                 f"top-level profile.")
    return note


def android_choice(runs: list[tuple[dict, Run]]) -> tuple[dict, Run]:
    """The run with the newest Chrome; on a tie, the first device id."""
    best = max(run.version for _, run in runs)
    return min(((device, run) for device, run in runs if run.version == best),
               key=lambda item: item[0]["id"])


def android_blocks(run: Run, identity: tuple[str, str] | None, dropped: list[str]) -> dict:
    found = blocks(run, identity, (), dropped)
    if run.major < ANDROID_WEBGPU_MAJOR:
        found.pop("webgpu", None)
    return found


def build_android(renderer: str) -> tuple[dict, list[str], list[str]]:
    key = gpu_key(renderer)
    identities = dawn_identities(key)
    if len(set(identities.values())) > 1:
        raise ProfileError(f"{renderer}: the Dawn identity differs per OS key")
    identity = next(iter(identities.values()), None)
    dropped: list[str] = []
    warnings: list[str] = []
    chosen = {}
    groups = android_devices(renderer)
    all_runs = [(device, load_run(f"research/browserstack/{device['id']}.json"))
                for devices in groups.values() for device in devices]
    for os_key, devices in groups.items():
        runs = [(device, run) for device, run in all_runs if device in devices]
        device, run = android_choice(runs)
        found = android_blocks(run, identity, dropped)
        for _, other in runs:
            if android_blocks(other, identity, []) != found:
                warnings.append(f"{key}: {other.file} (Chrome {other.head['chromeVersion']}) "
                                f"differs from {run.file}, which {os_key} uses")
        newer_elsewhere = any(other.version > run.version for _, other in all_runs)
        source = base_source(run, run.file, True,
                             android_note(run, device["label"], key, newer_elsewhere))
        source["measuredOn"] = measured_on(run, f"{renderer} of the {device['label']}")
        chosen[os_key] = (len(devices), run, found, source)
    # The base is the run with the newest Chrome, then the OS key with the most devices.
    base_key = min(chosen, key=lambda k: (tuple(-part for part in chosen[k][1].version),
                                          -chosen[k][0], k))
    _, base_run, base, base_src = chosen[base_key]
    if identity is not None and "webgpu" in base:
        measured = base_run.probe["webgpu"]["adapter"]["info"]
        if (measured["vendor"], measured["architecture"]) != identity:
            base_src["note"] += (f" Chrome {base_run.head['chromeVersion']} reports the "
                                 f"architecture {measured['architecture']}; the Dawn table of "
                                 f"Chrome 141 has no entry for it, so it reports "
                                 f"\"{identity[1]}\".")
    profile = {"gpuKey": key, "unmaskedVendor": unmasked_vendor(renderer),
               "unmaskedRenderer": renderer, **base}
    overrides = {}
    for os_key in sorted(chosen):
        if os_key == base_key:
            continue
        _, _, found, source = chosen[os_key]
        changed = {name: found[name] for name in BLOCKS
                   if name in found and found[name] != base.get(name)}
        major = chosen[os_key][1].major
        if "webgpu" in base and "webgpu" not in found and major >= ANDROID_WEBGPU_MAJOR:
            raise ProfileError(f"{key}: {os_key} has no WebGPU adapter, the base has one")
        if changed:
            overrides[os_key] = {**changed, "source": source}
    if overrides:
        profile["osOverrides"] = overrides
    profile["source"] = base_src
    return profile, dropped, warnings


def webgl1_mismatches(profile: dict) -> list[str]:
    """Catalog devices whose own WebGL1 parameters differ from the run of their GPU profile on a
    shared key. The device file values win in render, so WebGL1 and WebGL2 then disagree."""
    rules = load_profiles(DATA).os_keys
    lines = []
    for device in catalog_devices():
        if gpu_key(device["device"]["webgl"]["unmaskedRenderer"]) != profile["gpuKey"]:
            continue
        os_key = os_key_for(device, rules)
        view = profile.get("osOverrides", {}).get(os_key, {})
        run_parameters = view.get("webgl", profile["webgl"])["parameters"]
        own = device["device"]["webgl"]["parameters"]
        keys = sorted(name for name in set(own) & set(run_parameters)
                      if own[name] != run_parameters[name])
        if keys:
            lines.append(f"{profile['gpuKey']}: {device['id']} WebGL1 differs on {keys}")
    return lines


def build(renderer: str) -> tuple[dict, list[str], list[str]]:
    if renderer in TARGETS:
        return build_family(renderer)
    return build_android(renderer)


def render_text(profile: dict) -> str:
    return json.dumps(profile, indent=2, ensure_ascii=False) + "\n"


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="compare, write nothing")
    check = parser.parse_args().check
    expected = {}
    for renderer in [*TARGETS, *android_renderers()]:
        profile, dropped, warnings = build(renderer)
        expected[f"{profile['gpuKey']}.json"] = render_text(profile)
        for name in dropped:
            print(f"{profile['gpuKey']}: dropped {name}, which Chrome 141 does not expose")
        for line in warnings + webgl1_mismatches(profile):
            print(f"mismatch: {line}")
    folder = DATA / "gpu"
    present = {path.name for path in folder.glob("*.json")}
    problems = [f"gpu/{name}: no target writes it" for name in sorted(present - set(expected))]
    for name, text in expected.items():
        path = folder / name
        if check:
            if not path.exists() or path.read_text(encoding="utf-8") != text:
                problems.append(f"gpu/{name}: differs from the measured runs")
        else:
            path.write_text(text, encoding="utf-8")
    for problem in problems:
        print(problem, file=sys.stderr)
    print(f"{len(expected)} GPU profiles {'checked' if check else 'written'}")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
