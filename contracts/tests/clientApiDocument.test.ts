import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildClientApiDocument,
  CLIENT_API_PATH,
  serializeClientApiDocument,
  TOOL_PATH_PREFIX,
} from "../scripts/clientApiDocument.ts";
import { mcpToolNames } from "../src/mcpTools.ts";

type Json = Record<string, unknown>;
const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];

function resolvePointer(document: Json, ref: string): unknown {
  if (!ref.startsWith("#/")) return undefined;
  return ref
    .slice(2)
    .split("/")
    .reduce<unknown>((node, key) => (node as Json | undefined)?.[key.replaceAll("~1", "/").replaceAll("~0", "~")], document);
}

function refsIn(node: unknown): string[] {
  if (Array.isArray(node)) return node.flatMap(refsIn);
  if (typeof node !== "object" || node === null) return [];
  return Object.entries(node).flatMap(([key, value]) => (key === "$ref" && typeof value === "string" ? [value] : refsIn(value)));
}

function pathParameterNames(document: Json, operation: Json): string[] {
  const parameters = (operation.parameters as Json[] | undefined) ?? [];
  return parameters
    .map((parameter) => (typeof parameter.$ref === "string" ? (resolvePointer(document, parameter.$ref) as Json) : parameter))
    .filter((parameter) => parameter?.in === "path" && parameter.required === true)
    .map((parameter) => parameter.name as string);
}

// The OpenAPI 3.1 rules a client generator relies on, checked without a validator dependency.
function openApiProblems(document: Json): string[] {
  const problems: string[] = [];
  if (typeof document.openapi !== "string" || !/^3\.1\.\d+$/.test(document.openapi)) problems.push("openapi is not 3.1.x");
  const info = document.info as Json | undefined;
  if (typeof info?.title !== "string" || typeof info.version !== "string") problems.push("info needs title and version");
  const operationIds = new Set<string>();
  for (const [path, item] of Object.entries((document.paths as Json | undefined) ?? {})) {
    if (!path.startsWith("/")) problems.push(`${path}: does not start with /`);
    const templateNames = [...path.matchAll(/\{([^}]+)\}/g)].map((match) => match[1]);
    for (const [method, operation] of Object.entries(item as Json)) {
      const where = `${method.toUpperCase()} ${path}`;
      if (!METHODS.includes(method)) problems.push(`${where}: unknown method`);
      const op = operation as Json;
      const id = op.operationId;
      if (typeof id !== "string" || operationIds.has(id)) problems.push(`${where}: operationId missing or used twice`);
      else operationIds.add(id);
      const responses = op.responses as Json | undefined;
      if (!responses || Object.keys(responses).length === 0) problems.push(`${where}: no responses`);
      const declared = pathParameterNames(document, op);
      for (const name of templateNames) if (!declared.includes(name as string)) problems.push(`${where}: path parameter ${name} is not declared`);
      const body = op.requestBody as Json | undefined;
      if (body && Object.keys((body.content as Json | undefined) ?? {}).length === 0) problems.push(`${where}: requestBody without content`);
    }
  }
  for (const ref of refsIn(document)) if (resolvePointer(document, ref) === undefined) problems.push(`$ref ${ref} does not resolve`);
  return problems;
}

describe("client API document", () => {
  const document = buildClientApiDocument();
  const paths = document.paths as Record<string, Json>;

  it("matches the checked-in file byte for byte; run gen:client-api after a tool change", () => {
    expect(readFileSync(CLIENT_API_PATH, "utf8")).toBe(serializeClientApiDocument());
  });

  it("is a well-formed OpenAPI 3.1 document", () => {
    expect(openApiProblems(document)).toEqual([]);
  });

  it("finds a broken reference and an undeclared path parameter", () => {
    const broken = structuredClone(document);
    const item = (broken.paths as Record<string, Json>)["/api/profiles/{id}/stop"] as Json;
    (item.post as Json).parameters = [{ $ref: "#/components/parameters/Missing" }];
    expect(openApiProblems(broken)).toEqual([
      "POST /api/profiles/{id}/stop: path parameter id is not declared",
      "$ref #/components/parameters/Missing does not resolve",
    ]);
  });

  it("has one tool path per MCP tool, and no tool body takes profile", () => {
    const toolPaths = Object.keys(paths).filter((path) => path.startsWith(TOOL_PATH_PREFIX));
    expect(toolPaths.map((path) => path.slice(TOOL_PATH_PREFIX.length)).sort()).toEqual([...mcpToolNames].sort());
    for (const path of toolPaths) {
      const body = ((paths[path]?.post as Json).requestBody as Json).content as Json;
      const schema = (body["application/json"] as Json).schema as Json;
      expect(schema.properties as Json, path).not.toHaveProperty("profile");
      expect((schema.required as string[] | undefined) ?? [], path).not.toContain("profile");
    }
  });

  it("has every profile route the clients call", () => {
    const routes = Object.entries(paths)
      .filter(([path]) => !path.startsWith(TOOL_PATH_PREFIX))
      .flatMap(([path, item]) => Object.keys(item).map((method) => `${method.toUpperCase()} ${path}`));
    expect(routes).toEqual([
      "GET /api/health",
      "GET /api/devices",
      "GET /api/profiles",
      "POST /api/profiles",
      "DELETE /api/profiles/{id}",
      "POST /api/profiles/{id}/launch",
      "POST /api/profiles/{id}/stop",
      "POST /api/profiles/{id}/show",
      "POST /api/profiles/{id}/hide",
      "POST /api/profiles/{id}/cookies/import",
      "POST /api/profiles/{id}/cookies/export",
      "POST /api/profiles/{id}/backups",
      "GET /api/backups",
      "GET /api/transfer-jobs/{id}",
      "POST /api/profiles/{id}/export",
      "POST /api/profiles/import",
      "GET /api/transfer-jobs/{id}/file",
    ]);
  });

  it("answers every error with the one Error schema", () => {
    const components = document.components as Json;
    const error = (components.schemas as Json).Error as Json;
    expect(Object.keys(error.properties as Json)).toEqual(["code", "message"]);
    for (const [path, item] of Object.entries(paths)) {
      for (const [method, operation] of Object.entries(item)) {
        expect(((operation as Json).responses as Json).default, `${method} ${path}`).toEqual({ $ref: "#/components/responses/Error" });
      }
    }
  });
});
