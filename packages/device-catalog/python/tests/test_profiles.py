from pathlib import Path

import pytest
from conftest import COMPLETE_ID, COMPLETE_IDS, read_json, write_json

from antidetect_device_catalog import (
    CatalogError,
    get_device,
    gpu_key,
    gpu_profile_for,
    is_complete,
    load_devices,
    load_profiles,
    os_key_for,
    profiles_for,
    render,
)

M4_KEY = "angle-apple-angle-metal-renderer-apple-m4-unspecified-version"
M1_KEY = "angle-apple-angle-metal-renderer-apple-m1-unspecified-version"
OS_KEYS = {
    "dell-latitude-5440-win10": "windows-10",
    "dell-xps-15-9530-win11": "windows-11",
    "custom-desktop-7600-rx7600-win11": "windows-11",
    "macbook-air-m1-2020-macos12": "macos-12",
    "macbook-air-m2-2022-macos13": "macos-13",
    "imac-24-m1-2021-macos14": "macos-14",
    "macbook-pro-14-m4-2024-macos15": "macos-15",
    "custom-desktop-13400-rtx4060-ubuntu2404": "ubuntu-24.04",
    "motorola-moto-g71-5g-android11": "android-11",
    "samsung-galaxy-m32-android11": "android-11-samsung",
    "oneplus-11r-android13": "android-13-oneplus",
    "oneplus-12r-android14": "android-14-oneplus",
    "samsung-galaxy-s24-ultra-android14": "android-14-samsung",
    "oneplus-13r-android15": "android-15-oneplus",
    "samsung-galaxy-s25-android15": "android-15-samsung",
    "google-pixel-9-android15": "android-15",
    "google-pixel-10-android16": "android-16",
}
ANDROID_OS_KEYS = [
    "android-11",
    "android-11-samsung",
    "android-12",
    "android-12-samsung",
    "android-13",
    "android-13-oneplus",
    "android-13-samsung",
    "android-14",
    "android-14-oneplus",
    "android-14-samsung",
    "android-15",
    "android-15-oneplus",
    "android-15-samsung",
    "android-16",
]
DESKTOP_OS_KEYS = ["macos-12", "macos-13", "macos-14", "macos-15", "windows-10", "windows-11"]


def test_profiles_load_21_os_keys_and_28_gpus() -> None:
    profiles = load_profiles()
    assert sorted(profiles.os) == sorted([*ANDROID_OS_KEYS, *DESKTOP_OS_KEYS, "ubuntu-24.04"])
    assert len(profiles.gpu) == 28
    measured = [key for key, profile in profiles.gpu.items() if not profile["source"]["inferred"]]
    assert measured == [M1_KEY, M4_KEY]
    desktops = [
        profile
        for profile in profiles.gpu.values()
        if "Renderer:" in profile["unmaskedRenderer"] or "D3D11" in profile["unmaskedRenderer"]
    ]
    assert len(desktops) == 15
    for profile in desktops:
        assert profile["source"]["chromeVersion"].startswith("141.0.7390."), profile["gpuKey"]


def test_phone_gpu_profiles_name_their_chrome_and_are_inferred_for_141() -> None:
    phones = {
        key: profile
        for key, profile in load_profiles().gpu.items()
        if profile["source"]["file"].startswith("research/browserstack/") and key != M1_KEY
    }
    assert len(phones) == 12
    for profile in phones.values():
        source = profile["source"]
        assert source["inferred"] and source["chromeVersion"] == "152.0.7977.54"
        assert source["measuredOn"]["chromeVersion"] == source["chromeVersion"]


@pytest.mark.parametrize(("device_id", "os_key"), OS_KEYS.items())
def test_os_key_follows_the_platform_version(device_id: str, os_key: str) -> None:
    assert os_key_for(get_device(device_id), load_profiles().os_keys) == os_key


def test_every_device_has_an_os_key() -> None:
    rules = load_profiles().os_keys
    assert [e["id"] for e in load_devices(True) if os_key_for(e, rules) is None] == []


def test_gpu_key_is_the_renderer_slug() -> None:
    renderer = "ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)"
    assert gpu_key(renderer) == M4_KEY
    assert gpu_key("Adreno (TM) 740") == "adreno-tm-740"
    linux = "ANGLE (Intel, Mesa Intel(R) Graphics (RPL-P), OpenGL 4.6)"
    assert gpu_key(linux) == "angle-intel-mesa-intel-r-graphics-rpl-p-opengl-4-6"


@pytest.mark.parametrize(
    ("bare", "wrapped"),
    [
        ("Mali-G78", "ANGLE (ARM, Mali-G78, OpenGL ES 3.2)"),
        ("Adreno (TM) 740", "ANGLE (Qualcomm, Adreno (TM) 740, OpenGL ES 3.2)"),
        (
            "ANGLE (Samsung Xclipse 920) on Vulkan 1.1.179",
            "ANGLE (Samsung Electronics Co. Ltd., ANGLE (Samsung Xclipse 920) on Vulkan "
            "1.1.179, OpenGL ES 3.2)",
        ),
    ],
)
def test_gpu_key_joins_the_bare_and_the_angle_wrapped_android_renderer(
    bare: str, wrapped: str
) -> None:
    assert gpu_key(wrapped) == gpu_key(bare)
    assert gpu_key(bare) in load_profiles().gpu


def test_the_complete_devices_are_the_devices_with_both_profiles() -> None:
    profiles = load_profiles()
    assert [e["id"] for e in load_devices() if is_complete(e, profiles)] == COMPLETE_IDS
    assert [e["id"] for e in load_devices(complete_only=True)] == COMPLETE_IDS


def test_profiles_for_names_both_keys() -> None:
    found = profiles_for(get_device("google-pixel-9-android15"), load_profiles())
    assert (found.os_key, found.gpu_key) == ("android-15", "mali-g715")
    assert found.os["osKey"] == "android-15"
    assert found.gpu["gpuKey"] == "mali-g715"
    assert "osOverrides" not in found.gpu


def test_the_os_override_of_a_gpu_profile_applies_to_its_os_key_only() -> None:
    profiles = load_profiles()
    macos12 = profiles_for(get_device("macbook-air-m1-2020-macos12"), profiles).gpu
    macos14 = profiles_for(get_device("imac-24-m1-2021-macos14"), profiles).gpu
    assert macos12["webgpu"]["info"]["architecture"] == "common-3"
    assert macos14["webgpu"]["info"]["architecture"] == "metal-3"
    assert macos12["webgpu"]["limits"] == macos14["webgpu"]["limits"]
    assert macos12["source"]["inferred"] and not macos14["source"]["inferred"]
    assert macos12["webgl2"] == macos14["webgl2"]


def test_an_override_without_webgpu_keeps_the_top_level_webgpu() -> None:
    profiles = load_profiles()
    s21 = profiles_for(get_device("samsung-galaxy-s21-android12"), profiles).gpu
    pixel = profiles_for(get_device("google-pixel-6-android12"), profiles).gpu
    assert s21["source"]["chromeVersion"].startswith("114.")
    assert s21["webgl2"]["parameters"]["MAX_VERTEX_ATTRIBS"] == 32
    assert pixel["webgl2"]["parameters"]["MAX_VERTEX_ATTRIBS"] == 16
    assert s21["webgpu"] == pixel["webgpu"]


def test_gpu_profile_for_leaves_the_profile_unchanged() -> None:
    profile = load_profiles().gpu[M1_KEY]
    resolved = gpu_profile_for(profile, "macos-12")
    assert profile["webgpu"]["info"]["architecture"] == "metal-3"
    assert resolved["webgpu"]["info"]["architecture"] == "common-3"
    assert gpu_profile_for(profile, None) == {
        key: value for key, value in profile.items() if key != "osOverrides"
    }


def test_every_profile_value_names_its_source() -> None:
    profiles = load_profiles()
    for profile in profiles.os.values():
        for source in profile["sources"].values():
            assert source["chromeVersion"] and source["date"] == "2026-11-20"
            assert (Path(__file__).parents[2] / source["file"]).is_file(), source["file"]
    for profile in profiles.gpu.values():
        assert (Path(__file__).parents[2] / profile["source"]["file"]).is_file()


def test_desktop_voices_add_the_google_voices_to_the_measured_platform_voices() -> None:
    profiles = load_profiles()
    for key in DESKTOP_OS_KEYS:
        profile = profiles.os[key]
        google = [voice for voice in profile["voices"] if voice["name"].startswith("Google")]
        assert len(google) == 19 and profile["voices"][-19:] == google, key
        assert not any(voice["localService"] or voice["default"] for voice in google)
        assert profile["sources"]["voices"]["inferred"], key
        assert profile["sources"]["voiceTiming"]["chromeVersion"].startswith("141."), key
        assert profile["speakEvents"] == ["start", "boundary", "end"]
    assert len(profiles.os["windows-10"]["voices"]) == len(profiles.os["windows-11"]["voices"])
    assert len(profiles.os["windows-11"]["voices"]) == 22
    assert profiles.os["macos-12"]["voices"][0]["name"] == "Alex"
    assert profiles.os["macos-15"]["voices"][0]["name"] == "Samantha"


def test_android_profiles_hold_the_measured_voices_and_two_speak_events() -> None:
    profiles = load_profiles()
    for key in ANDROID_OS_KEYS:
        profile = profiles.os[key]
        assert profile["speakEvents"] == ["start", "end"], key
        assert profile["voices"][0]["default"], key
        assert not profile["sources"]["voices"]["inferred"], key
        assert profile["genericFonts"]["sansSerif"] == "arial", key
        samsung = key.endswith("-samsung")
        assert profile["sources"]["emojiFamily"]["inferred"] == samsung, key
    assert len(profiles.os["android-11-samsung"]["voices"]) == 11
    assert len(profiles.os["android-16"]["voices"]) == 92
    assert profiles.os["android-14-oneplus"]["voices"] != profiles.os["android-14"]["voices"]


def test_every_android_generic_family_is_a_family_of_the_device_list() -> None:
    """An Android generic names a fonts.xml alias, which no font file carries as its family name.
    The engine reaches an alias only through the alias list of the listed families
    (engine/overrides/content/browser/antidetect/font_set.cc), so an unlisted generic such as
    sans-serif draws the fallback face."""
    for entry in load_devices():
        config = render(entry, 141)
        if entry["platform"] != "Android" or "genericFonts" not in config:
            continue
        listed = {family.lower() for family in config["fonts"]}
        unlisted = {
            field: family
            for field, family in config["genericFonts"].items()
            if family.lower() not in listed
        }
        assert not unlisted, entry["id"]


def _edit(path: Path, change) -> None:
    value = read_json(path)
    change(value)
    write_json(path, value)


@pytest.mark.parametrize(
    ("relative", "change", "message"),
    [
        ("os/windows-11.json", lambda v: v.update(osKey="windows-12"), "differs from the file"),
        ("os/windows-11.json", lambda v: v["voices"][0].pop("voiceURI"), "voices[0].voiceURI"),
        ("os/windows-11.json", lambda v: v["sources"].pop("voices"), "sources.voices"),
        ("os/windows-11.json", lambda v: v["genericFonts"].pop("serif"), "genericFonts.serif"),
        (f"gpu/{M4_KEY}.json", lambda v: v.update(unmaskedRenderer="Apple M5"), "gpu key"),
        (f"gpu/{M4_KEY}.json", lambda v: v["webgpu"]["limits"].update(x="1"), "webgpu.limits.x"),
        (f"gpu/{M4_KEY}.json", lambda v: v.pop("webgl2"), "webgl2"),
        ("os-keys.json", lambda v: v["rules"][0].update(platform="ChromeOS"), "ChromeOS"),
        ("os-keys.json", lambda v: v["rules"][7].update(modelPrefix=""), "rules[7].modelPrefix"),
        ("os/android-12.json", lambda v: v.update(speakEvents=["pause"]), "speakEvents"),
        ("os/windows-11.json", lambda v: v.update(extraFonts="Aldhabi"), "profile.extraFonts"),
        ("os/macos-12.json", lambda v: v["extraFonts"][0].update(source=""), "[0].source"),
        (
            "os/macos-12.json",
            lambda v: v["extraFonts"].append(v["extraFonts"][0]),
            "names a family twice",
        ),
        (
            f"gpu/{M1_KEY}.json",
            lambda v: v["osOverrides"]["macos-12"].update(webgl3={}),
            "osOverrides.macos-12.webgl3",
        ),
        (
            f"gpu/{M1_KEY}.json",
            lambda v: v["osOverrides"]["macos-12"].pop("source"),
            "osOverrides.macos-12.source",
        ),
    ],
)
def test_broken_profile_file_is_refused_with_its_name(
    data_copy: Path, relative: str, change, message: str
) -> None:
    _edit(data_copy / relative, change)
    with pytest.raises(CatalogError, match=Path(relative).name.replace(".", r"\.")) as raised:
        load_profiles(data_copy)
    assert message in str(raised.value)


def test_data_folder_without_profiles_has_no_complete_device(data_copy: Path) -> None:
    for folder in ("os", "gpu"):
        for path in (data_copy / folder).glob("*.json"):
            path.unlink()
        (data_copy / folder).rmdir()
    (data_copy / "os-keys.json").unlink()
    assert load_devices(root=data_copy, complete_only=True) == []
    config = render(get_device(COMPLETE_ID, data_copy), 152, data_copy)
    assert "webgpu" not in config
    assert "voices" not in config
