"""Write the synthetic fixture configs of the WebGL, WebGPU, voice and plugin hooks.

  make_fixtures.py <host-collect.json> <out-dir>

<host-collect.json> is a `run.py --collect` result of the engine host. The XPS fixture claims
WebGL limits below that host, extensions that the host has, a WebGPU adapter within the host,
and voices, so the engine must report and enforce each claim on that host. The MacBook fixture
has no webgpu block, and the Galaxy S24 fixture adds Android voices (samples, not measured).

  python3 -I run.py --chrome <chrome> --out <result> --config <fixture> --host-record <host.json> && \
    python3 -I compare.py --config <fixture> --result <result> --label <name>
"""

import copy
import json
import subprocess
import sys
from pathlib import Path

CATALOG = str(Path(__file__).resolve().parents[4] / "packages" / "device-catalog")
HOST_ONLY = {"RED_BITS", "GREEN_BITS", "BLUE_BITS", "ALPHA_BITS", "DEPTH_BITS", "STENCIL_BITS",
             "SAMPLES", "SAMPLE_BUFFERS", "UNMASKED_VENDOR_WEBGL", "UNMASKED_RENDERER_WEBGL"}
# Below the SwiftShader host, so the engine must enforce each one.
LOWERED = {"MAX_TEXTURE_SIZE": 4096, "MAX_RENDERBUFFER_SIZE": 4096, "MAX_VIEWPORT_DIMS": [4096, 4096],
           "MAX_CUBE_MAP_TEXTURE_SIZE": 4096, "MAX_VERTEX_UNIFORM_VECTORS": 1024,
           "MAX_FRAGMENT_UNIFORM_VECTORS": 1024, "MAX_COMBINED_TEXTURE_IMAGE_UNITS": 32,
           "MAX_TEXTURE_IMAGE_UNITS": 16, "MAX_VERTEX_TEXTURE_IMAGE_UNITS": 16, "MAX_VERTEX_ATTRIBS": 16,
           "MAX_DRAW_BUFFERS": 4, "MAX_COLOR_ATTACHMENTS": 4}
LOWERED2 = dict(LOWERED, MAX_3D_TEXTURE_SIZE=1024, MAX_ARRAY_TEXTURE_LAYERS=1024,
                MAX_UNIFORM_BUFFER_BINDINGS=24)
WINDOWS_VOICES = [
    ("Microsoft David - English (United States)", "en-US", True, True),
    ("Microsoft Mark - English (United States)", "en-US", True, False),
    ("Microsoft Zira - English (United States)", "en-US", True, False),
    ("Google Deutsch", "de-DE", False, False),
    ("Google US English", "en-US", False, False),
    ("Google UK English Female", "en-GB", False, False),
]
MAC_VOICES = [
    ("Samantha", "en-US", True, True),
    ("Alex", "en-US", True, False),
    ("Daniel", "en-GB", True, False),
    ("Google US English", "en-US", False, False),
]
ANDROID_VOICES = [
    ("English United States", "en-US", True, True),
    ("English United Kingdom", "en-GB", True, False),
]


def render(device):
    out = subprocess.run(["uv", "run", "-q", "--directory", CATALOG, "python", "-m",
                          "antidetect_device_catalog", "render", device, "--chrome", "141", "--compact"],
                         check=True, capture_output=True, text=True).stdout
    return json.loads(out)


def voices(rows):
    return [{"name": n, "lang": lang, "localService": local, "default": default, "voiceURI": n}
            for n, lang, local, default in rows]


def lowered_block(host_block, claimed_parameters, lowered, extensions):
    params = {k: v for k, v in host_block["parameters"].items() if k not in HOST_ONLY}
    params.update({k: v for k, v in claimed_parameters.items() if k in params})
    params.update(lowered)
    return {"parameters": params, "extensions": extensions}


def main():
    host = json.loads(Path(sys.argv[1]).read_text())
    out_dir = Path(sys.argv[2])
    out_dir.mkdir(parents=True, exist_ok=True)

    xps = render("dell-xps-15-9530-win11")
    host1, host2 = host["webgl"], host["webgl2"]
    w1 = lowered_block(host1, xps["webgl"]["parameters"], LOWERED,
                       [e for e in xps["webgl"]["extensions"] if e in host1["extensions"]])
    xps["webgl"]["parameters"] = w1["parameters"]
    xps["webgl"]["extensions"] = w1["extensions"]
    w2_params = {k: v for k, v in xps["webgl"]["parameters"].items()
                 if k not in ("VERSION", "SHADING_LANGUAGE_VERSION")}
    w2 = lowered_block(host2, w2_params, LOWERED2,
                       [e for e in host2["extensions"] if e not in ("OVR_multiview2",
                                                                     "NV_shader_noperspective_interpolation")])
    w2["shaderPrecision"] = copy.deepcopy(xps["webgl"]["shaderPrecision"])
    xps["webgl2"] = w2
    xps["webgpu"] = {
        "info": {"vendor": "intel", "architecture": "gen-12lp", "device": "", "description": ""},
        "features": ["bgra8unorm-storage", "depth-clip-control", "depth32float-stencil8", "float32-blendable",
                     "float32-filterable", "indirect-first-instance", "rg11b10ufloat-renderable",
                     "texture-compression-bc", "timestamp-query"],
        "limits": {"maxTextureDimension1D": 8192, "maxTextureDimension2D": 8192, "maxTextureDimension3D": 2048,
                   "maxTextureArrayLayers": 256, "maxBindGroups": 4, "maxBufferSize": 268435456,
                   "maxComputeWorkgroupSizeX": 256, "minUniformBufferOffsetAlignment": 256},
    }
    xps["voices"] = voices(WINDOWS_VOICES)
    xps["voiceTiming"] = {"charsPerSecond": 15}
    (out_dir / "xps-lowered-limits.json").write_text(json.dumps(xps, indent=1) + "\n")

    mac = render("macbook-pro-14-m3-2023-macos15")
    mac["voices"] = voices(MAC_VOICES)
    (out_dir / "macbook-no-webgpu.json").write_text(json.dumps(mac, indent=1) + "\n")

    phone = render("samsung-galaxy-s24-android14")
    phone["voices"] = voices(ANDROID_VOICES)
    phone["voiceTiming"] = {"charsPerSecond": 13}
    (out_dir / "galaxy-s24-voices.json").write_text(json.dumps(phone, indent=1) + "\n")
    print("wrote fixtures to", out_dir)


if __name__ == "__main__":
    main()
