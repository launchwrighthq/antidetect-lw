import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { CdpPipe } from "../src/cdpPipe.ts";

function pipeOverStreams() {
  const toEngine = new PassThrough();
  const fromEngine = new PassThrough();
  const pipe = new CdpPipe({ toEngine, fromEngine });
  const messages: string[] = [];
  pipe.onMessage((message) => messages.push(message));
  return { toEngine, fromEngine, pipe, messages };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

describe("CdpPipe framing (automation-port 2.3)", () => {
  it("ends each sent message with one NUL byte", () => {
    const { toEngine, pipe } = pipeOverStreams();
    pipe.send('{"id":1,"method":"Browser.getVersion"}');
    pipe.send('{"id":2}');
    expect(toEngine.read().toString("utf8")).toBe('{"id":1,"method":"Browser.getVersion"}\0{"id":2}\0');
  });

  it("splits several messages in one chunk", async () => {
    const { fromEngine, messages } = pipeOverStreams();
    fromEngine.write('{"id":1}\0{"id":2}\0{"method":"Target.targetCreated"}\0');
    await flush();
    expect(messages).toEqual(['{"id":1}', '{"id":2}', '{"method":"Target.targetCreated"}']);
  });

  it("joins a message split across chunks, also inside a UTF-8 character", async () => {
    const { fromEngine, messages } = pipeOverStreams();
    const bytes = Buffer.from('{"title":"Demo é\u{1F600}"}\0', "utf8");
    const cut = bytes.indexOf(0xf0) + 2;
    fromEngine.write(bytes.subarray(0, 5));
    fromEngine.write(bytes.subarray(5, cut));
    await flush();
    expect(messages).toEqual([]);
    fromEngine.write(bytes.subarray(cut));
    await flush();
    expect(messages).toEqual(['{"title":"Demo é\u{1F600}"}']);
  });

  it("keeps a trailing partial message for the next chunk", async () => {
    const { fromEngine, messages } = pipeOverStreams();
    fromEngine.write('{"id":1}\0{"id"');
    await flush();
    expect(messages).toEqual(['{"id":1}']);
    fromEngine.write(':2}\0');
    await flush();
    expect(messages).toEqual(['{"id":1}', '{"id":2}']);
  });

  it("stops a listener after its unsubscribe", async () => {
    const { fromEngine, pipe } = pipeOverStreams();
    const seen: string[] = [];
    const off = pipe.onMessage((message) => seen.push(message));
    fromEngine.write("a\0");
    await flush();
    off();
    fromEngine.write("b\0");
    await flush();
    expect(seen).toEqual(["a"]);
  });

  it("resolves closed when the engine closes its end, and refuses a send after", async () => {
    const { fromEngine, pipe } = pipeOverStreams();
    fromEngine.end();
    fromEngine.resume();
    await pipe.closed;
    expect(pipe.error).toBeNull();
    expect(() => pipe.send("{}")).toThrow(/the DevTools pipe is closed/);
  });

  it("records a stream error and closes", async () => {
    const { toEngine, pipe } = pipeOverStreams();
    toEngine.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
    await pipe.closed;
    expect(pipe.error?.message).toBe("write EPIPE");
  });

  it("ends the engine's command stream on close", async () => {
    const { toEngine, pipe } = pipeOverStreams();
    const ended = new Promise((resolve) => toEngine.on("finish", resolve));
    pipe.close();
    await pipe.closed;
    await ended;
  });
});
