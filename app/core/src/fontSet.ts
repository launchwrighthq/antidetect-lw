// The private font set of one launch (hardware-leaks spec 2.4, D4). The core
// picks the store files whose families the device lists, plus the emoji face
// and the generic defaults, and writes the --antidetect-font-set JSON into the
// profile folder. On a Linux host it also writes a fonts.conf that names only a
// folder of links to those files, so fontconfig never reads a host font.

import { mkdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { DeviceConfig, GenericFontsConfig } from "@antidetect/contracts";
import type { EngineFontSet } from "@antidetect/engine-host";
import { readFontManifest, type FallbackFace, type FontManifest, type FontStyle } from "./fontStore.ts";
import { fontStoreKeyFor } from "./osKey.ts";

// The JSON shape of the --antidetect-font-set switch. fallbackFamilies is the
// character fallback order of fontRules: a macOS or Windows host has no fonts.conf, so
// the engine reads the order from here.
export interface FontSet {
  osKey: string;
  files: string[];
  families: string[];
  fallbackFamilies: string[];
}

// What the private fontconfig file binds: the CSS generics and the emoji face to
// the OS defaults, each alias of the manifest that the device lists, the style
// that an alias names, and the families that fallback tries first.
export interface FontRules {
  genericFonts?: GenericFontsConfig;
  emojiFamily?: string;
  aliases: Record<string, string>;
  styles: Record<string, FontStyle>;
  fallbackFamilies: string[];
}

export const FONT_SET_FILE = "antidetect-font-set.json";
export const FONTCONFIG_FILE_NAME = "fonts.conf";
export const FONT_LINK_DIR = "antidetect-fonts";
export const FONTCONFIG_CACHE_DIR = "antidetect-fontconfig-cache";

const CSS_GENERICS: ReadonlyArray<readonly [keyof GenericFontsConfig, string]> = [
  ["sansSerif", "sans-serif"],
  ["serif", "serif"],
  ["monospace", "monospace"],
  ["systemUi", "system-ui"],
  ["cursive", "cursive"],
  ["fantasy", "fantasy"],
];

function wantedFamilies(config: DeviceConfig): Set<string> {
  const wanted = new Set(config.fonts.map((family) => family.toLowerCase()));
  if (config.emojiFamily) wanted.add(config.emojiFamily.toLowerCase());
  for (const family of Object.values(config.genericFonts ?? {})) {
    if (family) wanted.add(family.toLowerCase());
  }
  return wanted;
}

// Chrome on Android (minikin) draws an emoji-presentation character from the
// und-Zsye faces in fonts.xml order, and a text-presentation one from an
// und-Zsym face before an und-Zsye face. The engine draws emoji presentation
// from the device emoji face (EmojiFallbackFontData), the first und-Zsye face
// on a Pixel. So fallback tries the later und-Zsye faces, then the und-Zsym
// faces, and the first und-Zsye face after them. On a Pixel 8 that draws
// U+1F1FA U+1F1F8 from the flags face and U+263A from Noto Sans Symbols. A
// device emoji face other than the first und-Zsye face (the Samsung subset of
// One UI 3 and 4) leaves that face in the order: U+1FAE0 draws from Noto Color
// Emoji there. A macOS host has no other fallback in the set.
function fallbackFamilies(faces: readonly FallbackFace[], emojiFamily: string | undefined): string[] {
  const emoji = faces.filter((face) => face.lang === "und-Zsye");
  const ordered = [...emoji.slice(1), ...faces.filter((face) => face.lang === "und-Zsym"), ...emoji.slice(0, 1)]
    .map((face) => face.family)
    .filter((family) => family !== (emojiFamily ?? emoji[0]?.family));
  return [...new Set(ordered)];
}

export function fontRules(config: DeviceConfig, manifest: FontManifest): FontRules {
  const wanted = wantedFamilies(config);
  const aliases = Object.entries(manifest.aliases).filter(([family]) => wanted.has(family.toLowerCase()));
  const styles = Object.fromEntries(
    aliases.flatMap(([, target]) => (manifest.styles[target] ? [[target, manifest.styles[target]]] : [])),
  );
  return {
    genericFonts: config.genericFonts,
    emojiFamily: config.emojiFamily,
    aliases: Object.fromEntries(aliases),
    styles,
    fallbackFamilies: fallbackFamilies(manifest.emojiFallback, config.emojiFamily),
  };
}

export function selectFontSet(config: DeviceConfig, manifest: FontManifest, osDir: string): FontSet {
  const wanted = wantedFamilies(config);
  const rules = fontRules(config, manifest);
  for (const target of Object.values(rules.aliases)) wanted.add(target.toLowerCase());
  for (const style of Object.values(rules.styles)) wanted.add(style.family.toLowerCase());
  const fallback = new Set(manifest.emojiFallback.map((face) => face.file));
  const files = manifest.files
    .filter((entry) => fallback.has(entry.file) || entry.families.some((family) => wanted.has(family.toLowerCase())))
    .map((entry) => join(osDir, entry.file));
  return { osKey: manifest.osKey, files, families: [...config.fonts], fallbackFamilies: rules.fallbackFamilies };
}

function xml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function alias(name: string, family: string): string {
  return `  <alias binding="same"><family>${xml(name)}</family><prefer><family>${xml(family)}</family></prefer></alias>`;
}

// FcWeightFromOpenTypeDouble of fontconfig 2.15 (src/fcweight.c): CSS weight
// to fontconfig weight, linear between the points.
const WEIGHT_POINTS: ReadonlyArray<readonly [number, number]> = [
  [0, 0], [100, 0], [200, 40], [300, 50], [350, 55], [380, 75], [400, 80],
  [500, 100], [600, 180], [700, 200], [800, 205], [900, 210], [1000, 215],
];

function fontconfigWeight(cssWeight: number): number {
  if (!(cssWeight >= 0 && cssWeight <= 1000)) throw new Error(`font style weight ${cssWeight} is not a CSS weight from 0 to 1000`);
  const upper = WEIGHT_POINTS.findIndex(([css]) => css >= cssWeight);
  const [css1, fc1] = WEIGHT_POINTS[upper]!;
  if (css1 === cssWeight || upper === 0) return fc1;
  const [css0, fc0] = WEIGHT_POINTS[upper - 1]!;
  return Math.round(fc0 + ((fc1 - fc0) * (cssWeight - css0)) / (css1 - css0));
}

// A style name becomes its family at the style weight and width. The family
// edit replaces the matched name, so Skia sees the family it gets back.
function styleRule(name: string, style: FontStyle): string {
  const edits = [`<edit name="family" mode="assign" binding="same"><string>${xml(style.family)}</string></edit>`];
  if (style.weight !== undefined) {
    edits.push(`<edit name="weight" mode="assign"><int>${fontconfigWeight(style.weight)}</int></edit>`);
  }
  if (style.width !== undefined) edits.push(`<edit name="width" mode="assign"><int>${Math.round(style.width)}</int></edit>`);
  return `  <match target="pattern"><test name="family"><string>${xml(name)}</string></test>${edits.join("")}</match>`;
}

// Weak families rank below the language match, so a named lookup keeps its
// family and only the fallback order among faces of no language changes.
function fallbackRule(families: readonly string[]): string[] {
  if (families.length === 0) return [];
  const names = families.map((family) => `<string>${xml(family)}</string>`).join("");
  return [`  <match target="pattern"><edit name="family" mode="append_last" binding="weak">${names}</edit></match>`];
}

// The window UI asks fontconfig (gfx::QueryFontconfig) for the GTK interface
// family, such as "Adwaita Sans", and draws with the family of the match. The
// set lacks that family, so a weak UI face wins, like 49-sansserif.conf of
// /etc/fonts. The rule skips a pattern with no family (Blink character
// fallback) and a pattern of Skia (fontwrapper SFNT, matchFamilyName): Skia
// accepts a metric-compatible match, such as Arimo for Arial, for a page.
// The family test names a family that no font has, never an empty string:
// fontconfig copies the test string on each lookup, and GWP-ASan of an official
// build puts a sampled 1-byte block at an odd address, which fontconfig reads
// as an encoded offset (SIGSEGV in FcStrCmpIgnoreCase, engine 141.0.7390.54).
const NO_FAMILY = "no-family";

function uiFallbackRule(family: string): string {
  return (
    `  <match target="pattern"><test qual="any" name="family" compare="not_eq"><string>${NO_FAMILY}</string></test>` +
    '<test qual="all" name="fontwrapper" compare="not_eq"><string>SFNT</string></test>' +
    `<edit name="family" mode="append_last" binding="weak"><string>${xml(family)}</string></edit></match>`
  );
}

// Without /etc/fonts/conf.d, fontconfig hints fully and Chromium measures whole
// pixels: 665 for a 48 px DejaVu Sans test string where the stock Ubuntu config
// measures 665.2265625 (engine of 2026-11-20). Slight hinting keeps the
// fractional horizontal advances, and this config then measures 665.2265625.
const RENDER_SETTINGS = [
  '  <match target="font">',
  '    <edit name="antialias" mode="assign"><bool>true</bool></edit>',
  '    <edit name="hinting" mode="assign"><bool>true</bool></edit>',
  '    <edit name="hintstyle" mode="assign"><const>hintslight</const></edit>',
  '    <edit name="rgba" mode="assign"><const>none</const></edit>',
  "  </match>",
];

// The interface families of Linux desktops (Ubuntu, GNOME, KDE, Xfce). Engine 159 asks
// Skia for the GTK interface family, and Skia keeps only a match that a strong alias
// names, so the window UI drew the first face of the set, such as MingLiU. Each family
// binds to the device UI face. A page never reaches these names: the renderer
// allowlist (patch 0009) refuses a family outside the device list.
export const DESKTOP_UI_FAMILIES: readonly string[] = [
  "Ubuntu Sans",
  "Ubuntu",
  "Adwaita Sans",
  "Cantarell",
  "Noto Sans",
  "DejaVu Sans",
  "Liberation Sans",
  "Oxygen",
];

function desktopUiAliases(uiFont: string, setFamilies: readonly string[]): string[] {
  const inSet = new Set(setFamilies.map((family) => family.toLowerCase()));
  return DESKTOP_UI_FAMILIES.filter((family) => !inSet.has(family.toLowerCase())).map((family) => alias(family, uiFont));
}

// A private fontconfig config: one font folder, a cache in the profile folder,
// no system folder and no include of /etc/fonts, the CSS generic families
// bound to the OS defaults, the styles and the fallback order.
export function fontconfigXml(fontDir: string, cacheDir: string, rules: FontRules, setFamilies: readonly string[] = []): string {
  const aliases: string[] = [];
  const uiFont = rules.genericFonts?.systemUi ?? rules.genericFonts?.sansSerif;
  if (uiFont) aliases.push(uiFallbackRule(uiFont));
  if (uiFont) aliases.push(...desktopUiAliases(uiFont, setFamilies));
  for (const [field, generic] of CSS_GENERICS) {
    const family = rules.genericFonts?.[field];
    if (family) aliases.push(alias(generic, family));
  }
  // "sans" is the fallback family of gfx::CreateSkTypeface. Skia accepts any
  // match for it (IsFallbackFontAllowed), so this alias shows a page no new
  // font. A strong alias of any other name, such as "mono", would.
  if (uiFont) aliases.push(alias("sans", uiFont));
  if (rules.emojiFamily) aliases.push(alias("emoji", rules.emojiFamily));
  for (const [family, target] of Object.entries(rules.aliases)) aliases.push(alias(family, target));
  return [
    '<?xml version="1.0"?>',
    '<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">',
    "<fontconfig>",
    `  <dir>${xml(fontDir)}</dir>`,
    `  <cachedir>${xml(cacheDir)}</cachedir>`,
    ...aliases,
    ...Object.entries(rules.styles).map(([name, style]) => styleRule(name, style)),
    ...fallbackRule(rules.fallbackFamilies),
    ...RENDER_SETTINGS,
    "</fontconfig>",
    "",
  ].join("\n");
}

async function requireFiles(files: readonly string[]): Promise<void> {
  for (const file of files) {
    try {
      await stat(file);
    } catch (error) {
      throw new Error(
        `font store file ${file} is listed in its manifest but cannot be read (${(error as Error).message}); run tools/collect-os-fonts.sh again`,
      );
    }
  }
}

async function writeLinuxFontconfig(userDataDir: string, set: FontSet, rules: FontRules): Promise<string> {
  const linkDir = join(userDataDir, FONT_LINK_DIR);
  await rm(linkDir, { recursive: true, force: true });
  await mkdir(linkDir, { recursive: true });
  for (const file of set.files) await symlink(file, join(linkDir, basename(file)));
  const confPath = join(userDataDir, FONTCONFIG_FILE_NAME);
  await writeFile(confPath, fontconfigXml(linkDir, join(userDataDir, FONTCONFIG_CACHE_DIR), rules, set.families));
  return confPath;
}

export async function writeFontSet(
  userDataDir: string,
  set: FontSet,
  rules: FontRules,
  platform: NodeJS.Platform,
): Promise<EngineFontSet> {
  await requireFiles(set.files);
  await mkdir(userDataDir, { recursive: true });
  const path = join(userDataDir, FONT_SET_FILE);
  await writeFile(path, `${JSON.stringify(set, null, 2)}\n`);
  if (platform !== "linux") return { path, env: {} };
  return { path, env: { FONTCONFIG_FILE: await writeLinuxFontconfig(userDataDir, set, rules) } };
}

export interface FontSetHost {
  storeDir: string;
  platform: NodeJS.Platform;
}

// null when the device has no OS key or the store has no files for it. The
// machine checks name the gap (D9), and a launch draws with the host fonts.
export async function launchFontSet(
  config: DeviceConfig,
  userDataDir: string,
  host: FontSetHost,
): Promise<EngineFontSet | null> {
  const fontKey = fontStoreKeyFor(config);
  if (!fontKey) return null;
  const manifest = await readFontManifest(host.storeDir, fontKey);
  if (!manifest) return null;
  const set = selectFontSet(config, manifest, join(host.storeDir, fontKey));
  return writeFontSet(userDataDir, set, fontRules(config, manifest), host.platform);
}
