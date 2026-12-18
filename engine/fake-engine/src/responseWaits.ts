// The response waits of browser-client spec 2.3. A wait matches the first
// request that starts after the arm and finishes with a matching URL, method
// and status. It works with or without a capture, and any outcome clears it.
// A wait with no outcome call expireMs after the arm is dropped.

import {
  CAPTURE_LIMITS,
  RESPONSE_WAIT_EXPIRE_MS,
  type ResponseWaitOutcome,
  type ResponseWaitOutcomeParams,
  type ResponseWaitParams,
} from "@antidetect/contracts";
import { EngineRpcError } from "./errors.ts";
import { capturedView } from "./networkCapture.ts";
import type { TrafficObserver } from "./pageTraffic.ts";
import type { Exchange } from "./traffic.ts";
import { globMatches } from "./urlGlob.ts";

interface Pending {
  resolve: (outcome: ResponseWaitOutcome) => void;
  reject: (error: EngineRpcError) => void;
  timer: NodeJS.Timeout;
}

interface Wait {
  params: ResponseWaitParams;
  afterOrder: number;
  expiry: NodeJS.Timeout;
  match?: Exchange;
  pending?: Pending;
}

function expireMsOf(params: ResponseWaitParams): number {
  const ms = params.expireMs ?? RESPONSE_WAIT_EXPIRE_MS.default;
  if (!Number.isInteger(ms) || ms < 1 || ms > RESPONSE_WAIT_EXPIRE_MS.max) {
    throw new EngineRpcError("invalid_argument", `expireMs must be an integer from 1 to ${RESPONSE_WAIT_EXPIRE_MS.max}, got ${ms}`);
  }
  return ms;
}

function outcomeOf(wait: Wait, exchange: Exchange): ResponseWaitOutcome {
  const max = Math.min(Math.max(wait.params.maxBodyBytes ?? CAPTURE_LIMITS.responseBodyBytesDefault, 0), CAPTURE_LIMITS.responseBodyBytesMax);
  const kept = exchange.body.subarray(0, max);
  return {
    request: capturedView(exchange, exchange.order, true, CAPTURE_LIMITS.requestBodyBytesDefault),
    body: { dataBase64: kept.toString("base64"), size: kept.length, truncated: kept.length < exchange.body.length },
  };
}

function matches(params: ResponseWaitParams, exchange: Exchange): boolean {
  if (!globMatches(params.url, exchange.url)) return false;
  if (params.method !== undefined && params.method.toUpperCase() !== exchange.method.toUpperCase()) return false;
  return params.status === undefined || params.status === exchange.status;
}

export class ResponseWaits implements TrafficObserver {
  private readonly waits = new Map<string, Wait>();
  private count = 0;

  arm(params: ResponseWaitParams, afterOrder: number): { waitId: string } {
    const expireMs = expireMsOf(params);
    this.count += 1;
    const waitId = `wait-${this.count}`;
    const expiry = setTimeout(() => this.waits.delete(waitId), expireMs);
    expiry.unref();
    this.waits.set(waitId, { params, afterOrder, expiry });
    return { waitId };
  }

  outcome(params: ResponseWaitOutcomeParams): Promise<ResponseWaitOutcome> {
    const wait = this.waits.get(params.waitId);
    if (wait === undefined) throw new EngineRpcError("no_such_wait", `no armed response wait ${params.waitId}`);
    if (wait.pending !== undefined) throw new EngineRpcError("busy", `an outcome call already waits on ${params.waitId}`);
    clearTimeout(wait.expiry);
    if (wait.match !== undefined) {
      this.waits.delete(params.waitId);
      return Promise.resolve(outcomeOf(wait, wait.match));
    }
    const timedOut = new EngineRpcError("timeout", `no response matched ${wait.params.url} within ${params.waitMs} ms`);
    if (params.waitMs <= 0) {
      this.waits.delete(params.waitId);
      throw timedOut;
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waits.delete(params.waitId);
        reject(timedOut);
      }, params.waitMs);
      wait.pending = { resolve, reject, timer };
    });
  }

  started(): void {}

  finished(exchange: Exchange): void {
    for (const [waitId, wait] of this.waits) {
      if (wait.match !== undefined || exchange.order <= wait.afterOrder || !matches(wait.params, exchange)) continue;
      wait.match = exchange;
      if (wait.pending === undefined) continue;
      clearTimeout(wait.pending.timer);
      this.waits.delete(waitId);
      wait.pending.resolve(outcomeOf(wait, exchange));
    }
  }

  // close clears every wait; an outcome call that still waits fails.
  clear(): void {
    for (const [waitId, wait] of this.waits) {
      clearTimeout(wait.expiry);
      if (wait.pending === undefined) continue;
      clearTimeout(wait.pending.timer);
      wait.pending.reject(new EngineRpcError("no_such_wait", `close cleared the response wait ${waitId}`));
    }
    this.waits.clear();
  }
}
