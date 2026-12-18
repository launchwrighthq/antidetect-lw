import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { charsetOf, headerDict } from "../../src/network.ts";
import { withArg } from "../../src/page_scripts.ts";
import { labelSelector, roleSelector, textSelector } from "../../src/selector_syntax.ts";
import { UploadFolder } from "../../src/uploads.ts";
import { globMatches } from "../../src/url_glob.ts";
import { decodeBase64 } from "../../src/values.ts";

describe("selector syntax", () => {
  it("writes the role, text and label selectors of the contract", () => {
    expect(roleSelector("button")).toBe("role=button");
    expect(roleSelector("textbox", 'Say "hi"', true)).toBe('role=textbox[name="Say \\"hi\\"" s]');
    expect(textSelector("Docs")).toBe("text=Docs");
    expect(labelSelector("Ünïcode", true)).toBe('label="Ünïcode"');
  });

  it("refuses a value the selector engine would read another way", () => {
    expect(() => roleSelector("button[")).toThrow(TypeError);
    expect(() => textSelector("")).toThrow(TypeError);
    expect(() => textSelector(' "quoted')).toThrow(/pass exact: true/);
    expect(() => textSelector("'single'")).toThrow(TypeError);
  });
});

describe("url glob", () => {
  it("matches the whole URL, with * over any run and ? literal", () => {
    expect(globMatches("**/api/search", "https://a.test/v1/api/search")).toBe(true);
    expect(globMatches("https://a.test/*", "https://a.test/x/y?z=1")).toBe(true);
    expect(globMatches("https://a.test/x?y", "https://a.test/xzy")).toBe(false);
    expect(globMatches("https://a.test/", "https://a.test/more")).toBe(false);
  });
});

describe("network values", () => {
  it("joins repeated headers, and Set-Cookie with a newline", () => {
    const headers = headerDict([
      { name: "Accept", value: "a" },
      { name: "accept", value: "b" },
      { name: "Set-Cookie", value: "x=1" },
      { name: "set-cookie", value: "y=2" },
    ]);
    expect(headers).toEqual({ accept: "a, b", "set-cookie": "x=1\ny=2" });
  });

  it("reads the charset parameter of a content type", () => {
    expect(charsetOf('text/html; Charset="ISO-8859-1"')).toBe("iso-8859-1");
    expect(charsetOf("application/json")).toBe("utf-8");
    expect(charsetOf(undefined)).toBe("utf-8");
  });

  it("refuses data that is not strict base64", () => {
    expect(decodeBase64("aGk=", "t").toString()).toBe("hi");
    expect(() => decodeBase64("a*b=", "t")).toThrow(/not base64/);
  });
});

describe("page script argument", () => {
  it("calls the function with the argument as JSON, and refuses a value with no JSON form", () => {
    expect(withArg("(x) => x", undefined)).toBe("(x) => x");
    expect(withArg("(x) => x", { a: "b" })).toBe('((x) => x)({"a":"b"})');
    expect(() => withArg("(x) => x", Number.NaN)).toThrow(TypeError);
    expect(() => withArg("(x) => x", () => 1)).toThrow(TypeError);
  });
});

describe("upload folder", () => {
  it("writes named files to their own folders and removes them on close", async () => {
    const folder = new UploadFolder();
    const [first, second, plain] = await folder.paths([
      { name: "a.txt", data: Buffer.from("one") },
      { name: "a.txt", data: Buffer.from("two") },
      "relative/file.png",
    ]);
    expect(first).not.toBe(second);
    expect(readFileSync(first!, "utf8")).toBe("one");
    expect(plain).toBe(`${process.cwd()}/relative/file.png`);
    folder.close();
    expect(existsSync(first!)).toBe(false);
  });

  it("refuses a name with a folder in it", async () => {
    await expect(new UploadFolder().paths([{ name: "../x", data: Buffer.from("") }])).rejects.toThrow(TypeError);
  });
});
