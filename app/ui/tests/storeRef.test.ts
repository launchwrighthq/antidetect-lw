import { describe, expect, it } from "vitest";
import { storeIdOf } from "../src/screens/extensions/storeRef.ts";

const ID = "ddkjiahejlhfcafbddmgiahcphecmpfh";
const OTHER = "nkbihfbeogaeaoehlefnkodbefgpgknn";

describe("storeIdOf (marketplace spec 2.9)", () => {
  it.each([
    ID,
    `  ${ID}\n`,
    `https://chromewebstore.google.com/detail/${ID}`,
    `https://chromewebstore.google.com/detail/ublock-origin-lite/${ID}?hl=en&pli=1`,
    `https://chromewebstore.google.com/detail/ublock-origin-lite/${ID}/reviews`,
    `https://chromewebstore.google.com/detail/${ID}#top`,
    `http://chrome.google.com/webstore/detail/ublock-origin-lite/${ID}`,
  ])("reads the id of %s", (text) => {
    expect(storeIdOf(text)).toBe(ID);
  });

  it.each([
    "metamask",
    "",
    ID.slice(1),
    `${ID}a`,
    ID.replace("d", "z"),
    ID.toUpperCase(),
    `https://example.com/detail/${ID}`,
    `https://chromewebstore.google.com.example.com/detail/${ID}`,
    `ftp://chromewebstore.google.com/detail/${ID}`,
    `https://chromewebstore.google.com/detail/${ID}/${OTHER}`,
    "https://chromewebstore.google.com/category/extensions",
    `https://chromewebstore.google.com/search/${"metamask"}?id=${ID}`,
  ])("reads no id from %s", (text) => {
    expect(storeIdOf(text)).toBeNull();
  });
});
