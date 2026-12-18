// An engine RPC error. A handler throws it, and the server turns it into an
// EngineResponse with ok false and this code and message.

export class EngineRpcError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "EngineRpcError";
    this.code = code;
  }
}
