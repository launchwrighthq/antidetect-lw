// Reference device configs. The fake engine and the rest of the system reuse
// these as valid, internally consistent inputs. sampleDesktopConfig is a
// Windows Chrome laptop. sampleMobileConfig is an Android Pixel phone with live
// sensors. Both pass validateDeviceConfig.

import type { DeviceConfig, PluginConfig, MimeTypeConfig } from "@antidetect/contracts";

const pdfPlugins: PluginConfig[] = [
  { name: "PDF Viewer", description: "Portable Document Format", filename: "internal-pdf-viewer" },
  { name: "Chrome PDF Viewer", description: "Portable Document Format", filename: "internal-pdf-viewer" },
];

const pdfMimeTypes: MimeTypeConfig[] = [
  { type: "application/pdf", description: "Portable Document Format", suffixes: "pdf" },
  { type: "text/pdf", description: "Portable Document Format", suffixes: "pdf" },
];

// The brand list of real Chrome 141, in its order. Chrome derives the GREASE
// brand and the order from the major version (components/embedder_support/
// user_agent_utils.cc), so another list reads as a different version.
export const CHROME_141_BRANDS = [
  { brand: "Google Chrome", version: "141" },
  { brand: "Not?A_Brand", version: "8" },
  { brand: "Chromium", version: "141" },
];

export const CHROME_141_FULL_VERSION_LIST = [
  { brand: "Google Chrome", version: "141.0.7390.54" },
  { brand: "Not?A_Brand", version: "8.0.0.0" },  // publish-audit: allow version string
  { brand: "Chromium", version: "141.0.7390.54" },
];

export function sampleDesktopConfig(): DeviceConfig {
  return {
    chromeVersion: "141.0.7390.54",
    navigator: {
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",  // publish-audit: allow version string
      appVersion: "5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36",  // publish-audit: allow version string
      platform: "Win32",
      vendor: "Google Inc.",
      hardwareConcurrency: 8,
      deviceMemory: 8,
      languages: ["en-US", "en"],
      maxTouchPoints: 0,
      userAgentData: {
        brands: CHROME_141_BRANDS.map((entry) => ({ ...entry })),
        mobile: false,
        model: "",
        platform: "Windows",
        platformVersion: "15.0.0",
        fullVersionList: CHROME_141_FULL_VERSION_LIST.map((entry) => ({ ...entry })),
        architecture: "x86",
        bitness: "64",
        wow64: false,
      },
    },
    screen: {
      width: 1920,
      height: 1080,
      availWidth: 1920,
      availHeight: 1040,
      colorDepth: 24,
      pixelDepth: 24,
      devicePixelRatio: 1,
      orientation: { type: "landscape-primary", angle: 0 },
    },
    webgl: {
      unmaskedVendor: "Google Inc. (NVIDIA)",
      unmaskedRenderer: "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)",
      parameters: { MAX_TEXTURE_SIZE: 16384, MAX_RENDERBUFFER_SIZE: 16384, MAX_VIEWPORT_DIMS: [32767, 32767] },
      extensions: ["EXT_color_buffer_float", "OES_texture_float", "WEBGL_debug_renderer_info"],
    },
    noiseSeeds: {
      canvas: "desktop-canvas-seed",
      audio: "desktop-audio-seed",
      webgl: "desktop-webgl-seed",
      rects: "desktop-rects-seed",
    },
    fonts: ["Arial", "Calibri", "Segoe UI", "Tahoma", "Times New Roman", "Verdana"],
    timezone: "America/New_York",
    locale: "en-US",
    firstDayOfWeek: 0,
    mediaDevices: [
      { kind: "audioinput", label: "", groupId: "group-a" },
      { kind: "audiooutput", label: "", groupId: "group-a" },
      { kind: "videoinput", label: "", groupId: "group-b" },
    ],
    networkInfo: { effectiveType: "4g", downlink: 10, rtt: 50, saveData: false },
    sensors: {
      available: false,
      sampleRateHz: 0,
      deviceMotion: false,
      deviceOrientation: false,
      accelerometer: false,
      gyroscope: false,
      magnetometer: false,
    },
    plugins: pdfPlugins,
    mimeTypes: pdfMimeTypes,
    battery: { charging: true, level: 1, chargingTime: 0, dischargingTime: 0 },
    tls: { templateId: "chrome-141-win-x64", ja3: "771,4865-4866-4867", ja4: "t13d1516h2_8daaf6152771_02713d6af862" },
  };
}

export function sampleMobileConfig(): DeviceConfig {
  return {
    chromeVersion: "141.0.7390.54",
    navigator: {
      userAgent:
        "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36",  // publish-audit: allow version string
      appVersion: "5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36",  // publish-audit: allow version string
      platform: "Linux armv8l",
      vendor: "Google Inc.",
      hardwareConcurrency: 8,
      deviceMemory: 8,
      languages: ["en-GB", "en"],
      maxTouchPoints: 5,
      userAgentData: {
        brands: CHROME_141_BRANDS.map((entry) => ({ ...entry })),
        mobile: true,
        model: "Pixel 9",
        platform: "Android",
        platformVersion: "15.0.0",
        fullVersionList: CHROME_141_FULL_VERSION_LIST.map((entry) => ({ ...entry })),
        architecture: "arm",
        bitness: "64",
        wow64: false,
      },
    },
    screen: {
      width: 412,
      height: 915,
      availWidth: 412,
      availHeight: 915,
      colorDepth: 24,
      pixelDepth: 24,
      devicePixelRatio: 2.625,
      orientation: { type: "portrait-primary", angle: 0 },
    },
    webgl: {
      unmaskedVendor: "Qualcomm",
      unmaskedRenderer: "Adreno (TM) 735",
      parameters: { MAX_TEXTURE_SIZE: 16384, MAX_RENDERBUFFER_SIZE: 16384, MAX_VIEWPORT_DIMS: [16384, 16384] },
      extensions: ["EXT_color_buffer_float", "OES_texture_float", "WEBGL_debug_renderer_info"],
    },
    noiseSeeds: {
      canvas: "mobile-canvas-seed",
      audio: "mobile-audio-seed",
      webgl: "mobile-webgl-seed",
      rects: "mobile-rects-seed",
    },
    fonts: ["Roboto", "Noto Sans", "Noto Color Emoji", "Google Sans"],
    timezone: "Europe/London",
    locale: "en-GB",
    firstDayOfWeek: 1,
    mediaDevices: [
      { kind: "audioinput", label: "", groupId: "group-m-a" },
      { kind: "audiooutput", label: "", groupId: "group-m-a" },
      { kind: "videoinput", label: "", groupId: "group-m-b" },
    ],
    networkInfo: { effectiveType: "4g", downlink: 8, rtt: 100, saveData: false },
    sensors: {
      available: true,
      sampleRateHz: 60,
      deviceMotion: true,
      deviceOrientation: true,
      accelerometer: true,
      gyroscope: true,
      magnetometer: true,
    },
    plugins: [],
    mimeTypes: [],
    battery: { charging: false, level: 0.82, chargingTime: 0, dischargingTime: 12600 },
    tls: { templateId: "chrome-141-android-arm64", ja3: "771,4865-4866-4867", ja4: "t13d1516h2_8daaf6152771_02713d6af862" },
  };
}

export function sampleDeviceConfig(): DeviceConfig {
  return sampleDesktopConfig();
}
