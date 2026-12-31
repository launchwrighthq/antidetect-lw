// Engine-host error types.

// The code of every call to an engine build that has no automation endpoint.
export const NO_AUTOMATION_ENDPOINT_CODE = "NO_AUTOMATION_ENDPOINT";

// An engine that has the automation endpoint did not open it in time. The launch
// fails, because a session without the endpoint also skips the launch handshake.
export class AutomationEndpointTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`the engine did not open its automation endpoint within ${timeoutMs / 1000} s, so the launch was stopped; the machine may be overloaded, so launch the profile again; if it fails again, read the engine lines in the core log`);
    this.name = "AutomationEndpointTimeoutError";
  }
}

// An error response from the engine over the IPC socket. The code and message
// come straight from the engine's EngineError.
export class EngineCallError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "EngineCallError";
    this.code = code;
  }
}

// A proxy type the engine command cannot pass to Chromium directly. The proxy
// layer raises a local tunnel for SSH and WireGuard and hands the engine host a
// SOCKS5 endpoint on 127.0.0.1 (spec section 2.5).
export class UnsupportedProxyError extends Error {
  readonly proxyType: string;

  constructor(proxyType: string) {
    super(`proxy type ${proxyType} must be resolved to a local SOCKS5 endpoint before launch`);
    this.name = "UnsupportedProxyError";
    this.proxyType = proxyType;
  }
}

// The host cannot run a hidden display (hidden-display spec 2.7). The message
// names the gap: not Linux, a missing tool on PATH, or engine args without
// --password-store=basic. A host with no GPU is not a gap; it draws in software
// (no-GPU spec 2.2).
export class HiddenDisplayUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HiddenDisplayUnavailableError";
  }
}

// The private compositor or its bus did not start (hidden-display spec 2.2,
// step 5). The message carries the last lines of the log.
export class HiddenDisplayFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HiddenDisplayFailedError";
  }
}

// An extension folder that --load-extension cannot carry: the switch splits its
// value on commas (profile-extensions spec 2.2).
export class ExtensionPathError extends Error {
  readonly path: string;

  constructor(path: string) {
    super(`extension folder ${path} holds a comma, which --load-extension cannot carry; move the extension library to a path without a comma`);
    this.name = "ExtensionPathError";
    this.path = path;
  }
}

// A Windows command line over the CreateProcess limit (profile-extensions spec 2.2).
export class CommandLineTooLongError extends Error {
  readonly length: number;
  readonly extensionCount: number;

  constructor(length: number, limit: number, extensionCount: number) {
    super(
      `the engine command line is ${length} characters, over the Windows limit of ${limit}, with ${extensionCount} extensions; turn off some extensions in this profile`,
    );
    this.name = "CommandLineTooLongError";
    this.length = length;
    this.extensionCount = extensionCount;
  }
}
