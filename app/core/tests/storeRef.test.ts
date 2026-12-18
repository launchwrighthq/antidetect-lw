// Store reference parsing (extensions-marketplace spec 2.9, 3.3 "Reference parser", D8).

import { describe, expect, it } from "vitest";
import { InvalidStoreRefError, parseStoreRef, requireStoreRef } from "../src/storeRef.ts";

const ID = "nkbihfbeogaeaoehlefnkodbefgpgknn";
const OTHER_ID = "bfnaelmomeimhlpmgjnjophhpkkoljpa";

describe("parseStoreRef", () => {
  const accepted: [string, string][] = [
    ["a bare id", ID],
    ["a bare id with spaces", `  ${ID}\n`],
    ["a store link without the slug", `https://chromewebstore.google.com/detail/${ID}`],
    ["a store link with the slug and a query", `https://chromewebstore.google.com/detail/metamask/${ID}?hl=en&pli=1`],
    ["a store link with a trailing path segment", `https://chromewebstore.google.com/detail/metamask/${ID}/reviews`],
    ["a store link with a fragment", `https://chromewebstore.google.com/detail/metamask/${ID}#reviews`],
    ["a store link with spaces around it", ` https://chromewebstore.google.com/detail/metamask/${ID} `],
    ["the old store link", `https://chrome.google.com/webstore/detail/metamask/${ID}`],
    ["a plain http link", `http://chromewebstore.google.com/detail/metamask/${ID}`],
    ["an id in the query that is no path segment", `https://chromewebstore.google.com/detail/${ID}?ref=${OTHER_ID}`],
  ];
  for (const [label, text] of accepted) {
    it(`gives the id for ${label}`, () => {
      expect(parseStoreRef(text)).toBe(ID);
    });
  }

  const refused: [string, string][] = [
    ["empty text", ""],
    ["a short id", ID.slice(1)],
    ["an id with letters past p", "zkbihfbeogaeaoehlefnkodbefgpgknn"],
    ["an upper-case id", ID.toUpperCase()],
    ["a link with two ids", `https://chromewebstore.google.com/detail/${ID}/${OTHER_ID}`],
    ["a store link with no id", "https://chromewebstore.google.com/category/extensions"],
    ["another host", `https://microsoftedge.microsoft.com/addons/detail/metamask/${ID}`],
    ["a lookalike host", `https://chromewebstore.google.com.evil.test/detail/metamask/${ID}`],
    ["another scheme", `ftp://chromewebstore.google.com/detail/metamask/${ID}`],
    ["plain text", "add metamask please"],
  ];
  for (const [label, text] of refused) {
    it(`refuses ${label}`, () => {
      expect(parseStoreRef(text)).toBeNull();
      expect(() => requireStoreRef(text)).toThrow(InvalidStoreRefError);
    });
  }
});
