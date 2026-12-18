// The network capture and response wait tools (browser-client spec 2.2, 2.3).
// Each maps to one engine method of engineCapture.ts.

import { CAPTURE_LIMITS, RESPONSE_WAIT_EXPIRE_MS } from "./engineCapture.ts";
import { sinceProperties, timeoutProperty, type McpToolDefinition } from "./mcpSchema.ts";

const NOT_CAPTURED =
  "Not captured: answers from the Blink memory cache and from service worker CacheStorage, data: and blob: URLs, and WebSocket frames.";

const globItems = {
  type: "array",
  items: { type: "string" },
  minItems: 1,
} as const;

const GLOB_RULE =
  'A glob matches the whole final URL. "*" matches any run of characters, "/" included; every other character is literal, "?" too. Example: "*/api/graphql*".';

export const networkTools: readonly McpToolDefinition[] = [
  {
    name: "start_network_capture",
    description: `Start recording the requests of the profile with their headers and bodies. A loader proxy in the browser records them; the page sees no change. A second call replaces the filter and clears the log and the bodies. ${GLOB_RULE} Limits: response body ${CAPTURE_LIMITS.responseBodyBytesDefault} bytes per request by default, ${CAPTURE_LIMITS.responseBodyBytesMax} at most; request body ${CAPTURE_LIMITS.requestBodyBytesDefault} and ${CAPTURE_LIMITS.requestBodyBytesMax}; all bodies ${CAPTURE_LIMITS.sessionBodyBytesDefault} per session, ${CAPTURE_LIMITS.sessionBodyBytesMax} at most, oldest body evicted first; a ring of ${CAPTURE_LIMITS.ringEntries} entries. ${NOT_CAPTURED}`,
    inputSchema: {
      type: "object",
      properties: {
        urls: { ...globItems, description: "Record only requests whose final URL matches one of these globs. Omit for every request." },
        resourceTypes: {
          ...globItems,
          description: "Record only these resource types, such as document, script, xhr, fetch, image, stylesheet, font, media, ping. Omit for every type.",
        },
        sources: {
          type: "array",
          items: { type: "string", enum: ["navigation", "document", "dedicatedWorker", "sharedWorker", "serviceWorker", "prefetch"] },
          minItems: 1,
          description: "Record only requests from these sources. Omit for every source.",
        },
        captureRequestBodies: { type: "boolean", description: "Record request bodies. Default true." },
        captureResponseBodies: { type: "boolean", description: "Record response bodies. Default true." },
        maxRequestBodyBytes: { type: "integer", minimum: 0, maximum: CAPTURE_LIMITS.requestBodyBytesMax, description: "Cap per request body." },
        maxResponseBodyBytes: { type: "integer", minimum: 0, maximum: CAPTURE_LIMITS.responseBodyBytesMax, description: "Cap per response body. A longer body is cut at the cap and gets bodyState truncated; the page still gets all of it." },
        maxTotalBodyBytes: { type: "integer", minimum: 0, maximum: CAPTURE_LIMITS.sessionBodyBytesMax, description: "Cap for all bodies of the session." },
        rawHeaders: { type: "boolean", description: "Also record the wire headers rawRequestHeaders and rawResponseHeaders, Cookie and Set-Cookie included. Default true." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "stop_network_capture",
    description: "Stop recording new requests. The log and the bodies stay readable until the next start_network_capture or the end of the session. Fails with capture_not_started when no capture ran.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "read_captured_requests",
    description: `Return the captured requests changed after since, in seq order, with cursor for the next call. An entry comes again after each change (response, completion, failure), so merge entries by requestId. Each entry has method, url, redirects, resourceType, source, frameId, requestHeaders, requestBody, status, responseHeaders, mimeType, wire headers, bodyState, bodySize, netError and times. Bodies come from read_response_body. Fails with capture_not_started when no capture ran. ${NOT_CAPTURED}`,
    inputSchema: {
      type: "object",
      properties: {
        ...sinceProperties,
        urls: { ...globItems, description: `Return only entries whose final URL matches one of these globs. ${GLOB_RULE}` },
      },
      additionalProperties: false,
    },
  },
  {
    name: "read_response_body",
    description: `Return a chunk of the decoded response body of one captured request (gzip and br already removed). A chunk holds ${CAPTURE_LIMITS.bodyChunkBytesMax} bytes at most; read on from offset + size until eof. Fails with no_such_request for an unknown id and body_evicted when the session budget dropped the body.`,
    inputSchema: {
      type: "object",
      properties: {
        requestId: { type: "string", description: "The requestId of a captured request." },
        offset: { type: "integer", minimum: 0, description: "The first byte to return. Default 0." },
        length: { type: "integer", minimum: 1, maximum: CAPTURE_LIMITS.bodyChunkBytesMax, description: `Bytes to return at most. Default ${CAPTURE_LIMITS.bodyChunkBytesMax}.` },
        text: { type: "boolean", description: "Also return the chunk decoded as UTF-8 in text. Default false." },
      },
      required: ["requestId"],
      additionalProperties: false,
    },
  },
  {
    name: "arm_response_wait",
    description: `Arm a wait for the first response that matches, before the action that causes it, then read it with response_wait_outcome. Only requests that start after this call match. The wait works with or without a capture. ${GLOB_RULE}`,
    inputSchema: {
      type: "object",
      properties: {
        url: { type: "string", description: "The glob the final URL must match." },
        method: { type: "string", description: "The HTTP method the request must have, such as POST. Omit for any method." },
        status: { type: "integer", minimum: 100, maximum: 599, description: "The status the response must have. Omit for any status; a failed request then matches with its netError." },
        maxBodyBytes: { type: "integer", minimum: 0, maximum: CAPTURE_LIMITS.responseBodyBytesMax, description: `Cap for the body the outcome carries. Default ${CAPTURE_LIMITS.responseBodyBytesDefault}.` },
        expireMs: {
          type: "integer",
          minimum: 1,
          maximum: RESPONSE_WAIT_EXPIRE_MS.max,
          description: `Milliseconds after the arm until a wait with no response_wait_outcome call is dropped; a later outcome call then fails with no_such_wait. Default ${RESPONSE_WAIT_EXPIRE_MS.default}.`,
        },
      },
      required: ["url"],
      additionalProperties: false,
    },
  },
  {
    name: "response_wait_outcome",
    description: "Wait until the armed response completes, then return the request entry and the decoded response body in base64. Any outcome clears the wait. No match in time fails with timeout; an unknown, finished or expired waitId fails with no_such_wait.",
    inputSchema: {
      type: "object",
      properties: {
        waitId: { type: "string", description: "The waitId from arm_response_wait." },
        ...timeoutProperty(30000, "the matching response to complete"),
        text: { type: "boolean", description: "Also return the body decoded as UTF-8 in text. Default false." },
      },
      required: ["waitId"],
      additionalProperties: false,
    },
  },
];
