"""The runtime files of an engine release (one-file-installer spec 2.3 and 2.8).

The Linux list follows chrome/installer/linux/common/installer.include, the Windows list
chrome/installer/mini_installer/chrome.release. stage() copies them from the out dir and strips
the Linux executables, so the release holds no build tool and no symbol table.
"""

import os
import re
import shutil
import subprocess

REQUIRED = ("resources.pak", "icudtl.dat")
SNAPSHOTS = ("v8_context_snapshot.bin", "snapshot_blob.bin")
STRIPPED = ("chrome_crashpad_handler",)
OPTIONAL_FILES = (
    "chrome-sandbox", "chrome_100_percent.pak", "chrome_200_percent.pak", "headless_command_resources.pak",
    "libEGL.so", "libGLESv2.so", "libvk_swiftshader.so", "vk_swiftshader_icd.json", "libvulkan.so.1",
    "libqt5_shim.so", "libqt6_shim.so", "product_logo_48.png",
)
OPTIONAL_DIRS = ("MEIPreload", "PrivacySandboxAttestationsPreloaded", "hyphen-data", "resources",
                 "IwaKeyDistribution")
WINDOWS_REQUIRED = ("chrome.dll", "chrome_elf.dll", *REQUIRED)
WINDOWS_OPTIONAL_FILES = (
    "chrome_proxy.exe", "chrome_pwa_launcher.exe", "notification_helper.exe", "chrome_wer.dll",
    "eventlog_provider.dll", "chrome_100_percent.pak", "chrome_200_percent.pak", "headless_command_resources.pak",
    "d3dcompiler_47.dll", "dxcompiler.dll", "dxil.dll", "libEGL.dll", "libGLESv2.dll", "vk_swiftshader.dll",
    "vk_swiftshader_icd.json", "vulkan-1.dll", "chrome.VisualElementsManifest.xml", "Logo.png", "SmallLogo.png",
)
# chrome.exe loads chrome_elf.dll through the side-by-side manifest <version>.manifest.
WINDOWS_ASSEMBLY_MANIFEST = re.compile(r"\d+\.\d+\.\d+\.\d+\.manifest")


def strip_tool(out_dir):
    """Chromium's own llvm-strip reads every target; the host strip reads x86-64 only."""
    llvm = os.path.join(out_dir, "..", "..", "third_party", "llvm-build", "Release+Asserts", "bin", "llvm-strip")
    return os.path.normpath(llvm) if os.access(llvm, os.X_OK) else "strip"


def copy_stripped(source, dest, tool):
    shutil.copy2(source, dest)
    done = subprocess.run([tool, "--strip-unneeded", dest], capture_output=True, text=True)
    if done.returncode != 0:
        raise RuntimeError(f"{tool} {dest}: exit {done.returncode}: {done.stderr.strip()}")


def stage(out_dir, binary, stage_dir, required=REQUIRED, optional_files=OPTIONAL_FILES, strip=True):
    """Copy the runtime files of out_dir into stage_dir; raise on a missing required file."""
    missing = [name for name in (binary, *required) if not os.path.isfile(os.path.join(out_dir, name))]
    if not any(os.path.isfile(os.path.join(out_dir, name)) for name in SNAPSHOTS):
        missing.append(" or ".join(SNAPSHOTS))
    locales = os.path.join(out_dir, "locales")
    if not os.path.isdir(locales):
        missing.append("locales/")
    if missing:
        raise RuntimeError(f"{out_dir} lacks the runtime files: {', '.join(missing)}")
    os.makedirs(os.path.join(stage_dir, "locales"), exist_ok=True)
    if strip:
        tool = strip_tool(out_dir)
        for name in (binary, *STRIPPED):
            if os.path.isfile(os.path.join(out_dir, name)):
                copy_stripped(os.path.join(out_dir, name), os.path.join(stage_dir, name), tool)
    else:
        shutil.copy2(os.path.join(out_dir, binary), os.path.join(stage_dir, binary))
    for name in (*required, *SNAPSHOTS, *optional_files):
        if os.path.isfile(os.path.join(out_dir, name)):
            shutil.copy2(os.path.join(out_dir, name), os.path.join(stage_dir, name))
    for name in sorted(os.listdir(locales)):
        if name.endswith(".pak"):
            shutil.copy2(os.path.join(locales, name), os.path.join(stage_dir, "locales", name))
    for name in OPTIONAL_DIRS:
        if os.path.isdir(os.path.join(out_dir, name)):
            shutil.copytree(os.path.join(out_dir, name), os.path.join(stage_dir, name), symlinks=True)


def stage_windows(out_dir, binary, stage_dir):
    """Stage the Windows list. The symbols of a Windows build sit in .pdb files, so nothing is stripped."""
    manifests = [name for name in os.listdir(out_dir) if WINDOWS_ASSEMBLY_MANIFEST.fullmatch(name)]
    stage(out_dir, binary, stage_dir, WINDOWS_REQUIRED, (*WINDOWS_OPTIONAL_FILES, *manifests), strip=False)


def stage_mac(out_dir, binary, stage_dir):
    """Copy the app bundle that holds `binary` (Chromium.app/Contents/MacOS/Chromium). The bundle
    is self-contained; the dSYM folders and the build tools beside it stay out."""
    app = binary.split("/", 1)[0]
    if not app.endswith(".app") or not os.path.isfile(os.path.join(out_dir, binary)):
        raise RuntimeError(f"{out_dir} lacks the app bundle binary {binary}")
    os.makedirs(stage_dir, exist_ok=True)
    shutil.copytree(os.path.join(out_dir, app), os.path.join(stage_dir, app), symlinks=True)
