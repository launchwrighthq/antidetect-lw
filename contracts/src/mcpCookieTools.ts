// The cookie file tools of the cookie-import-export spec 2.11 (D10). They call
// the core cookie service, the same parser and report as the HTTP routes, and
// take the file text because an agent reads files itself.

import type { McpToolDefinition } from "./mcpSchema.ts";

export const cookieFileTools: readonly McpToolDefinition[] = [
  {
    name: "import_cookies",
    description:
      "Import a cookie file into the running profile: a JSON array of cookies, an object with a cookies array, or a Netscape cookies.txt. Returns the report with one entry per input cookie (written, refused, skipped or evicted, with the reason) and no value. dryRun true writes nothing and returns statuses ready or skipped.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "The whole file text, at most 4 MiB." },
        format: {
          type: "string",
          enum: ["auto", "json", "netscape"],
          description: "auto (default) finds the format from the content.",
        },
        mode: {
          type: "string",
          enum: ["merge", "replace"],
          description: "merge (default) keeps the other cookies; replace deletes every cookie of the profile first.",
        },
        dryRun: { type: "boolean", description: "true checks the file and writes nothing. Default false." },
      },
      required: ["text"],
      additionalProperties: false,
    },
  },
  {
    name: "export_cookies",
    description:
      "Export the running profile's cookies as file text, httpOnly included. Returns { text, count, leftOut }. A Netscape export leaves out partitioned cookies and cookies with a tab, CR or LF, and counts them in leftOut. The text signs in as the profile: keep it private.",
    inputSchema: {
      type: "object",
      properties: {
        format: { type: "string", enum: ["json", "netscape"], description: "json is the common extension shape." },
        domains: {
          type: "array",
          items: { type: "string" },
          description: "Keep only cookies of these domains and their subdomains, such as example.com. Omit for every cookie.",
        },
      },
      required: ["format"],
      additionalProperties: false,
    },
  },
];
