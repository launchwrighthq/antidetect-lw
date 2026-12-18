// JSON schema pieces of the account routes. Fastify answers a body that does
// not match with 400, which teamErrorHandler turns into invalid_request.
import { GROUP_LEVELS, TEAM_ROLES } from "@antidetect/contracts";

export const roleSchema = { type: "string", enum: [...TEAM_ROLES] } as const;
export const levelSchema = { type: "string", enum: [...GROUP_LEVELS] } as const;
export const emailSchema = { type: "string", minLength: 3, maxLength: 254, pattern: "^[^@\\s]+@[^@\\s]+$" } as const;
export const passwordSchema = { type: "string", minLength: 8, maxLength: 1024 } as const;
export const idSchema = { type: "string", minLength: 1, maxLength: 128 } as const;
export const ciphertextSchema = { type: "string", minLength: 1, maxLength: 65_536 } as const;

export const machineSchema = {
  type: "object",
  required: ["name", "publicKey", "os"],
  properties: {
    name: { type: "string", minLength: 1, maxLength: 120 },
    publicKey: { type: "string", minLength: 16, maxLength: 512 },
    os: { type: "string", minLength: 1, maxLength: 64 },
  },
} as const;

export const keyWrapSchema = {
  type: "object",
  required: ["groupId", "version", "machineId", "wrapped"],
  properties: {
    groupId: idSchema,
    version: { type: "integer", minimum: 1 },
    machineId: { anyOf: [{ type: "string", format: "uuid" }, { type: "null" }] },
    wrapped: ciphertextSchema,
  },
} as const;

export const wrapsSchema = { type: "array", maxItems: 10_000, items: keyWrapSchema } as const;

export const idParams = {
  type: "object",
  required: ["id"],
  properties: { id: idSchema },
} as const;

export const uuidParams = {
  type: "object",
  required: ["id"],
  properties: { id: { type: "string", format: "uuid" } },
} as const;
