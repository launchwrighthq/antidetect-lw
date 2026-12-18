// Writes contracts/openapi/client-api.json. Run: pnpm --filter @antidetect/contracts gen:client-api

import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { CLIENT_API_PATH, serializeClientApiDocument } from "./clientApiDocument.ts";

const target = fileURLToPath(CLIENT_API_PATH);
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, serializeClientApiDocument());
process.stdout.write(`wrote ${target}\n`);
